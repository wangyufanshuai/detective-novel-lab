# 河湾第 7 + 8 轮服务端交付

基线是 B 线 `b30906c`，分支为 `codex/riverbend-round78`。本分支只包含案件服务端、引擎契约、检查脚本和交付说明，没有修改 `app/town-play/*.tsx`、`TownScene.tsx`、`town-play.module.css`、`tests/e2e/*` 或 `deploy/`。

## 已完成

- `searchTargets[]` 的 `needsPresent` 只引用已公开的案件保管人，`present` 与 `casePeople` 一致。顾远山缺席时，搜查返回「顾远山不在场，暂时不能翻看。」
- 被拒结论通过 `rejection.lines` 提示缺的动机、手法、时间与排除材料，以及还需当面核对的证人。同一份材料和证词进度下，只更换嫌疑人会得到完全相同的提示。具体提示没有物证名称或编号。材料和证词进度都齐全时，被拒只返回原通用 `message`。
- 动机和手法仍要求相应的规定物证，额外勾入已取得且列入提交的物证不影响结案。十宗各在两栏加入一件额外物证实测结案，未发现依赖「不能多选」的案件。
- 第三宗 v2 在证据 2 对质顾远山后才显示车站证据 3，搜查仍需顾远山在场。已领案的 v1 手记也采用这个顺序，已取得的折页和原动作收据照常保留。
- 开发和测试环境可用同源 `POST /api/v1/town-play`，请求体为 `{"kind":"seed-case","caseOrdinal":N}`。入口通过正常动作结案、过夜、领取下一宗，沿用当前浏览器的手记 cookie。
- `node scripts/release-preflight.mjs --database <path> --url <本地生产预览>` 依次执行 SQLite Online Backup、备份 `quick_check`、`.next/BUILD_ID` 与构建目录检查、只读生产冒烟。任何一步失败都会停止并标出步骤。

## 用测试存档实玩单案

用独立的浏览器会话打开本机开发版 `/town-play`，先按「开始河湾手记」，在领第一份委托前从同页开发者工具提交以下请求。把 4 换成 1–10 中要查的那一宗。服务器可能需要几十秒处理后几宗的前置案件。返回成功后刷新游戏。

```js
const result = await fetch("/api/v1/town-play", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ kind: "seed-case", caseOrdinal: 4 })
});
if (result.ok) location.reload();
else console.error((await result.json()).error);
```

每次另选一宗时使用新的浏览器会话和新手记。用 `node scripts/run-riverbend-seed-browser-checks.mjs` 可复测全部追踪卡。已有 Chrome 时可把 `TOWN_TEST_BROWSER` 设为 `chrome`。

## 节奏报告

由 `node scripts/check-cases.mjs --rhythm` 生成，单位均为游戏内分钟。领案后用时从领到委托算起。全程用时从上一宗结案算起，首宗从第 1 天 08:00 算起，含去领案和跨天。步行以地图道路预算和实际扣时为准，逐段出发地、目的地和分钟数写入 `outputs/riverbend-rhythm-report.json`。总截止倒计时直接取引擎数据。

| 案件 | 领取 | 结案 | 领案后用时 | 全程用时 | 步行 | 等雾 | 睡到次日 | 距第 4 天 08:00 |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 第七分钟 | 1 日 08:10 | 1 日 10:20 | 130 | 140 | 65 | 0 | 0 | 4180 |
| 借来的凿子 | 1 日 10:35 | 1 日 13:20 | 165 | 180 | 105 | 0 | 0 | 4000 |
| 撕下的那一页 | 1 日 13:45 | 1 日 17:40 | 235 | 260 | 180 | 0 | 0 | 3740 |
| 同号行李 | 2 日 08:10 | 2 日 13:15 | 305 | 1175 | 215 | 30 | 855 | 2565 |
| 借来的桥牌 | 2 日 13:25 | 2 日 14:50 | 85 | 95 | 30 | 0 | 0 | 2470 |
| 没响的钟 | 2 日 15:05 | 2 日 18:00 | 175 | 190 | 115 | 0 | 0 | 2280 |
| 错开的投递窗 | 2 日 18:15 | 2 日 22:15 | 240 | 255 | 180 | 0 | 0 | 2025 |
| 空白的第八班车 | 3 日 08:10 | 3 日 11:20 | 190 | 785 | 140 | 0 | 570 | 1240 |
| 两张七点收据 | 3 日 11:30 | 3 日 14:00 | 150 | 160 | 115 | 0 | 0 | 1080 |
| 没有北面的地图 | 3 日 14:15 | 3 日 17:20 | 185 | 200 | 135 | 0 | 0 | 880 |

这条路线未原地等保管人、证人或旅馆开房。最长的清醒等待在第 2 天 09:15–09:45 等雾散，为 30 分钟。两次睡眠独立计入跨天空档。

第 1、2、3 天最后一案距居民 23:00 收工分别有 320、45、340 分钟。**第 2 天的 45 分钟触发低于 2 小时的提示**。第十宗结束时距手记合上还有 **14 小时 40 分钟**。第三宗在 B 线结案于 17:35，加入一次对质后为 17:40，其他九宗的结案时间、案件日程和保管人安排维持原有基线。这里记录的是自动试玩路线，真人走冤枉路或读证词所用的时间需要实玩评估。

## 验收记录

- `node scripts/run-riverbend-case-checks.mjs --rhythm` 通过 17 项，覆盖十宗的缺栏、多选和换嫌疑人对照，兼查保管人在场、第三宗两种 v1 旧档及回执重放。十宗结案和节奏见上表。
- `node scripts/run-theory-proof-tests.mjs`，62 项通过，覆盖额外已取得物证不扣分。
- `node scripts/run-riverbend-seed-checks.mjs` 覆盖十个开局存档及生产模式开关。本机 Chrome 用真实 cookie 和同源请求，十宗的追踪卡标题、序号、结案数和未搜查物证数均通过。用同一脚本的 `--production` 选项对本地生产构建发请求，持有效 cookie 也返回 404，手记保持原状。
- `node scripts/run-town-crossday-checks.mjs`、`node scripts/run-town-save-codec-checks.mjs`、`node scripts/run-town-backup-checks.mjs`、`node scripts/run-persistent-town-tests.mjs` 通过。
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` 通过。
- `npm run build` 通过。
- 在本地生产预览执行 `release-preflight`，备份、备份校验、构建产物和只读冒烟四步均通过。

前端需要在物品标签、推断提交区和第三宗案件手记中接入新增公开字段。该部分留给 Claude 的前端分支处理。
