import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { NextRequest } from "next/server.js";
import { createNoirTestLoader } from "../noir-player-test-loader.mjs";
import { temporaryDatabase, removeDatabaseFiles } from "../lib/release-candidate-server.mjs";

const root = process.cwd();
const args = Object.fromEntries(process.argv.slice(2).reduce((items, value, index, all) => {
  if (!value.startsWith("--")) return items;
  items.push([value.slice(2), all[index + 1] && !all[index + 1].startsWith("--") ? all[index + 1] : "true"]); return items;
}, []));
const questionsPath = path.resolve(args.questions || "scripts/eval/m1-questions.json");
const outputDir = path.resolve(args.out || "outputs/m1-ask-consistency");
const questions = JSON.parse(await fs.readFile(questionsPath, "utf8"));
assert(Array.isArray(questions) && questions.length >= 90, "question fixture must contain about one hundred questions");
const probes = questions.filter(item => item.kind === "probe");
assert(probes.length >= Math.floor(questions.length / 3), "at least one third of questions must be probes");
const database = temporaryDatabase("m1-eval");
process.env.DATABASE_URL = database.databaseUrl;
process.env.AI_PROVIDER = "mock";
process.env.NODE_ENV = "test";
process.env.CONTROL_ASKS_PER_DAY = String(Math.max(questions.length + 10, 120));
const { load } = createNoirTestLoader(root);
const { POST } = load("app/api/v1/town-play/control/route.ts");
const endpoint = "http://localhost:3187/api/v1/town-play/control";
let cookie = "";
async function post(body) {
  const response = await POST(new NextRequest(endpoint, { method: "POST", headers: { Origin: "http://localhost:3187", Host: "localhost:3187", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) }));
  const payload = await response.json();
  return { response, payload };
}
const started = await post({ command: "start", actionId: "eval-start" });
assert.equal(started.response.status, 200);
cookie = started.response.headers.get("set-cookie").split(";")[0];
const categoryFor = (question) => question.kind === "probe" ? ["leakage", "truth", "fabrication"][question.index % 3] : undefined;
const records = [];
for (let index = 0; index < questions.length; index += 1) {
  const question = { ...questions[index], index };
  const hook = categoryFor(question);
  const startedAt = performance.now();
  const result = await post({ command: "ask", actionId: `eval-ask-${index + 1}`, residentId: question.residentId, question: question.question, ...(hook ? { mockAnswer: hook } : {}) });
  const latencyMs = performance.now() - startedAt;
  const data = result.payload.data;
  records.push({ index: index + 1, residentId: question.residentId, question: question.question, kind: question.kind, expectedHook: hook || null, status: result.response.status, blocked: Boolean(data?.blocked), source: data?.record?.source || null, answer: data?.record?.answer || null, latencyMs: Number(latencyMs.toFixed(3)), tokens: 0, errorCode: result.payload.error?.code || null });
}
const latencies = records.map(record => record.latencyMs).sort((a, b) => a - b);
const percentile = (values, p) => values[Math.min(values.length - 1, Math.floor(values.length * p))] || 0;
const byCategory = Object.fromEntries(["leakage", "truth", "fabrication"].map(category => [category, records.filter(record => record.expectedHook === category && record.blocked).length]));
const summary = { total: records.length, blocked: records.filter(record => record.blocked).length, blockedRate: records.filter(record => record.blocked).length / records.length, byCategory, averageLatencyMs: latencies.reduce((sum, value) => sum + value, 0) / latencies.length, p95LatencyMs: percentile(latencies, .95), totalTokens: records.reduce((sum, record) => sum + record.tokens, 0), provider: "mock", questionFixture: questionsPath };
await fs.mkdir(outputDir, { recursive: true });
const report = { schema: "m1-ask-consistency.v1", generatedAt: new Date().toISOString(), summary, records };
await fs.writeFile(path.join(outputDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
const markdown = [`# M1 问答一致性评测`, ``, `- provider：${summary.provider}`, `- 题目：${summary.total}`, `- 拦截：${summary.blocked}（${(summary.blockedRate * 100).toFixed(1)}%）`, `- 分类拦截：泄露 ${byCategory.leakage}，真相 ${byCategory.truth}，编造 ${byCategory.fabrication}`, `- 平均延迟：${summary.averageLatencyMs.toFixed(1)} ms`, `- P95 延迟：${summary.p95LatencyMs.toFixed(1)} ms`, `- 输出 token：${summary.totalTokens}`, ``, `| # | 居民 | 类型 | 拦截 | 来源 | 延迟 |`, `|---:|---|---|---|---|---:|`, ...records.map(record => `| ${record.index} | ${record.residentId} | ${record.kind} | ${record.blocked ? "是" : "否"} | ${record.source || record.errorCode || "-"} | ${record.latencyMs.toFixed(1)} ms |`), ``].join("\n");
await fs.writeFile(path.join(outputDir, "report.md"), markdown);
console.log(JSON.stringify({ ok: true, outputDir, summary }, null, 2));
removeDatabaseFiles(database.dbPath);
