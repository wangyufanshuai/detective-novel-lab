import assert from "node:assert/strict";
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { withReleaseCandidateServer } from "./lib/release-candidate-server.mjs";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const { load } = createNoirTestLoader();
const { RIVERBEND_CASES } = load("packages/engine/src/riverbend-case.ts");
const mode = process.argv.includes("--production") ? "start" : "dev";
const rows = [];
await withReleaseCandidateServer({ mode, prefix: "riverbend-seed-browser", healthPath: "/town-play" }, async ({ baseUrl }) => {
  const browser = await chromium.launch({
    ...(process.env.TOWN_TEST_BROWSER ? { channel: process.env.TOWN_TEST_BROWSER } : {}),
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
  });
  try {
    const packs = mode === "dev" ? RIVERBEND_CASES : RIVERBEND_CASES.slice(0, 1);
    for (const [index, pack] of packs.entries()) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: baseUrl });
      try {
        const endpoint = "/api/v1/town-play";
        const post = data => context.request.post(endpoint, { headers: { origin: baseUrl }, data, timeout: 120_000 });
        const started = await post({ kind: "start" });
        assert.equal(started.status(), 200);
        const initial = (await started.json()).data.view;
        const seeded = await post({ kind: "seed-case", caseOrdinal: index + 1 });
        const body = await seeded.json();
        if (mode === "start") {
          assert.equal(seeded.status(), 404);
          assert.equal(body.error.code, "TEST_ENTRY_DISABLED");
          assert.deepEqual((await (await context.request.get(endpoint)).json()).data.view, initial);
          console.log("✓ Production HTTP refuses seed-case with a valid notebook cookie");
          continue;
        }
        assert.equal(seeded.status(), 200, JSON.stringify(body.error));
        const save = body.data.view;
        assert.equal(save.worldId, initial.worldId);
        assert.equal(save.investigation.ordinal, pack.ordinal);
        assert.deepEqual(save.closedCases.map(entry => entry.ordinal), RIVERBEND_CASES.slice(0, index).map(entry => entry.ordinal));
        const page = await context.newPage();
        await page.goto("/town-play", { waitUntil: "domcontentloaded" });
        const tracker = page.getByRole("region", { name: "案件进度" }).getByRole("button", { name: /调查中/ });
        await expect(tracker).toContainText(`调查中 · ${pack.ordinal}`, { timeout: 45_000 });
        await expect(tracker).toContainText(pack.title);
        await expect(tracker).toContainText(`已结 ${index}/${RIVERBEND_CASES.length}`);
        // A seed opens the normal case tracker with an untouched investigation.
        await expect(tracker.getByLabel(`物证 0/${pack.evidence.length}`)).toBeVisible();
        rows.push({ ordinal: pack.ordinal, day: save.day, time: save.time, closed: index });
        console.log(`✓ ${pack.ordinal} · 第 ${save.day} 天 ${save.time} · 已结 ${index}/${RIVERBEND_CASES.length}`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});
console.log(JSON.stringify({ passed: true, mode, cases: rows }, null, 2));
