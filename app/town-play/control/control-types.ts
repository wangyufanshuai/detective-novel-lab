/** Control-room contract (M1 draft). Mirrors docs/cases/m1-codex-brief.md; the
 * final field names come from Codex's m1-backend-delivery.md. Observer views
 * never carry case truth, authored pre-08:00 history or internal ledgers. */

export type ClockStamp = { day: number; time: string };

export type ControlPlace = { id: string; name: string; kind: "work" | "public" | "home"; x: number; y: number };

export type ControlResident = {
  id: string; name: string; role: string;
  placeId: string | null; x: number; y: number;
  activity: string;
  heading?: { placeId: string; arrivesBy?: string };
};

export type ControlEvent = {
  id: string; day: number; time: string; placeId: string | null; actorIds: string[]; summary: string;
  /** M2 draft (m2a-codex-brief.md §8), optional until Codex's M2-a lands; field names follow its delivery doc. */
  changesWorld?: boolean;
  decisionId?: string | null;
  refusal?: boolean | { reason: string; byNpcId?: string };
  params?: Record<string, unknown>;
};

/** A resident's choice and the reason given for it. `source` says who chose: the model, the rules, or the fallback. */
export type ControlDecision = {
  /** When it was acted on; the backend's decisions carry only a tick, so this is filled from the event when known. */
  id: string; residentId: string; at?: ClockStamp;
  actionKind: string; label: string; reason: string;
  source: "model" | "rules" | "fallback";
};

/** 0–100 each. `money` is the pressure of debts due soon against cash in hand. */
export type ResidentNeeds = { hunger: number; energy: number; loneliness: number; money: number };

/** M2 draft: what a resident holds, owes and wants. Money is in fen (1/100 元). */
export type ResidentWorld = {
  money: number;
  /** Things they own or hold. `holderId` is who has it in hand, `placeId` where it lies when nobody does. */
  items: Array<{ id: string; label: string; ownerId: string | null; holderId?: string | null; placeId?: string | null }>;
  debts: Array<{ id: string; lenderId: string; borrowerId: string; amount: number; remaining: number; dueDay: number; sourceEventId?: string | null }>;
  needs: ResidentNeeds;
  /** −100…100, with the event that last moved it. */
  mood: { valence: number; causeEventId: string | null };
  lastDecision: ControlDecision | null;
};

/** "This event ← whose decision ← what they needed, had and who was there", newest first. */
export type CauseChain = {
  schema: "control-cause.v0" | "control-causal-chain.v1"; eventId: string;
  links: Array<{
    event: ControlEvent;
    decisions: ControlDecision[];
    context: { placeId: string | null; presentIds: string[]; needs: ResidentNeeds; money: number } | null;
  }>;
};

export type AskBudget = { remaining: number; resetsAt: ClockStamp | null };

export type ControlObservation = {
  schema: "control-observation.v1";
  sessionRevision: number; worldRevision: number;
  clock: ClockStamp & { tick: number; tickMinutes: number; endsAt?: ClockStamp };
  places: ControlPlace[];
  residents: ControlResident[];
  events: ControlEvent[];
  askBudget: AskBudget;
};

export type AskRecord = {
  id: string; at: ClockStamp; question: string;
  /** null when the referee blocked the answer; the original text never reaches the client. */
  answer: string | null;
  source: "model" | "offline";
  blocked: boolean;
};

export type ResidentDossier = {
  schema: "control-dossier.v1"; residentId: string;
  publicBio: string;
  memories: Array<{ id: string; day: number; time: string; placeId: string | null; summary: string; confidence: number }>;
  relations: Array<{ residentId: string; label: string }>;
  asks: AskRecord[];
  world?: ResidentWorld;
  m2b?: {
    schema: "control-beliefs.v1";
    residentId: string;
    beliefs: Array<{
      subjectId: string;
      predicate: string;
      value: string;
      evidenceIds: string[];
      confidence: number;
      updatedAt: ClockStamp;
      evidence: Array<{ id: string; type: string; holderNpcId: string; sourceEventId: string; subjectId: string; predicate: string; value: string; day: number; time: string; locationId: string; confidence: number }>;
    }>;
  };
};

export type AdvanceMinutes = 15 | 60 | 240;

export class ControlError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** Where the control room reads from: the dev/test fixture or the real backend. */
export interface ControlSource {
  kind: "fixture" | "server" | "replay";
  observe(): Promise<ControlObservation>;
  advance(minutes: AdvanceMinutes): Promise<ControlObservation>;
  dossier(residentId: string): Promise<ResidentDossier>;
  ask(residentId: string, question: string): Promise<{ observation: ControlObservation; dossier: ResidentDossier; record: AskRecord }>;
  /** M2 draft: the cause chain of an event that carries a `decisionId`. */
  cause?(eventId: string): Promise<CauseChain>;
}

/** Events worth a look: anything that changed the world, a refusal, or two or more people together. */
export const isNotable = (event: ControlEvent) => Boolean(event.changesWorld || event.refusal || event.actorIds.length > 1);

export const ASK_MAX_LENGTH = 200;
