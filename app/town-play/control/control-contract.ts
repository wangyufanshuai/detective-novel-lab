/** Dev-only runtime check of what the control room receives. It compares every
 * response with control-types.ts and flags field names that must never reach a
 * browser (case truth, secrets, internal ledgers). Production builds skip it. */
import type { AdvanceMinutes, ControlObservation, ControlSource } from "./control-types";

export type ContractIssue = { at: string; path: string; problem: string; severity: "error" | "note" };

type Check = (value: unknown, path: string, out: ContractIssue[]) => void;

const fail = (out: ContractIssue[], path: string, problem: string) => out.push({ at: "", path, problem, severity: "error" });
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const str: Check = (v, p, o) => { if (typeof v !== "string") fail(o, p, `expected string, got ${describe(v)}`); };
const num: Check = (v, p, o) => { if (typeof v !== "number" || !Number.isFinite(v)) fail(o, p, `expected number, got ${describe(v)}`); };
const int: Check = (v, p, o) => { if (!Number.isInteger(v)) fail(o, p, `expected integer, got ${describe(v)}`); };
const bool: Check = (v, p, o) => { if (typeof v !== "boolean") fail(o, p, `expected boolean, got ${describe(v)}`); };
const hhmm: Check = (v, p, o) => { if (typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) fail(o, p, `expected "HH:MM", got ${describe(v)}`); };
const literal = (...allowed: unknown[]): Check => (v, p, o) => { if (!allowed.includes(v)) fail(o, p, `expected ${allowed.map(a => JSON.stringify(a)).join(" | ")}, got ${describe(v)}`); };
const nullable = (inner: Check): Check => (v, p, o) => { if (v !== null) inner(v, p, o); };
const optional = (inner: Check): Check => (v, p, o) => { if (v !== undefined) inner(v, p, o); };
const array = (item: Check): Check => (v, p, o) => {
  if (!Array.isArray(v)) { fail(o, p, `expected array, got ${describe(v)}`); return; }
  v.forEach((entry, index) => item(entry, `${p}[${index}]`, o));
};
const shape = (fields: Record<string, Check>): Check => (v, p, o) => {
  if (!isObject(v)) { fail(o, p, `expected object, got ${describe(v)}`); return; }
  for (const [key, check] of Object.entries(fields)) check(v[key], `${p}.${key}`, o);
  for (const key of Object.keys(v)) if (!(key in fields)) o.push({ at: "", path: `${p}.${key}`, problem: "field not in control-types.ts", severity: "note" });
};

function describe(value: unknown) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "string") return JSON.stringify(value.length > 24 ? `${value.slice(0, 24)}…` : value);
  return typeof value === "object" ? "object" : String(value);
}

const stamp = shape({ day: int, time: hhmm });
const score = (low: number, high: number): Check => (v, p, o) => { int(v, p, o); if (typeof v === "number" && (v < low || v > high)) fail(o, p, `expected ${low}…${high}, got ${v}`); };
const nonNegative: Check = (v, p, o) => { int(v, p, o); if (typeof v === "number" && v < 0) fail(o, p, `expected ≥ 0, got ${v}`); };

// M2 draft fields (m2a-codex-brief.md §8) are optional, so an M1 backend still conforms.
function event(): Check {
  return shape({
    id: str, day: int, time: hhmm, placeId: nullable(str), actorIds: array(str), summary: str,
    changesWorld: optional(bool), decisionId: optional(nullable(str)), refusal: optional((value, path, out) => {
      if (typeof value === "boolean") return;
      if (!isObject(value)) { fail(out, path, `expected boolean or object, got ${describe(value)}`); return; }
      str(value.reason, `${path}.reason`, out);
      optional(str)(value.byNpcId, `${path}.byNpcId`, out);
    }),
    params: optional((value, path, out) => { if (!isObject(value)) fail(out, path, `expected object, got ${describe(value)}`); })
  });
}
const decision = shape({ id: str, residentId: str, at: optional(stamp), actionKind: str, label: str, reason: str, source: literal("model", "rules", "fallback") });
const needs = shape({ hunger: score(0, 100), energy: score(0, 100), loneliness: score(0, 100), money: score(0, 100) });
const world = shape({
  money: nonNegative,
  items: array(shape({ id: str, label: str, ownerId: nullable(str), holderId: optional(nullable(str)), placeId: optional(nullable(str)) })),
  debts: array(shape({ id: str, lenderId: str, borrowerId: str, amount: nonNegative, remaining: nonNegative, dueDay: int, sourceEventId: optional(nullable(str)) })),
  needs,
  mood: shape({ valence: score(-100, 100), causeEventId: nullable(str) }),
  lastDecision: nullable(decision)
});
const cause = shape({
  schema: literal("control-cause.v0", "control-causal-chain.v1"), eventId: str,
  links: array(shape({
    event: event(), decisions: array(decision),
    context: nullable(shape({ placeId: nullable(str), presentIds: array(str), needs, money: nonNegative }))
  }))
});
const askRecord = shape({ id: str, at: stamp, question: str, answer: nullable(str), source: literal("model", "offline"), blocked: bool });

const observation = shape({
  schema: literal("control-observation.v1"),
  sessionRevision: int, worldRevision: int,
  clock: shape({ day: int, time: hhmm, tick: int, tickMinutes: int, endsAt: optional(stamp) }),
  places: array(shape({ id: str, name: str, kind: literal("work", "public", "home"), x: num, y: num })),
  residents: array(shape({
    id: str, name: str, role: str, placeId: nullable(str), x: num, y: num, activity: str,
    heading: optional(shape({ placeId: str, arrivesBy: optional(hhmm) }))
  })),
  events: array(event()),
  askBudget: shape({ remaining: int, resetsAt: nullable(stamp) })
});

const dossier = shape({
  schema: literal("control-dossier.v1"), residentId: str, publicBio: str,
  memories: array(shape({ id: str, day: int, time: hhmm, placeId: nullable(str), summary: str, confidence: num })),
  relations: array(shape({ residentId: str, label: str })),
  asks: array(askRecord),
  m2b: optional(shape({ schema: literal("control-beliefs.v1"), residentId: str, beliefs: array(shape({ subjectId: str, predicate: str, value: str, evidenceIds: array(str), confidence: num, updatedAt: stamp, evidence: array(shape({ id: str, type: str, holderNpcId: str, sourceEventId: str, subjectId: str, predicate: str, value: str, day: int, time: hhmm, locationId: str, confidence: num })) })) })),
  world: optional(world)
});

const askResult = shape({ observation, dossier, record: askRecord });

/** Key names that would mean case truth, a resident's secret or the referee's
 * evidence leaked into a browser response. Matched against every key, at any depth. */
const FORBIDDEN_KEY = /secret|truth|culprit|solution|ledger|internal|hidden|liePolicy|statements|revisions|fingerprint|rawAnswer|originalAnswer|blockedText|hits|prompt|apiKey/i;

function scanKeys(value: unknown, path: string, out: ContractIssue[]) {
  if (Array.isArray(value)) { value.forEach((entry, index) => scanKeys(entry, `${path}[${index}]`, out)); return; }
  if (!isObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) fail(out, `${path}.${key}`, "field name looks like truth, a secret or referee internals; it must stay on the server");
    scanKeys(entry, `${path}.${key}`, out);
  }
}

function crossCheck(view: unknown, out: ContractIssue[]) {
  if (!isObject(view) || !Array.isArray(view.places) || !Array.isArray(view.residents)) return;
  const places = new Set(view.places.map(place => isObject(place) ? place.id : undefined));
  const residents = new Set(view.residents.map(resident => isObject(resident) ? resident.id : undefined));
  view.residents.forEach((resident, index) => {
    if (isObject(resident) && typeof resident.placeId === "string" && !places.has(resident.placeId)) fail(out, `$.residents[${index}].placeId`, `unknown place "${resident.placeId}"`);
  });
  if (Array.isArray(view.events)) view.events.forEach((event, index) => {
    if (!isObject(event)) return;
    if (typeof event.placeId === "string" && !places.has(event.placeId)) fail(out, `$.events[${index}].placeId`, `unknown place "${event.placeId}"`);
    if (Array.isArray(event.actorIds)) event.actorIds.forEach(actor => { if (!residents.has(actor)) fail(out, `$.events[${index}].actorIds`, `unknown resident "${String(actor)}"`); });
  });
}

function blockedAnswers(records: unknown, path: string, out: ContractIssue[]) {
  if (!Array.isArray(records)) return;
  records.forEach((record, index) => {
    if (isObject(record) && record.blocked === true && record.answer !== null) fail(out, `${path}[${index}].answer`, "a blocked answer must reach the client as null");
  });
}

/* Codex's M2-a wire format, checked before control-m2a-adapter.ts reshapes it, so a
 * field the backend drops or renames still shows up here and not as a blank in the UI. */
const record = (item: Check): Check => (v, p, o) => {
  if (!isObject(v)) { fail(o, p, `expected object, got ${describe(v)}`); return; }
  for (const [key, entry] of Object.entries(v)) item(entry, `${p}.${key}`, o);
};
const anyObject: Check = (v, p, o) => { if (!isObject(v)) fail(o, p, `expected object, got ${describe(v)}`); };
const wireNeeds = shape({ hunger: score(0, 100), energy: score(0, 100), loneliness: score(0, 100), money: score(0, 100) });
const wireEmotion = shape({ value: score(-100, 100), causeEventId: nullable(str) });
const wireDecision = shape({ id: str, residentId: str, at: stamp, actionKind: str, label: str, reason: str, source: literal("model", "rules", "fallback") });
const wireItem = shape({ id: str, kind: str, label: str, ownerId: nullable(str), holderId: nullable(str), locationId: nullable(str) });
const wireDebt = shape({ id: str, lenderId: str, borrowerId: str, amount: nonNegative, remaining: nonNegative, dueDay: int, sourceEventId: str });
const wireEvent = shape({
  id: str, day: int, time: hhmm, placeId: nullable(str), actorIds: array(str), summary: str,
  params: optional(anyObject), changesWorld: optional(bool), decisionId: optional(nullable(str)),
  refusal: optional(shape({ reason: str, byNpcId: optional(str) }))
});
const wireObservation = shape({
  schema: literal("control-observation.v1"), sessionRevision: int, worldRevision: int, clock: anyObject, places: array(anyObject), residents: array(anyObject), askBudget: anyObject,
  events: array(wireEvent),
  m2a: optional(shape({ items: array(wireItem), money: record(nonNegative), debts: array(wireDebt), needs: record(wireNeeds), emotions: record(wireEmotion), recentDecision: nullable(wireDecision), events: array(wireEvent) }))
});
const wireDossier = shape({
  schema: literal("control-dossier.v1"), residentId: str, publicBio: str, memories: array(anyObject), relations: array(anyObject), asks: array(anyObject),
  m2a: optional(shape({ items: array(wireItem), money: nonNegative, debts: array(wireDebt), needs: wireNeeds, emotions: wireEmotion, recentDecision: nullable(wireDecision) })),
  m2b: optional(anyObject)
});
const wireCausal = shape({
  schema: literal("control-causal-chain.v1"),
  event: shape({
    id: str, day: int, time: hhmm, placeId: nullable(str), actorIds: array(str), summary: str,
    params: optional(anyObject), changesWorld: bool, decisionId: optional(nullable(str)),
    refusal: optional(shape({ reason: str, byNpcId: optional(str) }))
  }),
  decision: nullable(shape({ id: str, residentId: str, actionKind: str, reason: str, source: literal("model", "rules", "fallback") })),
  context: shape({ needs: wireNeeds, money: nonNegative, debts: array(wireDebt), presentResidentIds: array(str) })
});

export type WireKind = "observation" | "dossier" | "causal";

/** Checks a raw backend response, including the forbidden-name scan over every key. */
export function checkWire(kind: WireKind, value: unknown): ContractIssue[] {
  const out: ContractIssue[] = [];
  ({ observation: wireObservation, dossier: wireDossier, causal: wireCausal })[kind](value, "$", out);
  scanKeys(value, "$", out);
  return out;
}

export type ContractKind = "observation" | "dossier" | "ask" | "cause";

export function checkContract(kind: ContractKind, value: unknown): ContractIssue[] {
  const out: ContractIssue[] = [];
  ({ observation, dossier, ask: askResult, cause })[kind](value, "$", out);
  scanKeys(value, "$", out);
  if (kind === "observation") crossCheck(value, out);
  if (kind === "dossier" && isObject(value)) blockedAnswers(value.asks, "$.asks", out);
  if (kind === "ask" && isObject(value)) {
    crossCheck(value.observation, out);
    if (isObject(value.dossier)) blockedAnswers(value.dossier.asks, "$.dossier.asks", out);
    blockedAnswers([value.record], "$.record", out);
  }
  return out;
}

/** Wraps a source so each response is checked; `report` gets the issues of every response. */
export function withContractCheck(source: ControlSource, report: (issues: ContractIssue[]) => void): ControlSource {
  const checked = <T>(kind: ContractKind, at: string, value: T): T => {
    const issues = checkContract(kind, value).map(issue => ({ ...issue, at }));
    if (issues.length) {
      const errors = issues.filter(issue => issue.severity === "error");
      (errors.length ? console.error : console.info)(`[control-contract] ${at}: ${errors.length} error(s), ${issues.length - errors.length} note(s)`, issues);
    }
    report(issues);
    return value;
  };
  // Spread first so source-specific extras (a replay's seek and frame count) pass through.
  const seek = (source as { seek?: (index: number) => Promise<ControlObservation> }).seek;
  return {
    ...source,
    ...(seek ? { seek: async (index: number) => checked("observation", `seek ${index}`, await seek(index)) } : {}),
    ...(source.cause ? { cause: async (eventId: string) => checked("cause", `cause ${eventId}`, await source.cause!(eventId)) } : {}),
    observe: async () => checked("observation", "observe", await source.observe()),
    advance: async (minutes: AdvanceMinutes) => checked("observation", `advance ${minutes}`, await source.advance(minutes)),
    dossier: async (residentId: string) => checked("dossier", `dossier ${residentId}`, await source.dossier(residentId)),
    ask: async (residentId: string, question: string) => checked("ask", `ask ${residentId}`, await source.ask(residentId, question))
  };
}
