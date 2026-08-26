import type { Page } from "playwright-core";
import type { Troops, UnitKey } from "tribal-planner-shared";
import { evaluateSafe } from "../browser/evaluate.js";
import { UNIT_KEYS } from "tribal-planner-shared";

export interface ScrapedVillage {
  id: number;
  name: string;
  x: number;
  y: number;
  isOwn: boolean;
  troops: Troops;
}

export interface ScrapeResult {
  villages: ScrapedVillage[];
  /** Diagnostic note when parsing found nothing — surfaced in logs. */
  note?: string;
}

/**
 * True only for the overview modes that actually carry home-troop counts:
 * "combined" and "units" (Troepen). Other modes (prod, trader, commands,
 * incomings, buildings, …) have different tables and must NOT be scraped —
 * doing so would overwrite real troop counts with garbage.
 */
export function isOverviewUrl(url: string): boolean {
  if (!/screen=overview_villages/.test(url)) return false;
  const mode = url.match(/[?&]mode=([a-z]+)/)?.[1];
  return mode === "combined" || mode === "units";
}

/**
 * Scrape every own village (id, name, coords, home troop counts) from the
 * villages overview. Works against the "units" and "combined" modes by
 * locating a table whose header has per-unit images and aligning columns.
 */
export async function scrapeOverview(page: Page): Promise<ScrapeResult> {
  const unitKeys = UNIT_KEYS as readonly string[];
  return evaluateSafe(page, (unitKeys: readonly string[]) => {
    const toInt = (s: string | null | undefined): number => {
      const n = parseInt((s ?? "").replace(/[^\d-]/g, ""), 10);
      return Number.isNaN(n) ? 0 : n;
    };

    // Candidate tables, most specific first.
    const tables = [
      document.querySelector("#units_table"),
      document.querySelector("#combined_table"),
      ...Array.from(document.querySelectorAll("table.vis, table")),
    ].filter((t): t is HTMLTableElement => !!t);

    for (const table of tables) {
      const rows = Array.from(table.querySelectorAll("tr"));
      if (rows.length < 2) continue;

      // Find the header row: the one with the MOST unit-image columns. Requiring
      // several (≥3) means a stray unit icon in a data cell (e.g. a village
      // recruiting axes on the production tab) can't be mistaken for a column.
      const unitByCol = new Map<number, string>();
      for (const row of rows) {
        const rowCols = new Map<number, string>();
        Array.from(row.children).forEach((cell, idx) => {
          const src = cell.querySelector("img")?.getAttribute("src") ?? "";
          // unit graphics live at .../graphic/unit/unit_<name>.<webp|png|…>
          const m = src.match(/\/unit_([a-z]+)\./);
          if (m && unitKeys.includes(m[1])) rowCols.set(idx, m[1]);
        });
        if (rowCols.size > unitByCol.size) {
          unitByCol.clear();
          for (const [k, v] of rowCols) unitByCol.set(k, v);
        }
      }
      if (unitByCol.size < 3) continue; // not a real troop table

      const villages: any[] = [];
      for (const row of rows) {
        const cells = Array.from(row.children);
        // A data row has a link to a specific village.
        const link = row.querySelector<HTMLAnchorElement>(
          'a[href*="village="]',
        );
        if (!link) continue;
        const idMatch = link.href.match(/village=(\d+)/);
        if (!idMatch) continue;
        const rowText = (row as HTMLElement).innerText || row.textContent || "";
        const coord = rowText.match(/(\d{1,3})\|(\d{1,3})/);
        if (!coord) continue;

        const id = Number(idMatch[1]);
        const rawName = (link.textContent || "").replace(/\s+/g, " ").trim();
        // Strip the trailing " (x|y) Kxx" coords/continent from the label.
        const name = rawName.replace(/\s*\(\d{1,3}\|\d{1,3}\).*$/, "").trim() || rawName;
        const troops: Record<string, number> = {};
        for (const [col, unit] of unitByCol) {
          troops[unit] = toInt(cells[col]?.textContent);
        }
        villages.push({
          id,
          name,
          x: Number(coord[1]),
          y: Number(coord[2]),
          isOwn: true,
          troops,
        });
      }

      if (villages.length > 0) return { villages };
    }
    return { villages: [], note: "no overview table with unit columns found" };
  }, unitKeys);
}
