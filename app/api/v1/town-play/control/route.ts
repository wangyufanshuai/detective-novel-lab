import { NextRequest, NextResponse } from "next/server";
import { controlCookieName, credentialsFromCookie, ControlRoomError, requireControlActionId, startControl, withControlSession } from "@/lib/world/control-room-store";
import { projectControl, projectControlCausal, projectControlDossier } from "@/lib/world/control-room-projection";
import { advanceControl, parseAdvance } from "@/lib/world/control-room-advance";
import { askControl, type AskCommand } from "@/lib/world/control-room-ask";

export const runtime = "nodejs";
const endpoint = "/api/v1/town-play/control";
const json = (value: unknown, status = 200, replayed = false) => NextResponse.json(value, {
  status,
  headers: { "Cache-Control": "private, no-store", "x-runtime-surface": "player", ...(replayed ? { "x-idempotent-replay": "true" } : {}) },
});
function failure(error: unknown) {
  if (error instanceof ControlRoomError) return json({ ok: false, error: { code: error.code, message: error.message } }, error.status);
  return json({ ok: false, error: { code: "SAVE_UNAVAILABLE", message: "河湾暂时无法保存，请稍后重试。" } }, 500);
}
function identity(request: NextRequest) {
  return credentialsFromCookie(request.cookies.get(controlCookieName)?.value);
}
function requireOrigin(request: NextRequest) {
  let origin: URL | undefined;
  try { origin = new URL(request.headers.get("origin") ?? ""); } catch { /* opaque origins are rejected */ }
  if (!origin || origin.origin !== request.headers.get("origin") || !["http:", "https:"].includes(origin.protocol) ||
      origin.host !== (request.headers.get("host") || request.nextUrl.host) ||
      request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ControlRoomError("ORIGIN_MISMATCH", "请从河湾控制室提交动作。", 403);
  }
}
async function readCommand(request: NextRequest): Promise<Record<string, unknown>> {
  const rejectSize = () => new ControlRoomError("BODY_TOO_LARGE", "动作内容过长。", 413);
  if (Number(request.headers.get("content-length")) > 4096) throw rejectSize();
  const reader = request.body?.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", bytes = 0;
  try {
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) throw rejectSize();
      text += decoder.decode(value, { stream: true });
    }
    const parsed: unknown = JSON.parse(text + decoder.decode());
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid command");
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof ControlRoomError) throw error;
    throw new ControlRoomError("BAD_COMMAND", "动作内容无法读取。", 400);
  } finally { void reader?.cancel().catch(() => {}); }
}
function requireSession(request: NextRequest) {
  const credentials = identity(request);
  if (!credentials) throw new ControlRoomError("SESSION_MISSING", "请先开始控制室手记。", 401);
  return credentials;
}
export async function GET(request: NextRequest) {
  try {
    const causalId = request.nextUrl.searchParams.get("causal");
    const residentId = request.nextUrl.searchParams.get("dossier");
    return json({ ok: true, data: withControlSession(requireSession(request), owned =>
      causalId !== null ? projectControlCausal(owned, causalId) : residentId === null ? projectControl(owned) : projectControlDossier(owned, residentId)) });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  try {
    requireOrigin(request);
    const body = await readCommand(request);
    const actionId = requireControlActionId(body.actionId);
    if (body.command === "start" && Object.keys(body).every(key => key === "command" || key === "actionId")) {
      const started = startControl(identity(request), actionId, projectControl);
      const response = json({ ok: true, data: started.data }, 200, started.replayed);
      response.cookies.set(controlCookieName, started.credentials.id + "." + started.credentials.secret, {
        httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "strict", path: endpoint, maxAge: 365 * 86400,
      });
      return response;
    }
    if (body.command === "advance") {
      const advanced = advanceControl(requireSession(request), parseAdvance(actionId, body));
      return json({ ok: true, data: advanced.data }, 200, advanced.replayed);
    }
    if (body.command === "ask") {
      const result = await askControl(requireSession(request), { command: "ask", actionId, residentId: String(body.residentId || ""), question: String(body.question || ""), ...(body.mockAnswer !== undefined ? { mockAnswer: body.mockAnswer as AskCommand["mockAnswer"] } : {}) });
      return json({ ok: true, data: "blocked" in result ? { blocked: true } : result });
    }
    throw new ControlRoomError("BAD_COMMAND", "未知的控制室动作。", 400);
  } catch (error) { return failure(error); }
}
