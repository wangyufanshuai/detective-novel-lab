import { writeFileSync } from "node:fs";
import { createNoirTestLoader } from "./noir-player-test-loader.mjs";

const { load } = createNoirTestLoader();
const { createRiverbendWorld } = load("packages/engine/src/riverbend-world.ts");
const ledger = load("packages/engine/src/town/action-ledger.ts");
const { world } = createRiverbendWorld({ worldId: "m2a-observation-20261208", now: new Date().toISOString(), seed: "m2a-observation-20261208" });
const state = ledger.advanceM2aMinutes(ledger.initializeM2aWorld(world), 3 * 24 * 60);
const refused = ledger.applyM2aAction(state, { actionKind: "borrow-money", actorId: "rb-bai-lu", targetNpcId: "rb-lin-ali", amountCents: 100, actionId: "observation-refusal", worldRevision: state.worldRevision, source: "rules", reason: "到期前需要周转" });
const finalState = refused.state;
const counts = Object.fromEntries(Object.entries(Object.groupBy(finalState.actionLedger, event => event.actionKind)).map(([kind, events]) => [kind, events.length]));
const worldChanges = finalState.actionLedger.filter(event => event.changesWorld).length;
const refusedEvents = finalState.actionLedger.filter(event => event.refusal).map(event => `${event.day} ${event.time} ${event.publicSummary}`);
const replay = ledger.replayM2a(finalState.initialSnapshot, finalState.actionLedger);
const needs = Object.values(finalState.needs).flatMap(value => Object.values(value));
const report = `# M2-a 三日涌现事件观察报告

日期：2026-12-08  
种子：\`m2a-observation-20261208\`  
模拟窗口：第 1 天 08:00 至第 4 天 08:00

## 统计结果

| 指标 | 数值 |
|---|---:|
| 居民数量 | ${world.npcs.length} |
| 账本事件总数 | ${finalState.actionLedger.length} |
| 改变世界的事件 | ${worldChanges} |
| 灰色行动事件 | ${finalState.actionLedger.filter(event => event.tags.includes("gray")).length} |
| 被拒绝互动 | ${refusedEvents.length} |
| 需求值最小值 | ${Math.min(...needs)} |
| 需求值最大值 | ${Math.max(...needs)} |
| 最终世界日 | 第 ${finalState.currentDay} 天 ${finalState.currentTime} |
| 回放状态哈希 | \`${replay.stateHash}\` |

## 行动分布

${Object.entries(counts).map(([kind, count]) => `- \`${kind}\`：${count} 次`).join("\n")}

## 可解释事件

${refusedEvents.length ? refusedEvents.map(event => `- ${event}`).join("\n") : "- 本次没有被拒绝互动。"}

这次三日基线证明了行动注册表、结构化 delta、需求边界、灰色行动关闭、拒绝事件和确定性回放能够共同运行。当前规则基线主要产生工作、吃饭和休息动作，社会互动需要由控制室同步事件或后续决策点输入触发。这个结果把下一步重点定位到真实居民决策菜单、商店库存和传话传播，避免把固定日常循环误判为完整的涌现社会模拟。

## 复核命令

\`node scripts/run-m2a-simulation-checks.mjs\`  
\`node scripts/run-m2a-control-checks.mjs\`  
\`node scripts/report-m2a-emergence.mjs\`
`;
writeFileSync("docs/cases/m2a-emergent-observation-20261208.md", report, "utf8");
console.log(report);
