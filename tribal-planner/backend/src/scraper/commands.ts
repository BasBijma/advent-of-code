import type { Page } from "playwright-core";
import { evaluateSafe } from "../browser/evaluate.js";

export interface ScrapedCommand {
  commandId: number;
  /** "attack", "support", … (data-command-type). */
  type: string;
  sourceVillageId: number | null;
  targetX: number;
  targetY: number;
  targetName: string | null;
  /** Arrival as a server-real epoch instant (ms): data-endtime(s)*1000 + ms. */
  arrivalServerEpochMs: number;
}

/** The rally point (screen=place), but not its attack-confirm sub-page. */
export function isCommandListUrl(url: string): boolean {
  return /screen=place/.test(url) && !/try=confirm/.test(url);
}

/**
 * Scrape outgoing command rows from the rally point. Each `tr.command-row` has
 * the command id, type, source village, target, and the arrival time: the
 * countdown's `data-endtime` (server-real epoch, seconds) plus the millisecond
 * fraction shown in the arrival cell.
 */
export async function scrapeCommands(page: Page): Promise<ScrapedCommand[]> {
  return evaluateSafe(page, () => {
    const out: ScrapedCommand[] = [];
    for (const row of Array.from(document.querySelectorAll("tr.command-row"))) {
      const link = row.querySelector<HTMLAnchorElement>(
        'a[href*="info_command"]',
      );
      const idAttr =
        row.querySelector("[data-command-id]")?.getAttribute("data-command-id") ??
        link?.href.match(/id=(\d+)/)?.[1];
      const commandId = Number(idAttr);
      const endtime = row.querySelector("[data-endtime]")?.getAttribute("data-endtime");
      if (!commandId || !endtime) continue;

      const type =
        row.querySelector("[data-command-type]")?.getAttribute("data-command-type") ??
        "";
      const sourceAttr =
        row.querySelector(".command-cancel")?.getAttribute("data-home") ??
        link?.href.match(/village=(\d+)/)?.[1] ??
        null;

      const label =
        row.querySelector(".quickedit-label")?.textContent?.replace(/\s+/g, " ").trim() ??
        "";
      const coord = label.match(/(\d{1,3})\|(\d{1,3})/);
      if (!coord) continue;
      const nameMatch = label.match(/(?:op|on)\s+(.*?)\s*\(\d{1,3}\|\d{1,3}\)/i);

      // ms fraction from the arrival cell ("…16:05:18:171").
      const rowText = (row as HTMLElement).innerText || "";
      const ms = rowText.match(/\d{1,2}:\d{2}:\d{2}:(\d{1,3})/)?.[1] ?? "0";

      out.push({
        commandId,
        type,
        sourceVillageId: sourceAttr ? Number(sourceAttr) : null,
        targetX: Number(coord[1]),
        targetY: Number(coord[2]),
        targetName: nameMatch ? nameMatch[1] : null,
        arrivalServerEpochMs: Number(endtime) * 1000 + Number(ms),
      });
    }
    return out;
  });
}
