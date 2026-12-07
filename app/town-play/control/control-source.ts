/** Real control-room backend (Codex M1, docs/cases/m1-backend-delivery.md).
 * Envelope follows the existing v1 routes: `{ ok, data, error: { code, message } }`.
 * A missing session is 401 SESSION_MISSING; a 404 means the route itself is absent. */
import {
  ControlError, type AdvanceMinutes, type AskRecord, type ControlObservation, type ControlSource, type ResidentDossier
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
  const dossier = (residentId: string) => call<ResidentDossier>(undefined, `?dossier=${encodeURIComponent(residentId)}`);
  return {
    kind: "server",
    async observe() { return keep(await observeOrStart()); },
    async advance(minutes: AdvanceMinutes) {
      return keep(await call<ControlObservation>({ command: "advance", actionId: actionId(), minutes, expectedWorldRevision: worldRevision, expectedSessionRevision: sessionRevision }));
    },
    dossier,
    async ask(residentId: string, question: string) {
      const result = await call<AskResponse>({ command: "ask", actionId: actionId(), residentId, question, ...(options.mockAnswer ? { mockAnswer: options.mockAnswer } : {}) });
      if (!("blocked" in result)) { keep(result.observation); return result; }
      // A blocked answer comes back as `{ blocked: true }` alone; the dossier keeps a record without the text.
      const [observation, fresh] = await Promise.all([call<ControlObservation>(), dossier(residentId)]);
      keep(observation);
      const record = [...fresh.asks].reverse().find(item => item.blocked && item.question === question.trim());
      if (!record) throw new ControlError("ASK_LOST", "这一问没有留下记录，请再问一次。");
      return { observation, dossier: fresh, record };
    }
  };
}
