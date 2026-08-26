import type { SentAttack } from "tribal-planner-shared";
import { UNIT_LABELS } from "tribal-planner-shared";
import { fmtDuration, serverClockMs, useNow } from "../time.js";

interface Props {
  sentAttacks: SentAttack[];
  serverOffsetMs: number;
  serverUtcDiffSec: number | null;
}

export function SentAttacks({
  sentAttacks,
  serverOffsetMs,
  serverUtcDiffSec,
}: Props) {
  const now = useNow();
  if (sentAttacks.length === 0) return null;

  // serverNow in the same (server-real) epoch as each arrivalAt.
  const serverNow = now + serverOffsetMs;

  return (
    <div className="sent">
      <h2>Sent attacks</h2>
      <table className="plan">
        <thead>
          <tr>
            <th>From</th>
            <th>Target</th>
            <th>Units</th>
            <th>Arrival (server)</th>
            <th className="num">In</th>
            <th className="num" title="Random jitter we deliberately added to the press">Jitter</th>
            <th className="num" title="actual arrival − (scheduled arrival + jitter): the latency to calibrate away">Arrival Δ</th>
          </tr>
        </thead>
        <tbody>
          {sentAttacks.map((s) => {
            const remaining = (s.arrivalAt - serverNow) / 1000;
            const landed = remaining <= 0;
            // How far the actual landing missed where we expected it (scheduled
            // arrival + our deliberate jitter) — the latency to calibrate away.
            const arrivalDelta =
              s.scheduledArrivalAt != null && s.jitterMs != null
                ? s.arrivalAt - (s.scheduledArrivalAt + s.jitterMs)
                : null;
            return (
              <tr key={s.commandId} className={landed ? "landed" : ""}>
                <td>{s.sourceName ?? `#${s.sourceVillageId ?? "?"}`}</td>
                <td>
                  {s.targetName ? `${s.targetName} ` : ""}
                  ({s.target.x}|{s.target.y})
                </td>
                <td>
                  {s.units.length > 0
                    ? s.units.map((u) => `${s.counts[u] ?? 0} ${UNIT_LABELS[u]}`).join(", ")
                    : "—"}
                </td>
                <td className="ms">
                  {serverClockMs(s.arrivalAt, serverUtcDiffSec)}
                </td>
                <td className="num">
                  {landed ? "landed" : fmtDuration(remaining)}
                </td>
                <td className="num">
                  {s.jitterMs != null ? `${s.jitterMs} ms` : "—"}
                </td>
                <td className="num">
                  {arrivalDelta != null
                    ? `${arrivalDelta >= 0 ? "+" : ""}${arrivalDelta} ms`
                    : "—"}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
