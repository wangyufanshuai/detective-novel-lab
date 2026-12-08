/** Real control-room backend (Codex M1, docs/cases/m1-backend-delivery.md).
 * Envelope follows the existing v1 routes: `{ ok, data, error: { code, message } }`.
 * A missing session is 401 SESSION_MISSING; a 404 means the route itself is absent. */
import {
  ControlError, type AdvanceMinutes, type AskRecord, type CauseChain, type ClockStamp, type ControlEvent, type ControlObservation, type ControlSource, type ResidentDossier, type ResidentWorld
} from "./control-types";

const endpoint = "/api/v1/town-play/control";

/** Dev/test-only referee hooks the backend accepts on `ask`; production answers them with 404. */
export type MockAnswer = "offline" | "leakage" | "truth" | "fabrication";

async function call<T>(body?: unknown, query = ""): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint + query, {
      method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    });
  } catch { throw new ControlError("NETWORK", "连不上河湾，请稍后再试。"); }
  const result = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null;
  // Next answers an absent route with an HTML 404; the control route's own errors are JSON.
  if (response.status === 404 && !result) throw new ControlError("BACKEND_MISSING", "控制室后端还没就绪。");
  if (!response.ok || !result?.ok) throw new ControlError(result?.error?.code ?? `HTTP_${response.status}`, result?.error?.message ?? "河湾没有回应。");
  return result.data as T;
}

// The backend accepts action ids matching /^[a-zA-Z0-9_-]{1,120}$/.
const actionId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `a-${Date.now()}-${Math.random().toString(36).slice(2)}`);

type AskResponse = { observation: ControlObservation; dossier: ResidentDossier; record: AskRecord } | { blocked: true };

function normalizeEvent(event: ControlEvent & { locationId?: string | null; refusal?: unknown }): ControlEvent {
  return {
    id: event.id, day: event.day, time: event.time, placeId: event.placeId ?? event.locationId ?? null,
    actorIds: event.actorIds ?? [], summary: event.summary, changesWorld: event.changesWorld,
    decisionId: event.decisionId, refusal: typeof event.refusal === "object" && event.refusal !== null ? event.refusal as ControlEvent["refusal"] : event.refusal,
    ...(event.params ? { params: event.params } : {})
  };
}

function normalizeObservation(value: ControlObservation & { m2a?: { events?: unknown[] } }): ControlObservation {
  const events = (value.events ?? []).map(event => normalizeEvent(event as ControlEvent));
  return { ...value, events };
}

function normalizeWorld(value: Record<string, unknown>): ResidentWorld {
  const m2a = value.m2a as Record<string, unknown> | undefined;
  if (!m2a) return value as unknown as ResidentWorld;
  const emotions = m2a.emotions as Record<string, { value: number; reasonEventId?: string | null }> | undefined;
  const residentId = String(value.residentId ?? "");
  const emotion = emotions?.[residentId];
  const rawNeeds = (m2a.needs ?? {}) as Record<string, unknown>;
  const needs = {
    hunger: Number(rawNeeds.hunger ?? 0), energy: Number(rawNeeds.energy ?? 0), loneliness: Number(rawNeeds.loneliness ?? 0),
    money: Number(rawNeeds.money ?? rawNeeds.moneyPressure ?? 0)
  };
  const recent = m2a.recentDecision as Record<string, unknown> | null;
  return {
    money: Number(m2a.money ?? 0), items: ((m2a.items ?? []) as Array<Record<string, unknown>>).map(item => ({ id: String(item.id), label: String(item.label), ownerId: String(item.ownerId ?? residentId) })), debts: (m2a.debts ?? []) as ResidentWorld["debts"],
    needs, mood: { valence: emotion?.value ?? 0, causeEventId: emotion?.reasonEventId ?? null },
    lastDecision: recent ? { id: String(recent.id), residentId: String(recent.residentId ?? recent.npcId ?? residentId), at: recent.at as ClockStamp, actionKind: String(recent.actionKind), label: String(recent.label ?? recent.actionKind), reason: String(recent.reason ?? ""), source: (recent.source as "model" | "rules" | "fallback") ?? "rules" } : null
  };
}

function normalizeDossier(value: ResidentDossier & { m2a?: Record<string, unknown> }): ResidentDossier {
  return { ...value, world: value.world ?? normalizeWorld(value as unknown as Record<string, unknown>) };
}

function normalizeCause(value: Record<string, unknown>): CauseChain {
  const event = value.event as Record<string, unknown>;
  const decision = value.decision as Record<string, unknown> | null;
  const context = value.context as Record<string, unknown> | null;
  const rawNeeds = (context?.needs ?? {}) as Record<string, unknown>;
  const needs = { hunger: Number(rawNeeds.hunger ?? 0), energy: Number(rawNeeds.energy ?? 0), loneliness: Number(rawNeeds.loneliness ?? 0), money: Number(rawNeeds.money ?? rawNeeds.moneyPressure ?? 0) };
  return {
    schema: "control-causal-chain.v1", eventId: String(value.eventId), links: [{
      event: normalizeEvent({ id: String(event.id), day: Number(event.day), time: String(event.time), placeId: (event.placeId as string | null) ?? null, actorIds: (event.actorIds as string[]) ?? [], summary: String(event.summary), changesWorld: Boolean(event.changesWorld), decisionId: (decision?.id as string | null) ?? null, refusal: event.refusal as ControlEvent["refusal"] }),
      decisions: decision ? [{ id: String(decision.id), residentId: String(decision.residentId), at: { day: Number(event.day), time: String(event.time) }, actionKind: String(decision.actionKind), label: String(decision.actionKind), reason: String(decision.reason), source: (decision.source as "model" | "rules" | "fallback") ?? "rules" }] : [],
      context: context ? { placeId: (event.placeId as string | null) ?? null, presentIds: (context.presentResidentIds as string[]) ?? [], needs, money: Number(context.money ?? 0) } : null
    }]
  };
}

/** One observe-or-start in flight per page. React's development mode mounts the
 * room twice; without this, a visitor with no cookie would start two worlds and
 * orphan the first. */
let observing: Promise<ControlObservation> | null = null;
function observeOrStart() {
  observing ??= (async () => {
    try { return await call<ControlObservation>(); }
    catch (error) {
      if (!(error instanceof ControlError) || error.code !== "SESSION_MISSING") throw error;
      return call<ControlObservation>({ command: "start", actionId: actionId() });
    }
  })().finally(() => { observing = null; });
  return observing;
}

export function createServerSource(options: { mockAnswer?: MockAnswer } = {}): ControlSource {
  let worldRevision = 0, sessionRevision = 0;
  const keep = (observation: ControlObservation) => { worldRevision = observation.worldRevision; sessionRevision = observation.sessionRevision; return observation; };
  const dossier = async (residentId: string) => normalizeDossier(await call<ResidentDossier & { m2a?: Record<string, unknown> }>(undefined, `?dossier=${encodeURIComponent(residentId)}`));
  return {
    kind: "server",
    async observe() { return keep(normalizeObservation(await observeOrStart())); },
    async advance(minutes: AdvanceMinutes) {
      return keep(normalizeObservation(await call<ControlObservation>({ command: "advance", actionId: actionId(), minutes, expectedWorldRevision: worldRevision, expectedSessionRevision: sessionRevision })));
    },
    dossier,
    async ask(residentId: string, question: string) {
      const result = await call<AskResponse>({ command: "ask", actionId: actionId(), residentId, question, ...(options.mockAnswer ? { mockAnswer: options.mockAnswer } : {}) });
      if (!("blocked" in result)) { const normalized = { ...result, observation: normalizeObservation(result.observation), dossier: normalizeDossier(result.dossier) }; keep(normalized.observation); return normalized; }
      // A blocked answer comes back as `{ blocked: true }` alone; the dossier keeps a record without the text.
      const [observation, fresh] = await Promise.all([call<ControlObservation>(), dossier(residentId)]);
      keep(normalizeObservation(observation));
      const record = [...fresh.asks].reverse().find(item => item.blocked && item.question === question.trim());
      if (!record) throw new ControlError("ASK_LOST", "这一问没有留下记录，请再问一次。");
      return { observation: normalizeObservation(observation), dossier: normalizeDossier(fresh), record };
    },
    async cause(eventId: string) {
      const result = await call<Record<string, unknown>>(undefined, `?causal=${encodeURIComponent(eventId)}`);
      return normalizeCause(result);
    }
  };
}
