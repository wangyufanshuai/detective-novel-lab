import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "riverbend-save-"));
process.env.DATABASE_URL = path.join(dir, "isolated.db");
const { load } = createNoirTestLoader();
const { getDb, closeDatabase, worldRepository } = load("lib/world/repository.ts");
const { startTownPlay, commandTownPlay, readTownPlay } = load("lib/world/town-exploration-store.ts");
const { withPrivateWorldAccess } = load("lib/world/private-world-access.ts");

try {
  const { credentials, result: { view } } = startTownPlay();
  const raw = () => getDb().prepare("select data from worlds where id = ?").pluck().get(view.worldId);
  const legacy = raw();
  assert.equal(JSON.parse(legacy).id, view.worldId);
  assert.deepEqual(readTownPlay(credentials), view);
  assert.equal(raw(), legacy, "Reading a legacy save must not migrate it");

  const command = { kind: "wait", minutes: 60, actionId: "migrate", expectedSessionRevision: view.revision, expectedWorldRevision: view.worldRevision };
  const after = commandTownPlay(credentials, command).view;
  const stored = raw();
  assert.equal(JSON.parse(stored).storage, "riverbend.deflate.v1");
  assert.equal(JSON.parse(stored).persistentRuntime.commandRevision, after.worldRevision);
  assert.equal(worldRepository.getWorld(view.worldId), null, "Compression must preserve private-world access");
  const decoded = withPrivateWorldAccess(view.worldId, () => worldRepository.getWorld(view.worldId));
  assert(decoded.memories.length > 0);
  assert(decoded.persistentRuntime.decisionTraces.length > 0);

  const { encodeRiverbendWorldSave, decodeWorldSave } = load("lib/world/riverbend-save-codec.ts");
  assert.equal(JSON.stringify(decodeWorldSave(encodeRiverbendWorldSave(decoded))), JSON.stringify(decoded));
  assert.throws(() => decodeWorldSave(stored.replace(/"payload":"[^"]+"/, '"payload":"tampered"')));
  closeDatabase();
  assert.deepEqual(readTownPlay(credentials), after);
  assert.deepEqual(commandTownPlay(credentials, command), JSON.parse(JSON.stringify({ view: after, replayed: true })));
  assert.equal(raw(), stored, "Receipt replay must leave world bytes unchanged");
  assert.throws(() => commandTownPlay(credentials, { ...command, actionId: "stale" }), error => error.code === "STATE_CHANGED");
  assert.equal(raw(), stored);
  const other = startTownPlay(undefined, "classic-living");
  commandTownPlay(other.credentials, { ...command, expectedSessionRevision: other.result.view.revision, expectedWorldRevision: other.result.view.worldRevision });
  assert.equal(getDb().prepare("select json_extract(data, '$.storage') from worlds where id = ?").pluck().get(other.result.view.worldId), null);
  console.log("Riverbend save codec, legacy migration, replay and profile isolation passed");
} finally {
  closeDatabase();
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(process.env.DATABASE_URL + suffix, { force: true });
  fs.rmdirSync(dir);
}
