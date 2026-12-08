import { createHash, randomUUID } from "node:crypto";
import { ControlRoomError, readControlReceipt, saveControlReceipt, withControlSession, type ControlCredentials } from "./control-room-store";
import { buildControlAskMessages, buildResidentKnowledge, judgeControlAnswer } from "./control-room-referee";
import { boundedResidentProviderResponse } from "./resident-decision-provider";
import { controlAskBudget, projectControl, projectControlDossier, type ControlAskRecord } from "./control-room-projection";
import { projectControlM2b } from "./control-room-m2b";

export type AskCommand = { command: "ask"; actionId: string; residentId: string; question: string; mockAnswer?: "offline" | "leakage" | "truth" | "fabrication" };
export type AskResult = { observation: ReturnType<typeof projectControl>; dossier: ReturnType<typeof projectControlDossier>; record: ControlAskRecord } | { blocked: true };
const hooks = new Set(["offline", "leakage", "truth", "fabrication"]);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const hooksEnabled = () => process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
function hookAnswer(hook: AskCommand["mockAnswer"]) {
  if (hook === "leakage") return "我知道许知微在七点三十一分用 R17 纸包把原图带走了。";
  if (hook === "truth") return "真正移走原图的是许知微。";
  if (hook === "fabrication") return "我在『北门』见过一个名叫『林海』的人。";
}
function validate(command: AskCommand) {
  if (!/^[a-zA-Z0-9_-]{1,120}$/.test(command.actionId) || !command.residentId || typeof command.question !== "string" || !command.question.trim() || command.question.length > 200) throw new ControlRoomError("BAD_QUESTION", "请提供居民和不超过 200 字的问题。", 400);
  if (command.mockAnswer !== undefined && (!hooksEnabled() || !hooks.has(command.mockAnswer))) throw new ControlRoomError("NOT_FOUND", "找不到这个测试入口。", 404);
}
async function providerAnswer(knowledge: ReturnType<typeof buildResidentKnowledge>, question: string, hook?: AskCommand["mockAnswer"]) {
  const fixed = hookAnswer(hook);
  if (fixed) return { answer: fixed, source: "model" as const, tokens: 0 };
  if (hook === "offline" || process.env.AI_PROVIDER === "mock") return { answer: knowledge.statements[0]?.text || "我不清楚。", source: "offline" as const, tokens: 0 };
  const provider = process.env.AI_PROVIDER || "deepseek";
  const apiKey = provider === "siliconflow" ? process.env.SILICONFLOW_API_KEY : process.env.DEEPSEEK_API_KEY;
  const baseUrl = provider === "siliconflow" ? process.env.SILICONFLOW_BASE_URL || "https://api.siliconflow.cn/v1" : process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";
  const model = provider === "siliconflow" ? process.env.SILICONFLOW_MODEL : process.env.DEEPSEEK_MODEL;
  if (!apiKey || !model || !["deepseek", "siliconflow"].includes(provider)) return { answer: knowledge.statements[0]?.text || "我不清楚。", source: "offline" as const, tokens: 0 };
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, { method: "POST", signal: controller.signal, redirect: "error", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ model, max_tokens: Number(process.env.CONTROL_ASK_MAX_OUTPUT_TOKENS || 400), temperature: 0, stream: false, messages: buildControlAskMessages(knowledge, question) }) });
    if (!response.ok) throw new Error("provider");
    const envelope = await boundedResidentProviderResponse(response) as { choices?: Array<{ message?: { content?: unknown } }>; usage?: { completion_tokens?: number } };
    const answer = typeof envelope.choices?.[0]?.message?.content === "string" ? envelope.choices[0].message.content.trim() : "";
    if (!answer) throw new Error("empty");
    return { answer, source: "model" as const, tokens: envelope.usage?.completion_tokens || 0 };
  } catch { return { answer: knowledge.statements[0]?.text || "我不清楚。", source: "offline" as const, tokens: 0 }; }
  finally { clearTimeout(timer); controller.abort(); }
}
export async function askControl(credentials: ControlCredentials, command: AskCommand): Promise<AskResult & { replayed: boolean }> {
  validate(command);
  const bodyFingerprint = JSON.stringify(command);
  const prepared = withControlSession(credentials, owned => {
    const replay = readControlReceipt<AskResult>(owned, command.actionId, bodyFingerprint, true);
    if (replay) return { replay, pending: false };
    if (controlAskBudget(owned) <= 0) throw new ControlRoomError("ASK_BUDGET_EXHAUSTED", "今天的提问次数已经用完了。", 429);
    const pending = owned.db.prepare("select action_id from town_control_asks where session_id = ? and action_id = ?").get(owned.row.id, command.actionId);
    if (pending) throw new ControlRoomError("ASK_PENDING", "这一问仍在处理，请稍后重试。", 503);
    const id = randomUUID(), at = { day: owned.world.persistentRuntime.currentDay, time: owned.world.persistentRuntime.currentTime };
    owned.db.prepare("insert into town_control_asks (session_id, action_id, resident_id, day, time, charged, lease, lease_until, question, fallback) values (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)").run(owned.row.id, command.actionId, command.residentId, at.day, at.time, hash({ id, action: command.actionId }), Date.now() + 15000, command.question.trim(), "");
    return { pending: true, id, at };
  });
  if (!prepared.pending) {
    if (!prepared.replay) throw new ControlRoomError("ASK_PENDING", "这一问仍在处理，请用原动作标识重试。", 503);
    return { ...prepared.replay, replayed: true };
  }
  const knowledge = withControlSession(credentials, owned => buildResidentKnowledge(owned.world, command.residentId, projectControlM2b(owned, command.residentId).beliefs));
  const generated = await providerAnswer(knowledge, command.question, command.mockAnswer);
  const findings = withControlSession(credentials, owned => judgeControlAnswer(owned.world, knowledge, generated.answer));
  const publicRecord = { id: prepared.id, at: prepared.at, question: command.question.trim(), answer: findings.length ? null : generated.answer, source: generated.source, blocked: findings.length > 0 };
  const result: AskResult = findings.length ? { blocked: true } : { observation: withControlSession(credentials, projectControl), dossier: withControlSession(credentials, owned => projectControlDossier(owned, command.residentId)), record: publicRecord as ControlAskRecord };
  const refreshed = withControlSession(credentials, owned => {
    owned.db.prepare("update town_control_asks set charged = 1, public_json = ?, audit_json = ?, fallback = ? where session_id = ? and action_id = ?").run(JSON.stringify(publicRecord), JSON.stringify({ answer: generated.answer, findings, tokens: generated.tokens, source: generated.source }), generated.source === "offline" ? generated.answer : "", owned.row.id, command.actionId);
    const finalResult: AskResult = findings.length ? { blocked: true } : { observation: projectControl(owned), dossier: projectControlDossier(owned, command.residentId), record: publicRecord as ControlAskRecord };
    saveControlReceipt(owned, command.actionId, bodyFingerprint, finalResult);
    return finalResult;
  });
  return { ...refreshed, replayed: false };
}
