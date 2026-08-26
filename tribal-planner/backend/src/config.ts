import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, "..");

export const PORT = Number(process.env.PORT ?? 4173);

/** Chrome remote debugging port the backend launches + attaches to. */
export const CDP_PORT = Number(process.env.CDP_PORT ?? 9222);

/** Executable used to launch the browser. Defaults to system chromium. */
export const CHROME_PATH = process.env.CHROME_PATH ?? "/usr/bin/chromium";

/**
 * Milliseconds to fire the auto-send click BEFORE the scheduled send-at, to
 * compensate for CDP click + server latency. Default 37 — calibrated from the
 * measured Arrival Δ (latency was a stable ~37ms ±3). Override via env per
 * world/connection.
 */
export const SEND_ANTICIPATION_MS = Number(process.env.SEND_ANTICIPATION_MS ?? 37);

/** Dedicated browser profile so we don't disturb the user's main browser. */
export const CHROME_USER_DATA_DIR =
  process.env.CHROME_USER_DATA_DIR ?? path.join(backendRoot, ".chrome-profile");

export const DB_PATH =
  process.env.DB_PATH ?? path.join(backendRoot, "tribal-planner.db");

/** Hosts we treat as a Tribal Wars game tab (matched against location.host). */
export const TW_HOST_RE = /(^|\.)tribalwars\.[a-z.]+$/i;

/**
 * A game world subdomain, e.g. "nl115", "en123", "de45". Excludes portal hosts
 * like "www" / "help" so we don't try to scrape or fetch config off them.
 */
export const WORLD_RE = /^[a-z]{2,3}\d+$/i;
