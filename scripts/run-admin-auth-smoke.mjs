import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { startReleaseCandidateServer } from "./lib/release-candidate-server.mjs";

const token = "goal16-admin-test-token";
const request = async (baseUrl, path, body, headers = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
  return { response, json: await response.json() };
};

let server;
try {
  server = await startReleaseCandidateServer({
    prefix: "admin-auth-smoke",
    env: { RUNTIME_ADMIN_TOKENS: `old-token,${token}`, RUNTIME_ADMIN_SESSION_TOKEN: "proxy-session-token" }
  });
  const createBody = { seed: `goal16-${Date.now()}`, mode: "showcase", caseMode: "generated", npcCount: 8, timelineHours: 24 };
  const unauthorizedCreate = await request(server.baseUrl, "/api/v1/command/town/create", createBody);
  assert.equal(unauthorizedCreate.response.status, 401, "admin command rejects missing token");
  assert.equal(unauthorizedCreate.json.error.code, "ADMIN_UNAUTHORIZED");
  const invalidCreate = await request(server.baseUrl, "/api/v1/command/town/create", createBody, { "x-runtime-admin-token": "wrong-token" });
  assert.equal(invalidCreate.response.status, 403, "admin command rejects an invalid token");

  const authorizedCreate = await request(server.baseUrl, "/api/v1/command/town/create", createBody, { "x-runtime-admin-token": token });
  assert.equal(authorizedCreate.response.status, 200, "admin command accepts configured token");
  assert.equal(authorizedCreate.response.headers.get("x-runtime-surface"), "admin");
  const worldId = authorizedCreate.json.data.world.id;

  const rotatedTokenCreate = await request(server.baseUrl, "/api/v1/command/town/create", { ...createBody, seed: `${createBody.seed}-old` }, { authorization: "Bearer old-token" });
  assert.equal(rotatedTokenCreate.response.status, 200, "an overlapping rotation token remains valid");
  const sessionCreate = await request(server.baseUrl, "/api/v1/command/town/create", { ...createBody, seed: `${createBody.seed}-session` }, { "x-runtime-admin-session": "proxy-session-token" });
  assert.equal(sessionCreate.response.status, 200, "a trusted proxy session header is accepted");

  const playerStart = await request(server.baseUrl, "/api/v1/command/town/runtime/start", { worldId, steps: 1, actionId: "goal16-player-start" });
  assert.equal(playerStart.response.status, 200, "player runtime command remains usable without admin token");
  assert.equal(playerStart.response.headers.get("x-runtime-surface"), "player");

  const unauthorizedPause = await request(server.baseUrl, "/api/v1/command/town/runtime/pause", { worldId });
  assert.equal(unauthorizedPause.response.status, 401, "admin runtime command rejects missing token");
  const authorizedPause = await request(server.baseUrl, "/api/v1/command/town/runtime/pause", { worldId }, { "x-runtime-admin-token": token });
  assert.equal(authorizedPause.response.status, 200, "admin runtime command accepts configured token");
  assert.equal(authorizedPause.response.headers.get("x-runtime-surface"), "admin");

  const groups = {
    agent: ["benchmark", "case-extract", "commit", "intervene", "package-export", "population-flow", "propose", "review"],
    runtime: ["pause", "reset", "start", "step"],
    "run-job": ["cancel", "resume", "start", "tick"],
    "map-pack": ["export", "import", "validate"],
    "scenario-pack": ["export", "import", "validate"],
    "world-pack": ["export", "select", "validate"]
  };
  for (const [group, operations] of Object.entries(groups)) {
    const base = `/api/v1/command/town/${group}`;
    for (const operation of operations) {
      const endpoint = `${base}/${operation}`;
      const playerCommand = group === "runtime" && ["start", "step"].includes(operation);
      const denied = await request(server.baseUrl, endpoint, {});
      assert.equal(denied.response.status, playerCommand ? 400 : 401, endpoint);
      assert.equal(denied.json.error.code, playerCommand ? "BAD_REQUEST" : "ADMIN_UNAUTHORIZED", endpoint);
      const authenticated = await request(server.baseUrl, endpoint, {}, { "x-runtime-admin-token": token });
      assert.equal(authenticated.response.status, 400, endpoint);
      assert.equal(authenticated.json.error.code, "BAD_REQUEST", endpoint);
    }
    const unknown = await request(server.baseUrl, `${base}/unknown-command`, {}, { "x-runtime-admin-token": token });
    assert.equal(unknown.response.status, 404, base);
    assert.equal(unknown.json.error.code, "NOT_FOUND", base);
  }

  const legacyInvestigation = "/api/investigation";
  const versionedInvestigation = "/api/v1/command/investigation";
  for (const [prefix, operations] of [
    [legacyInvestigation, ["discover", "interrogate", "reveal", "submit-theory"]],
    [versionedInvestigation, ["autosolve", "discover", "interrogate", "submit-theory"]]
  ]) {
    for (const operation of operations) {
      const endpoint = prefix + "/" + operation;
      const invalid = await request(server.baseUrl, endpoint, {});
      assert.equal(invalid.response.status, 400, endpoint);
      assert.equal(invalid.json.ok, false, endpoint);
    }
    const unknown = await request(server.baseUrl, prefix + "/unknown-operation", {});
    assert.equal(unknown.response.status, 404);
    assert.equal(unknown.json.ok, false);
  }

  const townPlay = await request(server.baseUrl, "/api/v1/town-play", { kind: "start" }, { origin: server.baseUrl });
  assert.equal(townPlay.response.status, 200);
  const privateView = townPlay.json.data.view;
  const notebookCookie = townPlay.response.headers.get("set-cookie").split(";")[0];
  const waited = await request(server.baseUrl, "/api/v1/town-play", { kind: "wait", minutes: 15, actionId: "round5-private-probe",
    expectedSessionRevision: privateView.revision, expectedWorldRevision: privateView.worldRevision }, { origin: server.baseUrl, cookie: notebookCookie });
  assert.equal(waited.response.status, 200);
  for (const operation of ["events", "map", "memories", "state"]) {
    const endpoint = "/api/v1/query/world/" + operation;
    const publicWorld = await fetch(server.baseUrl + endpoint + "?worldId=" + encodeURIComponent(worldId));
    assert.equal(publicWorld.status, 200, endpoint);
    assert.equal((await publicWorld.json()).ok, true);
    const privateWorld = await fetch(server.baseUrl + endpoint + "?worldId=" + encodeURIComponent(privateView.worldId));
    assert.equal(privateWorld.status, 404, endpoint);
    assert.equal((await privateWorld.json()).error.code, "WORLD_NOT_FOUND", endpoint);
  }
  const unknownWorld = await fetch(server.baseUrl + "/api/v1/query/world/unknown-operation");
  assert.equal(unknownWorld.status, 404);
  assert.equal((await unknownWorld.json()).error.code, "NOT_FOUND");

  const presetBase = "/api/v1/command/town/scenario/preset";
  for (const operation of ["delete", "save"]) {
    const endpoint = presetBase + "/" + operation;
    const denied = await request(server.baseUrl, endpoint, {});
    assert.equal(denied.response.status, 401);
    assert.equal(denied.json.error.code, "ADMIN_UNAUTHORIZED");
    const invalid = await request(server.baseUrl, endpoint, {}, { "x-runtime-admin-token": token });
    assert.equal(invalid.response.status, 400);
    assert.equal(invalid.json.error.code, "BAD_REQUEST");
  }
  const unknownPreset = await request(server.baseUrl, presetBase + "/unknown-operation", {});
  assert.equal(unknownPreset.response.status, 404);
  assert.equal(unknownPreset.json.error.code, "NOT_FOUND");

  const protectedAudit = await fetch(`${server.baseUrl}/api/v1/query/admin/audit?limit=25`, { headers: { "x-runtime-admin-token": token } });
  const protectedAuditJson = await protectedAudit.json();
  assert.equal(protectedAudit.status, 200, "authorized operator can read audit events");
  assert.equal(protectedAudit.headers.get("x-runtime-surface"), "admin");
  assert.ok(Array.isArray(protectedAuditJson.data.events), "audit query returns an event list");
  assert.ok(protectedAuditJson.data.events.some((event) => event.outcome === "missing"), "audit query includes failed auth attempts");

  const missingAudit = await fetch(`${server.baseUrl}/api/v1/query/admin/audit`);
  const missingAuditJson = await missingAudit.json();
  assert.equal(missingAudit.status, 401, "audit query is protected");
  assert.equal(missingAuditJson.error.code, "ADMIN_UNAUTHORIZED");

  const metrics = await fetch(`${server.baseUrl}/api/v1/query/admin/metrics?windowMinutes=60`, { headers: { "x-runtime-admin-token": token } });
  const metricsJson = await metrics.json();
  assert.equal(metrics.status, 200, "authorized operator can read runtime metrics");
  assert.equal(metrics.headers.get("x-runtime-surface"), "admin");
  assert.ok(metricsJson.data.metrics.adminAudit.unauthorized >= 3, "metrics expose an unauthorized alert signal");
  assert.equal(JSON.stringify(metricsJson).includes(token), false, "metrics never expose raw credentials");

  const auditDb = new Database(server.dbPath, { readonly: true, fileMustExist: true });
  const auditRows = auditDb.prepare("select route, outcome, credential_source as credentialSource from admin_audit_events order by created_at asc").all();
  auditDb.close();
  assert.ok(auditRows.length >= 6, "admin attempts are persisted in the audit log");
  assert.equal(JSON.stringify(auditRows).includes(token), false, "audit log never stores raw credentials");

  let unconfiguredServer;
  try {
    unconfiguredServer = await startReleaseCandidateServer({
      prefix: "admin-unconfigured-smoke",
      env: { RUNTIME_ADMIN_TOKENS: "", RUNTIME_ADMIN_TOKEN: "", RUNTIME_ADMIN_SESSION_TOKEN: "" }
    });
    const unconfiguredAudit = await fetch(`${unconfiguredServer.baseUrl}/api/v1/query/admin/audit`);
    const unconfiguredJson = await unconfiguredAudit.json();
    assert.equal(unconfiguredAudit.status, 503, "operator query fails closed when no admin credential is configured");
    assert.equal(unconfiguredJson.error.code, "ADMIN_UNAUTHORIZED");
  } finally {
    await unconfiguredServer?.cleanup();
  }

  console.log(JSON.stringify({ ok: true, suite: "admin-auth-smoke", checks: ["unauthorized-admin-401", "invalid-admin-403", "rotating-token", "proxy-session", "authorized-admin-surface", "player-compatibility", "admin-runtime-guard", "grouped-command-urls", "unknown-command-404", "investigation-url-compatibility", "private-world-get-boundary", "preset-auth-compatibility", "protected-audit-query", "metrics-alert-signal", "audit-without-secrets", "unconfigured-admin-fail-closed"] }, null, 2));
} finally {
  await server?.cleanup();
}
