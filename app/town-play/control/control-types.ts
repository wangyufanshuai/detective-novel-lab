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

export type ControlEvent = { id: string; day: number; time: string; placeId: string | null; actorIds: string[]; summary: string };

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
};

export type AdvanceMinutes = 15 | 60 | 240;

export class ControlError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

/** Where the control room reads from: the dev/test fixture or the real backend. */
export interface ControlSource {
  kind: "fixture" | "server";
  observe(): Promise<ControlObservation>;
  advance(minutes: AdvanceMinutes): Promise<ControlObservation>;
  dossier(residentId: string): Promise<ResidentDossier>;
  ask(residentId: string, question: string): Promise<{ observation: ControlObservation; dossier: ResidentDossier; record: AskRecord }>;
}

export const ASK_MAX_LENGTH = 200;
