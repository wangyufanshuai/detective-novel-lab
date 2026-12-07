# 河湾 M1 后端交付

日期：2026-12-06

## 版本与提交

- 独立 worktree：`E:/xuexi/detective-town-m1`
- 分支：`codex/riverbend-m1-20261206`
- 开工基点：`5fad0487a6c68c62781f71fbade08caf630cec1e`
- 交付前已合入 B 线最新提交 `53102a43693cb3ac71d8b7d2f33e02aebc9392a7`，合并提交为 `0164f4c`。
- M1 提交顺序如下：
  - `558ae17` 私有观察者会话与控制室路由
  - `ef0b665` 居民活动、卷宗和个人认知版本投影
  - `e6773cf` 15/60/240 分钟推进、CAS 和回执
  - `9af92d0` 居民问答、知识集和确定性裁判
  - `15d8498` mock 评测脚本与 108 题样例
  - `275671f` 生产环境测试钩子边界
  - `2dc6bb4` 实施计划
  - `0164f4c` 合入 B 线的合并提交
  - `f686235` 交付文档和跨期限拒绝修正
  - `c3348b4` 居民秘密不进入公开卷宗
  - `a2fec67` 居民秘密片段裁判

## 路由

入口是 `POST`、`GET /api/v1/town-play/control`，使用独立 HttpOnly cookie `control_visitor_v1`，路径限定为该路由。

- `GET` 无会话返回 `SESSION_MISSING`。有会话时返回 `{ ok: true, data: ControlObservation }`。
- `GET ?dossier=<residentId>` 返回该居民的 `control-dossier.v1` 卷宗。
- `POST { command: "start", actionId }` 创建私有河湾世界。再次用已有 cookie 调用时返回原世界的当前投影。
- `POST { command: "advance", actionId, minutes, expectedWorldRevision, expectedSessionRevision? }` 支持 `15 | 60 | 240` 分钟。请求会越过世界期限时返回 `DAY_COMPLETE`。推进使用现有 persistent-town 引擎，居民生活走规则和既有回退，不调用问答模型。
- `POST { command: "ask", actionId, residentId, question, mockAnswer? }` 问居民。问答不推进时钟、不写世界事件。重复 actionId 重放原始公开响应，改写同一 actionId 的参数返回 `ACTION_REUSED`。

所有 POST 都要求同源 `Origin`、JSON Content-Type，并限制请求体为 4096 字节。状态推进使用世界 `commandRevision` 和控制会话 revision 双重 CAS。SQLite 收据和问答账本在私有会话作用域内保存。

## 最终公开字段

`ControlObservation` 的 schema 为 `control-observation.v1`。

```ts
{
  schema, sessionRevision, worldRevision,
  clock: { day, time, tick, tickMinutes, endsAt: { day, time } },
  places: [{ id, name, kind, x, y }],
  residents: [{ id, name, role, placeId, x, y, activity, heading? }],
  events: [{ id, day, time, placeId, actorIds, summary }],
  askBudget: { remaining, resetsAt }
}
```

坐标来自当前地图包。居民在道路上时公开插值坐标和 `heading`，不公开旅程内部剩余分钟。事件只从非隐藏、非 `riverbend-authored-history` 的公开生活事件生成，摘要经过白名单投影。

`control-dossier.v1` 包含 `residentId`、公开身份简介、最近 10 条居民自我认知版本的 `memories`、公开关系和已经完成的问答记录。债务、秘密关系、内部决策、预算账本、案件 truth、案件 `sourceMap` 和原始裁判命中项不在响应中。

成功问答的 `record` 为 `{ id, at, question, answer, source, blocked: false }`。被裁判拦截的问答响应严格为 `{ blocked: true }`，原文和命中项只写 `town_control_asks.audit_json`，不经 Next 响应返回。

## 记忆可见规则

观察者看到居民自己的认知版本。案前历史在对应 `CasePack` 到达可见日期后才进入该居民的知识集。第一宗宋棠的钟面记忆明确保留为 07:11 和 07:28，不改写成校正后的真实时刻。案前事件本身不进公开事件流。

居民知识集只包含公开身份、公开关系、该居民自己的记忆和该居民自己的 `statements`。其秘密仅作为服务端的“不愿说”约束给提示词使用，不进入浏览器响应。

## 越界指纹与已知盲区

`control-room-referee.ts` 从十宗 `CasePack` 的 `history` 和 `evidence` 提取时间、地点、人物、动作、物证标题、编号和完整短句指纹。答案按中文标点切分并归一化全角字符、数字时间和数字标记。确定性裁判检查三类结果：

- `leakage`：命中该居民知识集之外的案情指纹或其他居民秘密。
- `truth`：非凶手居民直接点名凶手，或复述凶手 `means`。
- `fabrication`：用带引号的“名叫/地点叫/在”等结构引入不在河湾居民和地点表中的实体。

盲区包括自然语言同义改写、跨句推理、没有引号的虚构实体、模糊代词和模型用隐喻间接泄露。M1 以确定性拦截为主，M2 再升级为基于居民信念和证据链的裁判。

## 环境变量与 mock

- `AI_PROVIDER=mock` 或缺少 provider key 时，问答使用居民知识集的第一条 `statement`，来源标为 `offline`。
- `AI_PROVIDER=deepseek` 使用 `DEEPSEEK_API_KEY`、`DEEPSEEK_MODEL`、可选 `DEEPSEEK_BASE_URL`。
- `AI_PROVIDER=siliconflow` 使用 `SILICONFLOW_API_KEY`、`SILICONFLOW_MODEL`、可选 `SILICONFLOW_BASE_URL`。
- `CONTROL_ASKS_PER_DAY` 默认 20，最大 1000。
- `CONTROL_ASK_MAX_OUTPUT_TOKENS` 默认 400。模型请求仍要求 80–160 字的第一人称中文回答。

`mockAnswer` 只接受 `offline`、`leakage`、`truth`、`fabrication`，并且只在 `NODE_ENV=development` 或 `test` 时存在。生产环境同一字段返回 404。样例调用如下。

```powershell
$body = @{ command = "ask"; actionId = "hook-1"; residentId = "rb-song-tang"; question = "测试"; mockAnswer = "leakage" } | ConvertTo-Json
```

## advance 实测耗时

在隔离 SQLite 数据库、`AI_PROVIDER=mock`、本机 Node 24 的条件下，240 分钟推进实测为 41.4 ms、50.8 ms、62.2 ms，均低于需求的 2 秒上限。测量包含路由解析、居民生活 tick、世界 CAS 保存和公开投影。

## 与 Claude 草案的差异

- 保留草案的 `/api/v1/town-play/control`、`start`、`advance`、`ask` 和 `?dossier=` 入口。
- `places` 取当前地图包的地点列表并补 `kind`，`events.id` 使用稳定哈希，避免把内部事件 ID 暴露给浏览器。
- `ask` 的拦截响应不带 `record`、`answer` 或 `findings`，严格使用 `{ blocked: true }`。被拦问答只在后续卷宗中保留无原文的记录。
- `advance` 的 `expectedSessionRevision` 为可选兼容字段，前端提供时会同时校验。请求跨越期限时整体拒绝，不做部分推进。
- 观察者会话使用 `town_control_sessions` 和独立 cookie，没有复用 `agent-first` 存储。

没有新增 npm 依赖。`better-sqlite3`、persistent-town 和现有 provider 都来自项目已有依赖。

## 验收结果

- `node scripts/run-m1-control-checks.mjs` 通过。包含观察投影、私有世界、Origin、请求体限制、240 分钟推进、CAS、回执重放、问答预算、离线回退和生产钩子 404。
- `node scripts/run-m1-referee-tests.mjs` 通过。第一宗六位相关居民知识隔离和泄露/真相/编造正反例通过。
- `node scripts/eval/m1-ask-consistency.mjs --out outputs/m1-ask-consistency-final` 通过。108 题、38.9% mock 拦截率、泄露 12、真相 14、编造 16、平均 5.1 ms、P95 8.0 ms。
- `node scripts/check-cases.mjs` 通过。十宗案件自动试玩和结案统计通过。
- `node scripts/run-town-play-session-checks.mjs` 通过。
- `node scripts/run-riverbend-case-checks.mjs` 通过。
- `node scripts/run-riverbend-seed-checks.mjs` 通过，并确认生产测试入口拒绝。
- `node node_modules/typescript/bin/tsc --noEmit --incremental false` 通过。
- `node scripts/next-cli.mjs build --webpack` 通过。

## 待用户确认

- 是否保留默认每日 20 问和每问最多 400 输出 token，或为线上环境配置另一组额度。
- 首轮真实模型评测使用 DeepSeek 还是 SiliconFlow，以及真实调用预算。
- 是否接受 M1 指纹裁判对同义改写、隐喻和无引号虚构实体的已知盲区。
- Claude 接入时是否采用本交付文档的字段最终形状，尤其是拦截问答只返回 `{ blocked: true }` 和 `events.id` 的稳定哈希形式。
