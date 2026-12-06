import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const root = process.cwd();
const { load } = createNoirTestLoader(root);
const store = load("lib/world/town-exploration-store.ts");
const repository = load("lib/world/repository.ts");
const { RIVERBEND_CASES } = load("packages/engine/src/riverbend-case.ts");
const rows = [];
const laterStarts = new Map([
  [5, [2, "11:45"]], [6, [2, "13:25"]], [7, [2, "16:35"]],
  [8, [3, "08:10"]], [9, [3, "11:30"]], [10, [3, "14:15"]],
]);

function clear(databaseUrl, directory) {
  repository.closeDatabase();
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(databaseUrl + suffix, { force: true });
  fs.rmSync(directory, { recursive: true, force: true });
}

const productionOnly = process.argv.includes("--production");
for (let ordinal = 1; !productionOnly && ordinal <= RIVERBEND_CASES.length; ordinal += 1) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), `riverbend-seed-${ordinal}-`));
  const databaseUrl = path.join(directory, "seed.db");
  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = "development";
  try {
    const started = store.startTownPlay();
    const seeded = store.seedTownPlayToCase(started.credentials, ordinal);
    assert.equal(seeded.view.investigation?.ordinal, RIVERBEND_CASES[ordinal - 1].ordinal);
    assert.equal(seeded.view.closedCases?.length, ordinal - 1);
    assert.equal(seeded.view.series?.cases.filter(item => item.state === "closed").length, ordinal - 1);
    assert(!JSON.stringify(seeded.view).includes('"truth"'), "seeded public view leaked truth");
    if (laterStarts.has(ordinal)) {
      assert.deepEqual([seeded.view.day, seeded.view.time], laterStarts.get(ordinal), `case ${ordinal} seed time`);
    }
    if (ordinal === 6) {
      const view = store.commandTownPlay(started.credentials, {
        kind: "arrive", sceneId: "station", actionId: "station-before-clock",
        expectedSessionRevision: seeded.view.revision, expectedWorldRevision: seeded.view.worldRevision,
      }).view;
      const clock = (at, actionId, day, time) => ({
        kind: "test-advance-clock", to: { day, time }, actionId,
        expectedSessionRevision: at.revision, expectedWorldRevision: at.worldRevision,
      });
      const rainEvidence = at => {
        const target = at.investigation.searchTargets.find(search => search.label.includes("第一班车公文交接"));
        assert.ok(target, "the rain-sensitive handover evidence must remain at the station");
        return target;
      };
      const beforeRain = store.commandTownPlay(started.credentials, clock(view, "clock-before-rain", 2, "17:45")).view;
      assert.equal(beforeRain.time, "17:45");
      assert.equal(rainEvidence(beforeRain).blocked, undefined);
      const command = clock(beforeRain, "clock-rain", 2, "17:50");
      const rejected = (to, code) => assert.throws(() => store.commandTownPlay(started.credentials, { ...command, to }), error => error.code === code);
      rejected({ day: 2, time: "07:55" }, "BAD_TEST_CLOCK");
      rejected({ day: 2, time: "18:32" }, "BAD_TEST_CLOCK");
      rejected({ day: 5, time: "08:00" }, "BAD_TEST_CLOCK");
      const advanced = store.commandTownPlay(started.credentials, command);
      assert.equal(advanced.view.time, "17:50");
      assert.equal(advanced.view.sceneId, view.sceneId);
      assert.ok(advanced.view.revision > beforeRain.revision);
      assert.equal(advanced.view.worldRevision, beforeRain.worldRevision + 1);
      assert.equal(rainEvidence(advanced.view).blocked?.lasting, true);
      assert.deepEqual(store.commandTownPlay(started.credentials, {
        ...command, to: { time: command.to.time, day: command.to.day },
      }), { ...advanced, replayed: true });
      rejected({ day: 2, time: "18:00" }, "ACTION_REUSED");
      assert.throws(() => store.commandTownPlay(started.credentials, { ...command, actionId: "clock-stale" }), error => error.code === "STATE_CHANGED");
      const nearEnd = store.commandTownPlay(started.credentials, clock(advanced.view, "clock-near-end", 4, "07:55")).view;
      assert.deepEqual([nearEnd.day, nearEnd.time, nearEnd.finale.visible], [4, "07:55", false]);
      const ended = store.commandTownPlay(started.credentials, clock(nearEnd, "clock-after-end", 4, "09:00")).view;
      assert.deepEqual([ended.day, ended.time, ended.finale.visible], [4, "08:00", true]);
      assert.deepEqual(store.readTownPlay(started.credentials), ended);
    }
    rows.push({ ordinal, day: seeded.view.day, time: seeded.view.time, closed: seeded.view.closedCases?.length ?? 0 });
  } finally {
    clear(databaseUrl, directory);
  }
}

const productionDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "riverbend-seed-production-"));
const productionDatabase = path.join(productionDirectory, "seed.db");
process.env.DATABASE_URL = productionDatabase;
process.env.NODE_ENV = "production";
try {
  const started = store.startTownPlay();
  assert.throws(() => store.seedTownPlayToCase(started.credentials, 1), error => error.code === "TEST_ENTRY_DISABLED");
  assert.throws(() => store.commandTownPlay(started.credentials, {
    kind: "test-advance-clock", to: { day: 1, time: "09:00" }, actionId: "production-clock",
    expectedSessionRevision: started.result.view.revision, expectedWorldRevision: started.result.view.worldRevision,
  }), error => error.code === "TEST_ENTRY_DISABLED" && error.status === 404);
} finally {
  clear(productionDatabase, productionDirectory);
}

if (productionOnly) await import("./run-riverbend-seed-browser-checks.mjs");
console.log(JSON.stringify({ passed: true, cases: rows, productionRejected: true }, null, 2));
