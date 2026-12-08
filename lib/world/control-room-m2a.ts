import type { ControlSession } from "./control-room-store";
import { actionById, initializeM2aWorld, advanceM2aMinutes, syncM2aFromWorld, type M2aWorldState } from "@/packages/engine/src/town/action-ledger";
import type { WorldEvent, WorldState } from "@/packages/engine/src/world-types";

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
export function advanceControlM2a(owned: ControlSession, minutes: 15 | 60 | 240, world?: WorldState, events: readonly WorldEvent[] = []) {
  const state = readControlM2a(owned);
  const runtime = (world as WorldState & { persistentRuntime?: { currentDay: number; currentTime: string } }).persistentRuntime;
  const next = world ? syncM2aFromWorld(state, world, events, runtime?.currentDay ?? state.currentDay, runtime?.currentTime ?? state.currentTime) : advanceM2aMinutes(state, minutes);
  writeControlM2a(owned, next);
  return next;
}
export function projectControlM2a(owned: ControlSession, residentId?: string) {
  const state = readControlM2a(owned);
  const latest = [...state.decisions].reverse().find(decision => !residentId || decision.npcId === residentId);
  const recent = state.actionLedger.slice(-80).reverse().map(event => ({
    id: event.id, day: event.day, time: event.time, placeId: event.locationId, actorIds: event.actorIds,
    summary: event.publicSummary, params: event.params, changesWorld: event.changesWorld, decisionId: event.decisionId, ...(event.refusal ? { refusal: event.refusal } : {})
  }));
  return {
    items: state.items.map(item => ({ id: item.id, kind: item.kind, label: item.label, ownerId: item.ownerId, holderId: item.holderId, locationId: item.locationId })),
    money: { ...state.money }, debts: state.debts.map(debt => ({ ...debt })),
    needs: Object.fromEntries(Object.entries(state.needs).map(([residentId, needs]) => [residentId, { hunger: needs.hunger, energy: needs.energy, loneliness: needs.loneliness, money: needs.moneyPressure }])),
    emotions: Object.fromEntries(Object.entries(state.emotions).map(([residentId, emotion]) => [residentId, { value: emotion.value, causeEventId: emotion.reasonEventId }])),
    recentDecision: latest ? { id: latest.id, residentId: latest.npcId, at: { day: state.currentDay, time: state.currentTime }, actionKind: latest.actionKind, label: actionById(latest.actionKind)?.label || latest.actionKind, reason: latest.reason, source: latest.source } : null, events: recent,
  };
}
export function exportControlM2aReplay(owned: ControlSession) {
  const state = readControlM2a(owned);
  return {
    schema: "m2a-replay.v1", seed: state.world.seed, worldId: state.world.id,
    residents: state.world.npcs.map(npc => ({ id: npc.id, name: npc.name, role: npc.role })),
    places: state.world.locations.map(place => ({ id: place.id, name: place.name, kind: place.kind, x: place.x ?? 0, y: place.y ?? 0 })),
    initialState: { items: state.initialSnapshot.items, money: state.initialSnapshot.money, debts: state.initialSnapshot.debts, needs: state.initialSnapshot.needs, emotions: state.initialSnapshot.emotions, relationships: state.initialSnapshot.relationships, worldRevision: state.initialSnapshot.worldRevision, currentDay: state.initialSnapshot.currentDay, currentTime: state.initialSnapshot.currentTime },
    events: state.actionLedger.map(event => ({ id: event.id, day: event.day, time: event.time, type: event.type, actorIds: event.actorIds, locationId: event.locationId, summary: event.publicSummary, tags: event.tags, actionKind: event.actionKind, params: event.params, stateDeltas: event.stateDeltas, witnessIds: event.witnessIds, decisionId: event.decisionId, worldRevision: event.worldRevision, changesWorld: event.changesWorld, ...(event.refusal ? { refusal: event.refusal } : {}) })),
  };
}
