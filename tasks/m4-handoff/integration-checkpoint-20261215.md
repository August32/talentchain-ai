# M4 集成检查点 · 2026-12-15

本记录是部分集成检查点，不是整个 M4 验收通过报告。主协调会话为 `01a27927-1ef2-76d0-94f9-522c6ba62c66`，主仓 `codex/standard`。旧主会话停止主仓写入；后端会话只读回查为 idle，前端无自动投递/活跃状态渠道，不声称已通知。两个 M4 Worker 树与旧 M2/M3 树均保留。

## 提交与文件

- `dfc0c25`：总控移交及实际交付缺口。
- `c5c0b7e`：合入后端 `3361bc9` 的七个独占文件，包括网关安全阻断、Prompt、路由/核验原语及测试。
- `bd7df80`：合入前端 `0c29b26` 的五个独占文件，包括模型配置面板、运行核验面板、技能页接入、请求服务与四项 Edge 专项。
- `71a1e11`：主协调集成 14 文件：`backend/app/api/v1/{model_routes,capabilities,router}.py`、`backend/app/models/{__init__,model_execution}.py`、`backend/app/services/model_routes/{api,budget}.py`、`backend/alembic/versions/mysql/0005_mysql_model_execution.py`、`backend/tests/standard/S4-01/{test_model_persistence.py,model-route-contract.json}`、`backend/tests/{test_standard_contracts,test_model_budget_mysql}.py`、`frontend/src/types/modelRoutes.ts`、`scripts/model_route_contracts.py`。
- `6893a73`：实际 Edge/FastAPI/ORM 配置往返测试 `backend/tests/test_model_browser_integration.py`。

配置读写与固定模拟探测已注册。写回执与配置同事务提交，重放再授权；当前权限使用 operations/read/manage，不依赖主角色。预算账本按批次行锁串行预留/结算，未知结果不自动释放。运行 checks 未注册；真实探测与旧网关真实请求仍阻断。

## Task 状态

| Task | 实际状态 | 出口限制 |
| --- | --- | --- |
| S4-01 | 部分完成，未验收 | 安全原语、配置持久回执、预算账本及并发验证已交付；批准范围适配器、全输入分类与真实网关执行链未接入。不能将 schema 或账本等同于完整调用链 |
| S4-02 | 页面与配置联调通过，首批总体未验收 | 配置新建/刷新回读/模拟探测/停用已由真实浏览器直连 FastAPI+隔离 SQLite 验证；实际供应商与运行核验链未接入 |
| S4-03 | 未开始 | 必须先通过首批联合验收；届时建立持久运行所有者/Task/证据关联 |
| S4-04 | 未开始 | 同上；现有独立展示面板不是主控和记忆界面已交付 |

## 验证与证据

- backend：Standard 环境 `TC_STANDARD=m0`，`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`；`uv run ruff check .` 最终通过。新增业务代码使用异步 ORM，无手写业务 SQL。
- 集成首轮 `uv run pytest -q`：491 通过、16 跳过、1 失败。进程在端点清单补丁写入前已加载旧断言，失败为新增三端点未纳入清单；修订后的 45 项专项已通过，原 `.standard-local/m4-full.xml` 保留，不改写为全量通过。
- 修订后完整复跑 `uv run pytest -q --junitxml=../.standard-local/m4-full-retry.xml`：493 通过、17 条件跳过、0 失败，51 个上游弃用警告。该轮收集后新增的浏览器专项单独运行 1 通过，不冒称其已包含在 493 中；MySQL 并发及双库迁移在专门启用条件后分别运行通过，不将默认跳过记作实测通过。
- `uv run pytest tests/standard/S4-01 tests/test_standard_contracts.py -q`：45 通过；包括真实 FastAPI/ORM 的合成 SQLite HTTP 测试（不是 Mock API 响应、不是 MySQL HTTP 联调）。自定义运维角色可读写，无授权主角色管理员拒绝。
- `TC_MODEL_BROWSER=1 uv run pytest tests/test_model_browser_integration.py -q`：修复后 1 通过。真实 Edge 直连随机本机端口的 FastAPI 与隔离 SQLite，不拦截伪造 API 响应。自定义运维角色新建、刷新持久回读、零网络模拟探测、停用成功，实测 viewport=1920×1080、DPR=1、scale=1。首轮停用已成功但测试成功文案括号不匹配而失败，改查“重新启用”按钮后通过，两份 XML 均保留；新增测试文件为 `backend/tests/test_model_browser_integration.py`。
- `TC_MIGRATION_DRILL=1 uv run pytest tests/test_standard_migrations.py -q`：2 通过；真实临时 MySQL/PgSQL，空库直升和旧数据升级最终结构一致，临时容器由测试清理。
- `TC_MIGRATION_DRILL=1 uv run pytest tests/test_model_budget_mysql.py -q`：修复后 1 通过；真实临时 MySQL，竞争预算仅一个成功，同键重放/重复结算无重复扣款。首轮 1 失败是错误复用旧版造数到最新结构，触发通知唯一键；修正为旧版造数再迁移，失败报告未覆盖。
- `uv run python ../scripts/model_route_contracts.py --check`：通过。M1 原始快照未修改，现有 Lite 契约继续校验。
- frontend：`pnpm lint`、`pnpm tsc --noEmit`、`pnpm test` 20 项、`pnpm build` 通过。首次 build 与 Playwright 启动因系统 TEMP 的 esbuild 文件删除权限失败；指定项目 `.standard-local/build-temp` 为 TEMP/TMP 后复测通过。构建仍有既有大分包提示。
- `pnpm exec playwright test tests/e2e/S4-02`：4 通过；`pnpm exec playwright test`：26 通过。真实 Edge，合成接口响应；专项断言 screen/viewport 均为 1920×1080、devicePixelRatio=1、visualViewport.scale=1。模拟与真实探测展示均为测试响应，截图中的“真实探测通过”不代表发生真实调用。
- 已人工查看 routes-ready、probe-and-checks 两张截图，无横向溢出，未知价格与多币种分开、停用和待人工复核状态明确。其他状态由浏览器断言覆盖；不宣称每张截图均人工查看。
- 已人工查看 `.standard-local/m4-browser-api.png` 的真实 API 联调截图：合成 HR 的自定义权限、敏感本地配置、停用 v2、未知价格与模拟非真实连通性标记均显示正确。
- 本地证据（未入库）：`.standard-local/m4-incremental.xml`、`m4-migrations.xml`、`m4-budget-mysql.xml`（失败）、`m4-budget-mysql-retry.xml`（通过）、`.standard-local/browser/e2e-S4-02-*/*.png`。
- 浏览器实际 API 证据为 `.standard-local/m4-browser-api.xml`（首轮文案断言失败）、`m4-browser-api-retry.xml`（通过）、`m4-browser-api.png`。测试使用真实签名的合成账号与测试库，未对外部供应商发请求。
- 本次只启动 Standard Core 并保留业务卷，已执行 MySQL 升至 `0005_mysql_model_execution`，回查 MySQL 与 PgSQL 两迁移链均 ready。Lite/Dify 无启停或改动。
- 全部测试结束后已执行 `scripts/standard.ps1 stop Core`，Standard 容器停止、卷保留。没有遗留本次测试 HTTP 服务或临时数据库容器。

## 未测与剩余接线

1. 服务端实际端点目录默认空。仅服务器可以绑定 `app.state.model_endpoint_registry`，测试 Synthetic 目录不是可用供应商配置；浏览器从不接收密钥或私有 URL。
2. 预算账本接受服务器提供的 scope digest，批准范围的权威验证与执行适配器尚缺；目前无真实调用入口消费该预留，不宣称端到端批准范围已绑定。
3. 全输入授权分类须覆盖历史、缓存、工具、OCR、embedding、rerank 和衍生结果，再接入网关。当前 legacy 真请求统一阻断；签名与 Mock 行为兼容不等于真实调用兼容已通过。
4. 运行核验要在 S4-03 建立真实持久映射后接线，不能将任意 Task/AICallLog ID 当作运行。生成清单 registered=false 指全集未齐，registered_paths 列出可用子集。
5. 尚未触发真实模型或真实供应商连通性、未跑冻结 660 集、未做生产并发/性能/部署验收。没有修改冻结资料、Lite 标签、Dify 或生产 ACCESS_POLICY_ENABLED 默认值；未发布、推送。

## 契约提案处理

配置专用回执与预算预留提案已由主协调落实为代码和迁移。运行所有者关联保留到 S4-03，不注册假实现。无需前端修补指令；当前未发现需要 Antigravity 改动的明确失败。
