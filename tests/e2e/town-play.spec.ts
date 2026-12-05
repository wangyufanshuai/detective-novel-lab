import { expect, test, type Page } from "@playwright/test";

/*
 * /town-play critical path. Each Playwright context gets its own cookie, so
 * every test plays a fresh notebook and never touches a real save.
 *
 * Walking the 3D character to each door is too slow under software WebGL, so
 * world moves (arrive / search / question / challenge) go through the same
 * /api/v1/town-play endpoint the page uses, from inside the page. The UI is
 * then reloaded and checked; panels, signs, forms and keys are driven for real.
 */

type Action = Record<string, unknown> & { kind: string };
type View = { revision: number; worldRevision: number; time: string; investigation: null | { solved: boolean; message?: string; clues: Array<{ id: string; title: string }>; leads: Array<{ sceneId: string; open: number }> } };

async function act(page: Page, action: Action): Promise<View> {
  return page.evaluate(async action => {
    const read = await fetch("/api/v1/town-play").then(r => r.json());
    const view = read.data.view;
    const response = await fetch("/api/v1/town-play", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...action, actionId: crypto.randomUUID(), expectedSessionRevision: view.revision, expectedWorldRevision: view.worldRevision })
    });
    const body = await response.json();
    if (!body.ok) throw new Error(`${action.kind} refused: ${JSON.stringify(body.error ?? body)}`);
    return body.data.view;
  }, action);
}

async function openTown(page: Page, path = "/town-play") {
  await page.goto(path);
  await expect(page.locator("main[data-ready='true']")).toBeVisible({ timeout: 120_000 });
}

async function startNotebook(page: Page, path?: string) {
  await openTown(page, path);
  await page.getByRole("button", { name: "开始河湾手记" }).click();
  await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
}

async function reloadTown(page: Page) {
  await page.reload();
  await expect(page.locator("main[data-ready='true'][data-world-state='ready']")).toBeVisible({ timeout: 120_000 });
}

const dialog = (page: Page) => page.locator("dialog[open]");
// seed-case is a dev/test entry; a production build refuses it, so seeded tests skip there.
const prodBuild = !!process.env.E2E_PROD;

test.describe("town-play", () => {
  test.describe.configure({ timeout: 240_000 });

  test("fresh notebook: HUD, overview signs, journal and help", async ({ page }) => {
    await startNotebook(page);
    const main = page.locator("main");

    await expect(page.getByLabel("小镇时间")).toContainText("第 1 天");
    await expect(page.getByLabel("随身工具栏").getByRole("button")).toHaveCount(8);
    await expect(main).toContainText("旧桥原图不见了");

    // First-play guide: it finishes steps when the player does them, and can be skipped.
    const guide = page.getByLabel("新手引导");
    await expect(guide).toContainText("新手引导 · 1/9");
    await expect(guide).toContainText("在河湾走一走");
    await page.locator("canvas").click({ position: { x: 20, y: 300 } });
    await page.keyboard.down("w"); await page.waitForTimeout(1500); await page.keyboard.up("w");
    await expect(guide).toContainText("和居民打个招呼", { timeout: 15_000 });
    await guide.getByRole("button", { name: "跳过引导" }).click();
    await expect(guide).toHaveCount(0);

    // Overview: one clickable sign per destination; a sign marks the place.
    await page.getByRole("button", { name: /^2\s*地图$/ }).click();
    await expect(main).toHaveAttribute("data-view", "overview");
    const signs = page.locator("button[aria-label^='标记']:visible");
    await expect(signs).toHaveCount(6);
    await page.getByRole("button", { name: /^标记旧书店/ }).click();
    await expect(main).toHaveAttribute("data-view", "explore");
    await expect(main).toContainText("前往 旧书店");
    await page.getByRole("button", { name: "清除地点标记" }).click();
    await expect(main).not.toContainText("前往 旧书店");

    // Journal by key, closed by Escape.
    await page.keyboard.press("j");
    await expect(dialog(page)).toContainText("河湾手记");
    await expect(dialog(page)).toContainText("尚未探访");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);

    await page.getByRole("button", { name: "探索帮助" }).click();
    await expect(dialog(page)).toContainText("如何探索河湾");
    await dialog(page).getByRole("button", { name: "关闭窗口" }).click();
    await expect(dialog(page)).toHaveCount(0);
  });

  test("guide passes over greeting and map once the commission is taken", async ({ page }) => {
    await startNotebook(page);
    const guide = page.getByLabel("新手引导");
    await page.locator("canvas").click({ position: { x: 20, y: 300 } });
    await page.keyboard.down("w"); await page.waitForTimeout(1500); await page.keyboard.up("w");
    await expect(guide).toContainText("和居民打个招呼", { timeout: 15_000 });
    await act(page, { kind: "arrive", sceneId: "books" });
    await act(page, { kind: "case-open" });
    await reloadTown(page);
    await expect(guide).toContainText("搜查物证", { timeout: 15_000 });
    await expect(guide).not.toContainText("和居民打个招呼");
    await expect(guide).not.toContainText("看一眼全镇");
    // With the guide card along the bottom, a found-item slip must still be closable (phones especially).
    await page.getByRole("button", { name: /旧书店/ }).last().click();
    await page.getByLabel("房间里可以查看的地方").getByRole("button", { name: /展台/ }).click();
    const slip = page.getByRole("status").filter({ has: page.getByRole("button", { name: "收好" }) });
    await expect(slip).toBeVisible({ timeout: 15_000 });
    await slip.getByRole("button", { name: "收好" }).click();
    await expect(slip).toHaveCount(0);
  });

  test("ten-case progress: daily grouping and deadline copy", async ({ page }) => {
    await startNotebook(page);
    await page.keyboard.press("j");
    const journal = dialog(page);
    const series = journal.getByLabel("河湾案件进度");
    await expect(series).toBeVisible();
    await expect(series).toContainText("已结 0 / 10 宗");
    await expect(series.locator("ol > li")).toHaveCount(10);
    await expect(series.locator("ol").nth(0).locator("li")).toHaveCount(3);
    await expect(series.locator("ol").nth(1).locator("li")).toHaveCount(4);
    await expect(series.locator("ol").nth(2).locator("li")).toHaveCount(3);
    await expect(series.locator("ol li > small")).toHaveText([
      "第一宗", "第二宗", "第三宗", "第四宗", "第五宗", "第六宗", "第七宗", "第八宗", "第九宗", "第十宗"
    ]);
    await expect(series).toContainText("第 1 天 · 今天");
    await expect(series).toContainText("第 4 天 08:00 合上");
    await expect(series.locator("li[data-state='next']")).toHaveCount(1);
    await expect(series.locator("li[data-state='later']")).toHaveCount(9);
    await expect(series).not.toContainText("没有北面的地图");
    expect(await series.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.keyboard.press("Escape");
  });

  test("bookshop interior: walk in, take the notebook, search, walk out", async ({ page }) => {
    await openTown(page);
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    await act(page, { kind: "arrive", sceneId: "books" });
    await reloadTown(page);
    await page.keyboard.press("e");
    const room = page.locator("[class*=interior]").filter({ has: page.getByRole("heading", { name: "旧书店" }) }).first();
    await expect(room).toBeVisible({ timeout: 15_000 });
    const spots = page.getByLabel("房间里可以查看的地方");
    await spots.getByRole("button").filter({ hasText: "柜台" }).click();
    const slip = page.locator("[class*=interiorSlip]");
    await expect(slip).toContainText("领取了调查手记");
    await slip.getByRole("button", { name: "收好" }).click();
    await expect(spots.getByRole("button", { name: /问案.*许知微/ })).toBeVisible();
    await spots.getByRole("button").filter({ hasText: "展台" }).click();
    await expect(slip).toContainText("断开的蓝封条");
    await expect(spots.getByRole("button").filter({ hasText: "展台" })).toContainText("1/1");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "旧书店" })).toHaveCount(0);
    await expect(page.getByLabel("案件进度")).toContainText("第七分钟");
  });

  test("tap the street to walk there; a direction key takes over", async ({ page, isMobile }) => {
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    type Diag = { position: [number, number]; tapTarget: [number, number] | null };
    const diag = () => page.locator("[data-town-scene]").evaluate(node => {
      const d = (node as unknown as { townDiagnostics: Diag }).townDiagnostics;
      return { position: d.position, tapTarget: d.tapTarget };
    });
    const start = (await diag()).position;
    const box = (await page.locator("[data-town-scene] canvas").boundingBox())!;
    // Up and to the right of the detective, onto the open square.
    const tap = async (dx: number, dy: number) => {
      const x = box.x + box.width / 2 + dx, y = box.y + box.height / 2 + dy;
      if (isMobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
    };
    await tap(isMobile ? 60 : 110, isMobile ? -60 : -80);
    const target = (await diag()).tapTarget;
    expect(target, "a tap on the street sets a walk target").not.toBeNull();
    await expect.poll(async () => { const d = await diag(); return Math.hypot(d.position[0] - start[0], d.position[1] - start[1]); }, { timeout: 60_000 }).toBeGreaterThan(1);
    await expect.poll(async () => (await diag()).tapTarget, { timeout: 60_000 }).toBeNull();
    const arrived = (await diag()).position;
    // Residents wander and can stand in the way; the walk then stops beside them.
    const before = Math.hypot(start[0] - target![0], start[1] - target![1]);
    expect(Math.hypot(arrived[0] - target![0], arrived[1] - target![1]), "walks toward the tapped spot").toBeLessThan(before - 1);

    await tap(isMobile ? -60 : -110, isMobile ? 60 : 80);
    expect((await diag()).tapTarget).not.toBeNull();
    await page.keyboard.down("d");
    await expect.poll(async () => (await diag()).tapTarget, { timeout: 15_000 }).toBeNull();
    await page.keyboard.up("d");
  });

  test("a tap behind a building walks around it", async ({ page, isMobile }) => {
    test.skip(isMobile, "The detour spot is measured for the desktop camera; mobile taps are covered above.");
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    type Diag = { position: [number, number]; tapTarget: [number, number] | null; tapRoute: [number, number][] };
    const diag = () => page.locator("[data-town-scene]").evaluate(node => {
      const d = (node as unknown as { townDiagnostics: Diag }).townDiagnostics;
      return { position: d.position, tapTarget: d.tapTarget, tapRoute: d.tapRoute };
    });
    const box = (await page.locator("[data-town-scene] canvas").boundingBox())!;
    // Down and to the right of the spawn, past the corner of a building.
    await page.mouse.click(box.x + box.width / 2 + 250, box.y + box.height / 2 + 200);
    const first = await diag();
    expect(first.tapRoute.length, "the route turns at least one corner").toBeGreaterThan(1);
    const target = first.tapTarget!;
    await expect.poll(async () => (await diag()).tapTarget, { timeout: 60_000 }).toBeNull();
    const arrived = (await diag()).position;
    expect(Math.hypot(arrived[0] - target[0], arrived[1] - target[1]), "arrives at the tapped spot").toBeLessThan(1);
  });

  test("a tap on a shopfront walks to that shop's door", async ({ page, isMobile }) => {
    test.skip(isMobile, "The awning spot is measured for the desktop camera.");
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    type Diag = { position: [number, number]; tapTarget: [number, number] | null };
    const diag = () => page.locator("[data-town-scene]").evaluate(node => {
      const d = (node as unknown as { townDiagnostics: Diag }).townDiagnostics;
      return { position: d.position, tapTarget: d.tapTarget };
    });
    const box = (await page.locator("[data-town-scene] canvas").boundingBox())!;
    // The bookshop awning, up and to the right of the spawn: the ground under it is inside the shop.
    await page.mouse.click(box.x + box.width / 2 + 260, box.y + box.height / 2 - 420);
    const books: [number, number] = [0.3, 6.7];
    const target = (await diag()).tapTarget;
    expect(target, "the tap is not ignored").not.toBeNull();
    expect(Math.hypot(target![0] - books[0], target![1] - books[1]), "heads for the bookshop door").toBeLessThan(.01);
    await expect.poll(async () => (await diag()).tapTarget, { timeout: 60_000 }).toBeNull();
    const arrived = (await diag()).position;
    expect(Math.hypot(arrived[0] - books[0], arrived[1] - books[1]), "arrives at the door").toBeLessThan(1);
    await expect(page.getByText(/旧书店/).last()).toBeVisible();
  });

  test("a lost WebGL context pauses the town and picks up again when restored", async ({ page }) => {
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    const position = () => page.locator("[data-town-scene]").evaluate(node => (node as unknown as { townDiagnostics: { position: [number, number] } }).townDiagnostics.position);
    const context = (call: "loseContext" | "restoreContext") => page.locator("[data-town-scene] canvas").evaluate((canvas, call) => {
      const gl = (canvas as HTMLCanvasElement).getContext("webgl2") ?? (canvas as HTMLCanvasElement).getContext("webgl");
      (window as unknown as { __lose?: WEBGL_lose_context }).__lose ??= gl!.getExtension("WEBGL_lose_context")!;
      (window as unknown as { __lose: WEBGL_lose_context }).__lose[call]();
    }, call);
    const failed = page.getByRole("alert").filter({ hasText: "小镇暂时没有载入" });

    await context("loseContext");
    await page.waitForTimeout(1500);
    await expect(failed, "a brief loss is not fatal").toHaveCount(0);
    await context("restoreContext");
    const start = await position();
    await page.keyboard.down("d");
    await expect.poll(async () => { const p = await position(); return Math.hypot(p[0] - start[0], p[1] - start[1]); }, { timeout: 30_000 }).toBeGreaterThan(.5);
    await page.keyboard.up("d");
    await expect(failed).toHaveCount(0);

    // A context that never comes back still ends in the reload notice.
    await context("loseContext");
    await expect(failed).toBeVisible({ timeout: 15_000 });
  });

  test("every place opens as a room", async ({ page }) => {
    test.setTimeout(480_000);
    await openTown(page);
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    for (const [sceneId, title] of [["cafe", "河湾咖啡馆"], ["police", "警务所"], ["post", "邮局"], ["inn", "桥畔旅馆"], ["station", "河湾车站"]]) {
      await act(page, { kind: "arrive", sceneId });
      await reloadTown(page);
      await page.keyboard.press("e");
      await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
      await expect(page.getByLabel("房间里可以查看的地方").getByRole("button").first()).toBeVisible();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
    }
  });

  test("night at the inn: rest from the evening, wake on day 2", async ({ page }) => {
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    let view = await act(page, { kind: "arrive", sceneId: "inn" });
    while (view.time < "17:00") view = await act(page, { kind: "wait", minutes: 60 });
    await reloadTown(page);
    await page.keyboard.press("e");
    // The inn opens as a room; the stairs book a room for the night.
    await expect(page.getByRole("heading", { name: "桥畔旅馆" })).toBeVisible({ timeout: 15_000 });
    const room = page.getByLabel("房间里可以查看的地方").getByRole("button").filter({ hasText: "订房过夜" });
    await expect(room).toBeVisible();
    await expect(page.locator("[class*=interiorRest]")).toContainText("睡到第 2 天早上 8 点");
    await room.click();
    // The night is simulated on the server (a few seconds), then a morning card.
    await expect(page.getByRole("status", { name: "新的一天" })).toContainText("第 2 天", { timeout: 60_000 });
    await expect(page.getByLabel("小镇时间")).toContainText("08:00");
    await expect(page.getByLabel("小镇时间")).toContainText("第 2 天");
    await expect(page.getByLabel("小镇时间")).toContainText("雾");
    const residentWeather = () => page.locator("[data-town-scene]").evaluate(element =>
      (element as HTMLElement & { townDiagnostics?: { residentWeather: string; umbrellaActors: string[]; visibleResidents: { actorId: string }[] } }).townDiagnostics);
    await expect.poll(async () => (await residentWeather())?.residentWeather).toBe("fog");
    expect((await residentWeather())?.umbrellaActors).toEqual([]);
    let morning = await act(page, { kind: "wait", minutes: 60 });
    while (morning.time < "18:30") morning = await act(page, { kind: "wait", minutes: 60 });
    await reloadTown(page);
    await expect(page.getByLabel("小镇时间")).toContainText("雨");
    await expect.poll(async () => (await residentWeather())?.umbrellaActors.length).toBeGreaterThan(0);
    const rain = await residentWeather();
    expect(rain?.residentWeather).toBe("rain");
    expect([...(rain?.umbrellaActors ?? [])].sort()).toEqual(rain?.visibleResidents.map(person => person.actorId).sort());
    await page.keyboard.press("e");
    await expect(page.getByRole("heading", { name: "桥畔旅馆" })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: "桥畔旅馆" })).toHaveCount(0);
  });

  test("series deadline: final night, unfinished cases and reopening the recap", async ({ page }) => {
    // Plays out three in-game days through the API; the save grows with each hour.
    test.setTimeout(600_000);
    await startNotebook(page);
    await act(page, { kind: "arrive", sceneId: "books" });
    await act(page, { kind: "case-open" });
    await act(page, { kind: "case-search", targetId: "rb-search-1" });
    await act(page, { kind: "case-search", targetId: "rb-search-2" });
    const attempted = await act(page, { kind: "case-submit", theory: {
      culpritId: "rb-zhou-yan", motive: "", method: "", evidenceIds: ["rb-clue-01", "rb-clue-02"],
      proof: { motiveEvidenceIds: ["rb-clue-02"], methodEvidenceIds: ["rb-clue-01"] }
    } });
    expect(attempted.investigation?.solved).toBe(false);
    let view = await act(page, { kind: "arrive", sceneId: "inn" });
    for (let night = 0; night < 3; night++) {
      while (view.time < "17:00") view = await act(page, { kind: "wait", minutes: 60 });
      if (night < 2) view = await act(page, { kind: "rest" });
    }
    await reloadTown(page);
    const finale = page.getByRole("dialog", { name: "这本手记合上了。" });
    await expect(finale).toHaveCount(0);
    await page.keyboard.press("e");
    const rest = page.getByLabel("房间里可以查看的地方").getByRole("button").filter({ hasText: "订房过夜" });
    await expect(rest).toBeVisible({ timeout: 15_000 });
    await rest.click();
    await expect(finale).toBeVisible({ timeout: 60_000 });
    // Opens at the top: on a phone the heading must be read before the buttons.
    await expect(finale.getByRole("heading", { name: "这本手记合上了。" })).toBeInViewport();
    await expect(finale).toContainText("第 4 天 08:00");
    await expect(finale).toContainText("已结 0 宗，余下 10 宗");
    await expect(finale.getByLabel("每日案件回顾")).toContainText("完成 0 / 4 宗");
    await expect(finale.locator("li[data-status='unfinished']")).toHaveCount(10);
    await expect(finale).toContainText("第七分钟");
    await expect(finale).toContainText("推断未通过");
    await expect(finale).not.toContainText("许知微");
    await finale.getByRole("button", { name: "回看手记 →" }).click();
    const recap = page.getByRole("button", { name: "查看三日回顾 →" });
    await expect(recap).toBeVisible();
    await recap.click();
    await expect(finale).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(finale).toHaveCount(0);
    await expect(page.getByRole("button", { name: "手记已合上 · 查看总结" })).toBeVisible();
  });

  test("case three: a search waits for its keeper, and a thin verdict is told what is missing", async ({ page, isMobile }) => {
    test.skip(prodBuild, "seed-case is not served by production builds");
    test.skip(isMobile, "one viewport covers the room list and the verdict form");
    test.setTimeout(360_000);
    await openTown(page);
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    const seeded = await page.evaluate(async () => (await fetch("/api/v1/town-play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "seed-case", caseOrdinal: 3 }) })).json());
    expect(seeded.ok).toBe(true);
    type Case = { clues: Array<{ id: string; title: string }>; suspects: Array<{ id: string }>; searchTargets: Array<{ id: string; found: boolean; needsPresent?: { name: string; present: boolean } }>; casePeople: Array<{ npcId: string; name: string }> };
    const current = async () => (await page.evaluate(async () => (await fetch("/api/v1/town-play").then(r => r.json())).data.view.investigation)) as Case;
    await act(page, { kind: "arrive", sceneId: "station" });
    for (const target of (await current()).searchTargets.filter(t => !t.found)) await act(page, { kind: "case-search", targetId: target.id });
    // The case still counts a search here that no spot shows yet: the room says to ask the people in it.
    await reloadTown(page);
    await page.keyboard.press("e");
    await expect(page.getByRole("note").filter({ hasText: "这里似乎还有 1 处没想到去查" })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    // Confronting the keeper with the station's evidence opens one more search, and it needs him there.
    const keeper = (await current()).casePeople.find(p => p.name === "顾远山")!;
    await act(page, { kind: "case-question", characterId: keeper.npcId });
    for (const clue of (await current()).clues) {
      await act(page, { kind: "case-challenge", characterId: keeper.npcId, evidenceId: clue.id }).catch(() => null);
      if ((await current()).searchTargets.some(t => !t.found)) break;
    }
    let gated = (await current()).searchTargets.find(t => !t.found);
    expect(gated?.needsPresent?.name).toBe("顾远山");
    for (let hour = 0; hour < 12 && gated?.needsPresent?.present; hour++) {
      await act(page, { kind: "wait", minutes: 60 });
      gated = (await current()).searchTargets.find(t => !t.found);
    }
    expect(gated?.needsPresent?.present).toBe(false);
    const c = await current();
    await act(page, { kind: "case-submit", theory: { culpritId: c.suspects[0].id, motive: "", method: "", proof: { motiveEvidenceIds: [c.clues[0].id], methodEvidenceIds: [c.clues[1].id] }, evidenceIds: [c.clues[0].id, c.clues[1].id] } });

    await reloadTown(page);
    await page.keyboard.press("e");
    const spots = page.getByLabel("房间里可以查看的地方");
    const waiting = spots.getByRole("button").filter({ hasText: "需顾远山在场" });
    await expect(waiting).toBeVisible({ timeout: 15_000 });
    await waiting.click();
    await expect(page.locator("[class*=interiorSlip]")).toContainText("顾远山不在场，暂时不能翻看");
    await page.keyboard.press("Escape");
    await page.keyboard.press("k");
    await dialog(page).getByRole("button", { name: "整理推断" }).click();
    const refusal = dialog(page).getByRole("status").filter({ hasText: "这份结论还不能归档" });
    await expect(refusal.getByRole("listitem")).toHaveCount(4);
    await expect(refusal).toContainText("动机还缺一份能说明原因的物证");
    await expect(refusal).not.toContainText(c.clues[0].title);
  });

  test("case six: rain washes a station trace away for good, and the room says so", async ({ page, isMobile }) => {
    test.skip(prodBuild, "seed-case is not served by production builds");
    test.skip(isMobile, "one viewport covers the room list");
    test.setTimeout(300_000);
    await openTown(page);
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    const seeded = await page.evaluate(async () => (await fetch("/api/v1/town-play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "seed-case", caseOrdinal: 6 }) })).json());
    expect(seeded.ok).toBe(true);
    type Target = { id: string; found: boolean; blocked?: { reason: string; lasting: boolean } };
    type Case = { clues: Array<{ id: string }>; searchTargets: Target[]; leads: Array<{ sceneId: string; open: number }> };
    const current = async () => (await page.evaluate(async () => (await fetch("/api/v1/town-play").then(r => r.json())).data.view.investigation)) as Case;
    await act(page, { kind: "arrive", sceneId: "station" });
    let washed: Target | undefined;
    for (let hour = 0; hour < 8 && !washed; hour++) {
      await act(page, { kind: "wait", minutes: 60 });
      washed = (await current()).searchTargets.find(t => !t.found && t.blocked?.lasting);
    }
    expect(washed, "the evening rain reaches the station").toBeTruthy();
    for (const target of (await current()).searchTargets.filter(t => !t.found && !t.blocked)) await act(page, { kind: "case-search", targetId: target.id });
    const before = await current();
    // A washed trace no longer counts as somewhere left to look.
    expect(before.leads.find(l => l.sceneId === "station")?.open ?? 0).toBe(0);

    await reloadTown(page);
    await page.keyboard.press("e");
    const lostSpot = page.getByLabel("房间里可以查看的地方").getByRole("button").filter({ hasText: "痕迹已被雨冲掉" });
    await expect(lostSpot).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("[class*=interiorTag][data-state='lost']")).toHaveCount(1);
    await lostSpot.click();
    await expect(page.locator("[class*=interiorSlip]")).toContainText(washed!.blocked!.reason);
    expect((await current()).clues.length, "clicking it does not search").toBe(before.clues.length);
    await page.keyboard.press("Escape");
  });

  test("late in the evening the tracker warns that residents stop at 23:00", async ({ page, isMobile }) => {
    test.skip(prodBuild, "seed-case is not served by production builds");
    test.skip(isMobile, "one viewport covers the tracker copy");
    test.setTimeout(300_000);
    await openTown(page);
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    const seeded = await page.evaluate(async () => (await fetch("/api/v1/town-play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "seed-case", caseOrdinal: 7 }) })).json());
    expect(seeded.ok).toBe(true);
    let view = seeded.data.view as View;
    while (view.time < "21:00") view = await act(page, { kind: "wait", minutes: 60 });
    while (view.time < "21:30") view = await act(page, { kind: "wait", minutes: 15 });
    expect(view.time).toBe("21:30");
    await reloadTown(page);
    const tracker = page.getByLabel("案件进度");
    const fold = tracker.locator("button[aria-expanded]").first();
    if (await fold.getAttribute("aria-expanded") === "false") await fold.click();
    await expect(tracker).toContainText("居民 23:00 歇下，还有 90 分钟；之后要等明早 08:00");
  });

  test("a walk across the deadline opens the closing page, and the town stays usable", async ({ page, isMobile }) => {
    test.skip(prodBuild, "seed-case is not served by production builds");
    test.skip(isMobile, "The taps are measured for the desktop camera.");
    test.setTimeout(600_000); // hourly waits to day 4; about 7 min on an idle machine
    await openTown(page, "/town-play?diagnostics=1");
    await page.getByLabel("第一次来，陪我走完第一宗（新手引导）").uncheck();
    await page.getByRole("button", { name: "开始河湾手记" }).click();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible({ timeout: 30_000 });
    const seeded = await page.evaluate(async () => (await fetch("/api/v1/town-play", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "seed-case", caseOrdinal: 10 }) })).json());
    expect(seeded.ok).toBe(true);
    type Clock = View & { day: number; sceneId: string; finale?: { visible: boolean } };
    let view = await act(page, { kind: "wait", minutes: 60 }) as Clock;
    while (view.day < 4 || view.time < "06:00") view = await act(page, { kind: "wait", minutes: 60 }) as Clock;
    if (view.sceneId !== "town-square") view = await act(page, { kind: "arrive", sceneId: "town-square" }) as Clock;
    // Every walk is a multiple of five minutes; the square to the station takes ten, so from 07:55 it runs past 08:00.
    // Close the gap with quarter-hour waits and five-minute hops to the bookshop and back.
    const left = () => 7 * 60 + 55 - (Number(view.time.slice(0, 2)) * 60 + Number(view.time.slice(3)));
    while (left() > 0) {
      if (left() % 15 === 0) view = await act(page, { kind: "wait", minutes: 15 }) as Clock;
      else for (const sceneId of ["books", "town-square"]) view = await act(page, { kind: "arrive", sceneId }) as Clock;
    }
    expect([view.day, view.time, view.sceneId]).toEqual([4, "07:55", "town-square"]);

    await reloadTown(page);
    type Diag = { position: [number, number]; tapTarget: [number, number] | null; areaId: string };
    const diag = () => page.locator("[data-town-scene]").evaluate(node => {
      const d = (node as unknown as { townDiagnostics: Diag }).townDiagnostics;
      return { position: d.position, tapTarget: d.tapTarget, areaId: d.areaId };
    });
    const box = (await page.locator("[data-town-scene] canvas").boundingBox())!;
    const center = [box.x + box.width / 2, box.y + box.height / 2];
    // Measure how screen offsets land on the ground, then tap toward the station door in a few hops.
    const probe = async (dx: number, dy: number) => {
      const from = (await diag()).position;
      await page.mouse.click(center[0] + dx, center[1] + dy);
      const to = (await diag()).tapTarget!;
      await page.keyboard.down("w");
      await expect.poll(async () => (await diag()).tapTarget, { timeout: 15_000 }).toBeNull();
      await page.keyboard.up("w");
      return [(to[0] - from[0]) / 200, (to[1] - from[1]) / 200];
    };
    const ex = await probe(200, 0), ey = await probe(0, 200);
    const det = ex[0] * ey[1] - ey[0] * ex[1];
    // Keep west of the cafe door on the way, or the cafe takes the arrival.
    const route: Array<[number, number]> = [[-18, -2], [-26, 10.5]];
    const finale = page.getByRole("dialog", { name: "这本手记合上了。" });
    for (let hop = 0; hop < 10 && !(await finale.isVisible()); hop++) {
      const d = await diag();
      if (d.areaId === "station") break;
      if (route.length > 1 && Math.hypot(route[0][0] - d.position[0], route[0][1] - d.position[1]) < 2) route.shift();
      const wx = route[0][0] - d.position[0], wy = route[0][1] - d.position[1];
      let sx = (wx * ey[1] - ey[0] * wy) / det, sy = (ex[0] * wy - wx * ex[1]) / det;
      // Short hops stay clear of the HUD at the edges; a tap that sets no target is retried closer in.
      const fit = Math.min(1, 250 / Math.abs(sx || 1), 250 / Math.abs(sy || 1));
      sx *= fit; sy *= fit;
      for (let tries = 0; tries < 3 && (await diag()).tapTarget === null; tries++, sx /= 2, sy /= 2) await page.mouse.click(center[0] + sx, center[1] + sy);
      await expect.poll(async () => (await finale.isVisible()) || (await diag()).tapTarget === null, { timeout: 60_000 }).toBe(true);
    }
    await expect(finale).toBeVisible({ timeout: 60_000 });
    await expect(finale).toContainText("第 4 天 08:00");
    // The evidence total counts filed cases only, and says so.
    await expect(finale.locator("dt", { hasText: "已结案物证" })).toBeVisible();
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible();
    // The walk is cut off at 08:00: the save keeps the square, and the station does not count as visited.
    const ended = await page.evaluate(async () => (await fetch("/api/v1/town-play").then(r => r.json())).data.view) as Clock;
    expect([ended.sceneId, ended.time, ended.finale?.visible]).toEqual(["town-square", "08:00", true]);
    await finale.getByRole("button", { name: "回看手记 →" }).click();
    await expect(finale).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "手记已合上 · 查看总结" })).toBeVisible();
    await expect(page.getByRole("button", { name: "重试保存" })).toHaveCount(0);
    await expect(page.locator("main[data-world-state='ready']")).toBeVisible();
  });

  test("case path: open, search, question, board, wrong theory, solve", async ({ page }, testInfo) => {
    // Two full reloads of the 3D town plus the archive read: ~3 minutes on a busy dev machine.
    test.setTimeout(360_000);
    await startNotebook(page);

    let view = await act(page, { kind: "arrive", sceneId: "books" });
    view = await act(page, { kind: "case-open" });
    expect(view.investigation?.leads.reduce((sum, lead) => sum + lead.open, 0)).toBe(8);
    for (const targetId of ["rb-search-1", "rb-search-2", "rb-search-8"]) await act(page, { kind: "case-search", targetId });
    await act(page, { kind: "case-question", characterId: "rb-xu-zhiwei" });
    view = await act(page, { kind: "case-challenge", characterId: "rb-xu-zhiwei", evidenceId: "rb-clue-02" });
    expect(view.investigation?.clues).toHaveLength(3);

    await reloadTown(page);
    const tracker = page.getByLabel("案件进度");
    await expect(tracker).toContainText("第七分钟");
    // Narrow screens start with the tracker folded.
    const fold = tracker.locator("button[aria-expanded]").first();
    if (await fold.getAttribute("aria-expanded") === "false") await fold.click();
    // Five unchecked items remain, spread across the other places.
    await expect(tracker).toContainText("处地点有未核对的物品");

    // Case book by key: clues tab counts what was found.
    await page.keyboard.press("k");
    const book = dialog(page).getByLabel("案件本");
    await expect(book.getByRole("button", { name: "物证 3/8" })).toBeVisible();
    await book.getByRole("button", { name: /^证词/ }).click();
    await expect(book).toContainText("许知微");
    await page.keyboard.press("Escape");

    // Board by key: the questioned suspect has a card, and on wide screens a string.
    await page.keyboard.press("b");
    await expect(dialog(page)).toContainText("案件看板");
    const person = dialog(page).locator("[data-board-person='rb-xu-zhiwei']");
    await expect(person).toBeVisible();
    if (testInfo.project.name.includes("desktop")) await expect(dialog(page).locator("svg path")).not.toHaveCount(0);
    await person.click();
    await expect(person).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");

    // Finish the search round and the decisive challenges through the API.
    for (const [sceneId, targetId] of [["cafe", "rb-search-3"], ["police", "rb-search-4"], ["post", "rb-search-5"], ["inn", "rb-search-6"], ["station", "rb-search-7"]]) {
      await act(page, { kind: "arrive", sceneId });
      view = await act(page, { kind: "case-search", targetId });
    }
    expect(view.investigation?.clues).toHaveLength(8);
    expect(view.investigation?.leads).toEqual([]);
    await act(page, { kind: "arrive", sceneId: "books" });
    await act(page, { kind: "case-challenge", characterId: "rb-xu-zhiwei", evidenceId: "rb-clue-07" });
    await act(page, { kind: "arrive", sceneId: "cafe" });
    // A witness must be heard out before evidence is shown to them.
    await act(page, { kind: "case-question", characterId: "rb-song-tang" });
    view = await act(page, { kind: "case-challenge", characterId: "rb-song-tang", evidenceId: "rb-clue-04" });
    const titles = Object.fromEntries(view.investigation!.clues.map(clue => [clue.id, clue.title]));

    await reloadTown(page);
    await page.keyboard.press("k");
    const form = dialog(page).getByLabel("案件本");
    await form.getByRole("button", { name: "整理推断" }).click();

    // The form only submits once person, motive, method and cited material are all chosen.
    const group = (legend: string) => form.locator("fieldset", { has: page.locator("legend", { hasText: legend }) });
    const submit = form.getByRole("button", { name: /提交这份结论/ });
    await form.getByLabel("谁移走了原图").selectOption("rb-zhou-yan");
    await expect(submit).toBeDisabled();
    await group("哪些物证解释动机").getByLabel(titles["rb-clue-02"], { exact: true }).check();
    await group("哪些物证证明使用的手法").getByLabel(titles["rb-clue-01"], { exact: true }).check();
    await group("哪些物证证明使用的手法").getByLabel(titles["rb-clue-07"], { exact: true }).check();
    await form.getByRole("button", { name: "引用已取得的全部材料" }).click();

    // A wrong person is refused without revealing the answer.
    await submit.click();
    await expect(form.getByRole("status").filter({ hasText: "还不能归档" })).toBeVisible();
    await expect(form.getByRole("button", { name: "案件归档", exact: true })).toHaveCount(0);

    // The supported theory closes the case.
    await form.getByLabel("谁移走了原图").selectOption("rb-xu-zhiwei");
    await submit.click();
    // The verdict moment: a stamped dossier over the case book.
    const finale = page.getByRole("dialog", { name: "许知微移走了原图" });
    await expect(finale).toBeVisible({ timeout: 15_000 });
    await expect(finale).toContainText("结案");
    await expect(finale).toContainText("新委托 · 第二宗");
    await finale.getByRole("button", { name: "读完整的经过 →" }).click();
    await expect(finale).toHaveCount(0);
    await expect(form.getByRole("button", { name: "案件归档", exact: true })).toBeVisible();
    await expect(form).toContainText("许知微移走了原图");
    await page.keyboard.press("Escape");

    // Case two is offered once case one closes, and opens at its own places.
    const tracker2 = page.getByLabel("案件进度");
    await expect(tracker2).toContainText("新委托 · 第二宗");
    await expect(tracker2).toContainText("旅馆的募捐箱被撬了");
    const trackerToggle = tracker2.getByRole("button", { expanded: false });
    if (await trackerToggle.count()) await trackerToggle.click();
    await expect(tracker2.getByRole("button", { name: "在地图上标记桥畔旅馆" })).toBeVisible();
    await act(page, { kind: "arrive", sceneId: "inn" });
    view = await act(page, { kind: "case-open" });
    expect(view.investigation?.solved).toBe(false);
    await reloadTown(page);
    await expect(page.getByLabel("案件进度")).toContainText("借来的凿子");
    await page.keyboard.press("j");
    const progress = page.getByLabel("河湾案件进度");
    await expect(progress).toContainText("已结 1 / 10 宗");
    await expect(progress.locator("li[data-state='closed']")).toContainText("第七分钟");
    await expect(progress.locator("li[data-state='active']")).toContainText("借来的凿子");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await page.keyboard.press("k");
    const book2 = dialog(page).getByLabel("案件本");
    await expect(book2).toContainText("河湾 · 第二宗");
    await book2.getByRole("button", { name: "整理推断" }).click();
    await expect(book2.getByLabel("谁撬开了募捐箱")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await page.keyboard.press("j");
    // The closed case stays readable from the journal, kept in this browser.
    const shelf = dialog(page).getByLabel("已结案手记", { exact: true });
    await expect(shelf).toContainText("第七分钟");
    await expect(shelf).toContainText("许知微");
    await shelf.getByRole("button", { name: /回看.*第七分钟.*本机留存/ }).click();
    await expect(dialog(page).getByLabel("已结案手记回看")).toContainText("许知微");
  });
});
