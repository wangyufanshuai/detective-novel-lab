/** Codex's M2-a wire format (docs/cases/m2a-backend-delivery.md) turned into the
 * control room's view types. The view types came first, on the fixture; the backend
 * named things its own way, so this is the one place that knows both. Nothing here
 * invents a value: a field the backend leaves out stays out, and the contract check
 * reports it. */
import type { CauseChain, ClockStamp, ControlDecision, ControlEvent, ControlObservation, ResidentDossier, ResidentNeeds, ResidentWorld } from "./control-types";

export type WireNeeds = { hunger: number; energy: number; loneliness: number; moneyPressure: number };
export type WireEmotion = { value: number; reasonEventId: string | null };
export type WireDecision = { id: string; npcId: string; actionKind: string; reason: string; source: ControlDecision["source"]; tick: number };
export type WireItem = { id: string; kind: string; label: string; ownerId: string | null; holderId: string | null; locationId: string | null };
export type WireDebt = { id: string; lenderId: string; borrowerId: string; amount: number; remaining: number; dueDay: number; sourceEventId: string };
export type WireEvent = Omit<ControlEvent, "refusal"> & { params?: Record<string, unknown>; refusal?: { reason: string; byNpcId?: string } };
export type WireObservation = Omit<ControlObservation, "events"> & {
  events: WireEvent[];
  m2a?: { items: WireItem[]; money: Record<string, number>; debts: WireDebt[]; needs: Record<string, WireNeeds>; emotions: Record<string, WireEmotion>; recentDecision: WireDecision | null; events: WireEvent[] };
};
export type WireDossier = Omit<ResidentDossier, "world"> & {
  m2a?: { items: WireItem[]; money: number; debts: WireDebt[]; needs: WireNeeds; emotions: WireEmotion; recentDecision: WireDecision | null };
  m2b?: ResidentDossier["m2b"];
};
export type WireCausal = {
  schema: "control-causal-chain.v1";
  event: { id: string; summary: string; day: number; time: string; changesWorld: boolean };
  decision: { id: string; residentId: string; actionKind: string; reason: string; source: ControlDecision["source"] } | null;
  context: { needs: WireNeeds; money: number; debts: WireDebt[]; presentResidentIds: string[] };
};

/** Chinese names of the registry's actions (packages/engine/src/town/action-ledger.ts). */
const ACTION_LABEL: Record<string, string> = {
  move: "去别处", work: "工作", rest: "休息", sleep: "睡觉", eat: "吃饭", buy: "买东西", sell: "卖东西", talk: "闲聊",
  "borrow-money": "借钱", "repay-money": "还钱", "give-item": "送东西", "request-help": "求助", "relay-message": "托人传话", argue: "争执"
};
const actionLabel = (kind: string) => ACTION_LABEL[kind] ?? kind;

const needs = (wire: WireNeeds): ResidentNeeds => ({ hunger: wire.hunger, energy: wire.energy, loneliness: wire.loneliness, money: wire.moneyPressure });

export function adaptEvent(wire: WireEvent): ControlEvent {
  const event: ControlEvent = { id: wire.id, day: wire.day, time: wire.time, placeId: wire.placeId, actorIds: wire.actorIds, summary: wire.summary };
  if (wire.changesWorld !== undefined) event.changesWorld = wire.changesWorld;
  if (wire.decisionId !== undefined) event.decisionId = wire.decisionId;
  if (wire.refusal) event.refusal = true;
  return event;
}

/** Remembers when each decision was acted on, since a decision itself carries only a tick. */
export function createM2aAdapter() {
  const events = new Map<string, ControlEvent>(), decidedAt = new Map<string, ClockStamp>();
  const remember = (event: ControlEvent) => {
    events.set(event.id, event);
    if (event.decisionId && !decidedAt.has(event.decisionId)) decidedAt.set(event.decisionId, { day: event.day, time: event.time });
  };
  const decision = (wire: { id: string; actionKind: string; reason: string; source: ControlDecision["source"] }, residentId: string): ControlDecision => {
    const at = decidedAt.get(wire.id);
    return { id: wire.id, residentId, ...(at ? { at } : {}), actionKind: wire.actionKind, label: actionLabel(wire.actionKind), reason: wire.reason, source: wire.source };
  };

  return {
    observation(wire: WireObservation): ControlObservation {
      const { m2a, events: wireEvents, ...rest } = wire;
      const adapted = wireEvents.map(adaptEvent);
      for (const event of [...(m2a?.events ?? []).map(adaptEvent), ...adapted]) remember(event);
      return { ...rest, events: adapted };
    },
    dossier(wire: WireDossier): ResidentDossier {
      const { m2a, ...rest } = wire;
      if (!m2a) return rest;
      const world: ResidentWorld = {
        money: m2a.money,
        items: m2a.items.map(item => ({ id: item.id, label: item.label, ownerId: item.ownerId, holderId: item.holderId, placeId: item.locationId })),
        debts: m2a.debts.map(debt => ({ ...debt })),
        needs: needs(m2a.needs),
        mood: { valence: m2a.emotions.value, causeEventId: m2a.emotions.reasonEventId },
        lastDecision: m2a.recentDecision ? decision(m2a.recentDecision, m2a.recentDecision.npcId) : null
      };
      return { ...rest, world, ...(wire.m2b ? { m2b: wire.m2b } : {}) };
    },
    /** The backend answers one link: the event, its decision, and the actor's state. */
    cause(wire: WireCausal): CauseChain {
      const known = events.get(wire.event.id);
      const event: ControlEvent = known ?? {
        id: wire.event.id, day: wire.event.day, time: wire.event.time, placeId: null,
        actorIds: wire.decision ? [wire.decision.residentId] : [], summary: wire.event.summary, changesWorld: wire.event.changesWorld
      };
      if (wire.decision && !decidedAt.has(wire.decision.id)) decidedAt.set(wire.decision.id, { day: wire.event.day, time: wire.event.time });
      return {
        schema: "control-cause.v0", eventId: wire.event.id,
        links: [{
          event,
          decisions: wire.decision ? [decision(wire.decision, wire.decision.residentId)] : [],
          context: { placeId: event.placeId, presentIds: wire.context.presentResidentIds, needs: needs(wire.context.needs), money: wire.context.money }
        }]
      };
    }
  };
}
