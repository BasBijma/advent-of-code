import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import type { PlanRequest } from "tribal-planner-shared";
import type { BrowserManager } from "./browser/manager.js";
import { buildAppState } from "./state.js";
import { bus } from "./events.js";
import {
  clearTarget,
  getCurrentWorld,
  getServerOffsetMs,
  getUnitConfig,
  getVillagesWithTroops,
  getWorldConfig,
  setTarget,
} from "./db/store.js";
import { computePlan } from "./planner/index.js";
import { evaluateSafe } from "./browser/evaluate.js";
import { getCaptures, setArmed, setArrival, targetKey } from "./memory.js";
import { captureSendAt } from "./attackTiming.js";
import { reschedule } from "./sender.js";
import { SEND_ANTICIPATION_MS } from "./config.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = path.resolve(__dirname, "../../frontend/dist");

export function createServer(manager: BrowserManager) {
  const app = express();
  app.use(express.json());

  app.get("/api/state", (_req, res) => {
    res.json(buildAppState(manager));
  });

  app.post("/api/target", (req, res) => {
    const { x, y, villageId } = req.body ?? {};
    if (typeof x !== "number" || typeof y !== "number") {
      return res.status(400).json({ error: "x and y must be numbers" });
    }
    const target = setTarget({ x, y, villageId: villageId ?? null });
    bus.emitEvent({ type: "state", state: buildAppState(manager) });
    res.json(target);
  });

  app.delete("/api/target", (_req, res) => {
    clearTarget();
    bus.emitEvent({ type: "state", state: buildAppState(manager) });
    res.json({ ok: true });
  });

  app.post("/api/plan", (req, res) => {
    const body = req.body as PlanRequest;
    if (
      !body ||
      typeof body.landingAt !== "number" ||
      !body.target ||
      !Array.isArray(body.selections)
    ) {
      return res.status(400).json({ error: "invalid plan request" });
    }
    const world = manager.getWorld() ?? getCurrentWorld();
    const cfg = world ? getWorldConfig(world) : null;
    if (!world || !cfg) {
      return res
        .status(409)
        .json({ error: "world config not loaded yet — open the game first" });
    }
    const plan = computePlan(body, {
      worldSpeed: cfg.worldSpeed,
      unitSpeed: cfg.unitSpeed,
      units: getUnitConfig(world),
      villages: getVillagesWithTroops(),
    });
    res.json(plan);
  });

  // Temporary read-only inspection of the attached page (no second CDP client).
  app.get("/api/debug/page", async (req, res) => {
    const urlFilter = req.query.url as string | undefined;
    const page = urlFilter
      ? manager.getPages().find((p) => p.url().includes(urlFilter)) ?? null
      : manager.getActivePage();
    if (!page)
      return res
        .status(409)
        .json({ error: urlFilter ? `no tab matching ${urlFilter}` : "no active page" });
    try {
      const dump = await evaluateSafe(page, () => {
        const inputs = Array.from(
          document.querySelectorAll("input[name], select[name]"),
        ).map((el) => ({
          name: (el as HTMLInputElement).name,
          type: (el as HTMLInputElement).type,
          value: (el as HTMLInputElement).value,
        }));
        const content = document.querySelector("#content_value");
        const unitImgs = Array.from(document.querySelectorAll("img"))
          .map((i) => i.getAttribute("src") || "")
          .filter((s) => /\/unit_/.test(s))
          .slice(0, 12);
        // Command links anywhere on the page.
        const commandLinks = Array.from(document.querySelectorAll("a"))
          .map((a) => a.getAttribute("href") || "")
          .filter((h) => /info_command|screen=place.*command|id=\d+.*own/.test(h))
          .slice(0, 8);
        // Every command row: id, the data-command-type, and the label text.
        const commandRows = Array.from(
          document.querySelectorAll("tr.command-row"),
        ).map((row) => ({
          id: row
            .querySelector("[data-command-id]")
            ?.getAttribute("data-command-id"),
          type: row
            .querySelector("[data-command-type]")
            ?.getAttribute("data-command-type"),
          iconHint: row
            .querySelector("[data-icon-hint]")
            ?.getAttribute("data-icon-hint"),
          label: (row.querySelector(".quickedit-label")?.textContent || "")
            .replace(/\s+/g, " ")
            .trim(),
        }));
        return { url: location.href, commandLinks, commandRows };
      });
      res.json(dump);
    } catch (e) {
      res.status(500).json({ error: (e as Error).message });
    }
  });

  // Set a target's scheduled arrival (shared across all UI clients).
  app.post("/api/arrival", (req, res) => {
    const { x, y, arrivalAt } = req.body ?? {};
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      typeof arrivalAt !== "number"
    ) {
      return res
        .status(400)
        .json({ error: "x, y and arrivalAt must be numbers" });
    }
    setArrival(targetKey({ x, y }), arrivalAt);
    reschedule();
    bus.emitEvent({ type: "state", state: buildAppState(manager) });
    res.json({ ok: true });
  });

  // Arm / disarm auto-send for a target group.
  app.post("/api/arm", (req, res) => {
    const { x, y, armed } = req.body ?? {};
    if (typeof x !== "number" || typeof y !== "number" || typeof armed !== "boolean") {
      return res.status(400).json({ error: "x, y must be numbers and armed a boolean" });
    }
    const key = targetKey({ x, y });

    if (armed) {
      // Block arming if any queued attack to this target is already past its
      // send-at. send-at is in server-clock epoch, so compare to server-now.
      const serverNow = Date.now() + getServerOffsetMs();
      const groupAttacks = getCaptures().filter(
        (c) => targetKey(c.target) === key,
      );
      if (groupAttacks.length === 0) {
        return res.status(409).json({ error: "no queued attacks for this target" });
      }
      const late = groupAttacks.filter((c) => {
        const sendAt = captureSendAt(c);
        return sendAt == null || sendAt - SEND_ANTICIPATION_MS <= serverNow;
      });
      if (late.length > 0) {
        return res.status(409).json({
          error: `can't arm: ${late.length} attack(s) already past send-at — adjust the arrival time first`,
        });
      }
    }

    setArmed(key, armed);
    reschedule();
    bus.emitEvent({ type: "state", state: buildAppState(manager) });
    res.json({ ok: true });
  });

  app.get("/api/events", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: message\ndata: ${JSON.stringify({ type: "state", state: buildAppState(manager) })}\n\n`);

    const unsubscribe = bus.onEvent((event) => {
      res.write(`event: message\ndata: ${JSON.stringify(event)}\n\n`);
    });
    const keepAlive = setInterval(() => res.write(": ping\n\n"), 25_000);

    req.on("close", () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });

  // Serve the built frontend if present (production); in dev, Vite serves it.
  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(frontendDist, "index.html"));
    });
  }

  return app;
}
