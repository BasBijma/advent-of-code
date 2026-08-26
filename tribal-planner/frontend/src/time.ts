import { useEffect, useState } from "react";

/** A ticking real-time epoch-ms clock, updated every second. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * The true server epoch for a real local instant. `serverOffsetMs` corrects the
 * local clock; `utcDiffSec` (server timezone) is folded in so the UTC getters
 * below read out the server's wall-clock directly.
 */
function serverWallDate(
  realEpoch: number,
  offsetMs: number,
  utcDiffSec: number | null,
): { d: Date; useUtc: boolean } {
  if (utcDiffSec != null) {
    return { d: new Date(realEpoch + offsetMs + utcDiffSec * 1000), useUtc: true };
  }
  // Fallback: no known tz — format the corrected instant in the browser's tz.
  return { d: new Date(realEpoch + offsetMs), useUtc: false };
}

/** Format a real epoch instant as server wall-clock HH:MM:SS. */
export function serverClock(
  realEpoch: number,
  offsetMs: number,
  utcDiffSec: number | null = null,
): string {
  const { d, useUtc } = serverWallDate(realEpoch, offsetMs, utcDiffSec);
  return useUtc
    ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
    : d.toLocaleTimeString("en-GB", { hour12: false });
}

/** Format a server wall-clock instant including the date. */
export function serverDateTime(
  realEpoch: number,
  offsetMs: number,
  utcDiffSec: number | null = null,
): string {
  const { d, useUtc } = serverWallDate(realEpoch, offsetMs, utcDiffSec);
  if (!useUtc) return d.toLocaleString("en-GB", { hour12: false });
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

/**
 * Split a SERVER-clock epoch instant (offset-free, e.g. a stored arrival) into
 * server wall-clock date + time field strings for the inputs.
 */
export function serverEpochParts(
  serverEpoch: number,
  utcDiffSec: number | null = null,
): { date: string; time: string } {
  const d = new Date(serverEpoch + (utcDiffSec ?? 0) * 1000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`,
  };
}

/**
 * Convert a server wall-clock the user typed (date + HH:MM:SS) into the
 * SERVER-clock epoch instant it represents — offset-free (only the timezone),
 * the inverse of serverEpochParts. Drift-proof: no local-clock offset involved.
 */
export function partsToServerEpoch(
  dateStr: string,
  timeStr: string,
  utcDiffSec: number | null = null,
): number | null {
  const t = timeStr.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!t) return null;
  const tz = (utcDiffSec ?? 0) * 1000;
  let Y: number, Mo: number, Da: number;
  if (dateStr) {
    const p = dateStr.split("-").map(Number);
    if (p.length !== 3 || p.some(Number.isNaN)) return null;
    [Y, Mo, Da] = p;
  } else {
    const d = new Date(Date.now() + tz);
    [Y, Mo, Da] = [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
  }
  const [H, Mi, S] = [Number(t[1]), Number(t[2]), Number(t[3] ?? 0)];
  return Date.UTC(Y, Mo - 1, Da, H, Mi, S) - tz;
}

/**
 * Format a server-real epoch instant (already in the server clock, e.g. a
 * command's data-endtime) as server wall-clock HH:MM:SS.mmm. No offset needed —
 * the instant is the server's own epoch; only the timezone is folded in.
 */
export function serverClockMs(
  serverEpoch: number,
  utcDiffSec: number | null = null,
): string {
  if (utcDiffSec == null) {
    const d = new Date(serverEpoch);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(
      d.getMilliseconds(),
    ).padStart(3, "0")}`;
  }
  const d = new Date(serverEpoch + utcDiffSec * 1000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${String(
    d.getUTCMilliseconds(),
  ).padStart(3, "0")}`;
}

/** Format a duration in seconds as H:MM:SS. */
export function fmtDuration(seconds: number): string {
  const sign = seconds < 0 ? "-" : "";
  const s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${sign}${h}:${pad(m)}:${pad(sec)}`;
}
