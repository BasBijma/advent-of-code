import type { CapturedAttack } from "tribal-planner-shared";
import { distance, travelSeconds } from "tribal-planner-shared";
import {
  getCurrentWorld,
  getUnitConfig,
  getVillagesWithTroops,
  getWorldConfig,
} from "./db/store.js";
import { getArrival, targetKey } from "./memory.js";

/** Travel time (s) for a captured attack's slowest unit, or null if unknown. */
export function captureTravelSeconds(c: CapturedAttack): number | null {
  const world = getCurrentWorld();
  const cfg = world ? getWorldConfig(world) : null;
  const village = getVillagesWithTroops().find((v) => v.id === c.sourceVillageId);
  if (!world || !cfg || !village) return null;
  const speedByUnit = new Map(
    getUnitConfig(world).map((u) => [u.unit, u.speedMinPerField]),
  );
  const speeds = c.units.map((u) => speedByUnit.get(u) ?? 0).filter((s) => s > 0);
  if (speeds.length === 0) return null;
  return travelSeconds(
    distance(village.x, village.y, c.target.x, c.target.y),
    Math.max(...speeds),
    cfg.worldSpeed,
    cfg.unitSpeed,
  );
}

/**
 * The send-at instant (server-clock epoch ms) for a capture = its target's
 * scheduled arrival (server-clock) minus travel. Null if either is unknown.
 */
export function captureSendAt(c: CapturedAttack): number | null {
  const travel = captureTravelSeconds(c);
  if (travel == null) return null;
  const arrival = getArrival(targetKey(c.target));
  if (arrival == null) return null;
  return arrival - travel * 1000;
}
