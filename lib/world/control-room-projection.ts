import type { ControlSession } from "./control-room-store";

export function controlLimit(name: string, fallback: number, maximum: number) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;
}

export function projectControl({ world, row }: ControlSession) {
  const runtime = world.persistentRuntime;
  const places = world.locations.map(({ id, name, kind, x, y }) => ({ id, name, kind, x: x ?? 0, y: y ?? 0 }));
  return {
    schema: "control-observation.v1" as const,
    sessionRevision: row.revision, worldRevision: runtime.commandRevision ?? 0,
    clock: { day: runtime.currentDay, time: runtime.currentTime, tick: runtime.tick, tickMinutes: runtime.tickIntervalMinutes, endsAt: { day: 4, time: "08:00" } },
    places,
    residents: world.npcs.filter(npc => npc.alive).map(({ id, name, role }) => {
      const place = places.find(location => location.id === runtime.agentStates.find(agent => agent.npcId === id)?.locationId);
      return { id, name, role, placeId: place?.id ?? null, x: place?.x ?? 0, y: place?.y ?? 0, activity: "按日程行动" };
    }),
    events: [],
    askBudget: { remaining: controlLimit("CONTROL_ASKS_PER_DAY", 20, 1000), resetsAt: { day: 2, time: "00:00" } },
  };
}
