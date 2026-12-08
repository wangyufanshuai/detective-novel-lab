import assert from "node:assert/strict";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const { load } = createNoirTestLoader();
const beliefs = load("packages/engine/src/town/belief-ledger.ts");
const state = beliefs.createM2bState("riverbend-m2b-test");
const observed = beliefs.recordDirectObservation(state, {
  id: "event-clock-0711", day: 1, time: "07:11", locationId: "cafe", actorIds: ["rb-zhou-yan"],
  witnessIds: ["rb-song-tang"], summary: "周砚抱着长纸筒离开旧书店。", tags: ["move"]
});
assert.equal(observed.evidence.length, 1);
assert.equal(observed.evidence[0].type, "direct");
assert.equal(observed.state.beliefs["rb-song-tang"].length, 1);
assert.equal(beliefs.validateClaim(observed.state, "rb-song-tang", { subjectId: "rb-zhou-yan", predicate: "whereabouts", value: "周砚抱着长纸筒离开旧书店。" }).allowed, true);
assert.equal(beliefs.validateClaim(observed.state, "rb-lin-ali", { subjectId: "rb-lin-ali", predicate: "whereabouts", value: "在车站" }).allowed, false);
console.log("PASS M2-b direct evidence and claim boundary");

const told = beliefs.tellBelief(observed.state, "rb-song-tang", "rb-jiang-zhi", observed.state.beliefs["rb-song-tang"][0], {
  id: "event-cafe-talk", day: 1, time: "07:20", locationId: "cafe"
});
assert.equal(told.evidence.at(-1).type, "told");
assert.equal(beliefs.validateClaim(told, "rb-jiang-zhi", { subjectId: "rb-zhou-yan", predicate: "whereabouts", value: "周砚抱着长纸筒离开旧书店。" }).allowed, true);

const lie = beliefs.recordLie(told, "rb-xu-zhiwei", { subjectId: "rb-zhou-yan", predicate: "whereabouts", value: "周砚没有去过旧书店。" }, {
  id: "event-lie", day: 1, time: "08:00", locationId: "books"
});
assert.equal(lie.evidence.at(-1).type, "lie");
assert.equal(beliefs.validateClaim(lie, "rb-xu-zhiwei", { subjectId: "rb-zhou-yan", predicate: "whereabouts", value: "周砚没有去过旧书店。" }).allowed, true);

const invalid = beliefs.validateM2bInvariants(lie);
assert.equal(invalid.ok, true, invalid.errors.join("; "));
assert.equal(beliefs.m2bStateHash(lie), beliefs.m2bStateHash(beliefs.replayM2b(lie).state));
assert.match(beliefs.m2bStateHash(lie), /^[a-f0-9]{64}$/);
console.log("PASS M2-b told, lie and replay invariants");

const misremembered = beliefs.recordMisremembered(told, "rb-han-shuo", { subjectId: "rb-zhou-yan", predicate: "whereabouts", value: "周砚在车站。" }, {
  id: "event-memory-error", day: 1, time: "09:00", locationId: "police", sourceEventId: "event-clock-0711"
});
assert.equal(misremembered.evidence.at(-1).type, "misremembered");
const forgotten = beliefs.recordForgotten(misremembered, "rb-han-shuo", misremembered.evidence.at(-1).id, {
  id: "event-forget", day: 1, time: "10:00", locationId: "police"
});
assert.equal(forgotten.evidence.at(-1).type, "forgotten");
assert.equal(beliefs.validateM2bInvariants(forgotten).ok, true);
console.log("PASS M2-b misremembering and forgetting provenance");
