# 河湾 M2-b 后端交付

日期：2026-12-08

## 范围

M2-b 为居民建立带来源的主观信念和证据账本。世界事件仍由 M2-a 账本产生，M2-b 只根据居民自己的目击、传话、偷听、谎言、记错和遗忘记录可用依据。

## 实现

- `packages/engine/src/town/belief-ledger.ts` 提供 `M2bState`、证据类型、信念折叠、来源校验、居民投影和确定性回放。
- `lib/world/control-room-m2b.ts` 将账本持久化到 `town_control_m2b_state`，并把 M2-a 行动事件的 `witnessIds` 转换为居民自己的 `direct` 证据。
- `lib/world/control-room-projection.ts` 的卷宗返回 `m2b`，只包含当前居民自己的信念和证据来源。
- `lib/world/control-room-ask.ts` 把当前居民的信念投影送入问答知识集。回答经过原有泄露、真相和虚构裁判，同时对已有 M2-b 信念执行依据边界检查。
- 控制室前端在卷宗中显示“他相信的事”，并显示证据类型和来源数量。

## 公开字段

`ResidentDossier.m2b` 使用 `control-beliefs.v1`。每条信念包含 `subjectId`、`predicate`、`value`、`evidenceIds`、`confidence`、`updatedAt` 和内嵌 `evidence`。证据至少包含 `type`、`holderNpcId`、`sourceEventId`、时间、地点和置信度。

## 当前证据入口

- M2-a 行动事件的 `witnessIds` 生成 `direct` 证据。
- 纯函数接口支持 `told`、`lie`、`misremembered` 和 `forgotten`，每条记录保留来源事件。
- `overheard` 已纳入类型合同，具体行动接入留给后续传播行动实现。

## 验收

- `node scripts/run-m2b-belief-tests.mjs` 通过。覆盖亲眼所见、告知、谎言、记错、遗忘、来源约束和回放哈希。
- `node scripts/run-m2b-control-checks.mjs` 通过。覆盖真实控制室推进、居民隔离、直接证据投影和来源字段。
- `node scripts/run-m2b-referee-tests.mjs` 通过。覆盖信念支持的回答与无依据回答拦截。
- `node scripts/run-m1-control-checks.mjs`、`node scripts/run-m1-referee-tests.mjs` 通过。
- M2-a 行动账本、控制室和三日模拟检查通过。
- `tsc --noEmit --incremental false` 和 `npm run build` 通过。

## 边界

M2-b 当前已经把信念和证据接入控制室与问答知识集。传话行动的自动传播和偷听的具体生成规则仍需在后续传播工作中接入，灰色行动、物理痕迹和故事筛选继续保持 M2-c 范围之外。
