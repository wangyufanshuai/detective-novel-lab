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

  // Exercise the transaction starting from a valid pre-upgrade compressed save.
  const oldMemories = Array.from({ length: 80 }, (_, index) => ({
    ...decoded.memories[0], id: "old-memory-" + index, eventId: "old-event-" + index
  }));
  decoded.memories.unshift(...oldMemories);
  const legacyNpc = decoded.npcs.find(npc => npc.id === oldMemories[0].npcId);
  legacyNpc.memoryEventIds.push(oldMemories[0].eventId, "legacy-reference-without-memory");
  getDb().prepare("update worlds set data = ? where id = ?").run(encodeRiverbendWorldSave(decoded), view.worldId);
  const beforeArchive = raw();
  const nextWait = { ...command, actionId: "archive", expectedSessionRevision: after.revision, expectedWorldRevision: after.worldRevision };
  const archive = () => withPrivateWorldAccess(view.worldId, () => worldRepository.getRiverbendArchivedMemories(view.worldId));
  getDb().exec("create trigger archive_rollback before insert on town_exploration_receipts begin select raise(abort, 'archive rollback'); end");
  assert.throws(() => commandTownPlay(credentials, nextWait), /archive rollback/);
  assert.equal(raw(), beforeArchive);
  assert.deepEqual(archive(), []);
  getDb().exec("drop trigger archive_rollback");
  const rolled = commandTownPlay(credentials, nextWait).view;
  assert(!decodeWorldSave(raw()).memories.some(memory => memory.id === oldMemories[0].id), "Old generic memory should leave the working save");
  assert(decodeWorldSave(raw()).npcs.find(npc => npc.id === legacyNpc.id).memoryEventIds.includes("legacy-reference-without-memory"));
  assert.deepEqual(archive().find(memory => memory.id === oldMemories[0].id), oldMemories[0]);
  assert.deepEqual(worldRepository.getRiverbendArchivedMemories(view.worldId), []);
  closeDatabase();
  assert.deepEqual(readTownPlay(credentials), rolled);
  const archived = archive();
  assert.deepEqual(commandTownPlay(credentials, nextWait), JSON.parse(JSON.stringify({ view: rolled, replayed: true })));
  assert.deepEqual(archive(), archived);
  commandTownPlay(credentials, { kind: "life-enable", actionId: "restore-archive", expectedSessionRevision: rolled.revision, expectedWorldRevision: rolled.worldRevision });
  assert(decodeWorldSave(raw()).memories.some(memory => memory.id === oldMemories[0].id), "Resident experiments should have access to the durable memory history");

  const other = startTownPlay(undefined, "classic-living");
  commandTownPlay(other.credentials, { ...command, expectedSessionRevision: other.result.view.revision, expectedWorldRevision: other.result.view.worldRevision });
  assert.equal(getDb().prepare("select json_extract(data, '$.storage') from worlds where id = ?").pluck().get(other.result.view.worldId), null);
  console.log("Riverbend codec, legacy migration, archive rollback, replay and profile isolation passed");
} finally {
  closeDatabase();
  for (const suffix of ["", "-wal", "-shm", "-journal"]) fs.rmSync(process.env.DATABASE_URL + suffix, { force: true });
  fs.rmdirSync(dir);
}
