# M4 首批并行派单

**最新状态：M4四项已完成项目内轻量验收**，见[最终验收记录](acceptance-M4-20261215.md)。执行链缺口已修复，主控、记忆与界面已交付；真实付费模型、生产性能和新增迁移实库升级未计通过。下方派单、首批拒绝与集成检查点均为历史记录，不代表当前仍未实现。M5未启动。

## 2026-12-15 集成检查点（新协调会话）

**继续验收结论：首批未通过**。本轮50项专项回归通过，但权威批准、综合分级、预算账本到实际网关执行链尚未接通，无法满足07的“竞争预算仅一次到达模型端”。修复出口及环境限制见[首批继续验收](acceptance-first-batch-20261215.md)；S4-03/04不放行。

协调与共享契约单写权已移交至 `01a27927-1ef2-76d0-94f9-522c6ba62c66`。下方派单基线记录保留，不能当作当前完成状态。

- 后端 `3361bc9`、前端 `0c29b26` 已合入主仓；两 Worker 树保持干净，未覆盖或删除。
- 主协调新增配置专用持久回执、预算预留账本与 `0005_mysql_model_execution`。GET/PUT 配置及 POST 探测已注册；真实探测明确阻断。生成清单 `registered=false` 表示四端点全集尚未注册，`registered_paths` 列出已接入子集。
- 当前服务端安全端点目录默认空；只有服务端可绑定 `app.state.model_endpoint_registry`，不会从旧 API Key/URL 推断。测试注入的 Synthetic 目录不代表实际供应商配置。
- 预算预留/结算已有真实 MySQL 并发演练；批准范围校验适配器、全输入分类到网关的执行链仍未接入。旧网关真实请求仍被阻断，不能宣称真实调用兼容验收通过。
- 助手运行所有者和证据关联须随 S4-03 建立，checks 未注册，不将任意 Task 或 AICallLog 当作运行。S4-03/04尚未开始，首批联合验收未通过。
- 验证及失败历史见本目录集成检查点报告。无付费调用、发布或推送。

用户已授权沿用“前端Antigravity、后端Codex、主会话统一契约和验收”。M3项目内轻量验收记录和限制继续有效，M4不代表生产发布或付费调用获准。

## 同一基线与任务

两分支必须从包含本派单与共享契约的同一协调提交创建。M3交付基线为750e2e1。不要在旧M2/M3工作树继续开发M4。

| 执行方 | 当前任务 | 独立工作树 | 分支 | 派单 |
| --- | --- | --- | --- | --- |
| Codex独立会话 | S4-01 模型路由和结果核验 | C:/Users/Windows/.codex/worktrees/m4-backend/TalentChain_AI_2026 | codex/m4-backend | [后端指令](backend-S4-01.md) |
| Antigravity | S4-02 模型配置和复核界面 | C:/Users/Windows/.codex/worktrees/m4-frontend/TalentChain_AI_2026 | codex/m4-frontend | [前端指令](frontend-S4-02-antigravity.md) |

主会话独占schemas/TS类型、Models/Alembic、依赖锁、API路由挂载与能力开放、Context和项目总控。S4-03/04只在本批汇合与联调通过后启动。

## 已硬化的共享边界

- Python：`backend/app/schemas/model_routes.py`。
- 前端生成类型：`frontend/src/types/modelRoutes.ts`，只能由生成器更新。
- JSON Schema/端点清单：`backend/tests/standard/S4-01/model-route-contract.json`。
- 生成及漂移校验：`scripts/model_route_contracts.py [--check]`。
- 当前13项契约专项、Ruff、前端tsc和生成漂移校验通过。端点尚未实现/注册，`models:v1`未开放；类型文件不是接口已可用的证据。

### API接入分工

| 拟实现路径 | 服务入口由后端Worker提供 | 语义 |
| --- | --- | --- |
| GET /admin/model-routes | list_routes(ctx, page, page_size) | 返回ModelRoutesView，含安全端点选项、分页和can_manage |
| PUT /admin/model-routes | write_route(ctx, body, if_match, idempotency_key, path) | body.id为空时新建一条，否则更新该条；更新必须If-Match，写入必须持久幂等；返回ModelRouteOut |
| POST /admin/model-routes/{id}/probe | probe_route(ctx, id, body, idempotency_key, path) | 固定无敏感内容，默认模拟探测；mode=live不等于已获付费授权；返回ModelProbeResult |
| GET /assistant/runs/{id}/checks | get_run_checks(ctx, id) | 返回RunChecksView，只读获准运行的核验结果；实际运行不存在时404，不伪造通过 |

Handler文件、router注册、capabilities和最终端点契约清单由主会话接入，不让Worker修改共享路由。后端Worker在`services/model_routes/api.py`暴露上述异步服务函数，缺口先提案。

`endpoint_ref`是服务端环境注册表中的不透明引用。API请求不得包含api_key、base_url、actor_id或auth_epoch。页面仅接收引用、标签、local/cloud域、能力、可用性及可空价格。价格为配置值，每百万Token计价、币种分开，未知价格不可当成0费用。

data_class用于维护路由规则；实际调用的数据等级必须由服务端根据当前授权的输入、历史、工具和派生结果确定，禁止相信客户端自报“公开”。敏感本地服务失效时云端调用必须为零，降级与重试共用尝试及预算上限。流式输出正文后不得拼接第二次生成。

目前没有独立AssistantRun ORM。运行核验须通过主会话确认的持久运行/Task关联解析所有者和证据，不能把任意AICallLog.id或任意Task.id直接当成助手运行。缺少关联时只交付核验原语和待接入说明，S4-03建立运行后由主会话接线，不注册假实现。

预算批次/调用步骤已有BudgetBatch和CallStep模型，但现有结构不自动证明并发预留与逐调用结算已经实现。若必须增加预留记录或执行键，提交最小Models/迁移提案，由主会话处理。M9批次批准UI不在本批扩大实现；无有效批准或无法估价的真实付费调用保持阻断。

## 自检与集成

后端在Standard环境运行Ruff与Pytest，重点验证超时、非法JSON、费用耗尽、并发预留、重复结算、跨域降级为零、独立复核不可用。测试只用合成数据和MockTransport，不触发付费调用。

前端执行lint、tsc、test、build和目标Playwright；1920×1080、100%缩放。覆盖等待/失败/恢复/停用/冲突、模拟与真实探测的明确区别、未知成本及转人工复核。沿用已确认技能页组件样式，不另做视觉重设计；若另选新组件则遵守DESIGN-HUB §3.5。

所有Worker只提交自己的分支，不合并、不推送、不切换主仓、不自行启动下一任务。主会话检查边界、修订共享增量、合并并做轻量联合验收，保留失败及未测项。Standard服务当前停止，不自行启停Lite/Dify或运行竞争实库演练。

## 建树命令（主会话执行）

在协调提交上：

```powershell
git worktree add -b codex/m4-backend C:/Users/Windows/.codex/worktrees/m4-backend/TalentChain_AI_2026 HEAD
git worktree add -b codex/m4-frontend C:/Users/Windows/.codex/worktrees/m4-frontend/TalentChain_AI_2026 HEAD
```

已存在的树不要重复创建，更不能删除旧M3工作树代替本操作。
