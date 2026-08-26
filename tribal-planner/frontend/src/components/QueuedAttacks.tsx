import { useState } from "react";
import {
  ceilServerEpochToInterval,
  HALF_HOUR_MS,
  UNIT_LABELS,
} from "tribal-planner-shared";
import type { TargetGroup } from "../App.js";
import { setArmed } from "../api.js";
import {
  fmtDuration,
  partsToServerEpoch,
  serverClockMs,
  serverEpochParts,
  useNow,
} from "../time.js";

interface Props {
  groups: TargetGroup[];
  arrivalByTarget: Record<string, number>;
  armedTargets: string[];
  onArrivalChange: (target: { x: number; y: number }, epoch: number) => void;
  serverOffsetMs: number;
  serverUtcDiffSec: number | null;
}

export function QueuedAttacks({
  groups,
  arrivalByTarget,
  armedTargets,
  onArrivalChange,
  serverOffsetMs,
  serverUtcDiffSec,
}: Props) {
  const now = useNow();
  const serverNow = now + serverOffsetMs; // current time in the server clock
  const [armErrors, setArmErrors] = useState<Record<string, string>>({});

  async function toggleArm(target: { x: number; y: number }, key: string, armed: boolean) {
    try {
      await setArmed(target.x, target.y, armed);
      setArmErrors((p) => {
        const { [key]: _, ...rest } = p;
        return rest;
      });
    } catch (e) {
      setArmErrors((p) => ({ ...p, [key]: (e as Error).message }));
    }
  }

  if (groups.length === 0) {
    return (
      <p className="hint">
        No queued attacks. Queue one in-game (rally point → confirm) and it
        appears here. Open more tabs to queue multiple.
      </p>
    );
  }

  return (
    <div className="queued">
      <h2>Queued attacks</h2>
      {groups.map((g) => {
        const arrival = arrivalByTarget[g.key]; // server-clock epoch
        const parts =
          arrival != null
            ? serverEpochParts(arrival, serverUtcDiffSec)
            : { date: "", time: "" };
        // Soonest arrival everything in this group can still make: now + slowest travel.
        const travels = g.attacks
          .map((a) => a.travelSeconds)
          .filter((t): t is number => t != null);
        const setSoonest = () => {
          if (travels.length === 0) return;
          const soonestServer = serverNow + Math.max(...travels) * 1000;
          onArrivalChange(
            g.target,
            ceilServerEpochToInterval(soonestServer, serverUtcDiffSec, HALF_HOUR_MS),
          );
        };
        const armed = armedTargets.includes(g.key);
        // Can't arm if any attack has no send-at or is already past it (server clock).
        const anyLate = g.attacks.some((a) => {
          const sendAt =
            arrival != null && a.travelSeconds != null
              ? arrival - a.travelSeconds * 1000
              : null;
          return sendAt == null || sendAt < serverNow;
        });
        return (
          <div key={g.key} className="target-group">
            <div className="target-head">
              <span className="target-coords">{g.target.x}|{g.target.y}</span>
              <span className="target-count">
                {g.attacks.length} attack{g.attacks.length > 1 ? "s" : ""}
              </span>
              <label>Arrival (server)</label>
              <input
                type="date"
                value={parts.date}
                onChange={(e) => {
                  const v = partsToServerEpoch(e.target.value, parts.time, serverUtcDiffSec);
                  if (v != null) onArrivalChange(g.target, v);
                }}
              />
              <input
                type="time"
                step={1}
                value={parts.time}
                onChange={(e) => {
                  const v = partsToServerEpoch(parts.date, e.target.value, serverUtcDiffSec);
                  if (v != null) onArrivalChange(g.target, v);
                }}
              />
              <button
                type="button"
                className="ghost soonest-btn"
                onClick={setSoonest}
                disabled={travels.length === 0}
                title="Set the soonest arrival all attacks can still make"
              >
                <span aria-hidden="true">⏱️</span> Soonest
              </button>
              <button
                type="button"
                className={armed ? "armed-btn" : ""}
                onClick={() => toggleArm(g.target, g.key, !armed)}
                disabled={!armed && anyLate}
                title={
                  armed
                    ? "Auto-send is armed — click to disarm"
                    : anyLate
                      ? "Can't arm: an attack is already past its send-at"
                      : "Arm auto-send: clicks each send button at its send-at"
                }
              >
                {armed ? "● Armed — Disarm" : "Arm"}
              </button>
            </div>
            {armErrors[g.key] && <div className="error">{armErrors[g.key]}</div>}
            <table className="plan">
              <thead>
                <tr>
                  <th>Village</th>
                  <th>Units</th>
                  <th className="num">Travel</th>
                  <th>Send at</th>
                  <th className="num">In</th>
                </tr>
              </thead>
              <tbody>
                {g.attacks.map((a) => {
                  const t = a.travelSeconds;
                  const sendAt =
                    arrival != null && t != null ? arrival - t * 1000 : null;
                  const tooLate = sendAt != null && sendAt < serverNow;
                  return (
                    <tr
                      key={a.capture.tabId}
                      className={tooLate ? "too-late" : ""}
                    >
                      <td>
                        {a.capture.villageName ?? `#${a.capture.sourceVillageId}`}
                      </td>
                      <td>
                        {a.capture.units
                          .map((u) => `${a.capture.counts[u] ?? 0} ${UNIT_LABELS[u]}`)
                          .join(", ")}
                      </td>
                      <td className="num">{t != null ? fmtDuration(t) : "?"}</td>
                      <td>
                        {sendAt != null
                          ? serverClockMs(sendAt, serverUtcDiffSec)
                          : "—"}
                      </td>
                      <td className="num">
                        {sendAt == null
                          ? "—"
                          : tooLate
                            ? "too late"
                            : fmtDuration((sendAt - serverNow) / 1000)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
