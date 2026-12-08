import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";
import { temporaryDatabase, removeDatabaseFiles } from "./lib/release-candidate-server.mjs";

const database = temporaryDatabase("m2b-control");
process.env.DATABASE_URL = database.databaseUrl;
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
  const started = await send({ command: "start", actionId: "m2b-start" });
  if (started.response.status !== 200) { console.error(JSON.stringify(started.data)); throw new Error("start failed"); }
  cookie = started.response.headers.get("set-cookie").split(";")[0];
  const advanced = await send({ command: "advance", actionId: "m2b-advance", minutes: 240, expectedWorldRevision: 0, expectedSessionRevision: 0 });
  assert.equal(advanced.response.status, 200);
  const dossier = await send(undefined, "?dossier=rb-song-tang");
  assert.ok(Array.isArray(dossier.data.data.m2b.beliefs));
  assert.ok(dossier.data.data.m2b.beliefs.some(item => item.evidence.length > 0));
  assert.ok(dossier.data.data.m2b.beliefs.every(item => item.evidence.every(evidence => evidence.holderNpcId === "rb-song-tang")));
  assert.ok(dossier.data.data.m2b.beliefs.some(item => item.evidence.some(evidence => evidence.type === "direct" && evidence.sourceEventId)));
  console.log("PASS M2-b control projection and direct evidence");
} finally { removeDatabaseFiles(database.dbPath); }
