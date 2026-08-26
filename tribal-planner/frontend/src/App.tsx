import { useMemo } from "react";
import type { CapturedAttack } from "tribal-planner-shared";
import { distance, travelSeconds } from "tribal-planner-shared";
import { setArrival, useAppState } from "./api.js";
import { StatusBar } from "./components/StatusBar.js";
import { QueuedAttacks } from "./components/QueuedAttacks.js";
import { SentAttacks } from "./components/SentAttacks.js";
import { VillageList } from "./components/VillageList.js";

export interface PlannedAttack {
  capture: CapturedAttack;
  /** Travel time for this attack's slowest unit, or null if unknown. */
  travelSeconds: number | null;
}

export interface TargetGroup {
  key: string;
  target: { x: number; y: number };
  /** Attacks to this target, oldest (first queued) first. */
  attacks: PlannedAttack[];
}

export function App() {
  const state = useAppState();

  const villagesById = useMemo(
    () => new Map((state?.villages ?? []).map((v) => [v.id, v])),
    [state?.villages],
  );
  const speedByUnit = useMemo(
    () => new Map((state?.units ?? []).map((u) => [u.unit, u.speedMinPerField])),
    [state?.units],
  );
  const worldConfig = state?.worldConfig ?? null;

  // Group queued attacks by target and compute each one's travel time.
  const groups = useMemo<TargetGroup[]>(() => {
    const travelFor = (c: CapturedAttack): number | null => {
      const v = villagesById.get(c.sourceVillageId);
      if (!v || !worldConfig) return null;
      const speeds = c.units
        .map((u) => speedByUnit.get(u) ?? 0)
        .filter((s) => s > 0);
      if (speeds.length === 0) return null;
      return travelSeconds(
        distance(v.x, v.y, c.target.x, c.target.y),
        Math.max(...speeds),
        worldConfig.worldSpeed,
        worldConfig.unitSpeed,
      );
    };

    const byKey = new Map<string, TargetGroup>();
    for (const c of state?.captures ?? []) {
      const key = `${c.target.x}|${c.target.y}`;
      let g = byKey.get(key);
      if (!g) byKey.set(key, (g = { key, target: c.target, attacks: [] }));
      g.attacks.push({ capture: c, travelSeconds: travelFor(c) });
    }
    for (const g of byKey.values())
      g.attacks.sort((a, b) => a.capture.at - b.capture.at);
    return [...byKey.values()];
  }, [state?.captures, villagesById, speedByUnit, worldConfig]);

  if (!state) return <div className="loading">Connecting…</div>;

  return (
    <div className="app">
      <h1>Tribal Planner</h1>
      <StatusBar state={state} />
      <QueuedAttacks
        groups={groups}
        arrivalByTarget={state.arrivalByTarget}
        armedTargets={state.armedTargets}
        onArrivalChange={(target, epoch) =>
          void setArrival(target.x, target.y, epoch)
        }
        serverOffsetMs={state.serverOffsetMs}
        serverUtcDiffSec={state.serverUtcDiffSec}
      />
      <SentAttacks
        sentAttacks={state.sentAttacks}
        serverOffsetMs={state.serverOffsetMs}
        serverUtcDiffSec={state.serverUtcDiffSec}
      />
      <VillageList
        villages={state.villages.filter((v) => v.isOwn)}
        units={state.units.filter((u) => u.enabled)}
      />
    </div>
  );
}
