/** Real control-room backend (Codex M1). Envelope follows the existing v1 routes:
 * `{ ok, data, error: { code, message } }`. Field names are provisional until
 * docs/cases/m1-backend-delivery.md lands. */
import {
  ControlError, type AdvanceMinutes, type AskRecord, type ControlObservation, type ControlSource, type ResidentDossier
} from "./control-types";

const endpoint = "/api/v1/town-play/control";

async function call<T>(body?: unknown, query = ""): Promise<T> {
  let response: Response;
  try {
    response = await fetch(endpoint + query, {
      method: body ? "POST" : "GET", credentials: "same-origin", cache: "no-store",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
    });
  } catch { throw new ControlError("NETWORK", "连不上河湾，请稍后再试。"); }
  if (response.status === 404) throw new ControlError("BACKEND_MISSING", "控制室后端还没就绪。");
  const result = await response.json().catch(() => null) as { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null;
  if (!response.ok || !result?.ok) throw new ControlError(result?.error?.code ?? `HTTP_${response.status}`, result?.error?.message ?? "河湾没有回应。");
  return result.data as T;
}

const actionId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `a-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function createServerSource(): ControlSource {
  let revision = 0;
  const keep = (observation: ControlObservation) => { revision = observation.worldRevision; return observation; };
  return {
    kind: "server",
    async observe() {
      try { return keep(await call<ControlObservation>()); }
      catch (error) {
        if (!(error instanceof ControlError) || error.code !== "SESSION_MISSING") throw error;
        return keep(await call<ControlObservation>({ command: "start", actionId: actionId() }));
      }
    },
    async advance(minutes: AdvanceMinutes) {
      return keep(await call<ControlObservation>({ command: "advance", actionId: actionId(), minutes, expectedWorldRevision: revision }));
    },
    async dossier(residentId: string) {
      return call<ResidentDossier>(undefined, `?dossier=${encodeURIComponent(residentId)}`);
    },
    async ask(residentId: string, question: string) {
      const result = await call<{ observation: ControlObservation; dossier: ResidentDossier; record: AskRecord }>({ command: "ask", actionId: actionId(), residentId, question });
      keep(result.observation);
      return result;
    }
  };
}
