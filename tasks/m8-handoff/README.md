# M8 协调与依赖门禁

2026-12-16，用户批准沿用独立后端 Codex 完整包和 Antigravity 前端完整包。本会话接管主仓、共享契约、基础设施、审查合并及验收单写权；原会话及 M7 协调停止主仓写入。起点01e6089，旧工作树均保留。

## 状态与共同契约

S8-01/02及S8-03/04按用户轻量快推要求通过本地合成数据检查点，当前放行最后S8-05/06。M8未整体验收，不进入M9。证据和未测范围见对应acceptance-S8-01-02与acceptance-S8-03-04记录。

微观真理源：backend/app/schemas/analytics_m8.py、现有 Models/Alembic/OpenAPI 与 frontend/src/types/analyticsM8.ts；生成/漂移检查 scripts/analytics_contracts.py --check。不改M1快照。

下表保留最初准备状态；当前驾驶舱、结构化stream和异步报告创建/下载已实现，报告专用Worker为python -m app.workers.analytics（仅协调者可启停）。Redis独立报告Worker本轮未实测。第二组共享类型已准备，见frontend-S8-04-antigravity.md。

| 接口 | 首批协议 | 最初准备状态 |
| --- | --- | --- |
| POST /api/v1/ask-data/stream | AnalyticsAskRequest，兼容question/session_id，新增scope/previous_message_id；SSE仍meta/step_status/citations/chart_data/delta/done/error | 旧请求可用，新口径明确拒绝，待后端实现 |
| GET /api/v1/dashboard/metrics | AnalyticsScope查询参数 → ApiResponse[AnalyticsResult] | 已声明OpenAPI，50302占位，不是完成 |
| POST /api/v1/ask-data/export | 原AskDataExportRequest → 附件 | 旧同步导出保留 |
| POST /api/v1/ask-data/exports | AnalyticsExportCreate + Idempotency-Key → ApiResponse[TaskReceipt] | 已声明OpenAPI，50302占位；实现时必须接既有任务回执与幂等守卫 |
| GET /api/v1/tasks/{id} | 既有TaskDetails，result_refs引用授权下载地址 | 既有接口，新增报告处理器待接 |
| GET /api/v1/ask-data/exports/{task_id}/download | 每次重验身份、范围、来源/口径版本 → 附件 | 已声明OpenAPI，50302占位 |

scope只是查询意图，不授予权限。追问未提供项继承当前可见口径，跨会话/消息不允许；缺历史与澄清不返回伪0。AnalyticsResult的query_id、scope、data_as_of及limitations绑定同一结果；统计结果可嵌入chart_data附加字段，禁止新造SSE事件。驾驶舱日期筛选映射start_date/end_date，部门映射department_id。前端沿用已有响应信封/错误处理，不直接接数据库。03/04和05/06契约在其门禁前由协调者硬化，Worker不能自行改共享类型。

## 差距审查

已有Vanna SQLGlot护栏、PG只读依赖、授权投影、受控模型、同步导出及会话；缺持久口径/澄清、复算输出、驾驶舱第二视图和异步报告链。现有data_decision.py归S8-01后端增补授权。已有助手运行/记忆/取消协议必须复用，不另起无限制工具链。FR-718限定四个MCP工具search_talent、search_job、search_policy、query_metrics；03表首行包含两工具，trace_graph仅内部，不扩成第五个公开工具。

## 基础设施与证据

仅协调者启停Standard/升级迁移/写Models与共享Schema、router、Context、capabilities、Tokens、锁及docs。TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，uv=$HOME/.local/bin/uv.exe。先预检资源，不关用户应用。迁移先备份核验，实库版本以ready实测，不凭历史。仅合成数据、外部费用0，不访问真实供应商、不推送/部署/生产发布，不改生产ACCESS_POLICY_ENABLED。Dify05阶段允许Standard独立隔离Workflow按脚本预检启动，不碰D:/Dify实例/卷/流程/账号/密钥；资源或供应商阻断必须明确保留，不能用mock冒充三真实流程。

M7证据仍以tasks/m7-handoff/acceptance-M7-20261216.md为准：59专项/2 opt-in跳过，MySQL/PG受控事务1通过及预算负向另1通过；前端44/44和2真API浏览器为分轮。最终头未跑整库，SQLite预算单写者原失败保留。真实供应商/660质量/生产性能未验收，Standard停留卷。

交付必须包含文件、SHA、命令与原结果、失败/跳过、受控或真实服务、证据路径、费用及契约提案。后端ruff/pytest，前端lint/tsc/test/build/Playwright；1920×1080、100%缩放，适用AI全部状态。轻量专项不能声称全量全绿。最终逐项核验S8-01～06、E08、E09及三Dify流程。
