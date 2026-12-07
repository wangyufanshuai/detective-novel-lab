# 河湾 M2-a 后端交付

日期：2026-12-07

## 基线与提交

- Worktree：`E:/xuexi/detective-town-m2a`
- 分支：`codex/riverbend-m2a-20261207`
- M1 依赖基线：`f261d1e`，它已经包含 B 线最新 `53102a4` 和 M1 后端。
- M2-a 提交：
  - `b9b4766` 统一行动注册表、M2-a 状态、结构化账本、折叠和回放纯函数
  - `53c6d95` 修正运行时类型边界
  - `bed1f80` 控制室同步投影和 240 分钟推进
  - `9dc0f5d` 因果链和开发/测试回放导出接口

## 统一行动注册表

实现位置是 `packages/engine/src/town/action-ledger.ts`。公开注册表包含日常、社交和灰色三组。日常和社交行动包括去地点、工作、休息、睡觉、吃饭、买、卖、闲聊、借钱、还钱、送东西、求助、托人传话和争执。旧案件型行动已登记为灰色组，但 `enabled: false`，M2-c 前不会执行。

每个定义包含 `id`、`group`、中文 `label`、`parameterSources`、`mutual`、`canStart` 和结算函数。互动行动当前用规则接受/拒绝，低信任的借钱会留下 `refusal.reason = "receiver-rejected"` 的事件。

## 状态和账本

`M2aWorldState` 包含物品、整数分账户、欠债、四项需求、情绪、信任/亲疏关系、世界 revision、初始快照、行动事件和决策记录。物品结构保证 `holderId` 与 `locationId` 恰有一个非空。钱、欠债、需求和情绪只能由行动结算修改。

每个 `M2aActionEvent` 追加 `actionKind`、`params`、`stateDeltas`、`witnessIds`、`decisionId`、`worldRevision`、`changesWorld` 和可选 `refusal`。`foldM2aLedger(initialSnapshot, events)` 会重新折叠状态，`validateM2aInvariants` 检查钱、欠债、需求、情绪和物品位置不变量。

当前规则/回退模拟使用确定性规则动作。模型 provider 仍保持关闭，M2-a 不向提示词发送秘密或案件真相。后续接入模型时，选择只能作为带 world revision 的输入，结算前仍要复核候选。

## 控制室增量

`/api/v1/town-play/control` 的观察投影增加 `m2a`，包含 `items`、`money`、`debts`、`needs`、`emotions`、`recentDecision` 和结构化事件。居民卷宗的 `m2a` 只返回该居民自己的持有物品、账户、借出/借入欠债、需求、情绪和最近决策。

- `GET /api/v1/town-play/control?causal=<eventId>` 返回 `control-causal-chain.v1`，包含公开事件、行动决定、当时需求、钱、欠债和在场居民。
- `GET /api/v1/town-play/control/replay` 在开发/测试环境返回 `m2a-replay.v1`，生产环境返回 404。导出包含种子、公开居民和地点、公开初始状态与事件账本，不包含秘密、案件 truth、秘密关系或内部账本。
- M1 的 advance 每推进一次会同步推进同样分钟数的 M2-a 状态账本。M2-a 状态独立保存在控制会话的 `town_control_m2a_state` 表中。控制室推进会把 persistent-town 本次产生的实际 `work_completed`、`life_completed` 和道路到达事件同步为 M2-a action settlement，纯函数三日模拟用于无存档回放和 invariant 检查。

## 验收

- `node scripts/run-m2a-action-ledger-tests.mjs` 通过。覆盖注册表、灰色关闭、结算、互动拒绝、折叠和回放 hash。
- `node scripts/run-m2a-control-checks.mjs` 通过。覆盖控制室投影、同步推进、卷宗、因果链和回放导出。
- `node scripts/run-m2a-simulation-checks.mjs` 通过。规则和回退各模拟 3 天，灰色行动为 0，出现拒绝互动，折叠回放一致。
- `tsc --noEmit --incremental false` 定向检查通过。

## 差距和待后续

M2-a 没有打开灰色行动，没有实现 M2-b 信念证据、M2-c 物理痕迹和故事筛选。当前日常模拟是与既有 resident-life 同步的确定性账本层，尚未替换 persistent-town 的旧案件行动表。真实 provider 决策开关和商店库存的作者化配置留待后续小节。

## 待用户确认

- 每个居民初始资金目前按角色使用 2500 或店主 5000 分，是否需要按世界设定调整。
- `work` 当前每次结算增加 100 分，`eat` 不扣款，正式经济数值是否按咖啡馆、邮局、旅馆等地点分别配置。
- M2-b 开工前是否继续保持借钱/送东西/求助/托话的接收方规则判断，暂不启用 LLM 接收决策。
