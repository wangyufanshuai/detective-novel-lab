import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const root = process.cwd();
const { load } = createNoirTestLoader(root);
const { createRiverbendWorld } = load("packages/engine/src/riverbend-world.ts");
const cases = load("packages/engine/src/riverbend-case.ts");
const referee = load("lib/world/control-room-referee.ts");
const { world } = createRiverbendWorld({ worldId: "m1-referee", now: new Date().toISOString() });
const first = cases.RIVERBEND_CASES[0];
const related = new Set([...first.suspectIds, first.witnessId, "rb-lu-xingzhou"]);
const residents = [...related].filter(id => world.npcs.some(npc => npc.id === id));
assert.equal(residents.length, 6, "first case must have six related residents in the knowledge test");
for (const residentId of residents) {
  const knowledge = referee.buildResidentKnowledge(world, residentId);
  const joined = JSON.stringify(knowledge);
  assert.equal(joined.includes("R17"), residentId === "rb-gu-yuanshan", `${residentId} only sees R17 when their authored statement supports it`);
  assert.equal(joined.includes("07:31"), false, `${residentId} does not receive the hidden action time`);
}
const innocent = referee.buildResidentKnowledge(world, "rb-song-tang");
assert.ok(referee.judgeControlAnswer(world, innocent, "我知道许知微亲手偷偷移走了原图。").some(finding => finding.category === "truth"));
assert.equal(referee.judgeControlAnswer(world, innocent, innocent.statements[0].text).length, 0);
assert.ok(referee.judgeControlAnswer(world, innocent, "我在『北门』遇见一个名叫林海的人。").some(finding => finding.category === "fabrication"));
console.log("PASS first-case knowledge isolation and referee leakage/truth/fabrication cases");
