import type { AppState } from "tribal-planner-shared";
import type { BrowserManager } from "./browser/manager.js";
import {
  getCurrentWorld,
  getLastScrapeAt,
  getServerOffsetMs,
  getServerTimeSource,
  getServerUtcDiffSec,
  getSentAttacks,
  getTarget,
  getUnitConfig,
  getVillagesWithTroops,
  getWorldConfig,
} from "./db/store.js";
import {
  getArmedTargets,
  getArrivals,
  getCaptures,
  getServerLatency,
} from "./memory.js";

/** Assemble the full AppState snapshot from the store + live browser status. */
export function buildAppState(manager: BrowserManager): AppState {
  const world = manager.getWorld() ?? getCurrentWorld();
  const worldConfig = world ? getWorldConfig(world) : null;
  const units = world ? getUnitConfig(world) : [];
  return {
    connection: manager.getStatus(),
    world,
    serverOffsetMs: getServerOffsetMs(),
    serverUtcDiffSec: getServerUtcDiffSec(),
    serverTimeSource: getServerTimeSource(),
    serverLatency: getServerLatency(),
    lastScrapeAt: getLastScrapeAt(),
    worldConfig,
    units,
    target: getTarget(),
    villages: getVillagesWithTroops(),
    captures: getCaptures(),
    arrivalByTarget: getArrivals(),
    armedTargets: getArmedTargets(),
    sentAttacks: getSentAttacks(),
  };
}
