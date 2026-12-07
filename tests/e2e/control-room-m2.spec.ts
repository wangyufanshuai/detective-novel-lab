import { expect, test, type Page } from "@playwright/test";

/*
 * M2 prototype on the control-room fixture (`?fixture=1`): money, items, debts,
 * needs and decisions in the dossier; "why" chains and two filters in the event
 * feed; and the static replay page (`?runtime=static`). The fixture's world rules
 * live in control-fixture-world.ts and are deterministic, so on day 1:
 *   08:15  白露 asks 程渡 for 100 元; he is short himself and refuses.
 *   12:00  白露 buys lunch at the café, then borrows 120 元 from 宋棠.
 *   12:00  周砚 hands 宋棠 her parcel.
 *   13:00  白露 reaches the inn and pays 林阿梨 back.
 * Every test ends with the dev-only contract check clean.
 */

test.skip(!!process.env.E2E_PROD, "the control-room fixture is not served by production builds");

async function open(page: Page, query = "?fixture=1") {
  await page.goto(`/town-play/control${query}`);
  await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "08:00", { timeout: 30_000 });
}

async function contractClean(page: Page) {
  const room = page.getByTestId("control-room");
  await expect(room).not.toHaveAttribute("data-contract-checked", "0");
  const errors = await room.getAttribute("data-contract-errors");
  if (errors !== "0") throw new Error(`contract check found ${errors} error(s); hover the 契约不符 badge or read the console for paths`);
}

/** Fixture time moves in 60-minute steps at ×4; single steps add 15. */
async function runTo(page: Page, day: number, time: string) {
  const clock = page.getByTestId("control-clock");
  await page.getByTestId("time-speed-4").click();
  for (let guard = 0; guard < 100; guard++) {
    const [d, t] = [Number(await clock.getAttribute("data-day")), await clock.getAttribute("data-time")];
    if (d === day && t === time) return;
    const [h, m] = (t ?? "00:00").split(":").map(Number), [th, tm] = time.split(":").map(Number);
    const left = (day - d) * 1440 + th * 60 + tm - (h * 60 + m);
    if (left <= 0) throw new Error(`clock passed ${time}`);
    const before = `${d} ${t}`;
    await page.getByTestId(left >= 60 ? "time-play" : "time-step").click();
    if (left >= 60) {
      // One ×4 play step is an hour; pause right after it lands.
      await expect.poll(async () => `${await clock.getAttribute("data-day")} ${await clock.getAttribute("data-time")}`).not.toBe(before);
      await page.getByTestId("time-play").click();
      await expect(page.getByTestId("time-play")).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("time-step")).toBeEnabled();
    } else {
      await expect.poll(async () => `${await clock.getAttribute("data-day")} ${await clock.getAttribute("data-time")}`).not.toBe(before);
    }
  }
  throw new Error("runTo did not arrive");
}

test.describe("control room · M2 prototype (fixture)", () => {
  test.afterEach(async ({ page }, testInfo) => { if (testInfo.status !== "skipped") await contractClean(page); });

  test("the feed narrows to world changes and walks a repayment back to its causes", async ({ page }) => {
    await open(page);
    await runTo(page, 1, "13:00");
    const events = page.getByTestId("control-events").locator(":scope > li");

    await page.getByTestId("feed-world-only").click();
    await expect(page.getByTestId("feed-world-only")).toHaveAttribute("aria-pressed", "true");
    await expect(events.filter({ hasText: "来到" })).toHaveCount(0);
    await expect(events.filter({ hasText: "被回绝" })).toHaveCount(0);
    const repay = events.filter({ hasText: "白露把欠林阿梨的 120 元还清了" });
    await expect(repay).toHaveCount(1);

    await repay.getByTestId("event-why").click();
    const chain = repay.getByTestId("cause-chain");
    await expect(chain).toContainText("宋棠借给白露 120 元");
    await expect(chain).toContainText("白露向程渡借 100 元，被回绝了");
    await expect(chain).toContainText("自己手头只有 15 元");
    await expect(chain).toContainText("在场");
    await repay.getByTestId("event-why").click();
    await expect(chain).toHaveCount(0);

    // "Worth a look" keeps refusals and two-person scenes, drops lone walks.
    await page.getByTestId("feed-world-only").click();
    await page.getByTestId("feed-notable").click();
    await expect(events.filter({ hasText: "被回绝" })).toHaveCount(1);
    await expect(events.filter({ hasText: "来到" })).toHaveCount(0);
  });

  test("a dossier shows money, debts, items, needs and the last decision with its reason", async ({ page }) => {
    await open(page);
    await runTo(page, 1, "12:00");
    await page.getByTestId("control-roster").locator('[data-resident="rb-bai-lu"]').click();
    const world = page.getByTestId("dossier-world");
    await expect(world).toContainText("现金 127 元");
    await expect(world).toContainText("欠宋棠 120 元");
    await expect(world).toContainText("欠林阿梨 120 元");
    await expect(page.getByTestId("dossier-needs").locator("meter")).toHaveCount(4);
    const decision = page.getByTestId("dossier-decision");
    await expect(decision).toContainText("向宋棠借 120 元");
    await expect(decision).toContainText("第 2 天到期");
    await expect(decision.locator("[data-source]")).toHaveAttribute("data-source", "rules");

    await page.getByTestId("control-dossier").getByRole("button", { name: "回名册" }).click();
    await page.getByTestId("control-roster").locator('[data-resident="rb-zhou-yan"]').click();
    await expect(page.getByTestId("dossier-world")).toContainText("寄给江芷的信");
    await expect(page.getByTestId("dossier-world")).not.toContainText("寄给宋棠的包裹");
  });

  test("static replay: records the fixture, scrubs to any hour, keeps dossiers and causes, and refuses questions", async ({ page }) => {
    test.setTimeout(120_000);
    await open(page, "?runtime=static");
    const room = page.getByTestId("control-room");
    await expect(room).toHaveAttribute("data-source", "replay");
    await expect(page.getByTestId("ask-composer")).toHaveCount(0);
    const scrub = page.getByTestId("replay-scrub");
    await expect(scrub).toHaveAttribute("max", "72");

    await scrub.fill("5"); // 13:00 on day 1
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "13:00");
    const repay = page.getByTestId("control-events").locator(":scope > li").filter({ hasText: "白露把欠林阿梨的 120 元还清了" });
    await repay.getByTestId("event-why").click();
    await expect(repay.getByTestId("cause-chain")).toContainText("宋棠借给白露 120 元");

    await page.getByTestId("control-roster").locator('[data-resident="rb-bai-lu"]').click();
    await expect(page.getByTestId("dossier-world")).toContainText("欠宋棠 120 元");
    await expect(page.getByTestId("ask-input")).toHaveCount(0);

    await scrub.fill("72");
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-day", "4");
    await expect(page.getByTestId("time-play")).toBeDisabled();

    const download = page.waitForEvent("download");
    await page.getByTestId("replay-download").click();
    expect((await download).suggestedFilename()).toBe("riverbend-replay-day4.json");
  });

  test("static replay: a loaded file plays back, a wrong file is turned away", async ({ page }) => {
    await open(page, "?runtime=static");
    const download = page.waitForEvent("download");
    await page.getByTestId("replay-download").click();
    const file = await (await download).path();

    await page.getByTestId("replay-file").setInputFiles({ name: "wrong.json", mimeType: "application/json", buffer: Buffer.from('{"schema":"nope"}') });
    await expect(page.getByTestId("control-error")).toHaveAttribute("data-code", "REPLAY_BAD");
    await page.getByTestId("control-error").getByRole("button", { name: "知道了" }).click();

    await page.getByTestId("replay-file").setInputFiles(file!);
    await expect(page.getByTestId("replay-scrub")).toHaveValue("0");
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "08:00");
  });
});
