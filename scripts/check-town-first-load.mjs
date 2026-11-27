import assert from "node:assert/strict";
import { chromium, devices } from "playwright";

// Run against a local production build:
// node scripts/check-town-first-load.mjs http://localhost:3128
const base = new URL(process.argv[2] ?? "http://localhost:3128");
const mobileBudget = 1_500_000;
const browser = await chromium.launch({
  ...(process.env.TOWN_TEST_BROWSER ? { channel: process.env.TOWN_TEST_BROWSER } : {}),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  for (const [profile, options] of [
    ["mobile", devices["Pixel 7"]],
    ["desktop", { viewport: { width: 1440, height: 1000 } }],
  ]) {
    for (let trial = 1; trial <= 3; trial++) {
      const context = await browser.newContext(options);
      try {
        const page = await context.newPage();
        const errors = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("requestfailed", request => errors.push(request.url() + " " + request.failure()?.errorText));
        const response = await page.goto(new URL("/town-play", base).href, { waitUntil: "domcontentloaded" });
        assert.equal(response.status(), 200);
        const marker = await page.waitForFunction(() => document.querySelector("main[data-ready='true'][data-world-state='new']") ? performance.now() : false);
        const readyMs = Math.round(await marker.jsonValue());
        await page.evaluate(async () => { await document.fonts.ready; });
        const resources = await page.evaluate(() =>
          [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
            .map(r => ({ path: new URL(r.name).pathname, bytes: r.transferSize, origin: new URL(r.name).origin })));
        const total = resources.reduce((sum, resource) => sum + resource.bytes, 0);
        const fonts = resources.filter(r => r.path.endsWith(".woff2"));
        console.log(JSON.stringify({ profile, trial, readyMs, total, fonts, models: resources.filter(r => r.path.endsWith(".glb")) }));
        assert.deepEqual(errors, [], "The welcome scene must load without browser errors");
        assert(resources.every(r => r.origin === base.origin), "All requests must remain local and measurable");
        if (profile === "mobile") assert(total <= mobileBudget, `Mobile welcome screen transferred ${total} bytes (budget: ${mobileBudget})`);
        for (const file of ["/town.meshopt.glb", "/residents.glb", "/navigation.json"]) {
          assert(resources.some(r => r.path.endsWith(file) && r.bytes > 0), `${file} must load before the welcome screen is ready`);
        }
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
}
