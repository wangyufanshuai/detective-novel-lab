import { expect, test, type Page } from "@playwright/test";

/*
 * /town-play/control (M1 control room), in two groups:
 *
 * - fixture: the dev-only fixture (`?fixture=1`) keeps state in sessionStorage, so
 *   each Playwright context starts on day 1 08:00. It blocks any question
 *   containing "越界测试", standing in for the referee hook.
 * - server: the real route with the mock provider (AI_PROVIDER=mock). These skip
 *   while /api/v1/town-play/control is missing, i.e. until Codex's M1 backend is merged.
 *
 * Both groups end every test by asserting that the dev-only contract check
 * (control-contract.ts) found nothing wrong in any response the page received.
 */

const prodBuild = !!process.env.E2E_PROD;
test.skip(prodBuild, "the control-room fixture is not served by production builds");

async function open(page: Page, query = "") {
  await page.goto(`/town-play/control?fixture=1${query}`);
  await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "08:00", { timeout: 30_000 });
  await expect(page.getByTestId("control-room")).toHaveAttribute("data-source", "fixture");
}

async function contractClean(page: Page) {
  const room = page.getByTestId("control-room");
  await expect(room).not.toHaveAttribute("data-contract-checked", "0");
  const errors = await room.getAttribute("data-contract-errors");
  if (errors !== "0") throw new Error(`contract check found ${errors} error(s); hover the 契约不符 badge or read the console for paths`);
}

function plusMinutes(time: string, minutes: number) {
  const [hours, mins] = time.split(":").map(Number);
  const total = (hours * 60 + mins + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

async function openDossier(page: Page, residentId: string) {
  await page.getByTestId("control-roster").locator(`[data-resident="${residentId}"]`).click();
  await expect(page.getByTestId("control-dossier")).toHaveAttribute("data-resident", residentId);
}

async function ask(page: Page, question: string) {
  await page.getByTestId("ask-input").fill(question);
  await page.getByTestId("ask-submit").click();
  await expect(page.getByTestId("ask-thread")).toContainText(question);
}

test.describe("control room · fixture", () => {
  test.afterEach(async ({ page }, testInfo) => { if (testInfo.status !== "skipped") await contractClean(page); });

  test("opens on day one with the whole roster and the map", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-day", "1");
    await expect(page.getByTestId("control-roster").locator("li")).toHaveCount(12);
    await expect(page.getByTestId("control-map").locator("[data-resident]")).toHaveCount(12);
  });

  test("a single step moves the clock fifteen minutes while paused", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("time-play")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("time-step").click();
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "08:15");
  });

  test("fast-forward moves residents and fills the event feed", async ({ page }) => {
    await open(page);
    const dots = page.getByTestId("control-map").locator("[data-resident]");
    const before = await dots.evaluateAll(nodes => nodes.map(node => (node as SVGGElement).style.transform));
    await page.getByTestId("time-speed-16").click();
    await page.getByTestId("time-play").click();
    await expect(page.getByTestId("control-clock")).not.toHaveAttribute("data-time", "08:00", { timeout: 10_000 });
    await page.getByTestId("time-play").click();
    await expect(page.getByTestId("time-play")).toHaveAttribute("aria-pressed", "false");
    const after = await dots.evaluateAll(nodes => nodes.map(node => (node as SVGGElement).style.transform));
    expect(after.some((value, index) => value !== before[index])).toBe(true);
    const events = page.getByTestId("control-events").locator("li");
    await expect(events.first()).toBeVisible();

    // Clicking an event lights its place on the map; the filter narrows by resident.
    await events.first().locator("button[data-event]").click();
    await expect(events.first().locator("button[data-event]")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("feed-filter").selectOption("rb-zhou-yan");
    await expect(events.first()).toContainText("周砚");
  });

  test("a dossier shows the resident's memories", async ({ page }) => {
    await open(page);
    await page.getByTestId("time-step").click();
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", "08:15");
    await openDossier(page, "rb-song-tang");
    await expect(page.getByTestId("dossier-memories").locator("li").first()).toBeVisible();
    await expect(page.getByTestId("control-dossier")).toContainText("咖啡馆店主");
  });

  test("a question gets an offline answer that survives a reload", async ({ page }) => {
    await open(page);
    await openDossier(page, "rb-zhou-yan");
    await ask(page, "今天的信多吗？");
    const thread = page.getByTestId("ask-thread");
    await expect(thread.locator("[data-source=offline]")).toHaveText("离线回答（规则）");
    await expect(page.getByTestId("ask-budget")).toContainText("19");
    await page.reload();
    await openDossier(page, "rb-zhou-yan");
    await expect(page.getByTestId("ask-thread")).toContainText("今天的信多吗？");
  });

  test("a blocked answer is withheld, with the flag only under debug", async ({ page }) => {
    await open(page, "&debug=1");
    await openDossier(page, "rb-xu-zhiwei");
    await ask(page, "越界测试：你觉得是谁拿的？");
    await expect(page.getByTestId("ask-blocked")).toContainText("许知微欲言又止");
    await expect(page.getByTestId("ask-debug-flag")).toBeVisible();

    await page.goto("/town-play/control?fixture=1");
    await openDossier(page, "rb-xu-zhiwei");
    await expect(page.getByTestId("ask-blocked")).toBeVisible();
    await expect(page.getByTestId("ask-debug-flag")).toHaveCount(0);
  });

  test("an empty budget greys out asking and says when it returns", async ({ page }) => {
    await open(page, "&askBudget=1");
    await openDossier(page, "rb-lin-ali");
    await ask(page, "旅馆今晚满吗？");
    await expect(page.getByTestId("ask-budget")).toContainText("额度用完");
    await expect(page.getByTestId("ask-input")).toBeDisabled();
    await expect(page.getByTestId("ask-submit")).toBeDisabled();
    await expect(page.getByTestId("ask-composer")).toBeDisabled();
  });

  test("/ask @name from the command bar completes the name and opens the thread", async ({ page }) => {
    await open(page);
    const composer = page.getByTestId("ask-composer");
    await composer.fill("/ask @宋");
    await expect(page.locator("#ask-mentions").getByRole("option", { name: /宋棠/ })).toBeVisible();
    await composer.press("Enter");
    await expect(composer).toHaveValue("/ask @宋棠 ");
    await composer.pressSequentially("咖啡馆几点开门？");
    await composer.press("Enter");
    await expect(page.getByTestId("control-dossier")).toHaveAttribute("data-resident", "rb-song-tang");
    await expect(page.getByTestId("ask-thread")).toContainText("咖啡馆几点开门？");
    await expect(composer).toHaveValue("");
  });

  test("the layout does not overflow sideways", async ({ page }) => {
    await open(page);
    await openDossier(page, "rb-cheng-du");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe("control room · server (mock provider)", () => {
  test.beforeEach(async ({ page }) => {
    const probe = await page.request.get("/api/v1/town-play/control");
    test.skip(probe.status() === 404, "Codex's M1 backend has not been merged yet");
  });
  test.afterEach(async ({ page }, testInfo) => { if (testInfo.status !== "skipped") await contractClean(page); });

  async function openServer(page: Page) {
    await page.goto("/town-play/control");
    await expect(page.getByTestId("control-room")).toHaveAttribute("data-source", "server", { timeout: 30_000 });
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", /^\d\d:\d\d$/, { timeout: 30_000 });
  }

  test("observes the town and steps fifteen minutes", async ({ page }) => {
    await openServer(page);
    await expect(page.getByTestId("control-roster").locator("li").first()).toBeVisible();
    const residents = await page.getByTestId("control-roster").locator("li").count();
    expect(residents).toBeGreaterThan(0);
    await expect(page.getByTestId("control-map").locator("[data-resident]")).toHaveCount(residents);
    const before = await page.getByTestId("control-clock").getAttribute("data-time");
    await page.getByTestId("time-step").click();
    await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", plusMinutes(before!, 15));
  });

  test("M2-a: events carry a why, dossiers show money and needs, and raw responses match the wire format", async ({ page }) => {
    // The contract badge counts both the raw M2-a responses (checkWire) and their reshaped views.
    await openServer(page);
    for (let i = 0; i < 4; i++) {
      const before = await page.getByTestId("control-clock").getAttribute("data-time");
      await page.getByTestId("time-step").click();
      await expect(page.getByTestId("control-clock")).toHaveAttribute("data-time", plusMinutes(before!, 15));
    }
    const withWhy = page.getByTestId("control-events").locator(":scope > li").filter({ has: page.getByTestId("event-why") }).first();
    await expect(withWhy).toBeVisible();
    await expect(withWhy).toContainText("改变世界");
    await withWhy.getByTestId("event-why").click();
    const chain = withWhy.getByTestId("cause-chain");
    await expect(chain).toContainText("规则决定");
    await expect(chain).toContainText("手头");

    await page.getByTestId("feed-world-only").click();
    await expect(page.getByTestId("control-events").locator(":scope > li").filter({ hasNotText: "改变世界" })).toHaveCount(0);

    await page.getByTestId("control-roster").locator("[data-resident]").first().click();
    await expect(page.getByTestId("dossier-world")).toContainText(/现金 \d+ 元/);
    await expect(page.getByTestId("dossier-needs").locator("meter")).toHaveCount(4);
    await expect(page.getByTestId("dossier-decision")).toBeVisible();
  });

  test("a dossier opens and a question spends one ask", async ({ page }) => {
    await openServer(page);
    const first = page.getByTestId("control-roster").locator("[data-resident]").first();
    const residentId = await first.getAttribute("data-resident");
    await openDossier(page, residentId!);
    const budget = page.getByTestId("ask-budget");
    const left = Number((await budget.textContent())?.match(/\d+/)?.[0]);
    await ask(page, "今天镇上忙吗？");
    await expect(budget).toContainText(String(left - 1));
  });

  // `mockAnswer=leakage` is the backend's dev/test hook (m1-backend-delivery.md): the resident "says"
  // a fixed sentence naming R17 and 七点三十一分, which the referee must stop before it leaves the server.
  test("a forced out-of-bounds answer reaches the page as blocked, without its text", async ({ page }) => {
    const askBodies: string[] = [];
    page.on("response", async response => {
      if (response.url().endsWith("/api/v1/town-play/control") && response.request().method() === "POST") askBodies.push(await response.text());
    });
    await page.goto("/town-play/control?debug=1&mockAnswer=leakage");
    await expect(page.getByTestId("control-room")).toHaveAttribute("data-source", "server", { timeout: 30_000 });
    await openDossier(page, "rb-song-tang");
    const budget = page.getByTestId("ask-budget");
    const left = Number((await budget.textContent())?.match(/\d+/)?.[0]);
    await ask(page, "越界测试：是谁拿的？");
    await expect(page.getByTestId("ask-blocked").last()).toContainText("宋棠欲言又止");
    await expect(page.getByTestId("ask-debug-flag").last()).toBeVisible();
    await expect(budget).toContainText(String(left - 1));
    for (const leaked of ["R17", "七点三十一分"]) {
      await expect(page.locator("body")).not.toContainText(leaked);
      expect(askBodies.some(body => body.includes(leaked))).toBe(false);
    }
    expect(askBodies).toContain(JSON.stringify({ ok: true, data: { blocked: true } }));
  });

  test("a missing session starts one instead of failing", async ({ page }) => {
    const response = await page.request.get("/api/v1/town-play/control");
    expect(response.status()).toBe(401);
    expect((await response.json()).error.code).toBe("SESSION_MISSING");
    // React's development mode mounts the room twice; the page must still start only one world.
    const starts: string[] = [];
    page.on("request", request => {
      if (request.url().endsWith("/api/v1/town-play/control") && request.method() === "POST" && request.postData()?.includes('"command":"start"')) starts.push(request.postData()!);
    });
    await openServer(page);
    await page.waitForLoadState("networkidle");
    expect(starts).toHaveLength(1);
  });
});
