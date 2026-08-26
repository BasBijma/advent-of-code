// Shared types used by both backend and frontend.

/** Canonical Tribal Wars unit keys (as used by the game's interface API + DOM). */
export const UNIT_KEYS = [
  "spear",
  "sword",
  "axe",
  "archer",
  "spy",
  "light",
  "marcher",
  "heavy",
  "ram",
  "catapult",
  "knight",
  "snob",
] as const;

export type UnitKey = (typeof UNIT_KEYS)[number];

/** Human-friendly labels for units. */
export const UNIT_LABELS: Record<UnitKey, string> = {
  spear: "Spear",
  sword: "Sword",
  axe: "Axe",
  archer: "Archer",
  spy: "Scout",
  light: "Light Cav",
  marcher: "Mounted Archer",
  heavy: "Heavy Cav",
  ram: "Ram",
  catapult: "Catapult",
  knight: "Paladin",
  snob: "Noble",
};

export interface Village {
  /** Tribal Wars village id. */
  id: number;
  name: string;
  x: number;
  y: number;
  isOwn: boolean;
  updatedAt: number;
}

/** Home troop counts for a village, keyed by unit. Missing key === 0. */
export type Troops = Partial<Record<UnitKey, number>>;

export interface VillageWithTroops extends Village {
  troops: Troops;
}

export interface UnitConfig {
  unit: UnitKey;
  /** Base speed in minutes per field (from get_unit_info). */
  speedMinPerField: number;
  /** Whether this unit exists on the current world. */
  enabled: boolean;
}

export interface WorldConfig {
  world: string;
  /** World speed multiplier. */
  worldSpeed: number;
  /** Unit speed multiplier. */
  unitSpeed: number;
  fetchedAt: number;
}

export interface Target {
  x: number;
  y: number;
  villageId: number | null;
  updatedAt: number;
}

export type ConnectionStatus = "disconnected" | "connecting" | "connected";

/** Pooled server-latency telemetry from the game's own RTT samples. */
export interface ServerLatency {
  meanMs: number;
  medianMs: number;
  count: number;
  spreadMs: number;
}

/** A sent attack scraped from the rally-point command list (persisted log). */
export interface SentAttack {
  /** In-game command id. */
  commandId: number;
  sourceVillageId: number | null;
  sourceName: string | null;
  target: { x: number; y: number };
  targetName: string | null;
  /** Authoritative arrival, as a server-real epoch instant (ms precision). */
  arrivalAt: number;
  /** Units sent, correlated from the queued capture (empty if not captured). */
  units: UnitKey[];
  counts: Partial<Record<UnitKey, number>>;
  /** Auto-send accuracy data (null if sent manually): when we clicked, and the
   *  send-at we aimed for — both server epoch ms. */
  pressedAt: number | null;
  scheduledSendAt: number | null;
  /** The target arrival we aimed for (server epoch ms). */
  scheduledArrivalAt: number | null;
  /** Random jitter (ms) added to the press; subtract for true latency. */
  jitterMs: number | null;
  scrapedAt: number;
}

/** An attack selection scraped from the in-game rally-point confirm screen. */
export interface CapturedAttack {
  /** Stable id of the tab this attack is queued in. */
  tabId: string;
  sourceVillageId: number;
  villageName: string | null;
  target: { x: number; y: number };
  /** Unit types with quantity > 0 — fed into the planner selection. */
  units: UnitKey[];
  /** Exact quantities per unit (for display). */
  counts: Partial<Record<UnitKey, number>>;
  /** Capture time (real epoch ms); changes on each new capture. */
  at: number;
  /**
   * Set when the tab leaves the confirm screen (attack sent). The capture is
   * then hidden from the queued list but kept briefly so the sent-attack log
   * can copy its units. Absent/null while still queued.
   */
  departedAt?: number | null;
  /** When the auto-sender clicked (server epoch ms), if armed. */
  pressedAt?: number | null;
  /** The scheduled send-at it was aiming for (server epoch ms). */
  scheduledSendAt?: number | null;
  /** The scheduled (target) arrival it was aiming for (server epoch ms). */
  scheduledArrivalAt?: number | null;
  /** Random jitter (ms, 0–100) deliberately added to the press, so calibration
   *  can subtract it. */
  jitterMs?: number | null;
}

export interface AppState {
  connection: ConnectionStatus;
  world: string | null;
  /** True server epoch = local Date.now() + offsetMs (timezone-independent). */
  serverOffsetMs: number;
  /** Server timezone offset from UTC, in seconds (from server_utc_diff). */
  serverUtcDiffSec: number | null;
  /** How the offset was measured, for diagnostics. */
  serverTimeSource: "timing" | "dom" | null;
  /** Pooled RTT telemetry from the tabs' Timing.latency, or null. */
  serverLatency: ServerLatency | null;
  lastScrapeAt: number | null;
  worldConfig: WorldConfig | null;
  units: UnitConfig[];
  target: Target | null;
  villages: VillageWithTroops[];
  /**
   * Currently-queued attacks, one per tab sitting on a rally-point confirm
   * screen. Entries are removed when their tab navigates away or closes.
   */
  captures: CapturedAttack[];
  /**
   * Scheduled arrival per target (key `"x|y"` → **server-clock** epoch ms — the
   * instant the server clock reads the target time, offset-free, so it never
   * drifts). Shared across UI clients; defaulted from the first attack and
   * editable. Pruned when a target has no more queued attacks.
   */
  arrivalByTarget: Record<string, number>;
  /** Target keys ("x|y") whose groups are armed for auto-send. */
  armedTargets: string[];
  /** Persisted log of sent attacks, most recent arrival first. */
  sentAttacks: SentAttack[];
}

/** Per-village selection of which units to include in the attack group. */
export interface PlanSelection {
  villageId: number;
  units: UnitKey[];
}

export interface PlanRequest {
  /**
   * Desired landing time as a real epoch-ms instant (the actual moment troops
   * arrive). The frontend converts the user's chosen server wall-clock time
   * into this real instant using serverOffsetMs before sending.
   */
  landingAt: number;
  target: { x: number; y: number };
  selections: PlanSelection[];
}

export interface PlanRow {
  villageId: number;
  villageName: string;
  x: number;
  y: number;
  distance: number;
  units: UnitKey[];
  /** Slowest unit in the group (determines speed). */
  slowestUnit: UnitKey;
  travelSeconds: number;
  /** When to click send, as a real epoch-ms instant. */
  sendAt: number;
  landingAt: number;
  /** True when sendAt is already in the past (can't make the landing). */
  tooLate: boolean;
}

export interface PlanResponse {
  landingAt: number;
  rows: PlanRow[];
}

// ---- pure travel math (shared by backend planner + frontend live preview) ----

/** Euclidean distance in fields between two points. */
export function distance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return Math.hypot(ax - bx, ay - by);
}

/**
 * Travel time in seconds for a group covering `dist` fields, where the slowest
 * unit's base speed is `slowestSpeedMinPerField`.
 *
 * Tribal Wars travel time = distance × base unit speed (min/field), divided by
 * the world's `speed × unit_speed`. Calibrated against the nl115 rally point:
 * 001 Goor (474|494) → (467|489) = 8.602 fields, Light Cav (base 10), speed 2,
 * unit_speed 0.5 → 8.602 × 10 / (2 × 0.5) = 86.02 min = 1:26:01, matching the
 * game to the second. This is the single place to adjust if a future world's
 * rally point disagrees.
 */
export function travelSeconds(
  dist: number,
  slowestSpeedMinPerField: number,
  worldSpeed: number,
  unitSpeed: number,
): number {
  const minutes = (dist * slowestSpeedMinPerField) / (worldSpeed * unitSpeed);
  return Math.round(minutes * 60);
}

export const HALF_HOUR_MS = 30 * 60 * 1000;

/**
 * Round a server-clock instant (epoch ms in the server's own clock, i.e. the
 * domain of `Timing.getCurrentServerTime`) UP so its wall-clock lands on the
 * next `stepMs` boundary (e.g. the next :00/:30). Only the server timezone is
 * folded in — no local-clock offset — so the result is offset-free and won't
 * drift. Rounding up never moves the arrival earlier.
 */
export function ceilServerEpochToInterval(
  serverEpoch: number,
  utcDiffSec: number | null,
  stepMs: number,
): number {
  const tz = (utcDiffSec ?? 0) * 1000;
  return Math.ceil((serverEpoch + tz) / stepMs) * stepMs - tz;
}

/** SSE event payloads pushed to the frontend. */
export type ServerEvent =
  | { type: "state"; state: AppState }
  | { type: "connection"; connection: ConnectionStatus; world: string | null }
  | { type: "scrape"; lastScrapeAt: number }
  | { type: "config"; world: string };
