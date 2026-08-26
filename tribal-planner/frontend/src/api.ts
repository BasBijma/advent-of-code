import { useEffect, useState } from "react";
import type {
  AppState,
  PlanRequest,
  PlanResponse,
  ServerEvent,
} from "tribal-planner-shared";

export async function setTarget(x: number, y: number, villageId?: number) {
  await fetch("/api/target", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x, y, villageId }),
  });
}

export async function clearTarget() {
  await fetch("/api/target", { method: "DELETE" });
}

/** Set a target's scheduled arrival (server-side, shared across UI clients). */
export async function setArrival(x: number, y: number, arrivalAt: number) {
  await fetch("/api/arrival", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x, y, arrivalAt }),
  });
}

/** Arm/disarm auto-send for a target. Throws with the server message on refusal. */
export async function setArmed(x: number, y: number, armed: boolean) {
  const res = await fetch("/api/arm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x, y, armed }),
  });
  if (!res.ok) throw new Error((await res.json()).error ?? res.statusText);
}

export async function requestPlan(req: PlanRequest): Promise<PlanResponse> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  if (!res.ok) throw new Error((await res.json()).error ?? res.statusText);
  return res.json();
}

/** Subscribe to the server state via SSE, with the initial snapshot inline. */
export function useAppState(): AppState | null {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    const es = new EventSource("/api/events");
    es.onmessage = (e) => {
      const event = JSON.parse(e.data) as ServerEvent;
      if (event.type === "state") setState(event.state);
    };
    return () => es.close();
  }, []);
  return state;
}
