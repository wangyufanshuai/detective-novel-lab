/** Real control-room backend (Codex M1, docs/cases/m1-backend-delivery.md).
 * Envelope follows the existing v1 routes: `{ ok, data, error: { code, message } }`.
 * A missing session is 401 SESSION_MISSING; a 404 means the route itself is absent. */
import {
  ControlError, type AdvanceMinutes, type AskRecord, type ControlObservation, type ControlSource
} from "./control-types";
import { createM2aAdapter, type WireCausal, type WireDossier, type WireObservation } from "./control-m2a-adapter";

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

type AskResponse = { observation: WireObservation; dossier: WireDossier; record: AskRecord } | { blocked: true };

/** Sees each raw response before it is reshaped; development builds check them against Codex's wire format. */
export type WireInspector = (kind: "observation" | "dossier" | "causal", at: string, raw: unknown) => void;

/** One observe-or-start in flight per page. React's development mode mounts the
 * room twice; without this, a visitor with no cookie would start two worlds and
 * orphan the first. */
let observing: Promise<WireObservation> | null = null;
function observeOrStart() {
  observing ??= (async () => {
    try { return await call<WireObservation>(); }
    catch (error) {
      if (!(error instanceof ControlError) || error.code !== "SESSION_MISSING") throw error;
      return call<WireObservation>({ command: "start", actionId: actionId() });
    }
  })().finally(() => { observing = null; });
  return observing;
}

export function createServerSource(options: { mockAnswer?: MockAnswer; inspect?: WireInspector } = {}): ControlSource {
  let worldRevision = 0, sessionRevision = 0;
  const adapt = createM2aAdapter(), inspect = options.inspect ?? (() => {});
  const keep = (wire: WireObservation, at: string) => {
    inspect("observation", at, wire);
    worldRevision = wire.worldRevision; sessionRevision = wire.sessionRevision;
    return adapt.observation(wire);
  };
  const readDossier = (wire: WireDossier, at: string) => { inspect("dossier", at, wire); return adapt.dossier(wire); };
  const dossier = async (residentId: string) => readDossier(await call<WireDossier>(undefined, `?dossier=${encodeURIComponent(residentId)}`), `dossier ${residentId}`);
  return {
    kind: "server",
    async observe() { return keep(await observeOrStart(), "observe"); },
    async advance(minutes: AdvanceMinutes) {
      return keep(await call<WireObservation>({ command: "advance", actionId: actionId(), minutes, expectedWorldRevision: worldRevision, expectedSessionRevision: sessionRevision }), `advance ${minutes}`);
    },
    dossier,
    async cause(eventId: string) {
      const wire = await call<WireCausal>(undefined, `?causal=${encodeURIComponent(eventId)}`);
      inspect("causal", `causal ${eventId}`, wire);
      return adapt.cause(wire);
    },
    async ask(residentId: string, question: string) {
      const result = await call<AskResponse>({ command: "ask", actionId: actionId(), residentId, question, ...(options.mockAnswer ? { mockAnswer: options.mockAnswer } : {}) });
      if (!("blocked" in result)) return { observation: keep(result.observation, "ask"), dossier: readDossier(result.dossier, "ask"), record: result.record };
      // A blocked answer comes back as `{ blocked: true }` alone; the dossier keeps a record without the text.
      const [observation, fresh] = await Promise.all([call<WireObservation>().then(wire => keep(wire, "ask observe")), dossier(residentId)]);
      const record = [...fresh.asks].reverse().find(item => item.blocked && item.question === question.trim());
      if (!record) throw new ControlError("ASK_LOST", "这一问没有留下记录，请再问一次。");
      return { observation, dossier: fresh, record };
    }
  };
}
