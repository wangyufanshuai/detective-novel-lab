import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const suites = ["run-admin-auth-smoke.mjs", "run-town-runtime-idempotency-tests.mjs", "run-agent-control-api-smoke.mjs", "run-scenario-runner-api-smoke.mjs"];

async function runLocalSuites() {
  const env = { ...process.env };
  for (const name of ["SCENARIO_RUNNER_API_BASE_URL", "RUNTIME_ADMIN_TOKENS", "RUNTIME_ADMIN_TOKEN", "RUNTIME_ADMIN_SESSION_TOKEN"]) delete env[name];
  const results = [];
  for (const suite of suites) {
    const started = performance.now();
    const result = await new Promise(resolve => {
      const child = spawn(process.execPath, ["scripts/" + suite], { env, stdio: "inherit" });
      child.once("error", error => resolve({ status: 1, error: error.code ?? error.message }));
      child.once("exit", (status, signal) => resolve({ status: status ?? 1, ...(signal ? { signal } : {}) }));
    });
    results.push({ suite, ...result, durationMs: Math.round(performance.now() - started) });
  }
  const passed = results.every(result => result.status === 0);
  console.log(JSON.stringify({ mode: "isolated-production", passed, results }, null, 2));
  if (!passed) process.exitCode = 1;
}

async function runReadOnly(url) {
  const origin = new URL(url);
  assert(["http:", "https:"].includes(origin.protocol) && !origin.username && !origin.password, "Expected an HTTP(S) URL without credentials");
  const read = async pathname => {
    const response = await fetch(new URL(pathname, origin), { redirect: "error", signal: AbortSignal.timeout(15_000) });
    assert(response.ok, `${pathname} replied with HTTP ${response.status}`);
    return response;
  };
  const page = await read("/town-play");
  assert.match(page.headers.get("content-type") ?? "", /text\/html/i);
  await page.body?.cancel();
  const notebook = await (await read("/api/v1/town-play")).json();
  assert.deepEqual(notebook, { ok: true, data: { view: null, replayed: false } });
  const status = await (await read("/api/v1/query/runtime/status")).json();
  assert(status.ok && status.data?.capabilities, "Runtime capabilities unavailable");
  const { storageEncoding, serviceBuild } = status.data;
  assert.equal(storageEncoding, "riverbend.deflate.v1", "Unexpected Riverbend save encoding");
  assert.match(serviceBuild, /^(?!local$|development$)[a-z0-9_-][a-z0-9._-]{6,127}$/i, "Missing or invalid service build ID");
  if (process.env.EXPECTED_SERVICE_BUILD_ID) assert.equal(serviceBuild, process.env.EXPECTED_SERVICE_BUILD_ID);
  console.log(JSON.stringify({ mode: "read-only", origin: origin.origin, passed: true, storageEncoding, serviceBuild, checks: ["town-play-page", "anonymous-notebook", "runtime-status"] }, null, 2));
}

if (args.length === 0) await runLocalSuites();
else if (args.length === 2 && args[0] === "--url") await runReadOnly(args[1]);
else if (args.length === 1 && !args[0].startsWith("-")) await runReadOnly(args[0]);
else { console.error("Usage: node scripts/run-production-smoke.mjs [--url <url>]"); process.exitCode = 1; }
