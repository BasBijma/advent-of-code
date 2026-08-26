import { db } from "./schema.js";
import type {
  SentAttack,
  Target,
  UnitConfig,
  UnitKey,
  Troops,
  VillageWithTroops,
  WorldConfig,
} from "tribal-planner-shared";

type Counts = Partial<Record<UnitKey, number>>;
import { UNIT_KEYS } from "tribal-planner-shared";

// ---- key/value helpers (server offset, current world, last scrape) ----

const getKvStmt = db.prepare<[string], { value: string }>(
  "SELECT value FROM kv WHERE key = ?",
);
const setKvStmt = db.prepare(
  "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
);

function getKv(key: string): string | null {
  return getKvStmt.get(key)?.value ?? null;
}
function setKv(key: string, value: string): void {
  setKvStmt.run(key, value);
}

export function getServerOffsetMs(): number {
  return Number(getKv("server_offset_ms") ?? 0);
}
export function setServerOffsetMs(offset: number): void {
  setKv("server_offset_ms", String(Math.round(offset)));
}

export function getServerUtcDiffSec(): number | null {
  const v = getKv("server_utc_diff_sec");
  return v === null ? null : Number(v);
}
export function setServerUtcDiffSec(sec: number | null): void {
  if (sec !== null) setKv("server_utc_diff_sec", String(sec));
}

export function getServerTimeSource(): "timing" | "dom" | null {
  const v = getKv("server_time_source");
  return v === "timing" || v === "dom" ? v : null;
}
export function setServerTimeSource(source: "timing" | "dom"): void {
  setKv("server_time_source", source);
}

export function getCurrentWorld(): string | null {
  return getKv("world");
}
export function setCurrentWorld(world: string): void {
  setKv("world", world);
}

export function getLastScrapeAt(): number | null {
  const v = getKv("last_scrape_at");
  return v ? Number(v) : null;
}
export function setLastScrapeAt(ts: number): void {
  setKv("last_scrape_at", String(ts));
}

// ---- villages + troops ----

interface ScrapedVillage {
  id: number;
  name: string;
  x: number;
  y: number;
  isOwn: boolean;
  troops: Troops;
}

const upsertVillageStmt = db.prepare(`
  INSERT INTO village (id, name, x, y, is_own, updated_at)
  VALUES (@id, @name, @x, @y, @isOwn, @updatedAt)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name, x = excluded.x, y = excluded.y,
    is_own = excluded.is_own, updated_at = excluded.updated_at
`);

const upsertTroopStmt = db.prepare(`
  INSERT INTO troops (village_id, unit, count, updated_at)
  VALUES (@villageId, @unit, @count, @updatedAt)
  ON CONFLICT(village_id, unit) DO UPDATE SET
    count = excluded.count, updated_at = excluded.updated_at
`);

export const upsertVillages = db.transaction(
  (villages: ScrapedVillage[], now: number) => {
    for (const v of villages) {
      upsertVillageStmt.run({
        id: v.id,
        name: v.name,
        x: v.x,
        y: v.y,
        isOwn: v.isOwn ? 1 : 0,
        updatedAt: now,
      });
      for (const unit of UNIT_KEYS) {
        const count = v.troops[unit];
        if (count === undefined) continue;
        upsertTroopStmt.run({
          villageId: v.id,
          unit,
          count,
          updatedAt: now,
        });
      }
    }
  },
);

interface VillageRow {
  id: number;
  name: string;
  x: number;
  y: number;
  is_own: number;
  updated_at: number;
}
interface TroopRow {
  village_id: number;
  unit: UnitKey;
  count: number;
}

export function getVillagesWithTroops(): VillageWithTroops[] {
  const villages = db
    .prepare<[], VillageRow>("SELECT * FROM village ORDER BY name")
    .all();
  const troopRows = db
    .prepare<[], TroopRow>("SELECT village_id, unit, count FROM troops")
    .all();
  const byVillage = new Map<number, Troops>();
  for (const t of troopRows) {
    let m = byVillage.get(t.village_id);
    if (!m) byVillage.set(t.village_id, (m = {}));
    m[t.unit] = t.count;
  }
  return villages.map((v) => ({
    id: v.id,
    name: v.name,
    x: v.x,
    y: v.y,
    isOwn: v.is_own === 1,
    updatedAt: v.updated_at,
    troops: byVillage.get(v.id) ?? {},
  }));
}

// ---- target ----

export function getTarget(): Target | null {
  const row = db
    .prepare<
      [],
      { x: number; y: number; village_id: number | null; updated_at: number }
    >("SELECT x, y, village_id, updated_at FROM target WHERE id = 1")
    .get();
  if (!row) return null;
  return {
    x: row.x,
    y: row.y,
    villageId: row.village_id,
    updatedAt: row.updated_at,
  };
}

export function setTarget(t: Omit<Target, "updatedAt">): Target {
  const updatedAt = Date.now();
  db.prepare(
    `INSERT INTO target (id, x, y, village_id, updated_at)
     VALUES (1, @x, @y, @villageId, @updatedAt)
     ON CONFLICT(id) DO UPDATE SET
       x = excluded.x, y = excluded.y,
       village_id = excluded.village_id, updated_at = excluded.updated_at`,
  ).run({ x: t.x, y: t.y, villageId: t.villageId, updatedAt });
  return { ...t, updatedAt };
}

export function clearTarget(): void {
  db.prepare("DELETE FROM target WHERE id = 1").run();
}

// ---- world + unit config ----

export const saveWorldConfig = db.transaction(
  (cfg: WorldConfig, units: UnitConfig[]) => {
    db.prepare(
      `INSERT INTO world_config (world, world_speed, unit_speed, fetched_at)
       VALUES (@world, @worldSpeed, @unitSpeed, @fetchedAt)
       ON CONFLICT(world) DO UPDATE SET
         world_speed = excluded.world_speed,
         unit_speed = excluded.unit_speed,
         fetched_at = excluded.fetched_at`,
    ).run(cfg);
    const stmt = db.prepare(
      `INSERT INTO unit_config (world, unit, speed_min_per_field, enabled)
       VALUES (@world, @unit, @speed, @enabled)
       ON CONFLICT(world, unit) DO UPDATE SET
         speed_min_per_field = excluded.speed_min_per_field,
         enabled = excluded.enabled`,
    );
    for (const u of units) {
      stmt.run({
        world: cfg.world,
        unit: u.unit,
        speed: u.speedMinPerField,
        enabled: u.enabled ? 1 : 0,
      });
    }
  },
);

export function getWorldConfig(world: string): WorldConfig | null {
  const row = db
    .prepare<
      [string],
      {
        world: string;
        world_speed: number;
        unit_speed: number;
        fetched_at: number;
      }
    >("SELECT * FROM world_config WHERE world = ?")
    .get(world);
  if (!row) return null;
  return {
    world: row.world,
    worldSpeed: row.world_speed,
    unitSpeed: row.unit_speed,
    fetchedAt: row.fetched_at,
  };
}

// ---- sent attacks (persisted log) ----

const upsertSentAttackStmt = db.prepare(`
  INSERT INTO sent_attack
    (command_id, source_village_id, source_name, target_x, target_y, target_name,
     arrival_at, units, pressed_at, scheduled_send_at, scheduled_arrival_at, jitter_ms, scraped_at)
  VALUES (@commandId, @sourceVillageId, @sourceName, @targetX, @targetY, @targetName,
     @arrivalAt, @units, @pressedAt, @scheduledSendAt, @scheduledArrivalAt, @jitterMs, @scrapedAt)
  ON CONFLICT(command_id) DO UPDATE SET
    source_village_id = excluded.source_village_id,
    source_name = excluded.source_name,
    target_x = excluded.target_x,
    target_y = excluded.target_y,
    target_name = excluded.target_name,
    arrival_at = excluded.arrival_at,
    -- keep previously-correlated values if this scrape didn't find them
    units = COALESCE(excluded.units, units),
    pressed_at = COALESCE(excluded.pressed_at, pressed_at),
    scheduled_send_at = COALESCE(excluded.scheduled_send_at, scheduled_send_at),
    scheduled_arrival_at = COALESCE(excluded.scheduled_arrival_at, scheduled_arrival_at),
    jitter_ms = COALESCE(excluded.jitter_ms, jitter_ms),
    scraped_at = excluded.scraped_at
`);

interface SentAttackUpsert {
  commandId: number;
  sourceVillageId: number | null;
  sourceName: string | null;
  targetX: number;
  targetY: number;
  targetName: string | null;
  arrivalAt: number;
  /** JSON of unit→count, or null when units weren't correlated. */
  units: string | null;
  pressedAt: number | null;
  scheduledSendAt: number | null;
  scheduledArrivalAt: number | null;
  jitterMs: number | null;
  scrapedAt: number;
}

export const upsertSentAttacks = db.transaction((rows: SentAttackUpsert[]) => {
  for (const r of rows) upsertSentAttackStmt.run(r);
});

export function getSentAttacks(): SentAttack[] {
  return db
    .prepare<
      [],
      {
        command_id: number;
        source_village_id: number | null;
        source_name: string | null;
        target_x: number;
        target_y: number;
        target_name: string | null;
        arrival_at: number;
        units: string | null;
        pressed_at: number | null;
        scheduled_send_at: number | null;
        scheduled_arrival_at: number | null;
        jitter_ms: number | null;
        scraped_at: number;
      }
    >("SELECT * FROM sent_attack ORDER BY arrival_at DESC")
    .all()
    .map((r) => {
      const counts: Counts = r.units ? (JSON.parse(r.units) as Counts) : {};
      return {
        commandId: r.command_id,
        sourceVillageId: r.source_village_id,
        sourceName: r.source_name,
        target: { x: r.target_x, y: r.target_y },
        targetName: r.target_name,
        arrivalAt: r.arrival_at,
        units: Object.keys(counts) as UnitKey[],
        counts,
        pressedAt: r.pressed_at,
        scheduledSendAt: r.scheduled_send_at,
        scheduledArrivalAt: r.scheduled_arrival_at,
        jitterMs: r.jitter_ms,
        scrapedAt: r.scraped_at,
      };
    });
}

export function getUnitConfig(world: string): UnitConfig[] {
  return db
    .prepare<
      [string],
      { unit: UnitKey; speed_min_per_field: number; enabled: number }
    >(
      "SELECT unit, speed_min_per_field, enabled FROM unit_config WHERE world = ?",
    )
    .all(world)
    .map((r) => ({
      unit: r.unit,
      speedMinPerField: r.speed_min_per_field,
      enabled: r.enabled === 1,
    }));
}
