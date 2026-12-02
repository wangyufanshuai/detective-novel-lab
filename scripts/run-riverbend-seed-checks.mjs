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

function clear(databaseUrl, directory) {
  repository.closeDatabase();
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(databaseUrl + suffix, { force: true });
  fs.rmSync(directory, { recursive: true, force: true });
}

for (let ordinal = 1; ordinal <= 10; ordinal += 1) {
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
} finally {
  clear(productionDatabase, productionDirectory);
}

console.log(JSON.stringify({ passed: true, cases: rows, productionRejected: true }, null, 2));
