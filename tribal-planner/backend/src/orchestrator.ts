import { performance } from "node:perf_hooks";
import type { BrowserManager, NavigationInfo } from "./browser/manager.js";
import { ensureWorldConfig } from "./config/fetch.js";
import { isOverviewUrl, scrapeOverview } from "./scraper/overview.js";
import { isAttackConfirmUrl, scrapeAttackConfirm } from "./scraper/attack.js";
import { isCommandListUrl, scrapeCommands } from "./scraper/commands.js";
import { readServerSync } from "./scraper/serverTime.js";
import type { CapturedAttack, ServerLatency, UnitKey } from "tribal-planner-shared";
import { ceilServerEpochToInterval, HALF_HOUR_MS } from "tribal-planner-shared";
import { TW_HOST_RE, WORLD_RE } from "./config.js";
import {
  getServerOffsetMs,
  getServerUtcDiffSec,
  getVillagesWithTroops,
  setCurrentWorld,
  setLastScrapeAt,
  setServerOffsetMs,
  setServerTimeSource,
  setServerUtcDiffSec,
  setTarget,
  upsertSentAttacks,
  upsertVillages,
} from "./db/store.js";
import {
  consumeCapture,
  getCandidateCaptures,
  getArrival,
  hasActiveCapturesForTarget,
  markDeparted,
  pruneDeparted,
  removeArrival,
  removeCapture,
  setArrival,
  setCapture,
  setServerLatency,
  targetKey,
} from "./memory.js";
import { captureTravelSeconds } from "./attackTiming.js";
import { clearFired, reschedule } from "./sender.js";
import { bus } from "./events.js";
import { buildAppState } from "./state.js";

/** Max gap between a command's actual arrival and a capture's expected arrival
 *  to consider them the same attack (covers send→nav-detection delay). */
const CORRELATE_TOLERANCE_MS = 10_000;

/**
 * Match a sent command to a departed capture by travel time: the capture whose
 * expected arrival (departedAt + serverOffset + travel) is closest to the
 * command's actual ms arrival wins, if within tolerance. Consumes and returns
 * it so its units + press data can be copied to the sent-attack log.
 */
function correlateCapture(
  command: {
    sourceVillageId: number | null;
    targetX: number;
    targetY: number;
    arrivalServerEpochMs: number;
  },
  offsetMs: number,
): CapturedAttack | null {
  const candidates = getCandidateCaptures(command.sourceVillageId, {
    x: command.targetX,
    y: command.targetY,
  });
  let best: { tabId: string; capture: CapturedAttack } | null = null;
  let bestDiff = Infinity;
  for (const cand of candidates) {
    const travel = captureTravelSeconds(cand.capture);
    if (travel == null) continue;
    const departed = cand.capture.departedAt ?? cand.capture.at;
    const expected = departed + offsetMs + travel * 1000;
    const diff = Math.abs(command.arrivalServerEpochMs - expected);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = cand;
    }
  }
  if (best && bestDiff <= CORRELATE_TOLERANCE_MS) {
    consumeCapture(best.tabId);
    return best.capture;
  }
  return null;
}

/** After a capture leaves the queued list, prune its target's arrival if no
 *  other active attack remains for that target. */
function pruneArrivalIfEmpty(target: { x: number; y: number }): void {
  const key = targetKey(target);
  if (!hasActiveCapturesForTarget(key)) removeArrival(key);
}

/** Routine full re-sync cadence (a backstop; navigation + step-detect drive it). */
const SYNC_HEARTBEAT_MS = 60_000;
/** How often to check for a local-clock step. */
const STEP_CHECK_MS = 10_000;
/** Wall-vs-monotonic divergence that counts as a clock step → force re-sync. */
const STEP_THRESHOLD_MS = 30;

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : Math.round((s[n / 2 - 1] + s[n / 2]) / 2);
}

function latencyStats(samples: number[]): ServerLatency | null {
  if (samples.length === 0) return null;
  const s = [...samples].sort((a, b) => a - b);
  return {
    meanMs: Math.round(samples.reduce((a, b) => a + b, 0) / samples.length),
    medianMs: median(s),
    count: samples.length,
    spreadMs: s[s.length - 1] - s[0],
  };
}

function isWorldPage(url: string): boolean {
  try {
    const host = new URL(url).host;
    return TW_HOST_RE.test(host) && WORLD_RE.test(host.split(".")[0]);
  } catch {
    return false;
  }
}

/** Monotonic baseline for clock-step detection, reset on every sync. */
let monoBaseline = { wall: Date.now(), mono: performance.now() };
let lastSyncAt = 0;

/**
 * Sync the server-clock offset by reading EVERY game tab and taking the median
 * offset (cancels each tab's independent connectEnd-anchor error) plus pooling
 * their Timing.latency samples. Returns true if anything was stored.
 */
async function syncAllTabs(manager: BrowserManager): Promise<boolean> {
  let pages = manager.getPages().filter((p) => isWorldPage(p.url()));
  if (pages.length === 0) {
    const active = manager.getActivePage();
    if (active) pages = [active];
  }
  const syncs = [];
  for (const page of pages) {
    const s = await readServerSync(page).catch(() => null);
    if (s) syncs.push(s);
  }
  if (syncs.length === 0) return false;

  setServerOffsetMs(median(syncs.map((s) => s.offsetMs)));
  setServerUtcDiffSec(syncs.find((s) => s.utcDiffSec != null)?.utcDiffSec ?? null);
  setServerTimeSource(syncs.some((s) => s.source === "timing") ? "timing" : "dom");
  setServerLatency(latencyStats(syncs.flatMap((s) => s.latencySamples)));

  monoBaseline = { wall: Date.now(), mono: performance.now() };
  lastSyncAt = Date.now();
  // Re-time any armed auto-sends against the fresh offset.
  reschedule();
  return true;
}

/** True if the wall clock has jumped relative to the monotonic clock. */
function clockStepped(): boolean {
  const expectedWall = monoBaseline.wall + (performance.now() - monoBaseline.mono);
  return Math.abs(Date.now() - expectedWall) > STEP_THRESHOLD_MS;
}

/**
 * Wire browser navigation events to: server-time sync, world-config fetch, and
 * overview scraping. Pushes a fresh state snapshot over SSE after each change.
 */
export function registerOrchestrator(manager: BrowserManager): void {
  manager.onStatusChange(() => {
    bus.emitEvent({ type: "state", state: buildAppState(manager) });
  });

  // Re-sync on a heartbeat, and immediately whenever the local clock steps
  // (NTP correction / resume-from-sleep) — that's the real reason to re-read.
  setInterval(() => {
    pruneDeparted();
    if (clockStepped() || Date.now() - lastSyncAt >= SYNC_HEARTBEAT_MS) {
      if (clockStepped()) console.log("[time] local clock step detected — re-syncing");
      void syncAllTabs(manager).then((changed) => {
        if (changed) bus.emitEvent({ type: "state", state: buildAppState(manager) });
      });
    }
  }, STEP_CHECK_MS).unref();

  manager.onNavigation(async (info: NavigationInfo) => {
    setCurrentWorld(info.world);

    // 1. Server time — re-anchors on every page load (reads all tabs).
    await syncAllTabs(manager);

    // 2. World config (speeds) — fetch once per world.
    await ensureWorldConfig(info.page, info.world).catch((e) =>
      console.error("[config]", (e as Error).message),
    );

    // 3. Villages + troops — only on the overview screen.
    if (isOverviewUrl(info.url)) {
      const result = await scrapeOverview(info.page);
      if (result.villages.length > 0) {
        const now = Date.now();
        upsertVillages(result.villages, now);
        setLastScrapeAt(now);
        console.log(`[scrape] ${result.villages.length} villages from ${info.world}`);
        bus.emitEvent({ type: "scrape", lastScrapeAt: now });
      } else if (result.note) {
        console.warn("[scrape]", result.note);
      }
    }

    // 4. Sent attacks — scrape the rally point's outgoing command list and log
    //    them (persisted). Arrival is the authoritative server-real epoch.
    if (isCommandListUrl(info.url)) {
      const cmds = (await scrapeCommands(info.page).catch(() => [])).filter(
        (c) => c.type === "attack",
      );
      if (cmds.length > 0) {
        const now = Date.now();
        const offset = getServerOffsetMs();
        const villages = getVillagesWithTroops();
        upsertSentAttacks(
          cmds.map((c) => {
            // Units/press data aren't in the command list — correlate by travel
            // time to a recently-departed queued capture (null if none matches).
            const cap = correlateCapture(c, offset);
            return {
              commandId: c.commandId,
              sourceVillageId: c.sourceVillageId,
              sourceName:
                villages.find((v) => v.id === c.sourceVillageId)?.name ?? null,
              targetX: c.targetX,
              targetY: c.targetY,
              targetName: c.targetName,
              arrivalAt: c.arrivalServerEpochMs,
              units: cap ? JSON.stringify(cap.counts) : null,
              pressedAt: cap?.pressedAt ?? null,
              scheduledSendAt: cap?.scheduledSendAt ?? null,
              scheduledArrivalAt: cap?.scheduledArrivalAt ?? null,
              jitterMs: cap?.jitterMs ?? null,
              scrapedAt: now,
            };
          }),
        );
        console.log(`[sent] logged ${cmds.length} attack command(s)`);
      }
    }

    bus.emitEvent({ type: "state", state: buildAppState(manager) });
  });

  // Queued attacks — tracked per tab, independent of the world-gated handler
  // above so we also catch a tab navigating away to a non-game page.
  manager.onTabNavigation(async ({ page, url, tabId }) => {
    if (isAttackConfirmUrl(url)) {
      const atk = await scrapeAttackConfirm(page).catch(() => null);
      if (!atk) return;
      const units = Object.keys(atk.counts) as UnitKey[];
      setTarget({ x: atk.target.x, y: atk.target.y, villageId: null });
      const village = getVillagesWithTroops().find(
        (v) => v.id === atk.sourceVillageId,
      );
      const capture: CapturedAttack = {
        tabId,
        sourceVillageId: atk.sourceVillageId,
        villageName: village?.name ?? null,
        target: atk.target,
        units,
        counts: atk.counts,
        at: Date.now(),
      };
      setCapture(tabId, capture);

      // First attack to a target sets the default arrival (as if sent now),
      // stored as an offset-free server-clock instant rounded up to the next :30.
      const key = targetKey(atk.target);
      if (getArrival(key) === undefined) {
        const travel = captureTravelSeconds(capture);
        if (travel != null) {
          const soonestServer = Date.now() + getServerOffsetMs() + travel * 1000;
          setArrival(
            key,
            ceilServerEpochToInterval(soonestServer, getServerUtcDiffSec(), HALF_HOUR_MS),
          );
        }
      }

      console.log(
        `[attack] ${tabId}: queued ${units.join(",") || "(none)"} from ${atk.sourceVillageId} → ${atk.target.x}|${atk.target.y}`,
      );
      reschedule();
      bus.emitEvent({ type: "state", state: buildAppState(manager) });
    } else {
      // Left the confirm screen (attack sent): keep the capture briefly for
      // unit correlation, but drop it from the queued list now.
      const departed = markDeparted(tabId);
      if (departed) {
        clearFired(tabId);
        pruneArrivalIfEmpty(departed.target);
        reschedule();
        console.log(`[attack] ${tabId}: sent — departed (units kept ${120}s)`);
        bus.emitEvent({ type: "state", state: buildAppState(manager) });
      }
    }
  });

  manager.onTabClose(({ tabId }) => {
    const removed = removeCapture(tabId);
    if (removed) {
      clearFired(tabId);
      pruneArrivalIfEmpty(removed.target);
      reschedule();
      console.log(`[attack] ${tabId}: tab closed — removed`);
      bus.emitEvent({ type: "state", state: buildAppState(manager) });
    }
  });
}
