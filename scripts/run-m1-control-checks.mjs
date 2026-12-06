import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";
import { temporaryDatabase, removeDatabaseFiles } from "./lib/release-candidate-server.mjs";

const database = temporaryDatabase("m1-control");
process.env.DATABASE_URL = database.databaseUrl;
process.env.AI_PROVIDER = "mock";
process.env.NODE_ENV = "test";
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
} finally {
  closeDatabase();
  removeDatabaseFiles(database.dbPath);
}
