import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";
import { startReleaseCandidateServer } from "./lib/release-candidate-server.mjs";

const args = new Set(process.argv.slice(2));
const mode = args.has("--http") ? "http" : "store";
const repetitions = args.has("--quick") ? 1 : 3;
const { load } = createNoirTestLoader();
const { decodeWorldSave } = load("lib/world/riverbend-save-codec.ts");
const repository = mode === "store" ? load("lib/world/repository.ts") : null;
const store = repository && load("lib/world/town-exploration-store.ts");
const investigationPath = "/api/v1/town-play";
const bytes = value => Buffer.byteLength(JSON.stringify(value ?? null));
const size = file => fs.existsSync(file) ? fs.statSync(file).size : 0;
const round = value => Math.round(value * 10) / 10;
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(p * values.length) - 1];
const logicalWorldBudget = 4 * 1024 * 1024;
const saveFields = ["decisionTraces", "eventObservations", "pressureLedger", "consequences", "memoryPropagations", "decisionTraceArchive", "candidates", "dailyRoutine"];

async function benchmark(investigating) {
  const dir = mode === "store" ? fs.mkdtempSync(path.join(os.tmpdir(), "riverbend-budget-")) : null;
  if (dir) process.env.DATABASE_URL = path.join(dir, "play.db");
  let server, db, credentials, cookie, view, commandCount = 0, peakWorldBytes = 0, peakLogicalWorldBytes = 0, finalLogicalWorldBytes = 0, peakRss = 0;
  const days = new Map();

  try {
    if (dir) {
      const started = store.startTownPlay();
      credentials = started.credentials;
      view = started.result.view;
      db = repository.getDb();
    } else {
      server = await startReleaseCandidateServer({ prefix: "town-save-budget", healthPath: investigationPath });
      view = (await post({ kind: "start" })).view;
      db = new Database(server.dbPath, { readonly: true, fileMustExist: true });
    }
    const dbPath = dir ? process.env.DATABASE_URL : server.dbPath;
    const sqlite = db.prepare("select sqlite_version()").pluck().get();
    const worldRow = db.prepare("select data from worlds where id = ?").pluck();
    const eventCount = db.prepare("select count(*) from world_events where world_id = ?").pluck();

    async function post(action) {
      const response = await fetch(new URL(investigationPath, server.baseUrl), {
        method: "POST",
        headers: { origin: server.baseUrl, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(action)
      });
      if (!cookie) cookie = response.headers.get("set-cookie")?.split(";")[0];
      const result = await response.json();
      assert(response.ok && result.ok, JSON.stringify(result.error));
      return result.data;
    }

    async function act(action) {
      const day = view.day;
      const metrics = days.get(day) ?? { waits: [] };
      days.set(day, metrics);
      const command = { ...action, actionId: "budget-" + ++commandCount, expectedSessionRevision: view.revision, expectedWorldRevision: view.worldRevision };
      const start = performance.now();
      view = (store ? store.commandTownPlay(credentials, command) : await post(command)).view;
      const elapsed = performance.now() - start;
      if (action.kind === "wait") metrics.waits.push(elapsed);
      if (action.kind === "rest") metrics.overnightMs = round(elapsed);
      const raw = worldRow.get(view.worldId);
      peakWorldBytes = Math.max(peakWorldBytes, Buffer.byteLength(raw));
      const world = decodeWorldSave(raw);
      finalLogicalWorldBytes = bytes(world);
      peakLogicalWorldBytes = Math.max(peakLogicalWorldBytes, finalLogicalWorldBytes);
      peakRss = Math.max(peakRss, process.memoryUsage.rss());
      // Compare persisted payloads at the evening boundary, after the same daily workload.
      if (action.kind !== "rest" && view.time >= "17:00") {
        metrics.logicalWorldBytes = finalLogicalWorldBytes;
        metrics.worldBytes = Buffer.byteLength(raw);
        metrics.eventCount = eventCount.get(view.worldId);
        metrics.sqliteBytes = size(dbPath);
        metrics.walBytes = size(dbPath + "-wal");
        metrics.fields = Object.fromEntries(saveFields.map(key => [key, bytes(world.persistentRuntime[key])]));
        metrics.fields.memories = bytes(world.memories);
        metrics.fields.npcMemoryIds = bytes(world.npcs.map(npc => npc.memoryEventIds));
      }
    }

    if (investigating) {
      await act({ kind: "arrive", sceneId: "books" });
      await act({ kind: "case-open" });
      await act({ kind: "case-search", targetId: "rb-search-1" });
      await act({ kind: "case-search", targetId: "rb-search-2" });
      await act({ kind: "case-submit", theory: {
        culpritId: "rb-zhou-yan", motive: "", method: "", evidenceIds: ["rb-clue-01", "rb-clue-02"],
        proof: { motiveEvidenceIds: ["rb-clue-02"], methodEvidenceIds: ["rb-clue-01"] }
      } });
      assert.equal(view.investigation.solved, false);
    }
    await act({ kind: "arrive", sceneId: "inn" });
    for (let day = 1; day <= 3; day++) {
      while (view.time < "17:00") await act({ kind: "wait", minutes: 60 });
      await act({ kind: "rest" });
      assert.equal(view.day, day + 1);
      assert.equal(view.time, "08:00");
    }
    assert.equal(view.finale.visible, true);
    return { investigating, sqlite, peakWorldBytes, peakLogicalWorldBytes, finalLogicalWorldBytes, peakRss, days: [...days.values()] };
  } finally {
    if (dir) {
      repository.closeDatabase();
      for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(process.env.DATABASE_URL + suffix, { force: true });
      fs.rmdirSync(dir);
    } else {
      db?.close();
      await server?.cleanup();
    }
  }
}

const results = [];
for (const investigating of [true, false]) {
  const runs = [];
  for (let index = 0; index < repetitions; index++) runs.push(await benchmark(investigating));
  const dayStats = runs[0].days.map((_, index) => {
    const waits = runs.flatMap(run => run.days[index].waits);
    return { ...runs.at(-1).days[index], waits: waits.length, medianMs: round(percentile(waits, 0.5)), p95Ms: round(percentile(waits, 0.95)), overnightMs: round(percentile(runs.map(run => run.days[index].overnightMs), 0.5)) };
  });
  const peakWorldBytes = Math.max(...runs.map(run => run.peakWorldBytes));
  results.push({
    investigating, sqlite: runs[0].sqlite, peakWorldBytes,
    peakLogicalWorldBytes: Math.max(...runs.map(run => run.peakLogicalWorldBytes)),
    finalLogicalWorldBytes: Math.max(...runs.map(run => run.finalLogicalWorldBytes)),
    peakRss: Math.max(...runs.map(run => run.peakRss)),
    day3ToDay1: Math.round(dayStats[2].medianMs / dayStats[0].medianMs * 100) / 100,
    days: dayStats
  });
}
console.log(JSON.stringify({ mode, node: process.version, repetitions, rssScope: mode === "http" ? "HTTP client" : "store process", results }, null, 2));
if (args.has("--assert")) {
  for (const result of results) {
    assert(result.peakWorldBytes <= 2 * 1024 * 1024, "Persisted world exceeded 2 MiB");
    assert(result.peakLogicalWorldBytes <= logicalWorldBudget, "Decoded notebook world exceeded 4 MiB");
    assert(result.days[2].medianMs <= result.days[0].medianMs * 1.5, "Day 3 waiting took more than 1.5 times day 1");
  }
}
