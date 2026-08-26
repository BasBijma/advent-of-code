import type { AppState } from "tribal-planner-shared";
import { useNow, serverClock, serverDateTime } from "../time.js";

export function StatusBar({ state }: { state: AppState }) {
  const now = useNow();
  const dotColor =
    state.connection === "connected"
      ? "#3fb950"
      : state.connection === "connecting"
        ? "#d29922"
        : "#f85149";
  return (
    <div className="statusbar">
      <span>
        <span className="dot" style={{ background: dotColor }} /> {state.connection}
      </span>
      <span>world: {state.world ?? "—"}</span>
      <span>
        server time:{" "}
        <strong>{serverClock(now, state.serverOffsetMs, state.serverUtcDiffSec)}</strong>
        {state.serverTimeSource && (
          <span className="src"> ({state.serverTimeSource})</span>
        )}
      </span>
      <span>
        latency:{" "}
        {state.serverLatency
          ? `${state.serverLatency.medianMs}ms ±${state.serverLatency.spreadMs} (n=${state.serverLatency.count})`
          : "—"}
      </span>
      <span>
        config:{" "}
        {state.worldConfig
          ? `speed ${state.worldConfig.worldSpeed} · unit ${state.worldConfig.unitSpeed}`
          : "—"}
      </span>
      <span>
        last scrape:{" "}
        {state.lastScrapeAt
          ? serverDateTime(state.lastScrapeAt, state.serverOffsetMs, state.serverUtcDiffSec)
          : "never"}
      </span>
    </div>
  );
}
