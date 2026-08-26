import type {
  PlanRequest,
  PlanResponse,
  PlanRow,
  UnitConfig,
  UnitKey,
  VillageWithTroops,
} from "tribal-planner-shared";
import { distance, travelSeconds } from "tribal-planner-shared";

/** Find the slowest unit (largest min/field) among the selected units. */
function slowestUnit(
  units: UnitKey[],
  speedByUnit: Map<UnitKey, number>,
): { unit: UnitKey; speed: number } | null {
  let best: { unit: UnitKey; speed: number } | null = null;
  for (const u of units) {
    const speed = speedByUnit.get(u);
    if (speed === undefined) continue;
    if (!best || speed > best.speed) best = { unit: u, speed };
  }
  return best;
}

export interface PlanContext {
  worldSpeed: number;
  unitSpeed: number;
  units: UnitConfig[];
  villages: VillageWithTroops[];
}

export function computePlan(req: PlanRequest, ctx: PlanContext): PlanResponse {
  const speedByUnit = new Map<UnitKey, number>(
    ctx.units.map((u) => [u.unit, u.speedMinPerField]),
  );
  const villageById = new Map(ctx.villages.map((v) => [v.id, v]));

  const rows: PlanRow[] = [];
  for (const sel of req.selections) {
    const village = villageById.get(sel.villageId);
    if (!village || sel.units.length === 0) continue;
    const slowest = slowestUnit(sel.units, speedByUnit);
    if (!slowest) continue;

    const dist = distance(village.x, village.y, req.target.x, req.target.y);
    const secs = travelSeconds(
      dist,
      slowest.speed,
      ctx.worldSpeed,
      ctx.unitSpeed,
    );
    const sendAt = req.landingAt - secs * 1000;
    rows.push({
      villageId: village.id,
      villageName: village.name,
      x: village.x,
      y: village.y,
      distance: dist,
      units: sel.units,
      slowestUnit: slowest.unit,
      travelSeconds: secs,
      sendAt,
      landingAt: req.landingAt,
      tooLate: sendAt < Date.now(),
    });
  }

  // Click order = ascending send time.
  rows.sort((a, b) => a.sendAt - b.sendAt);
  return { landingAt: req.landingAt, rows };
}
