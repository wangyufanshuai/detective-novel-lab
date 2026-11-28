# 河湾服务端交接

本次核对以本地 B 线提交 `9fdde57` 为基线。Fetch 后，远端 B 线为 `82a835f`，是本地基线的祖先。B 线工作目录里仍有一批暂存及未暂存的整合改动，应由当前负责人完成提交。开实施分支时重新 fetch，再比较本地与远端 B 线的提交关系。

## 让案件相关居民到场

领案后，案件安排每天 08:00 至 23:00 生效。保管人去需要当面核对的搜查点；同一人有多处待查时，按手记顺序前往第一处。可询问的居民优先留在本案场景里的日常工作地点，无匹配地点时去案件首个场景。结案后立即恢复日常日程。未结案的安排过夜暂停，次晨继续。

安排由服务端从当前存档的案件和冻结脚本恢复。改换目的地时，居民先走完当前路段。玩家只能在抵达且同场时询问、核对证词或请保管人协助搜查。雾雨继续独立决定线索能否取得。安排不包含真凶、历史行踪或证词文本。

居民日程回归通过 `node scripts/check-cases.mjs`、`node scripts/run-town-crossday-checks.mjs` 和 `node scripts/run-riverbend-case-checks.mjs`。后者覆盖顾远山晚间回车站、旧存档恢复、动作重放、另一本手记的隔离以及收工过夜。

## API 路由收拢

六个命令组各由一个 `[operation]/route.ts` 分派，原有 25 条 POST URL 继续进入各自的处理函数。

| `/api/v1/command/town/` 下的组 | 原路由文件 | 现路由文件 |
| --- | ---: | ---: |
| `agent` | 8 | 1 |
| `runtime` | 4 | 1 |
| `run-job` | 4 | 1 |
| `map-pack` | 3 | 1 |
| `scenario-pack` | 3 | 1 |
| `world-pack` | 3 | 1 |

性能预算实测为 124 个 `route.ts`，上限为 125 个。未知 POST 操作返回 404。使用生产构建运行 `node scripts/run-admin-auth-smoke.mjs` 验证六组 URL 和权限，再用 `node scripts/run-town-runtime-idempotency-tests.mjs`、`node scripts/run-agent-control-api-smoke.mjs` 验证重试和版本冲突。

场景运行和快照回滚在写回时沿用本次请求读到的存档版本。生产构建通过 `node scripts/run-scenario-runner-api-smoke.mjs`，包括实验分支运行和连续两次回滚同一快照。

## 开新分支前

先执行 `git fetch origin mainline/b-consolidate-20261104`，对比本地和远端提交。如果一方领先且另一方是它的祖先，用领先的已提交 B 线作为新 worktree 的基线。如果已经分叉，先由 B 线负责人协调合并。开分支前对照基线中的提交和成果，沿用 B 上已有的终章、天气、室内过渡和预加载实现。
