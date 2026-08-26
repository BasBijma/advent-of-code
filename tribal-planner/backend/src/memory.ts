import type { CapturedAttack, ServerLatency } from "tribal-planner-shared";

/**
 * Ephemeral, in-memory-only runtime state. NOT persisted.
 *
 * Captures are keyed by tabId. While a tab sits on a confirm screen its capture
 * is "active" and shown in the queued list. When the tab leaves (attack sent)
 * the capture is marked "departed" and kept for a short grace window — hidden
 * from the queued list, but available so the sent-attack log can copy its units
 * by matching source village + target. Departed captures expire after the grace.
 *
 * Arrival times are keyed by target ("x|y") and shared across UI clients.
 */
const captures = new Map<string, CapturedAttack>();
const arrivalByTarget = new Map<string, number>();
const armedTargets = new Set<string>();

/** How long a departed capture lingers for unit correlation. */
const DEPART_GRACE_MS = 120_000;

export function targetKey(t: { x: number; y: number }): string {
  return `${t.x}|${t.y}`;
}

export function setCapture(tabId: string, c: CapturedAttack): void {
  captures.set(tabId, { ...c, departedAt: null });
}

/** Mark a capture departed (attack sent); returns it if it was active. */
export function markDeparted(tabId: string): CapturedAttack | null {
  const c = captures.get(tabId);
  if (!c || c.departedAt != null) return null;
  c.departedAt = Date.now();
  return c;
}

/** Fully remove a tab's capture; returns the removed attack (or null). */
export function removeCapture(tabId: string): CapturedAttack | null {
  const c = captures.get(tabId) ?? null;
  captures.delete(tabId);
  return c;
}

/** Drop departed captures past the grace window. */
export function pruneDeparted(): void {
  const cutoff = Date.now() - DEPART_GRACE_MS;
  for (const [id, c] of captures)
    if (c.departedAt != null && c.departedAt < cutoff) captures.delete(id);
}

/** Active (still-queued) attacks for the UI, oldest first. */
export function getCaptures(): CapturedAttack[] {
  return [...captures.values()]
    .filter((c) => c.departedAt == null)
    .sort((a, b) => a.at - b.at);
}

export function hasActiveCapturesForTarget(key: string): boolean {
  for (const c of captures.values())
    if (c.departedAt == null && targetKey(c.target) === key) return true;
  return false;
}

/**
 * Departed captures (within the grace window) matching a sent command's source
 * village + target — candidates for unit correlation. Only departed captures
 * qualify: an active (still-queued) capture hasn't been sent yet.
 */
export function getCandidateCaptures(
  sourceVillageId: number | null,
  target: { x: number; y: number },
): Array<{ tabId: string; capture: CapturedAttack }> {
  const key = targetKey(target);
  const cutoff = Date.now() - DEPART_GRACE_MS;
  const out: Array<{ tabId: string; capture: CapturedAttack }> = [];
  for (const [tabId, c] of captures) {
    if (c.sourceVillageId !== sourceVillageId) continue;
    if (targetKey(c.target) !== key) continue;
    if (c.departedAt == null || c.departedAt < cutoff) continue;
    out.push({ tabId, capture: c });
  }
  return out;
}

/** Remove a capture once it's been matched to a sent command. */
export function consumeCapture(tabId: string): void {
  captures.delete(tabId);
}

/** Record the auto-send press time + the send-at it aimed for, on the capture
 *  (so they ride into the sent-attack log on correlation). */
export function recordPress(
  tabId: string,
  pressedAt: number,
  scheduledSendAt: number,
  scheduledArrivalAt: number,
  jitterMs: number,
): void {
  const c = captures.get(tabId);
  if (c) {
    c.pressedAt = pressedAt;
    c.scheduledSendAt = scheduledSendAt;
    c.scheduledArrivalAt = scheduledArrivalAt;
    c.jitterMs = jitterMs;
  }
}

// ---- armed targets (auto-send) ----

export function setArmed(key: string, armed: boolean): void {
  if (armed) armedTargets.add(key);
  else armedTargets.delete(key);
}
export function isArmed(key: string): boolean {
  return armedTargets.has(key);
}
export function getArmedTargets(): string[] {
  return [...armedTargets];
}

export function getArrival(key: string): number | undefined {
  return arrivalByTarget.get(key);
}
export function setArrival(key: string, epoch: number): void {
  arrivalByTarget.set(key, epoch);
}
export function removeArrival(key: string): void {
  arrivalByTarget.delete(key);
}
export function getArrivals(): Record<string, number> {
  return Object.fromEntries(arrivalByTarget);
}

// ---- server-latency telemetry ----

let serverLatency: ServerLatency | null = null;
export function setServerLatency(l: ServerLatency | null): void {
  serverLatency = l;
}
export function getServerLatency(): ServerLatency | null {
  return serverLatency;
}
