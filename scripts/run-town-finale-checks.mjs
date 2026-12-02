// End-of-days projection and spoiler boundary checks for the ten-case Riverbend run.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const root = process.cwd();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "town-finale-"));
process.env.DATABASE_URL = path.join(dir, "isolated.db");
const { load } = createNoirTestLoader(root);
const { projectTownFinale } = load("lib/world/riverbend-finale.ts");
const { startTownPlay, readTownPlay, commandTownPlay } = load("lib/world/town-exploration-store.ts");
const { worldRepository, closeDatabase } = load("lib/world/repository.ts");
const { withPrivateWorldAccess } = load("lib/world/private-world-access.ts");

const series = {
  cases: [
    { ordinal: "第一宗", day: 1, state: "closed", title: "已结的案子" },
    { ordinal: "第二宗", day: 1, state: "active", title: "正在调查" },
    { ordinal: "第三宗", day: 2, state: "later" },
  ],
  minutesLeft: 0,
  endsAt: { day: 4, time: "08:00" },
};
const closedCases = [{ id: "closed-1", ordinal: "第一宗", title: "已结的案子", person: "已知居民" }];
const projection = projectTownFinale(series, closedCases, { ordinal: "第二宗", solved: false, lastTheory: { culpritId: "private-pick" } });
assert.equal(projection.visible, true, "expiry makes the finale visible");
assert.deepEqual(projection.daily, [{ day: 1, total: 2, completed: 1 }, { day: 2, total: 1, completed: 0 }]);
assert.deepEqual(projection.cases[0], { ordinal: "第一宗", day: 1, status: "closed", verdict: "accepted", title: "已结的案子", person: "已知居民" });
assert.deepEqual(projection.cases[1], { ordinal: "第二宗", day: 1, status: "unfinished", verdict: "rejected", title: "正在调查" });
assert.deepEqual(projection.cases[2], { ordinal: "第三宗", day: 2, status: "unfinished", verdict: "unsubmitted" }, "untaken cases have no title or culprit");
assert(!JSON.stringify(projection).includes("private-pick"), "finale projection does not carry a rejected accusation");

const started = startTownPlay();
assert.deepEqual(started.result.view.finale, { visible: false }, "new play does not send recap data");
assert.deepEqual(started.result.view.series.cases.map(item => item.ordinal),
  ["第一宗", "第二宗", "第三宗", "第四宗", "第五宗", "第六宗", "第七宗", "第八宗", "第九宗", "第十宗"],
  "authored ordinals must follow actual commission order");
const completeSeries = { ...started.result.view.series, minutesLeft: 0, cases: started.result.view.series.cases.map(item => ({ ...item, state: "closed" })) };
const allClosed = projectTownFinale(completeSeries, [], { ordinal: "第十宗", solved: true, resolution: { person: "最后一宗的已知居民" } });
assert.equal(allClosed.completed, 10);
assert.equal(allClosed.cases.at(-1).person, "最后一宗的已知居民");
const arrive = commandTownPlay(started.credentials, { kind: "arrive", sceneId: "books", actionId: "first-arrive",
  expectedSessionRevision: started.result.view.revision, expectedWorldRevision: started.result.view.worldRevision }).view;
const opened = commandTownPlay(started.credentials, { kind: "case-open", actionId: "first-open",
  expectedSessionRevision: arrive.revision, expectedWorldRevision: arrive.worldRevision }).view;
assert(opened.investigation.casePeople?.length > 0);
const lastFiveMinutes = worldId => withPrivateWorldAccess(worldId, () => {
  const world = worldRepository.getWorld(worldId);
  world.persistentRuntime.tick = world.persistentRuntime.maxTicks - 1;
  world.persistentRuntime.dailyRoutine.lastTick = world.persistentRuntime.tick;
  world.persistentRuntime.currentDay = world.day = 4;
  world.persistentRuntime.currentTime = world.currentTime = "07:55";
  worldRepository.saveWorld(world);
});
lastFiveMinutes(started.result.view.worldId);
const before = readTownPlay(started.credentials);
assert.deepEqual(before.finale, { visible: false });
assert.equal(before.series.minutesLeft, 5);
const wait = { kind: "wait", minutes: 15, actionId: "final-five", expectedSessionRevision: before.revision, expectedWorldRevision: before.worldRevision };
const expired = commandTownPlay(started.credentials, wait).view;
assert.equal(expired.time, "08:00");
assert.equal(expired.series.minutesLeft, 0);
assert.equal(expired.commission, null);
assert.equal(commandTownPlay(started.credentials, wait).replayed, true);
assert.deepEqual(readTownPlay(started.credentials).finale, expired.finale);
assert.equal(expired.finale.visible, true, "store exposes the finale after the play window");
assert.equal(expired.investigation.casePeople, undefined);
const fresh = startTownPlay(started.credentials, "riverbend", true);
assert.equal(fresh.result.view.investigation, null);
assert.notEqual(fresh.result.view.worldId, expired.worldId);
assert.deepEqual(expired.finale.endsAt, { day: 4, time: "08:00" });
assert.equal(expired.finale.cases.length, 10);
assert.deepEqual(expired.finale.daily.map(item => item.total), [3, 4, 3]);
assert(expired.finale.cases.filter(item => item.status === "unfinished").every(item => !item.person), "unfinished cases never expose a culprit");

// From the bookshop the station is more than one tick away. Commit the final
// tick and a durable receipt without claiming the player reached the station.
const crossing = startTownPlay();
const travel = (start, sceneId, actionId) => ({
  kind: "arrive", sceneId, actionId, expectedSessionRevision: start.revision, expectedWorldRevision: start.worldRevision
});
commandTownPlay(crossing.credentials, travel(crossing.result.view, "books", "walk-to-books"));
lastFiveMinutes(crossing.result.view.worldId);
const almost = readTownPlay(crossing.credentials);
const lastWalk = travel(almost, "station", "walk-past-deadline");
const finished = commandTownPlay(crossing.credentials, lastWalk);
assert.equal(finished.view.day, 4);
assert.equal(finished.view.time, "08:00");
assert.equal(finished.view.series.minutesLeft, 0);
assert.equal(finished.view.finale.visible, true);
assert.equal(finished.view.commission, null);
assert.equal(finished.view.sceneId, almost.sceneId);
assert.deepEqual(finished.view.visitedSceneIds, almost.visitedSceneIds);
assert.deepEqual(finished.view.lastArrival, almost.lastArrival);
closeDatabase();
assert.deepEqual(readTownPlay(crossing.credentials), finished.view);
assert.deepEqual(commandTownPlay(crossing.credentials, lastWalk), { view: finished.view, replayed: true });
assert.throws(() => commandTownPlay(crossing.credentials, travel(finished.view, almost.sceneId, "arrive-after-deadline")),
  error => error.code === "DAY_COMPLETE" && error.status === 409);

closeDatabase();
console.log(JSON.stringify({ passed: true, checks: ["spoiler-safe-projection", "daily-recap", "initially-hidden", "last-five-minute-wait", "day-four-expiry", "ten-case-completion", "expiry-replay", "overlong-final-walk-closes-notebook-without-false-arrival", "expired-walk-receipt-survives-reopen"], completed: expired.finale.completed, total: expired.finale.total }));
