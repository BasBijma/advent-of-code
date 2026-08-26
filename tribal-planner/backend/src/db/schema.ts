import Database from "better-sqlite3";
import { DB_PATH } from "../config.js";

export const db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS village (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  x           INTEGER NOT NULL,
  y           INTEGER NOT NULL,
  is_own      INTEGER NOT NULL DEFAULT 1,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS troops (
  village_id  INTEGER NOT NULL,
  unit        TEXT NOT NULL,
  count       INTEGER NOT NULL DEFAULT 0,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (village_id, unit)
);

CREATE TABLE IF NOT EXISTS unit_config (
  world                 TEXT NOT NULL,
  unit                  TEXT NOT NULL,
  speed_min_per_field   REAL NOT NULL,
  enabled               INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (world, unit)
);

CREATE TABLE IF NOT EXISTS world_config (
  world        TEXT PRIMARY KEY,
  world_speed  REAL NOT NULL,
  unit_speed   REAL NOT NULL,
  fetched_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS target (
  id          INTEGER PRIMARY KEY CHECK (id = 1),
  x           INTEGER NOT NULL,
  y           INTEGER NOT NULL,
  village_id  INTEGER,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Persisted log of sent attacks, for future reference. Keyed by the in-game
-- command id; arrival_at is the authoritative server-real epoch (ms).
CREATE TABLE IF NOT EXISTS sent_attack (
  command_id         INTEGER PRIMARY KEY,
  source_village_id  INTEGER,
  source_name        TEXT,
  target_x           INTEGER NOT NULL,
  target_y           INTEGER NOT NULL,
  target_name        TEXT,
  arrival_at         INTEGER NOT NULL,
  scraped_at         INTEGER NOT NULL
);
`);

// Migrations: add columns to pre-existing tables.
const sentCols = db
  .prepare<[], { name: string }>("PRAGMA table_info(sent_attack)")
  .all();
const addCol = (name: string, decl: string) => {
  if (!sentCols.some((c) => c.name === name))
    db.exec(`ALTER TABLE sent_attack ADD COLUMN ${decl}`);
};
addCol("units", "units TEXT");
addCol("pressed_at", "pressed_at INTEGER");
addCol("scheduled_send_at", "scheduled_send_at INTEGER");
addCol("scheduled_arrival_at", "scheduled_arrival_at INTEGER");
addCol("jitter_ms", "jitter_ms INTEGER");
