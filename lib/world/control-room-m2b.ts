import { projectResidentBeliefs, recordDirectObservation, validateM2bInvariants, type M2bState } from "@/packages/engine/src/town/belief-ledger";
import type { ControlSession } from "./control-room-store";
import { readControlM2a } from "./control-room-m2a";

let initialized = new WeakSet<object>();
function ensureTable(owned: ControlSession) {
  if (initialized.has(owned.db)) return;
  owned.db.exec(`create table if not exists town_control_m2b_state (session_id text primary key, data text not null, updated_at text not null)`);
  initialized.add(owned.db);
}

export function readControlM2b(owned: ControlSession) {
  ensureTable(owned);
  const row = owned.db.prepare("select data from town_control_m2b_state where session_id = ?").get(owned.row.id) as { data: string } | undefined;
  if (row) return JSON.parse(row.data) as M2bState;
  const state: M2bState = { schema: "m2b-belief-ledger.v1", worldId: owned.world.id, beliefs: {}, evidence: [], operations: [] };
  writeControlM2b(owned, state);
  return state;
}

export function writeControlM2b(owned: ControlSession, state: M2bState) {
  ensureTable(owned);
  const validation = validateM2bInvariants(state);
  if (!validation.ok) throw new Error(`Invalid M2-b state: ${validation.errors.join(", ")}`);
  owned.db.prepare("insert into town_control_m2b_state (session_id, data, updated_at) values (?, ?, ?) on conflict(session_id) do update set data = excluded.data, updated_at = excluded.updated_at").run(owned.row.id, JSON.stringify(state), new Date().toISOString());
}

export function advanceControlM2b(owned: ControlSession) {
  let state = readControlM2b(owned);
  const m2a = readControlM2a(owned);
  const knownSources = new Set(state.evidence.map(item => item.sourceEventId));
  for (const event of m2a.actionLedger) {
    if (!event.witnessIds.length || knownSources.has(event.id)) continue;
    const result = recordDirectObservation(state, {
      id: event.id, day: event.day, time: event.time, locationId: event.locationId, actorIds: event.actorIds,
      witnessIds: event.witnessIds, summary: event.publicSummary, tags: event.tags
    });
    state = result.state;
    knownSources.add(event.id);
  }
  writeControlM2b(owned, state);
  return state;
}

export function projectControlM2b(owned: ControlSession, residentId: string) {
  const state = readControlM2b(owned);
  return { schema: "control-beliefs.v1", residentId, beliefs: projectResidentBeliefs(state, residentId) };
}
