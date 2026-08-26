import type { Page } from "playwright-core";
import { evaluateSafe } from "../browser/evaluate.js";

export interface ServerSync {
  /** offsetMs such that the server clock = Date.now() + offsetMs. */
  offsetMs: number;
  /** Server timezone offset from UTC in seconds, or null if unknown. */
  utcDiffSec: number | null;
  /** The tab's Timing.latency RTT samples (ms), if any. */
  latencySamples: number[];
  source: "timing" | "dom";
}

/**
 * Read the server-clock offset from the page.
 *
 * Primary: the game's own `Timing.getCurrentServerTime()` — a latency-
 * compensated server epoch (ms). Computing `server - Date.now()` inside one
 * evaluate yields the offset with zero round-trip error and ms precision.
 *
 * Fallback (if `Timing` is unavailable): poll `#serverTime` until the displayed
 * second ticks over — that transition is a known `HH:MM:SS.000` boundary — and
 * measure the offset there. Normalized to ±12h so it's date-format independent.
 */
export async function readServerSync(page: Page): Promise<ServerSync | null> {
  return evaluateSafe(page, async () => {
    const w = window as unknown as {
      Timing?: {
        getCurrentServerTime?: () => number;
        latency?: { samples?: number[] };
      };
      server_utc_diff?: number;
    };
    const utcDiffSec =
      typeof w.server_utc_diff === "number" ? w.server_utc_diff : null;

    // Primary: the game's own server clock.
    const T = w.Timing;
    if (T && typeof T.getCurrentServerTime === "function") {
      const server = T.getCurrentServerTime();
      if (typeof server === "number" && isFinite(server)) {
        const samples = Array.isArray(T.latency?.samples)
          ? T.latency!.samples.filter((n) => typeof n === "number")
          : [];
        return {
          offsetMs: Math.round(server - Date.now()),
          utcDiffSec,
          latencySamples: samples,
          source: "timing" as const,
        };
      }
    }

    // Fallback: #serverTime tick-edge detection.
    const el = document.getElementById("serverTime");
    if (!el) return null;
    const read = () => (el.textContent || "").trim();
    let prev = read();
    const start = Date.now();
    while (Date.now() - start < 1200) {
      const cur = read();
      const m = cur.match(/(\d{1,2}):(\d{2}):(\d{2})/);
      if (m && cur !== prev) {
        const now = Date.now();
        const d = new Date(now);
        const cand = new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate(),
          Number(m[1]),
          Number(m[2]),
          Number(m[3]),
        ).getTime();
        let offset = cand - now;
        const DAY = 86_400_000;
        if (offset > DAY / 2) offset -= DAY;
        if (offset <= -DAY / 2) offset += DAY;
        return {
          offsetMs: Math.round(offset),
          utcDiffSec,
          latencySamples: [],
          source: "dom" as const,
        };
      }
      prev = cur || prev;
      await new Promise((r) => setTimeout(r, 5));
    }
    return null;
  });
}
