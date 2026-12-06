import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createRiverbendWorld } from "@/packages/engine/src/riverbend-world";
import { RIVERBEND_CASES } from "@/packages/engine/src/riverbend-case";
import { casePackDay } from "@/packages/engine/src/case-pack";
import { enableTownResidentLife } from "@/packages/engine/src/town/resident-life";
import type { WorldEvent } from "@/packages/engine/src/world-types";
import { getDb, worldRepository } from "./repository";
import { withPrivateWorldAccess } from "./private-world-access";

export const controlCookieName = "control_visitor_v1";
export type ControlCredentials = { id: string; secret: string };
export type ControlWorld = ReturnType<typeof createRiverbendWorld>["world"];
type SessionRow = { id: string; world_id: string; owner_hash: string; revision: number };
type Receipt = { fingerprint: string; response_json: string };
export type ControlSession = { db: ReturnType<typeof getDb>; row: SessionRow; world: ControlWorld };
export class ControlRoomError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); }
}
const initialized = new WeakSet<ReturnType<typeof getDb>>();
const digest = (input: string) => createHash("sha256").update(input).digest("hex");

export function controlDatabase() {
  const db = getDb();
  if (!initialized.has(db)) {
    db.exec(`
      create table if not exists town_control_sessions (
        id text primary key, world_id text not null unique, owner_hash text not null,
        revision integer not null default 0
      );
      create table if not exists town_control_receipts (
        session_id text not null, action_id text not null, fingerprint text not null,
        response_json text not null, primary key(session_id, action_id)
      );
      create table if not exists town_control_asks (
        session_id text not null, action_id text not null, resident_id text not null,
        day integer not null, time text not null, charged integer not null,
        lease text not null, lease_until integer not null, question text not null, fallback text not null,
        public_json text, audit_json text, primary key(session_id, action_id)
      );
      create index if not exists town_control_ask_day on town_control_asks (session_id, day, charged);
      create index if not exists town_control_ask_resident on town_control_asks (session_id, resident_id);
    `);
    initialized.add(db);
  }
  return db;
}

export function credentialsFromCookie(value: string | undefined): ControlCredentials | undefined {
  if (value === undefined) return undefined;
  const match = /^([a-f0-9-]{36})\.([a-f0-9]{64})$/.exec(value);
  if (!match) throw new ControlRoomError("SESSION_FORBIDDEN", "控制室手记无法识别。", 401);
  return { id: match[1], secret: match[2] };
}

export function requireControlActionId(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,120}$/.test(value)) {
    throw new ControlRoomError("BAD_COMMAND", "动作标识无法读取。", 400);
  }
  return value;
}

export function withControlSession<T>(credentials: ControlCredentials, action: (owned: ControlSession) => T): T {
  const db = controlDatabase();
  const row = db.prepare("select * from town_control_sessions where id = ?").get(credentials.id) as SessionRow | undefined;
  const presented = digest(credentials.secret);
  if (!row || !/^[a-f0-9]{64}$/.test(row.owner_hash) ||
      !timingSafeEqual(Buffer.from(row.owner_hash, "hex"), Buffer.from(presented, "hex"))) {
    throw new ControlRoomError("SESSION_FORBIDDEN", "控制室手记无法识别。", 401);
  }
  return withPrivateWorldAccess(row.world_id, () => {
    const world = worldRepository.getWorld(row.world_id);
    if (!world?.persistentRuntime) throw new ControlRoomError("WORLD_UNAVAILABLE", "河湾世界暂时无法恢复。", 409);
    return action({ db, row, world: world as ControlWorld });
  });
}

export function readControlReceipt<T>({ db, row }: ControlSession, actionId: string, fingerprint: string, allowPending = false): T | undefined {
  const saved = db.prepare("select fingerprint, response_json from town_control_receipts where session_id = ? and action_id = ?")
    .get(row.id, actionId) as Receipt | undefined;
  if (!saved) return undefined;
  if (saved.fingerprint !== fingerprint) throw new ControlRoomError("ACTION_REUSED", "同一个动作记录不能用于另一件事。");
  if (saved.response_json === "null") {
    if (allowPending) return undefined;
    throw new ControlRoomError("ASK_PENDING", "这一问仍在处理，请用原动作标识重试。");
  }
  return JSON.parse(saved.response_json) as T;
}

export function saveControlReceipt({ db, row }: ControlSession, actionId: string, fingerprint: string, result: unknown) {
  db.prepare("insert into town_control_receipts (session_id, action_id, fingerprint, response_json) values (?, ?, ?, ?)")
    .run(row.id, actionId, fingerprint, JSON.stringify(result));
}

export function controlRevisionConflict() {
  return new ControlRoomError("STATE_CHANGED", "河湾已更新，请刷新后重试。");
}

export function incrementControlRevision({ db, row }: ControlSession) {
  const result = db.prepare("update town_control_sessions set revision = revision + 1 where id = ? and revision = ?")
    .run(row.id, row.revision);
  if (result.changes !== 1) throw controlRevisionConflict();
  row.revision++;
}

function authoredHistory(worldId: string): WorldEvent[] {
  return RIVERBEND_CASES.flatMap(pack => pack.history.map(event => ({
    id: [worldId, pack.key, "history", event.key].join("-"), worldId, day: casePackDay(pack), time: event.time,
    locationId: event.at, type: event.type, actorIds: event.actors, relatedCharacterIds: event.actors,
    summary: event.summary, publicSummary: "", hidden: true, tags: ["riverbend-authored-history", ...(event.tags ?? [])],
  })));
}

export function startControl<T>(existing: ControlCredentials | undefined, actionId: string, project: (owned: ControlSession) => T) {
  const db = controlDatabase(), fingerprint = "start";
  const credentials = existing ?? { id: randomUUID(), secret: randomBytes(32).toString("hex") };
  return db.transaction(() => {
    if (!existing) {
      const worldId = "control-" + credentials.id;
      const { world } = createRiverbendWorld({ worldId, now: new Date().toISOString(), seed: worldId });
      enableTownResidentLife(world, world.persistentRuntime);
      db.prepare("insert into town_control_sessions (id, world_id, owner_hash) values (?, ?, ?)")
        .run(credentials.id, worldId, digest(credentials.secret));
      withPrivateWorldAccess(worldId, () => worldRepository.saveWorldBundle({ world, events: authoredHistory(worldId) }));
    }
    return withControlSession(credentials, owned => {
      const replay = readControlReceipt<T>(owned, actionId, fingerprint);
      if (replay !== undefined) return { credentials, data: replay, replayed: true };
      const data = project(owned);
      saveControlReceipt(owned, actionId, fingerprint, data);
      return { credentials, data, replayed: false };
    });
  }).immediate();
}
