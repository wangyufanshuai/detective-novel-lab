import { createHash } from "node:crypto";
import { casePackDay, casePackReady } from "@/packages/engine/src/case-pack";
import { RIVERBEND_CASES } from "@/packages/engine/src/riverbend-case";
import { residentLifePlayerActivity } from "@/packages/engine/src/town/resident-life";
import { residentWorkPlayerView, townAbsoluteMinute } from "@/packages/engine/src/town/resident-work";
import type { WorldEvent } from "@/packages/engine/src/world-types";
import { ControlRoomError, type ControlSession, type ControlWorld } from "./control-room-store";
import { worldRepository } from "./repository";
import { projectControlM2a } from "./control-room-m2a";
import { readControlM2a } from "./control-room-m2a";
import { projectControlM2b } from "./control-room-m2b";

export const clockAt = (minute: number) => ({
  day: Math.floor(minute / 1440) + 1,
  time: [Math.floor((minute % 1440) / 60), minute % 60].map(value => String(value).padStart(2, "0")).join(":"),
});
export function controlLimit(name: string, fallback: number, maximum: number) {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : fallback;
}
const publicId = (id: string) => createHash("sha256").update(id).digest("hex").slice(0, 24);
const byTime = (a: { day: number; time: string }, b: { day: number; time: string }) =>
  a.day - b.day || a.time.localeCompare(b.time);

export function visibleControlEvent(world: ControlWorld, event: WorldEvent) {
  if (event.hidden || event.tags.includes("riverbend-authored-history")) return null;
  const actors = event.actorIds.map(id => world.npcs.find(npc => npc.id === id));
  const place = world.locations.find(location => location.id === event.locationId);
  if (!place || !actors.length || actors.some(npc => !npc)) return null;
  const names = actors.map(npc => npc!.name).join("、");
  let description: string;
  if (event.type === "move" && event.tags.includes("road_arrival")) description = "抵达" + place.name;
  else if (event.type === "conversation" && (event.tags.includes("life_started") || event.tags.includes("life_completed") || event.tags.includes("life_interrupted"))) {
    description = event.tags.includes("life_started") ? "开始交谈" : "结束交谈";
  } else if (event.type === "work" && event.tags.some(tag => ["work_started", "work_completed", "work_interrupted"].includes(tag))) {
    description = event.tags.includes("work_started") ? "开始处理工作" : "停下工作";
  } else if (event.type === "work" && event.tags.includes("occupation") && event.tags.includes("life_started")) description = "开始日常事务";
  else if (event.type === "obtain_item" && event.tags.includes("daily_delivery")) description = "收到日常待办材料";
  else return null;
  return { id: publicId(event.id), day: event.day, time: event.time, placeId: place.id, actorIds: [...event.actorIds], summary: names + description + "。" };
}

export function readyStatements(world: ControlWorld, residentId: string) {
  const runtime = world.persistentRuntime;
  return RIVERBEND_CASES.flatMap(pack => {
    const text = pack.statements[residentId];
    return text && casePackReady(pack, { day: runtime.currentDay, currentTime: runtime.currentTime })
      ? [{ key: pack.key, day: casePackDay(pack), text }] : [];
  });
}

export function publicRelations(world: ControlWorld, residentId: string) {
  const labels = { friend: "朋友", family: "家人", rival: "对手" };
  const npc = world.npcs.find(person => person.id === residentId);
  const relations = Object.entries(npc?.relationships ?? {});
  return relations.flatMap(([id, label]) => label === "debt" || label === "secret"
    ? [] : [{ residentId: id, label: labels[label] }]);
}

type Memory = { id: string; day: number; time: string; placeId: string | null; summary: string; confidence: number };
export function controlMemories(world: ControlWorld, residentId: string): Memory[] {
  const residentSecret = world.npcs.find(npc => npc.id === residentId)?.secret || "";
  const safeText = (text: string) => residentSecret && text.includes(residentSecret) ? "我不愿把这部分私人经历公开。" : text;
  const authored = readyStatements(world, residentId).flatMap(({ key, text, day }): Memory[] => {
    if (key === "seventh-minute" && residentId === "rb-song-tang") return [
      { id: "memory-first-song-1", day, time: "07:11", placeId: "cafe", summary: "我从咖啡馆看见周砚抱着长纸筒离开书店。钟楼显示七点十一分。", confidence: 0.8 },
      { id: "memory-first-song-2", day, time: "07:28", placeId: "books", summary: "我送咖啡时见展台上是描图纸。钟楼显示七点二十八分。", confidence: 0.8 },
    ];
    // 08:00 is the day the account becomes available, not a corrected event time.
    return [{ id: "memory-account-" + key, day, time: "08:00", placeId: null, summary: safeText(text), confidence: 0.7 }];
  });
  const owned = world.memories.filter(memory => memory.npcId === residentId).slice(-40);
  const events = new Map(worldRepository.getEventsById(world.id, owned.map(memory => memory.eventId)).map(event => [event.id, event]));
  const live = owned.flatMap((memory): Memory[] => {
    const event = events.get(memory.eventId);
    const visible = event && visibleControlEvent(world, event);
    return visible && visible.actorIds.includes(residentId) ? [{
      id: publicId(memory.id), day: visible.day, time: visible.time, placeId: visible.placeId,
      summary: visible.summary, confidence: memory.confidence,
    }] : [];
  });
  return [...authored, ...live].sort(byTime).slice(-10).reverse();
}

export function projectControlDossier({ world, db, row }: ControlSession, residentId: string) {
  const resident = world.npcs.find(npc => npc.id === residentId && npc.alive);
  if (!resident) throw new ControlRoomError("RESIDENT_NOT_FOUND", "这位居民不在河湾。", 404);
  const asks = db.prepare("select public_json from town_control_asks where session_id = ? and resident_id = ? and public_json is not null order by rowid desc limit 40")
    .all(row.id, residentId) as { public_json: string }[];
  return {
    schema: "control-dossier.v1" as const, residentId,
    publicBio: resident.name + "是河湾的" + resident.role + "。",
    memories: controlMemories(world, residentId), relations: publicRelations(world, residentId),
    asks: asks.reverse().map(ask => JSON.parse(ask.public_json) as ControlAskRecord),
    m2a: (() => { const state = projectControlM2a({ world, db, row }, residentId); return { items: state.items.filter(item => item.ownerId === residentId || item.holderId === residentId), money: state.money[residentId] ?? 0, debts: state.debts.filter(debt => debt.lenderId === residentId || debt.borrowerId === residentId), needs: state.needs[residentId], emotions: state.emotions[residentId], recentDecision: state.recentDecision }; })(),
    m2b: projectControlM2b({ world, db, row }, residentId),
  };
}

export type ControlAskRecord = {
  id: string; at: { day: number; time: string }; question: string;
  answer: string | null; source: "model" | "offline"; blocked: boolean;
};

export function controlAskBudget({ db, row, world }: ControlSession) {
  const count = db.prepare("select count(*) as count from town_control_asks where session_id = ? and day = ? and charged = 1")
    .get(row.id, world.persistentRuntime.currentDay) as { count: number };
  return Math.max(0, controlLimit("CONTROL_ASKS_PER_DAY", 20, 1000) - count.count);
}

export function projectControl(owned: ControlSession) {
  const { world, row } = owned;
  const runtime = world.persistentRuntime;
  const map = runtime.mapPacks?.find(pack => pack.manifest.id === runtime.currentMapPackId);
  if (!map) throw new ControlRoomError("MAP_UNAVAILABLE", "河湾地图暂时无法恢复。");
  const places = map.locations.map(({ id, name, kind, x, y }) => ({
    id, name, kind: kind === "work" || kind === "home" ? kind : "public" as const, x: x ?? 0, y: y ?? 0,
  }));
  const minute = townAbsoluteMinute(runtime), end = minute + (runtime.maxTicks - runtime.tick) * runtime.tickIntervalMinutes;
  const residents = world.npcs.filter(npc => npc.alive).map(({ id, name, role }) => {
    const journey = runtime.dailyRoutine?.journeys[id];
    const from = places.find(place => place.id === runtime.agentStates.find(agent => agent.npcId === id)?.locationId);
    const to = journey && places.find(place => place.id === journey.to);
    const road = journey && map.connections.find(edge =>
      (edge.from === journey.from && edge.to === journey.to) || (edge.from === journey.to && edge.to === journey.from));
    if (journey && road && from && to) {
      const fraction = (road.travelMinutes - journey.remainingMinutes) / road.travelMinutes;
      return { id, name, role, placeId: null, x: from.x + fraction * (to.x - from.x), y: from.y + fraction * (to.y - from.y),
        activity: "在路上", heading: { placeId: to.id, arrivesBy: clockAt(minute + journey.remainingMinutes).time } };
    }
    const work = residentWorkPlayerView(runtime, id);
    const activity = residentLifePlayerActivity(runtime, id)?.label || (work?.status !== "idle" ? work?.label : undefined) || "按日程活动";
    return { id, name, role, placeId: from?.id ?? null, x: from?.x ?? 0, y: from?.y ?? 0, activity };
  });
  const events = worldRepository.getTownPlayEvents(world.id, [], 300)
    .flatMap(event => visibleControlEvent(world, event) ?? []).sort(byTime).slice(-80).reverse();
  const nextDay = runtime.currentDay * 1440;
  return {
    schema: "control-observation.v1" as const, sessionRevision: row.revision, worldRevision: runtime.commandRevision ?? 0,
    clock: { ...clockAt(minute), tick: runtime.tick, tickMinutes: runtime.tickIntervalMinutes, endsAt: clockAt(end) },
    places, residents, events: [...events, ...projectControlM2a(owned).events].sort(byTime).slice(-80),
    m2a: projectControlM2a(owned),
    askBudget: { remaining: controlAskBudget(owned), resetsAt: nextDay <= end ? clockAt(nextDay) : null },
  };
}

export function projectControlCausal(owned: ControlSession, eventId: string) {
  const state = readControlM2a(owned);
  const event = state.actionLedger.find(item => item.id === eventId);
  if (!event) throw new ControlRoomError("EVENT_NOT_FOUND", "找不到这条公开事件。", 404);
  const decision = state.decisions.find(item => item.id === event.decisionId);
  const actorId = event.actorIds[0];
  const rawNeeds = state.needs[actorId];
  return { schema: "control-causal-chain.v1", event: { id: event.id, summary: event.publicSummary, day: event.day, time: event.time, placeId: event.locationId, actorIds: event.actorIds, changesWorld: event.changesWorld, decisionId: event.decisionId, ...(event.refusal ? { refusal: event.refusal } : {}) }, decision: decision ? { id: decision.id, residentId: decision.npcId, actionKind: decision.actionKind, reason: decision.reason, source: decision.source } : null, context: { needs: { hunger: rawNeeds.hunger, energy: rawNeeds.energy, loneliness: rawNeeds.loneliness, money: rawNeeds.moneyPressure }, money: state.money[actorId] ?? 0, debts: state.debts.filter(debt => debt.lenderId === actorId || debt.borrowerId === actorId), presentResidentIds: event.witnessIds } };
}
