import { createHash } from "node:crypto";
import type { NPCProfile, WorldEvent, WorldLocation, WorldState } from "../world-types";

export type M2aActionGroup = "daily" | "social" | "gray";
export type M2aActionId = "move" | "work" | "rest" | "sleep" | "eat" | "buy" | "sell" | "talk" | "borrow-money" | "repay-money" | "give-item" | "request-help" | "relay-message" | "argue" | "observe" | "investigate" | "seek-alibi" | "confront" | "hide-trace" | "spread-rumor" | "pressure" | "cover-up" | "obtain-resource";
export type M2aItem = { id: string; kind: string; label: string; ownerId: string | null; holderId: string | null; locationId: string | null };
export type M2aDebt = { id: string; lenderId: string; borrowerId: string; amount: number; remaining: number; dueDay: number; sourceEventId: string };
export type M2aNeeds = { hunger: number; energy: number; loneliness: number; moneyPressure: number };
export type M2aEmotion = { value: number; reasonEventId: string | null };
export type M2aRelationship = { legacy: string; trust: number; closeness: number };
export type M2aDelta = { path: string; before: unknown; after: unknown; amount?: number };
export type M2aActionEvent = WorldEvent & { actionKind: M2aActionId; params: Record<string, unknown>; stateDeltas: M2aDelta[]; witnessIds: string[]; decisionId: string; worldRevision: number; changesWorld: boolean; refusal?: { reason: string; byNpcId?: string } };
export type M2aSnapshot = { world: WorldState; items: M2aItem[]; money: Record<string, number>; debts: M2aDebt[]; needs: Record<string, M2aNeeds>; emotions: Record<string, M2aEmotion>; relationships: Record<string, Record<string, M2aRelationship>>; worldRevision: number; currentDay: number; currentTime: string };
export type M2aWorldState = M2aSnapshot & { initialSnapshot: M2aSnapshot; actionLedger: M2aActionEvent[]; decisions: Array<{ id: string; npcId: string; actionKind: M2aActionId; reason: string; source: "model" | "rules" | "fallback"; tick: number }> };
export type M2aActionInput = { actionKind: M2aActionId; actorId: string; targetNpcId?: string; targetLocationId?: string; itemId?: string; amountCents?: number; actionId: string; worldRevision: number; reason?: string; source?: "model" | "rules" | "fallback" };
export type M2aActionResult = { accepted: boolean; state: M2aWorldState; event: M2aActionEvent; refusal?: { reason: string; byNpcId?: string } };
export type M2aActionDefinition = { id: M2aActionId; group: M2aActionGroup; label: string; enabled: boolean; mutual?: boolean; parameterSources: string[]; canStart: (state: M2aWorldState, input: M2aActionInput) => { legal: boolean; reason?: string }; settle: (state: M2aWorldState, input: M2aActionInput) => M2aActionResult };

const gray = new Set<M2aActionId>(["confront", "hide-trace", "spread-rumor", "pressure", "cover-up", "obtain-resource", "observe", "investigate", "seek-alibi"]);
function clone<T>(value: T): T { return structuredClone(value); }
const stable = (value: unknown) => JSON.stringify(value, Object.keys(value as object).sort());
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));
const actor = (state: M2aWorldState, id: string) => state.world.npcs.find(npc => npc.id === id);
const location = (state: M2aWorldState, id: string | undefined) => state.world.locations.find(place => place.id === id);
const accountId = (state: M2aWorldState, id: string) => id;
const setPath = (state: M2aWorldState, path: string, value: unknown, deltas: M2aDelta[]) => {
  const [root, id, field] = path.split(".");
  const target = (state as unknown as Record<string, unknown>)[root] as Record<string, Record<string, unknown>>;
  const before = target[id]?.[field];
  target[id] ??= {};
  target[id][field] = value;
  deltas.push({ path, before, after: value, amount: typeof before === "number" && typeof value === "number" ? value - before : undefined });
};
const eventClock = (state: M2aWorldState) => ({ day: state.currentDay, time: state.currentTime });
function witnesses(state: M2aWorldState, actorId: string, locationId: string) {
  const runtime = (state.world as WorldState & { persistentRuntime?: { agentStates?: Array<{ npcId: string; locationId: string }> } }).persistentRuntime;
  return state.world.npcs.filter(npc => npc.id !== actorId && state.world.locations.some(place => place.id === locationId) && runtime?.agentStates?.some(agent => agent.npcId === npc.id && agent.locationId === locationId)).map(npc => npc.id);
}
function makeEvent(state: M2aWorldState, input: M2aActionInput, summary: string, locationId: string, deltas: M2aDelta[], refusal?: M2aActionEvent["refusal"]): M2aActionEvent {
  const eventId = `m2a-${state.world.id}-${input.actionId}`;
  const decisionId = `m2a-decision-${input.actionId}`;
  const npc = actor(state, input.actorId);
  return { id: eventId, worldId: state.world.id, ...eventClock(state), type: input.actionKind === "argue" ? "conflict" : input.actionKind === "move" ? "move" : input.actionKind === "talk" ? "conversation" : "work", actorIds: [input.actorId, ...(input.targetNpcId ? [input.targetNpcId] : [])], locationId, summary, publicSummary: summary, hidden: false, relatedCharacterIds: [input.actorId, ...(input.targetNpcId ? [input.targetNpcId] : [])], tags: ["m2a", input.actionKind, ...(refusal ? ["refused"] : [])], actionKind: input.actionKind, params: { ...input, actionId: undefined }, stateDeltas: deltas, witnessIds: witnesses(state, input.actorId, locationId), decisionId, worldRevision: state.worldRevision + 1, changesWorld: input.actionKind !== "move" && deltas.length > 0, ...(refusal ? { refusal } : {}) };
}
function legal(state: M2aWorldState, input: M2aActionInput) {
  const definition = actionById(input.actionKind);
  if (!definition) return { legal: false, reason: "unknown-action" };
  if (!definition.enabled) return { legal: false, reason: "gray-action-disabled" };
  if (input.worldRevision !== state.worldRevision) return { legal: false, reason: "stale-world-revision" };
  if (!actor(state, input.actorId)) return { legal: false, reason: "actor-not-found" };
  return definition.canStart(state, input);
}
function simpleLocation(state: M2aWorldState, input: M2aActionInput) { return input.targetLocationId || actor(state, input.actorId)?.homeLocationId || state.world.locations[0].id; }
function simpleAction(id: M2aActionId, group: M2aActionGroup, label: string, source: string[], settle: (state: M2aWorldState, input: M2aActionInput, locationId: string, deltas: M2aDelta[]) => void, options: Partial<Pick<M2aActionDefinition, "mutual">> = {}): M2aActionDefinition {
  return { id, group, label, enabled: !gray.has(id), parameterSources: source, ...(options.mutual ? { mutual: true } : {}), canStart: (state, input) => ({ legal: Boolean(actor(state, input.actorId)) && (!input.targetLocationId || Boolean(location(state, input.targetLocationId))), reason: "invalid-parameter" }), settle: (state, input) => { const next = clone(state); const deltas: M2aDelta[] = []; const place = simpleLocation(next, input); settle(next, input, place, deltas); const event = makeEvent(next, input, `${actor(next, input.actorId)?.name || input.actorId}${label}。`, place, deltas); next.actionLedger.push(event); next.worldRevision++; next.decisions.push({ id: event.decisionId, npcId: input.actorId, actionKind: id, reason: input.reason || label, source: input.source || "rules", tick: next.worldRevision }); return { accepted: true, state: next, event }; } };
}

const definitions: M2aActionDefinition[] = [
  simpleAction("move", "daily", "前往新的地点", ["known-locations"], (state, input, place, deltas) => { const runtime = (state.world as WorldState & { persistentRuntime?: { agentStates?: Array<{ npcId: string; locationId: string }> } }).persistentRuntime; const agent = runtime?.agentStates?.find(item => item.npcId === input.actorId); if (agent) { deltas.push({ path: `agentStates.${input.actorId}.locationId`, before: agent.locationId, after: place }); agent.locationId = place; } }),
  simpleAction("work", "daily", "开始工作", ["scheduled-location"], (state, input, place, deltas) => { const before = state.money[input.actorId] || 0; state.money[input.actorId] = before + 100; deltas.push({ path: `money.${input.actorId}`, before, after: state.money[input.actorId], amount: 100 }); }),
  simpleAction("rest", "daily", "休息", ["home-or-current-location"], (state, input, _place, deltas) => { setPath(state, `needs.${input.actorId}.energy`, clamp((state.needs[input.actorId]?.energy ?? 50) + 12, 0, 100), deltas); }),
  simpleAction("sleep", "daily", "睡觉", ["home"], (state, input, _place, deltas) => { setPath(state, `needs.${input.actorId}.energy`, 90, deltas); }),
  simpleAction("eat", "daily", "吃饭", ["open-food-place"], (state, input, _place, deltas) => { setPath(state, `needs.${input.actorId}.hunger`, clamp((state.needs[input.actorId]?.hunger ?? 50) - 30, 0, 100), deltas); }),
  simpleAction("buy", "daily", "购买物品", ["open-shop", "shop-inventory"], (state, input, _place, deltas) => { if (!input.itemId) return; const item = state.items.find(entry => entry.id === input.itemId); if (item) { const before = item.ownerId; item.ownerId = input.actorId; deltas.push({ path: `items.${item.id}.ownerId`, before, after: item.ownerId }); } }),
  simpleAction("sell", "daily", "出售物品", ["owned-items", "open-shop"], (state, input, _place, deltas) => { if (!input.itemId) return; const item = state.items.find(entry => entry.id === input.itemId); if (item) { const before = item.ownerId; item.ownerId = input.targetNpcId || null; deltas.push({ path: `items.${item.id}.ownerId`, before, after: item.ownerId }); } }),
  simpleAction("talk", "social", "与街坊闲聊", ["present-residents"], (state, input, _place, deltas) => { if (!input.targetNpcId) return; const before = state.relationships[input.actorId]?.[input.targetNpcId]?.closeness ?? 0; const after = clamp(before + 1, -100, 100); state.relationships[input.actorId] ??= {}; state.relationships[input.actorId][input.targetNpcId] ??= { legacy: "friend", trust: 5, closeness: 0 }; state.relationships[input.actorId][input.targetNpcId].closeness = after; deltas.push({ path: `relationships.${input.actorId}.${input.targetNpcId}.closeness`, before, after, amount: 1 }); }, { mutual: true }),
  simpleAction("borrow-money", "social", "提出借钱", ["present-residents", "lender-with-funds"], (_state, _input, _place, _deltas) => {}, { mutual: true }),
  simpleAction("repay-money", "social", "偿还借款", ["open-debt"], (state, input, _place, deltas) => { const debt = state.debts.find(entry => entry.borrowerId === input.actorId && entry.remaining > 0); if (debt) { const amount = Math.min(debt.remaining, input.amountCents || debt.remaining); const before = debt.remaining; debt.remaining -= amount; deltas.push({ path: `debts.${debt.id}.remaining`, before, after: debt.remaining, amount: -amount }); } }),
  simpleAction("give-item", "social", "赠送物品", ["held-items", "present-residents"], (state, input, _place, deltas) => { const item = state.items.find(entry => entry.id === input.itemId); if (item && input.targetNpcId) { const before = item.ownerId; item.ownerId = input.targetNpcId; deltas.push({ path: `items.${item.id}.ownerId`, before, after: item.ownerId }); } }, { mutual: true }),
  simpleAction("request-help", "social", "请求帮助", ["present-residents"], () => {}, { mutual: true }),
  simpleAction("relay-message", "social", "托人传话", ["present-residents"], () => {}, { mutual: true }),
  simpleAction("argue", "social", "与人争执", ["present-residents"], (state, input, _place, deltas) => { if (input.targetNpcId) { const before = state.emotions[input.actorId]?.value ?? 0; setPath(state, `emotions.${input.actorId}.value`, clamp(before - 8, -100, 100), deltas); } }),
  ...([...gray] as M2aActionId[]).map(id => ({ id, group: "gray" as const, label: id, enabled: false, parameterSources: ["registered-for-future"], canStart: () => ({ legal: false, reason: "gray-action-disabled" }), settle: () => { throw new Error("gray-action-disabled"); } }))
];

export function listM2aActionDefinitions() { return definitions.map(definition => ({ ...definition })); }
export function actionById(id: M2aActionId) { return definitions.find(definition => definition.id === id); }

function initialNeeds(world: WorldState): Record<string, M2aNeeds> { return Object.fromEntries(world.npcs.map(npc => [npc.id, { hunger: 30, energy: 80, loneliness: 30, moneyPressure: 0 }])); }
function initialRelationships(world: WorldState) { return Object.fromEntries(world.npcs.map(npc => [npc.id, Object.fromEntries(Object.entries(npc.relationships).map(([target, legacy]) => [target, { legacy, trust: legacy === "friend" ? 7 : legacy === "rival" || legacy === "debt" ? 3 : 5, closeness: legacy === "friend" ? 6 : 0 }]))])); }
function initialMoney(world: WorldState) { return Object.fromEntries(world.npcs.map(npc => [npc.id, npc.role.includes("老板") || npc.role.includes("店主") ? 5000 : 2500])); }
function snapshot(state: Omit<M2aWorldState, "initialSnapshot" | "actionLedger" | "decisions">): M2aSnapshot { return clone(state); }
export function initializeM2aWorld(world: WorldState): M2aWorldState { const runtime = world as WorldState & { persistentRuntime?: { agentStates?: Array<{ npcId: string; locationId: string }> } }; const state = { world: clone(world), items: [], money: initialMoney(world), debts: [], needs: initialNeeds(world), emotions: Object.fromEntries(world.npcs.map(npc => [npc.id, { value: 0, reasonEventId: null }])), relationships: initialRelationships(world), worldRevision: 0, currentDay: 1, currentTime: "08:00", initialSnapshot: undefined as unknown as M2aSnapshot, actionLedger: [], decisions: [] } as M2aWorldState; state.initialSnapshot = snapshot(state); return state; }

export function applyM2aAction(state: M2aWorldState, input: M2aActionInput): M2aActionResult { const definition = actionById(input.actionKind); const check = legal(state, input); if (!definition || !check.legal) { const locationId = input.targetLocationId || actor(state, input.actorId)?.homeLocationId || state.world.locations[0].id; const event = makeEvent(state, input, `${actor(state, input.actorId)?.name || input.actorId}未能完成${input.actionKind}。`, locationId, [], { reason: check.reason || "illegal-action" }); const next = clone(state); next.actionLedger.push(event); next.worldRevision++; return { accepted: false, state: next, event, refusal: event.refusal }; } if (input.actionKind === "borrow-money" && input.targetNpcId) { const receiver = state.relationships[input.targetNpcId]?.[input.actorId]; if ((receiver?.trust ?? 5) < 4) { const next = clone(state); const event = makeEvent(next, input, `${actor(next, input.targetNpcId)?.name || input.targetNpcId}拒绝了借钱请求。`, simpleLocation(next, input), [], { reason: "receiver-rejected", byNpcId: input.targetNpcId }); next.actionLedger.push(event); next.worldRevision++; return { accepted: false, state: next, event, refusal: event.refusal }; } } return definition.settle(state, input); }

export function advanceM2aMinutes(state: M2aWorldState, minutes: number) { let next = clone(state); const steps = Math.max(1, Math.floor(minutes / 60)); for (let step = 0; step < steps; step++) { for (const npc of next.world.npcs) { const action: M2aActionId = step % 3 === 0 ? "work" : step % 3 === 1 ? "eat" : "rest"; const result = applyM2aAction(next, { actionKind: action, actorId: npc.id, targetLocationId: npc.homeLocationId, actionId: `advance-${next.worldRevision}-${npc.id}`, worldRevision: next.worldRevision, source: "rules" }); next = result.state; } const beforeDay = next.currentDay, beforeTime = next.currentTime; const total = (next.currentDay - 1) * 1440 + Number(next.currentTime.slice(0, 2)) * 60 + Number(next.currentTime.slice(3)) + 60; next.currentDay = Math.floor(total / 1440) + 1; next.currentTime = `${String(Math.floor((total % 1440) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`; const last = next.actionLedger.at(-1); if (last) { last.stateDeltas.push({ path: "clock.currentDay", before: beforeDay, after: next.currentDay }); last.stateDeltas.push({ path: "clock.currentTime", before: beforeTime, after: next.currentTime }); } } return next; }
export function syncM2aFromWorld(state: M2aWorldState, world: WorldState, events: readonly WorldEvent[], day: number, time: string) {
  let next = clone(state); next.world = clone(world); next.currentDay = day; next.currentTime = time;
  for (const event of events) {
    const actorId = event.actorIds[0];
    if (!actorId || !next.world.npcs.some(npc => npc.id === actorId)) continue;
    const actionKind = event.tags.includes("road_arrival") ? "move" : event.tags.includes("work_completed") ? "work" : event.tags.includes("occupation") ? "work" : event.tags.includes("socialize") ? "talk" : (["eat", "sleep", "rest"] as const).find(kind => event.tags.includes(kind));
    if (!actionKind || next.actionLedger.some(item => item.params.sourceEventId === event.id)) continue;
    const result = applyM2aAction(next, { actionKind, actorId, targetLocationId: event.locationId, actionId: `sync-${event.id}`, worldRevision: next.worldRevision, reason: event.summary, source: "rules" });
    next = result.state;
    const synced = next.actionLedger.at(-1);
    if (synced) synced.params.sourceEventId = event.id;
  }
  return next;
}

export function validateM2aInvariants(state: M2aWorldState) { const errors: string[] = []; for (const item of state.items) if ((item.holderId === null) === (item.locationId === null)) errors.push(`item:${item.id}:location-holder-exclusive`); for (const amount of Object.values(state.money)) if (amount < 0) errors.push("money-negative"); for (const debt of state.debts) if (debt.remaining < 0 || debt.remaining > debt.amount) errors.push(`debt:${debt.id}:remaining`); for (const need of Object.values(state.needs)) if (Object.values(need).some(value => value < 0 || value > 100)) errors.push("need-out-of-range"); for (const emotion of Object.values(state.emotions)) if (emotion.value < -100 || emotion.value > 100) errors.push("emotion-out-of-range"); return { ok: errors.length === 0, errors }; }
export function foldM2aLedger(initial: M2aSnapshot, events: M2aActionEvent[]): M2aWorldState { let state = { ...clone(initial), initialSnapshot: clone(initial), actionLedger: [], decisions: [] } as M2aWorldState; for (const event of events) { const next = clone(state); for (const delta of event.stateDeltas) { const parts = delta.path.split("."); if (parts[0] === "needs") { next.needs[parts[1]][parts[2] as keyof M2aNeeds] = delta.after as never; } else if (parts[0] === "emotions") next.emotions[parts[1]].value = delta.after as number; else if (parts[0] === "money") next.money[parts[1]] = delta.after as number; else if (parts[0] === "debts") { const debt = next.debts.find(item => item.id === parts[1]); if (debt) debt.remaining = delta.after as number; } else if (parts[0] === "items") { const item = next.items.find(item => item.id === parts[1]); if (item) item.ownerId = delta.after as string | null; } else if (parts[0] === "relationships" && parts[3] === "closeness") next.relationships[parts[1]][parts[2]].closeness = delta.after as number; else if (parts[0] === "clock" && parts[1] === "currentDay") next.currentDay = delta.after as number; else if (parts[0] === "clock" && parts[1] === "currentTime") next.currentTime = delta.after as string; } next.actionLedger.push(clone(event)); next.decisions.push({ id: event.decisionId, npcId: event.actorIds[0], actionKind: event.actionKind, reason: actionById(event.actionKind)?.label || event.actionKind, source: "rules", tick: event.worldRevision }); next.worldRevision = event.worldRevision; state = next; } return state; }
export function publicM2aState(state: M2aWorldState) { return { items: state.items, money: state.money, debts: state.debts, needs: state.needs, emotions: state.emotions, relationships: state.relationships, worldRevision: state.worldRevision, currentDay: state.currentDay, currentTime: state.currentTime }; }
export function m2aStateHash(state: M2aWorldState) { return hash(publicM2aState(state)); }
export function replayM2a(initial: M2aSnapshot, events: M2aActionEvent[]) { const state = foldM2aLedger(initial, events); return { state, stateHash: m2aStateHash(state) }; }
