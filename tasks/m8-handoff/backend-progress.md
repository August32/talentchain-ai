# S8-01 后端进度

基线2924e77，codex/m8-backend；仅S8-01获准。根目录无README.md，已读tasks/m8-handoff/README.md与AGENTS入口及00/01/03/06/07相关规范、M7验收、当前模型与analytics_m8契约。

## 实查差距
- dashboard/metrics及exports创建/下载是503占位；stream拒绝scope/previous_message_id。
- Vanna已有只读PG、SQLGlot递归范围注入、一次脱敏修复与M4网关；未有程序口径复算。
- 历史问数读取缺少来源重验；同步报告保存磁盘文件但只返回字节，存在无主文件。
- 共享ledger只接受backup/verify/restore_drill/expire，授权为admin operations/manage；不能直接复用此策略替代analytics/export。

## 共享接线精确提案（待协调者接入）
1. tasks ledger/worker新增analytics_export分支，按原actor/auth_epoch重新构造Context，校验analytics read+export和消息来源；plan绑定session_id/message_id/query_id/format/title及请求hash，使用actor+Idempotency-Key唯一任务键，冲突409。禁止借用operations/manage管理员权限。
2. 调用独占services/analytics报告处理器，目标PG ExecutionReceipt按execution_key幂等；任务回执result_refs仅存授权下载URL，不公开存储路径。下载/重放重验actor、scope、source/query版本，撤权清文件/正文/图表。
3. chat_service.begin在ask_data装配history前调用独占analytics历史重验器；streaming.persist即使legacy也保存analytics_source。当前仅access非空才保存source。SSEChartDataPayload若忽略额外字段须保留analytics_result附加数据（README允许，但当前类型未显式声明）。

费用0；无外发/服务启停/迁移/push/部署；未推进03/05。当前不是完成交付。

## 第一增量（非S8-01交付完成）
已实现：结构/梯队当前时点ORM统计，按服务端analytics/page授权集合过滤、字段拒绝、部门/在职(in_service)/后备筛选、程序分母与占比；历史快照缺失返回unavailable，自定义分母先澄清；同会话已完成消息继承显式未覆盖条件；历史来源不符清正文/SQL/图表；同步报告按原口径与当前export授权复算，不一致拒绝，并移除无主磁盘保存。

共享阻塞仍在：SSEChartDataPayload会丢弃analytics_result附加字段，需协调者显式添加；chat_service历史预检及source持久化也需接入（独占入口目前禁止把历史统计喂给旧模型链，chart_payload保存analytics_source兜底）。异步任务仍503，不能在没有共享ledger/worker分支时创建永不处理任务。九宫格/缺口/继任/培养成效暂明确unavailable，未伪造指标。自然语言追问解析尚未完成，结构化scope路径先行。03/05未启动。

验证：TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime。backend uv run ruff check .初轮4行长失败，format后通过；新增report import排序失败已--fix，再次全backend ruff通过。uv run pytest tests/standard/S8-01 -q最终9 passed in 0.25s（本地受控依赖，非实库证据）；初轮6 passed。uv run pytest整库仍在执行，已出现失败，未称全绿。保留pytest_asyncio默认loop scope warning。不启动基础设施，不改skip/断言/锁/共享文件，费用0。

最终头补充：联合契约+S8专项13 passed, 1 warning in 9.13s；撤权渲染/Word PDF图表回退2 passed, 1 warning in 10.25s；ruff最终All checks passed。保留get_storage_provider公共导入用于既有调用者/测试注入兼容，但同步导出不会保存无主文件。上述测试使用本地合成/受控替身，不是实库或模型质量验收。

追问增量：支持不经模型的学历/部门/职级/月维度明确变更；多维度歧义、无时间基线的去年同期、未知追问先澄清，不默默沿用旧结果。S8专项最终13 passed in 0.26s，ruff通过。整库旧进程采集于该追问增量之前，仍在执行且至少3失败；不能用于声明最终头全绿。
