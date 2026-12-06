import type { ControlSession } from "./control-room-store";
import { initializeM2aWorld, advanceM2aMinutes, type M2aWorldState } from "@/packages/engine/src/town/action-ledger";

let initialized = new WeakSet<object>();
function ensureTable(owned: ControlSession) {
  if (initialized.has(owned.db)) return;
  owned.db.exec(`create table if not exists town_control_m2a_state (session_id text primary key, data text not null, updated_at text not null)`);
  initialized.add(owned.db);
}
export function readControlM2a(owned: ControlSession) {
  ensureTable(owned);
  const row = owned.db.prepare("select data from town_control_m2a_state where session_id = ?").get(owned.row.id) as { data: string } | undefined;
  if (row) return JSON.parse(row.data) as M2aWorldState;
  const state = initializeM2aWorld(owned.world);
  owned.db.prepare("insert into town_control_m2a_state (session_id, data, updated_at) values (?, ?, ?)").run(owned.row.id, JSON.stringify(state), new Date().toISOString());
  return state;
}
export function writeControlM2a(owned: ControlSession, state: M2aWorldState) {
  ensureTable(owned);
  owned.db.prepare("insert into town_control_m2a_state (session_id, data, updated_at) values (?, ?, ?) on conflict(session_id) do update set data = excluded.data, updated_at = excluded.updated_at").run(owned.row.id, JSON.stringify(state), new Date().toISOString());
}
export function advanceControlM2a(owned: ControlSession, minutes: 15 | 60 | 240) {
  const state = readControlM2a(owned);
  const next = advanceM2aMinutes(state, minutes);
  writeControlM2a(owned, next);
  return next;
}
export function projectControlM2a(owned: ControlSession) {
  const state = readControlM2a(owned);
  const recent = state.actionLedger.slice(-80).reverse().map(event => ({
    id: event.id, day: event.day, time: event.time, placeId: event.locationId, actorIds: event.actorIds,
    summary: event.publicSummary, changesWorld: event.changesWorld, decisionId: event.decisionId, ...(event.refusal ? { refusal: event.refusal } : {})
  }));
  return {
    items: state.items.map(item => ({ id: item.id, kind: item.kind, label: item.label, ownerId: item.ownerId, holderId: item.holderId, locationId: item.locationId })),
    money: { ...state.money }, debts: state.debts.map(debt => ({ ...debt })), needs: structuredClone(state.needs), emotions: structuredClone(state.emotions),
    recentDecision: state.decisions.at(-1) ? { ...state.decisions.at(-1) } : null, events: recent,
  };
}
