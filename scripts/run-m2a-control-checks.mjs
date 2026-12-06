import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";
import { temporaryDatabase, removeDatabaseFiles } from "./lib/release-candidate-server.mjs";

const database = temporaryDatabase("m2a-control");
process.env.DATABASE_URL = database.databaseUrl;
process.env.AI_PROVIDER = "mock";
process.env.NODE_ENV = "test";
const { load } = createNoirTestLoader();
const { GET, POST } = load("app/api/v1/town-play/control/route.ts");
const endpoint = "http://localhost:3187/api/v1/town-play/control";
let cookie = "";
async function send(body, query = "") {
  const headers = { Origin: "http://localhost:3187", Host: "localhost:3187", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) };
  const response = body ? await POST(new NextRequest(endpoint, { method: "POST", headers, body: JSON.stringify(body) })) : await GET(new NextRequest(endpoint + query, { headers }));
  return { response, data: await response.json() };
}
try {
  const started = await send({ command: "start", actionId: "m2a-start" });
  if (started.response.status !== 200) { console.error(JSON.stringify(started.data)); throw new Error("start failed"); }
  cookie = started.response.headers.get("set-cookie").split(";")[0];
  assert.ok(started.data.data.m2a);
  assert.ok(started.data.data.m2a.money["rb-bai-lu"] > 0);
  const advanced = await send({ command: "advance", actionId: "m2a-advance", minutes: 240, expectedWorldRevision: 0, expectedSessionRevision: 0 });
  assert.equal(advanced.response.status, 200);
  assert.ok(advanced.data.data.m2a.events.length > 0);
  assert.ok(advanced.data.data.events.some(event => event.changesWorld === true));
  const dossier = await send(undefined, "?dossier=rb-bai-lu");
  assert.ok(dossier.data.data.m2a);
  assert.equal(typeof dossier.data.data.m2a.money, "number");
  console.log("PASS M2-a control projection and synchronized advance");
} finally { removeDatabaseFiles(database.dbPath); }
