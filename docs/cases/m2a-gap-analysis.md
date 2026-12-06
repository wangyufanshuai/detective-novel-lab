# M2-a 差距表

| 能力 | 现有代码 | 本次处理 |
|---|---|---|
| 居民日常需求与规则决策 | `resident-life.ts` 已有 hunger/energy/loneliness、规则规划和 provider 预留 | 保留旧生活引擎，新增 M2-a 行动账本作为状态变化的统一结算层 |
| 案件型行动注册表 | `persistent-town.ts`/`town/actions.ts` 有 11 种旧 `TownActionDefinition` | 新增带 group、候选来源、互动作答和结构化 delta 的 M2-a registry。旧表继续兼容旧存档和案件模拟 |
| 物品、钱、欠债 | 没有统一状态 | 新增 `M2aWorldState`，所有变化只经 action settlement |
| 关系、需求、情绪 | 社交 profile 和生活 needs 分散 | 在 M2a 状态中保留旧标签并维护 trust/closeness、moneyPressure、emotion |
| 事件账本 | `WorldEvent` 可保存事件但没有状态 delta | 扩展事件为 actionKind/params/stateDeltas/witnessIds/decisionId/worldRevision |
| 折叠验证 | 没有 M2-a 状态折叠检查 | 新增初始快照 + ledger fold 和 invariant 检查 |
| 回放 | 已有通用 replay 契约 | 新增公开 M2-a 导出和无 provider 的确定性 replay |
| 控制室 | M1 只投影居民和事件 | M2-a 加入持有物品、钱、欠债、需求、情绪、最近决策、因果链和开发回放入口 |

已知选择：M2-a 不打开灰色行动，不实现信念证据、自由意图和物理痕迹。旧 persistent-town 行动表仍由案件/旧存档使用，M2-a 的新行动只通过本文件定义的 registry 结算。
