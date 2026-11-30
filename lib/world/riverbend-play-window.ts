import type { PersistentTownRuntime } from "@/packages/engine/src/persistent-town";
import type { MemoryRecord, WorldState } from "@/packages/engine/src/world-types";

type RuntimeWorld = WorldState & { persistentRuntime?: PersistentTownRuntime };

/** Keep precursors of ongoing simulator chains available to the next tick. */
export function pinnedTownPlayEventIds(runtime?: PersistentTownRuntime) {
  const ids = new Set<string>();
  for (const chain of runtime?.longChainLedger ?? []) {
    for (const stage of Object.values(chain.stageEventIds)) for (const eventId of stage) ids.add(eventId);
    if (chain.triggeredEventId) ids.add(chain.triggeredEventId);
  }
  for (const trigger of runtime?.triggeredCases ?? []) {
    ids.add(trigger.eventId);
    for (const eventId of trigger.causedByEventIds) ids.add(eventId);
  }
  return ids;
}

/** Riverbend's default notebook simulates from recent memories. Archive the
 * full records for auditing and for resident experiments, which can retrieve
 * memories over a wider window. The authored case dossier lives separately. */
export function splitTownPlayMemories(world: RuntimeWorld, protectedEventIds: string[] = []) {
  const runtime = world.persistentRuntime;
  if (!runtime || runtime.residentLife || runtime.residentWork) return { world, archived: [] };
  const retained = pinnedTownPlayEventIds(runtime);
  for (const id of protectedEventIds) retained.add(id);
  for (const trace of runtime.decisionTraces) {
    if (trace.createdEventId) retained.add(trace.createdEventId);
  }
  for (const agent of runtime.agentStates) for (const eventId of agent.knownFactIds) retained.add(eventId);
  const counts = new Map<string, number>();
  const memories: MemoryRecord[] = [], archived: MemoryRecord[] = [];
  const activeByNpc = new Map<string, Set<string>>();
  const archivedByNpc = new Map<string, Set<string>>();
  for (let index = world.memories.length - 1; index >= 0; index--) {
    const memory = world.memories[index];
    const count = counts.get(memory.npcId) ?? 0;
    counts.set(memory.npcId, count + 1);
    if (count >= 48 && !retained.has(memory.eventId)) {
      archived.push(memory);
      const ids = archivedByNpc.get(memory.npcId) ?? new Set<string>();
      ids.add(memory.eventId);
      archivedByNpc.set(memory.npcId, ids);
      continue;
    }
    memories.push(memory);
    const ids = activeByNpc.get(memory.npcId) ?? new Set<string>();
    ids.add(memory.eventId);
    activeByNpc.set(memory.npcId, ids);
  }
  if (!archived.length) return { world, archived };
  const npcs = world.npcs.map(npc => {
    const oldIds = archivedByNpc.get(npc.id);
    if (!oldIds) return npc;
    const activeIds = activeByNpc.get(npc.id);
    return { ...npc, memoryEventIds: npc.memoryEventIds.filter(id => !oldIds.has(id) || activeIds?.has(id)) };
  });
  return { world: { ...world, npcs, memories: memories.reverse() }, archived: archived.reverse() };
}
