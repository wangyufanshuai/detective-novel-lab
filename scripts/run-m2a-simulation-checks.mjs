import assert from "node:assert/strict";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const { load } = createNoirTestLoader();
const { createRiverbendWorld } = load("packages/engine/src/riverbend-world.ts");
const ledger = load("packages/engine/src/town/action-ledger.ts");
const { world } = createRiverbendWorld({ worldId: "m2a-simulation", now: new Date().toISOString(), seed: "m2a-simulation" });
for (const source of ["rules", "fallback"]) {
  let state = ledger.initializeM2aWorld(world);
  for (let day = 0; day < 3; day += 1) state = ledger.advanceM2aMinutes(state, 24 * 60);
  assert.equal(state.currentDay, 4, `${source} run reaches day four morning`);
  assert.equal(ledger.validateM2aInvariants(state).ok, true);
  assert.equal(state.actionLedger.some(event => event.tags.includes("gray")), false);
  state = ledger.applyM2aAction(state, { actionKind: "borrow-money", actorId: "rb-bai-lu", targetNpcId: "rb-lin-ali", amountCents: 100, actionId: `refused-${source}`, worldRevision: state.worldRevision, source }).state;
  assert.equal(state.actionLedger.some(event => event.refusal?.reason === "receiver-rejected"), true);
  const replay = ledger.replayM2a(state.initialSnapshot, state.actionLedger);
  assert.equal(replay.stateHash, ledger.m2aStateHash(state));
}
console.log("PASS M2-a three-day rules/fallback simulation, gray-off and deterministic replay");
