# 河湾第 7 + 8 轮服务端交付

基线是 B 线 `b30906c`，分支为 `codex/riverbend-round78`。本分支只包含案件服务端、引擎契约、检查脚本和交付说明，没有修改 `app/town-play/*.tsx`、`TownScene.tsx`、`town-play.module.css`、`tests/e2e/*` 或 `deploy/`。

## 已完成

- `searchTargets[]` 公开 `needsPresent`，只引用已公开的案件保管人。物品在场时返回姓名和 `present`，不在场时服务端用固定文案拒绝搜查。
- 被拒结论增加 `rejection.lines`。它按动机、手法、时间/排除依据和未完成的证人对质给出提示。选错嫌疑人时沿用同一套公开提示，不透露真凶或物证编号。原通用说明仍保留在 `message`。
- 证明分组现在只检查规定物证是否齐全。玩家已经取得的额外物证可以同时勾入一栏，不再因此拒绝。未取得或伪造物证仍会被拒。
- 第三宗的证据 3 增加挑战解锁条件。玩家必须先用证据 2 对质顾远山，之后车站目标才出现并继续要求顾远山在场。已有存档中的证据 3 不会被收回。
- `node scripts/run-riverbend-seed-checks.mjs` 在开发/测试环境生成第 1 至第 10 宗的正常存档。每宗前面的案件通过真实 `commandTownPlay` 动作结案并留下事件、收据和时间。生产环境会拒绝入口。HTTP 入口是同源 POST `{"kind":"seed-case","caseOrdinal":N}`。
- `node scripts/release-preflight.mjs --database <path> --url <本地生产预览>` 依次执行 SQLite Online Backup、备份 `quick_check`、`.next/BUILD_ID` 与构建目录检查、只读生产冒烟。任何一步失败都会停止并标出步骤。

## 节奏报告

由 `node scripts/check-cases.mjs --rhythm` 生成，自动试玩使用真实存档和命令。步行耗时使用地图道路预算，等待分为普通等待、保管人等待、浓雾等待和过夜。

| 案件 | 开始 | 结案 | 游戏分钟 | 步行 | 普通等待 | 雾等待 | 结案时距第 4 天 08:00 |
|---|---:|---:|---:|---:|---:|---:|---:|
| 第七分钟 | 第 1 天 08:10 | 第 1 天 10:20 | 140 | 65 | 0 | 0 | 3700 分钟 |
| 借来的凿子 | 第 1 天 10:35 | 第 1 天 13:20 | 180 | 105 | 0 | 0 | 3520 分钟 |
| 撕下的那一页 | 第 1 天 13:45 | 第 1 天 17:50 | 270 | 180 | 0 | 0 | 3250 分钟 |
| 同号行李 | 第 2 天 08:10 | 第 2 天 13:15 | 315 | 210 | 30 | 30 | 2085 分钟 |
| 借来的桥牌 | 第 2 天 13:25 | 第 2 天 14:50 | 95 | 30 | 0 | 0 | 1990 分钟 |
| 没响的钟 | 第 2 天 15:05 | 第 2 天 18:00 | 190 | 115 | 0 | 0 | 1800 分钟 |
| 错开的投递窗 | 第 2 天 18:15 | 第 2 天 22:15 | 255 | 180 | 0 | 0 | 1545 分钟 |
| 空白的第八班车 | 第 3 天 08:10 | 第 3 天 11:20 | 200 | 125 | 0 | 0 | 760 分钟 |
| 两张七点收据 | 第 3 天 11:30 | 第 3 天 14:00 | 160 | 115 | 0 | 0 | 600 分钟 |
| 没有北面的地图 | 第 3 天 14:15 | 第 3 天 17:20 | 200 | 135 | 0 | 0 | 400 分钟 |

没有出现单宗等待超过 60 分钟或某天余量少于 2 小时的异常。报告原始 JSON 在本地 `outputs/riverbend-rhythm-report.json`，属于生成物，不作为案件数据输入。

## 验收记录

- `node scripts/check-cases.mjs --rhythm`，十宗全部结案，结案时间为第 1 天 10:20、13:20、17:50，第 2 天 13:15、14:50、18:00、22:15，第 3 天 11:20、14:00、17:20。
- `node scripts/run-riverbend-case-checks.mjs`，15 项通过，包含 `needsPresent`、拒绝提示、第三宗证据 2 对质后解锁证据 3、多选已取得物证和动作重放。
- `node scripts/run-theory-proof-tests.mjs`，62 项通过，覆盖额外已取得物证不扣分。
- `node scripts/run-riverbend-seed-checks.mjs`，第 1 至第 10 宗全部生成，生产模式拒绝入口。
- `node scripts/run-town-crossday-checks.mjs`、`node scripts/run-town-save-codec-checks.mjs`、`node scripts/run-town-backup-checks.mjs`、`node scripts/run-persistent-town-tests.mjs` 通过。
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` 通过。
- `npm run build` 通过。
- 在本地生产预览执行 `release-preflight`，备份、备份校验、构建产物和只读冒烟四步均通过。

前端需要在物品标签、推断提交区和第三宗案件手记中接入新增公开字段。该部分留给 Claude 的前端分支处理。
