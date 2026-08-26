import type { BrowserManager } from "./browser/manager.js";
import { captureSendAt } from "./attackTiming.js";
import { getArrival, getCaptures, isArmed, recordPress, targetKey } from "./memory.js";
import { getServerOffsetMs } from "./db/store.js";
import { SEND_ANTICIPATION_MS } from "./config.js";
import { bus } from "./events.js";
import { buildAppState } from "./state.js";

/** Wake from the coarse timer this many ms early, then busy-wait to the exact
 *  fire instant for sub-timer-resolution precision. */
const BUSY_WAIT_MS = 16;
/** Confirm-form submit button on the rally-point confirm screen. */
const SEND_SELECTOR = 'input[name="submit_confirm"]';

/** Random jitter range added to each press so sends aren't simultaneous. */
const JITTER_MAX_MS = 20;

let mgr: BrowserManager;
const timers = new Map<string, NodeJS.Timeout>();
/** Tabs already fired, so a reschedule never double-clicks them. */
const fired = new Set<string>();
/** Stable per-tab jitter (ms), drawn once so reschedules don't re-roll it. */
const jitterByTab = new Map<string, number>();

function jitterFor(tabId: string): number {
  let j = jitterByTab.get(tabId);
  if (j === undefined) {
    j = Math.floor(Math.random() * (JITTER_MAX_MS + 1)); // 0..100 inclusive
    jitterByTab.set(tabId, j);
  }
  return j;
}

export function initSender(manager: BrowserManager): void {
  mgr = manager;
}

/** Forget a tab once its capture is gone (sent/closed), freeing it to re-arm. */
export function clearFired(tabId: string): void {
  fired.delete(tabId);
  jitterByTab.delete(tabId);
  const t = timers.get(tabId);
  if (t) {
    clearTimeout(t);
    timers.delete(tabId);
  }
}

/** Rebuild all scheduled clicks from the current armed targets + captures. */
export function reschedule(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  if (!mgr) return;
  const now = Date.now();
  const offset = getServerOffsetMs(); // server = local + offset
  for (const c of getCaptures()) {
    if (fired.has(c.tabId)) continue;
    if (!isArmed(targetKey(c.target))) continue;
    // Everything below is in SERVER-clock epoch (arrival is stored offset-free).
    const sendAtServer = captureSendAt(c);
    const arrivalServer = getArrival(targetKey(c.target));
    if (sendAtServer == null || arrivalServer == null) continue;
    const jitter = jitterFor(c.tabId);
    const fireServer = sendAtServer - SEND_ANTICIPATION_MS + jitter;
    // Convert the server-clock fire instant to our local clock using the live
    // offset — so drift since the arrival was set is corrected at schedule time.
    const fireLocal = fireServer - offset;
    if (fireLocal <= now) continue; // past — arming blocks this, so just skip
    const delay = Math.max(0, fireLocal - now - BUSY_WAIT_MS);
    timers.set(
      c.tabId,
      setTimeout(
        () => void fire(c.tabId, fireLocal, sendAtServer, arrivalServer, jitter),
        delay,
      ),
    );
  }
}

async function fire(
  tabId: string,
  fireLocal: number,
  sendAtServer: number,
  arrivalServer: number,
  jitter: number,
): Promise<void> {
  timers.delete(tabId);
  if (fired.has(tabId)) return;
  // Busy-wait the final stretch for ms precision (bounded, momentary stall).
  while (Date.now() < fireLocal) {
    /* spin */
  }
  fired.add(tabId);

  const offset = getServerOffsetMs();
  const pressedAt = Date.now();
  // Scheduled send-at/arrival are already server-clock; press time converts to
  // server clock via the current offset. Stashed for the sent-attack log.
  recordPress(tabId, pressedAt + offset, sendAtServer, arrivalServer, jitter);

  const page = mgr.getPageByTabId(tabId);
  if (!page) {
    console.error(`[send] ${tabId}: no page (closed?) — not sent`);
    return;
  }
  try {
    await page.click(SEND_SELECTOR, { timeout: 3000 });
    console.log(
      `[send] ${tabId}: clicked at ${new Date(pressedAt).toISOString()} (press err ${pressedAt + offset - sendAtServer + SEND_ANTICIPATION_MS - jitter}ms)`,
    );
  } catch (e) {
    console.error(`[send] ${tabId}: click failed — ${(e as Error).message}`);
  }
  bus.emitEvent({ type: "state", state: buildAppState(mgr) });
}
