import type { Page } from "playwright-core";
import type { UnitConfig, UnitKey, WorldConfig } from "tribal-planner-shared";
import { evaluateSafe } from "../browser/evaluate.js";
import { UNIT_KEYS } from "tribal-planner-shared";
import {
  getWorldConfig,
  saveWorldConfig,
  getUnitConfig,
} from "../db/store.js";

interface RawConfig {
  worldSpeed: number;
  unitSpeed: number;
  archer: boolean;
  knight: boolean;
  /** unit key -> base speed (minutes per field) */
  unitSpeeds: Record<string, number>;
}

/**
 * Runs inside the page so it reuses the logged-in session. Fetches the two
 * public interface endpoints and parses their XML with the browser DOMParser.
 */
async function fetchRawConfig(page: Page): Promise<RawConfig> {
  return evaluateSafe(page, async () => {
    const origin = location.origin;
    const parse = (xml: string) =>
      new DOMParser().parseFromString(xml, "text/xml");
    const num = (doc: Document, sel: string): number => {
      const el = doc.querySelector(sel);
      return el ? Number(el.textContent) : NaN;
    };

    const [cfgXml, unitXml] = await Promise.all([
      fetch(`${origin}/interface.php?func=get_config`).then((r) => r.text()),
      fetch(`${origin}/interface.php?func=get_unit_info`).then((r) => r.text()),
    ]);
    const cfg = parse(cfgXml);
    const units = parse(unitXml);

    const unitSpeeds: Record<string, number> = {};
    for (const node of Array.from(units.documentElement.children)) {
      const speedEl = node.querySelector("speed");
      if (speedEl) unitSpeeds[node.tagName] = Number(speedEl.textContent);
    }

    return {
      worldSpeed: num(cfg, "config > speed"),
      unitSpeed: num(cfg, "config > unit_speed"),
      archer: num(cfg, "config > game > archer") === 1,
      knight: num(cfg, "config > game > knight") === 1,
      unitSpeeds,
    } as RawConfig;
  });
}

function toUnitConfigs(raw: RawConfig): UnitConfig[] {
  const out: UnitConfig[] = [];
  for (const unit of UNIT_KEYS) {
    const speed = raw.unitSpeeds[unit];
    if (speed === undefined || Number.isNaN(speed)) continue;
    let enabled = true;
    if (unit === "archer" || unit === "marcher") enabled = raw.archer;
    if (unit === "knight") enabled = raw.knight;
    out.push({ unit: unit as UnitKey, speedMinPerField: speed, enabled });
  }
  return out;
}

/**
 * Ensure world config is loaded. World settings (speeds, available units) never
 * change for a given world, so this fetches exactly once per world and reuses
 * the stored copy forever after.
 */
export async function ensureWorldConfig(
  page: Page,
  world: string,
): Promise<{ config: WorldConfig; units: UnitConfig[] } | null> {
  const existing = getWorldConfig(world);
  if (existing) {
    return { config: existing, units: getUnitConfig(world) };
  }

  const raw = await fetchRawConfig(page);
  if (Number.isNaN(raw.worldSpeed) || Number.isNaN(raw.unitSpeed)) {
    console.error("[config] failed to parse world config for", world);
    return existing ? { config: existing, units: getUnitConfig(world) } : null;
  }

  const config: WorldConfig = {
    world,
    worldSpeed: raw.worldSpeed,
    unitSpeed: raw.unitSpeed,
    fetchedAt: Date.now(),
  };
  const units = toUnitConfigs(raw);
  saveWorldConfig(config, units);
  console.log(
    `[config] ${world}: speed=${config.worldSpeed} unit_speed=${config.unitSpeed} units=${units.length}`,
  );
  return { config, units };
}
