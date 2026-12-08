import assert from "node:assert/strict";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const { load } = createNoirTestLoader();
const { createRiverbendWorld } = load("packages/engine/src/riverbend-world.ts");
const ledger = load("packages/engine/src/town/belief-ledger.ts");
const referee = load("lib/world/control-room-referee.ts");
const { world } = createRiverbendWorld({ worldId: "m2b-referee", now: new Date().toISOString(), seed: "m2b-referee" });
let beliefs = ledger.createM2bState(world.id);
beliefs = ledger.recordDirectObservation(beliefs, {
  id: "event-referee-clock", day: 1, time: "07:11", locationId: "cafe", actorIds: ["rb-zhou-yan"], witnessIds: ["rb-song-tang"], summary: "周砚抱着长纸筒离开旧书店。", tags: ["move"]
}).state;
const knowledge = referee.buildResidentKnowledge(world, "rb-song-tang", ledger.projectResidentBeliefs(beliefs, "rb-song-tang"));
const messages = referee.buildControlAskMessages(knowledge, "周砚去了哪里？");
assert.match(messages[1].content, /抱着长纸筒离开旧书店/);
assert.equal(referee.judgeControlAnswer(world, knowledge, "周砚抱着长纸筒离开旧书店。\n我不清楚。").length, 0);
assert.ok(referee.judgeControlAnswer(world, knowledge, "周砚在车站拿走了钟表。" ).length > 0);
console.log("PASS M2-b belief-backed referee boundary");
