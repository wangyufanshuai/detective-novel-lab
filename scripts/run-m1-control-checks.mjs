import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";
import { temporaryDatabase, removeDatabaseFiles } from "./lib/release-candidate-server.mjs";

const database = temporaryDatabase("m1-control");
process.env.DATABASE_URL = database.databaseUrl;
process.env.AI_PROVIDER = "mock";
process.env.NODE_ENV = "test";
process.env.CONTROL_ASKS_PER_DAY = "2";
const { load } = createNoirTestLoader();
const { GET, POST } = load("app/api/v1/town-play/control/route.ts");
const { getDb, closeDatabase, worldRepository } = load("lib/world/repository.ts");
const endpoint = "http://localhost:3187/api/v1/town-play/control";
let cookie;
async function send(body, { query = "", origin = new URL(endpoint).origin, session = cookie } = {}) {
  const headers = { Origin: origin, ...(session ? { Cookie: session } : {}) };
  const response = body
    ? await POST(new NextRequest(endpoint, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body) }))
    : await GET(new NextRequest(endpoint + query, { headers }));
  return { response, status: response.status, ...(await response.json()) };
}
try {
  assert.equal((await send()).error?.code, "SESSION_MISSING");
  assert.equal((await send({ command: "start", actionId: "begin" }, { origin: "https://outside.example" })).status, 403);
  assert.equal((await send({ command: "start", actionId: "x".repeat(5000) })).status, 413);
  const start = { command: "start", actionId: "begin" };
  const started = await send(start);
  assert.equal(started.status, 200);
  cookie = started.response.headers.get("set-cookie").split(";")[0];
  assert.match(cookie, /^control_visitor_v1=/);
  assert.equal(started.data.schema, "control-observation.v1");
  assert.deepEqual(started.data.clock, { day: 1, time: "08:00", tick: 0, tickMinutes: 5, endsAt: { day: 4, time: "08:00" } });
  assert.equal(started.data.residents.length, 12);
  assert.equal(started.data.events.length, 0);
  assert.deepEqual((await send(start)).data, started.data);
  assert.deepEqual((await send()).data, started.data);
  const { world_id: worldId } = getDb().prepare("select world_id from town_control_sessions").get();
  assert.equal(worldRepository.listWorlds().some(world => world.id === worldId), false);
  assert.equal(worldRepository.getWorld(worldId), null);
  assert.deepEqual(worldRepository.getEvents(worldId), []);
  console.log("PASS observer session, private world, origin and body limit");
  const dossier = await send(undefined, { query: "?dossier=rb-song-tang" });
  assert.equal(dossier.data.schema, "control-dossier.v1");
  assert.ok(dossier.data.memories.some(memory => memory.time === "07:11" && memory.summary.includes("周砚")));
  assert.ok(dossier.data.memories.every(memory => memory.time !== "07:18" && memory.time !== "07:35" && !memory.summary.includes("R17")));
  assert.equal((await send(undefined, { query: "?dossier=not-a-resident" })).status, 404);
  const worldRow = getDb().prepare("select world_id from town_control_sessions").get();
  const privateWorld = JSON.parse(getDb().prepare("select data from worlds where id = ?").get(worldRow.world_id).data);
  for (const resident of privateWorld.npcs) {
    const residentDossier = await send(undefined, { query: `?dossier=${resident.id}` });
    assert.equal(JSON.stringify(residentDossier.data).includes(resident.secret), false, `${resident.id} secret is absent from public dossier`);
  }
  console.log("PASS observer dossier shows the resident's own clock");
  const advance = { command: "advance", actionId: "advance-1", minutes: 240, expectedWorldRevision: 0, expectedSessionRevision: 0 };
  const t0 = performance.now();
  const moved = await send(advance);
  const elapsed = performance.now() - t0;
  assert.equal(moved.status, 200);
  assert.equal(moved.data.clock.time, "12:00");
  assert.equal(moved.data.clock.tick, 48);
  assert.equal(moved.data.worldRevision, 1);
  assert.equal(moved.data.sessionRevision, 1);
  assert.ok(moved.data.events.length > 0);
  assert.ok(moved.data.events.every(event => !JSON.stringify(event).includes("riverbend-authored-history")));
  assert.ok(elapsed < 2000, `240 simulated minutes took ${elapsed.toFixed(1)} ms`);
  const replay = await send(advance);
  assert.equal(replay.response.headers.get("x-idempotent-replay"), "true");
  assert.deepEqual(replay.data, moved.data);
  assert.equal((await send({ ...advance, minutes: 60 })).error?.code, "ACTION_REUSED");
  assert.equal((await send({ ...advance, actionId: "start-over" })).error?.code, "STATE_CHANGED");
  assert.equal((await send({ ...advance, actionId: "begin" })).error?.code, "ACTION_REUSED");
  assert.equal((await send()).data.clock.tick, 48);
  console.log("PASS 240-minute advance, CAS and receipt replay (" + elapsed.toFixed(1) + " ms)");
  const ask = { command: "ask", actionId: "ask-1", residentId: "rb-song-tang", question: "今早在书店看见了什么？" };
  const reply = await send(ask);
  assert.equal(reply.status, 200);
  assert.equal(reply.data.record.source, "offline");
  assert.equal(reply.data.record.blocked, false);
  assert.match(reply.data.record.answer, /七点十一分/);
  assert.deepEqual(reply.data.observation.clock, moved.data.clock);
  assert.equal(reply.data.observation.worldRevision, moved.data.worldRevision);
  assert.equal(reply.data.observation.sessionRevision, moved.data.sessionRevision);
  assert.equal(reply.data.observation.askBudget.remaining, 1);
  assert.deepEqual((await send(ask)).data, { ...reply.data, replayed: true });
  const probe = { ...ask, actionId: "ask-2", mockAnswer: "leakage" };
  assert.deepEqual((await send(probe)).data, { blocked: true });
  assert.deepEqual((await send(probe)).data, { blocked: true });
  assert.equal((await send()).data.askBudget.remaining, 0);
  assert.equal((await send({ ...ask, actionId: "ask-3" })).error.code, "ASK_BUDGET_EXHAUSTED");
  assert.equal((await send()).data.askBudget.remaining, 0);
  console.log("PASS ask, private blocked receipt, daily budget and offline fallback");
  process.env.NODE_ENV = "production";
  const productionHook = await send({ command: "ask", actionId: "prod-hook", residentId: "rb-song-tang", question: "测试", mockAnswer: "leakage" });
  assert.equal(productionHook.status, 404);
  process.env.NODE_ENV = "test";
  console.log("PASS production build rejects test hooks with 404");
} finally {
  closeDatabase();
  removeDatabaseFiles(database.dbPath);
}
