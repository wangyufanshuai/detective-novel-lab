# 第 9 轮服务端交付

分支 `codex/riverbend-round9-backend`，基于 B 线 `09db0cb`。对应 `round9-codex-notes.md` 的搜查计数、天气阻挡、判案反馈确认和期限步行。

## 前端接入

- `case.leads[].open` 统计已解锁、未取得、仍能取得的搜查项。暂时被雾挡住的条目仍计入。`case.leads[].locked` 统计需要先对质的条目。只有 `locked` 的地点也会保留在 `leads` 中，搜查列表要等解锁后才会出现具体条目。
- `TownInterior.tsx` 的室内提示优先读取 `lead.locked`。旧操作回执可能缺字段，可以用 `lead?.locked ?? Math.max(0, (lead?.open ?? 0) - visibleUnchecked)` 兼容。`locked > 0` 时保留原有对质提示，包括 `open === 0` 的房间。第三宗车站的两项计数依次是 `(3, 1)`、`(0, 1)`，以及成功对质顾远山后的 `(1, 0)`。
- 已解锁的 `case.searchTargets[]` 可以带 `blocked: { reason, lasting }`。`lasting: true` 时显示已被雨冲掉，条目留在现场列表，地点计数扣除该项。`lasting: false` 时提示等待雾散，雾散后字段消失。可直接展示 `reason`，它和服务端拒绝搜查时的文案一致。`needsPresent` 继续表示保管人的在场要求。
- Riverbend 的步行若会越过第 4 天 08:00，这次操作正常返回保存回执，时间停在 08:00，`view.finale.visible` 为 `true`。当前位置及上次到场记录保留，未抵达的目的地不计为已到访。再次发起步行会收到 `DAY_COMPLETE`（HTTP 409），重试原操作则重放原回执。
- 判案材料和证人核对均满足、选错嫌疑人时，现有投影会省略 `rejection`，前端使用通用 `message`。猜测人选时无需从空数组再推断提示。

## 验证

| 命令 | 结果 |
| --- | --- |
| `node scripts/run-riverbend-case-checks.mjs` | 18 项通过，十宗自动试玩均结案。第六宗等到雨后才去车站，搜查回执和现场文案一致，剩余车站物证取得后地点提示清零，凭七条物证仍能结案。 |
| `node scripts/run-town-crossday-checks.mjs` | 13 项通过，覆盖雾散、雨水冲刷、天气阻挡投影和期限。 |
| `node scripts/run-town-finale-checks.mjs` | 9 项通过，覆盖跨截止步行、原地点保留和重开存档后的回执重放。 |
| `node scripts/run-town-exploration-checks.mjs` | 27 项通过，覆盖常规步行和地图绑定。 |
| `npm run build` | 本地生产构建通过。 |

前端字段接入和浏览器复玩由 CC 接手。
