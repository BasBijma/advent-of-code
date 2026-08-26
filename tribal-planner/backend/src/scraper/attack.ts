import type { Page } from "playwright-core";
import type { UnitKey } from "tribal-planner-shared";
import { UNIT_KEYS } from "tribal-planner-shared";
import { evaluateSafe } from "../browser/evaluate.js";

export interface ScrapedAttack {
  sourceVillageId: number;
  target: { x: number; y: number };
  /** Quantities per unit, only for units with count > 0. */
  counts: Partial<Record<UnitKey, number>>;
}

/** The rally-point attack confirmation screen (screen=place&try=confirm). */
export function isAttackConfirmUrl(url: string): boolean {
  return /screen=place/.test(url) && /try=confirm/.test(url);
}

/**
 * Scrape the finalized attack from the confirm screen's hidden form inputs:
 * `x`/`y` (target), `source_village`, and one input per unit key holding its
 * quantity. No DOM parsing — these values are exactly what the game will send.
 */
export async function scrapeAttackConfirm(
  page: Page,
): Promise<ScrapedAttack | null> {
  const unitKeys = UNIT_KEYS as readonly string[];
  return evaluateSafe(
    page,
    (unitKeys: readonly string[]) => {
      const val = (name: string) =>
        document.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value ??
        null;

      const x = Number(val("x"));
      const y = Number(val("y"));
      const src = Number(val("source_village") ?? val("village"));
      if (!isFinite(x) || !isFinite(y) || !isFinite(src)) return null;

      const counts: Record<string, number> = {};
      for (const u of unitKeys) {
        const v = val(u);
        if (v == null) continue;
        const n = parseInt(v, 10);
        if (!Number.isNaN(n) && n > 0) counts[u] = n;
      }
      return { sourceVillageId: src, target: { x, y }, counts };
    },
    unitKeys,
  );
}
