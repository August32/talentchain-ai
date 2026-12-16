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

## 协调续派响应与处理器签名提案
整库进程43271已退出并回收，无后台遗留：exit 1，8 failed, 728 passed, 34 skipped, 52 warnings in 773.37s。失败明细：
- S3-01/test_access_services::test_export_recalculates_from_server_source_under_export_scope：get_storage_provider导入缺失（已84858a6恢复，待定向复验）。
- S4-03/test_assistant::test_cross_module_training_preview_no_dispatch：期望200实40902，缺同岗位有效测评报告。
- S7-03/test_routed_execution_training::test_routed_execution_local_transport_training_and_succession_with_outer_writes：SQLite budget_batches UPDATE database is locked。
- test_access_streams::test_export_revoked_during_render_is_not_stored_or_returned：同导入缺失，修复后独立已通过。
- test_core::test_live_four_db_infrastructure_probe：MySQL/PG/Redis unreachable（协调未启基础设施）。
- test_decision_hitl::test_ask_data_event_order_and_chart_history_and_dept_scope：历史重验清理旧SQL图表，与旧断言不符；本Worker负责补兼容重验。
- test_decision_hitl::test_invalid_dispatch_can_be_corrected_without_poisoning_checkpoint：期望400实409，测评有效性门禁。
- test_entry_authority::test_training_diagnosis_uses_training_resource：期望200实409。
未改断言/skip，无全绿声明。

处理器拟定独占 services/analytics/reports.py：async render_export(ctx, body: AnalyticsExportCreate, *, readonly=None) -> bytes。负责owned_session、completed assistant message、query_id匹配、source/epoch/scope实时重验及export/read交集、调用同步文档渲染；不自行创建Task、不commit目标回执、不保存文件。共享Worker应在目标ExecutionReceipt事务/幂等锁内调用，使用execution_key确定性文件键持久化并写result_ref；失败清理其自身文件，下载再次调用该处理器重验后返回附件。协调可选择直接存bytes或受管文件；不得把原存储路径返回前端。Worker绑定actor/auth_epoch及原请求hash，下载/重放不绕过上述函数。

## 四指标与报告处理器补齐（待协调评审合并）
新增 services/analytics/metrics.py：nine_grid/gap读取最近同空间OrgReviewCycle，复用cycles.view核对源PerformanceRecord/校准与旧/新对象授权，再与analytics read/export交集及筛选人口相交；九宫格证据缺失保留position=null。缺口按冻结编制减可见快照在职人口，明确受限集合不是全单位缺口，储备单独请求需澄清。succession读取本人同空间SuccessionCandidate，复用get_draft(record=False)逐条核对当前岗位/档案/画像/权重来源；隔离验证会话，避免旧匹配回滚破坏调用方事务/消息。training_effect复用冻结计划validate和报告history权限/来源重验，以同卷/题目版本/量规/权重/评分配置/复核状态复算delta、可比维度数和均值；不调用会写成长事件的effects端点，无写回。

新增 services/analytics/reports.py：render_export(ctx, body: AnalyticsExportCreate, readonly=None)->bytes 已实现completed/owned/session/query_id校验；复用同步渲染时audit=False，不保存文件、不ctx.save、不commit任务/目标回执。共享Worker负责其审计/受管文件/目标回执和幂等锁，下载也必须重验。结构统计亦显式取read/export交集，避免同数值但不同对象集合混用授权。summary统一图表/报告文字及空可比值处理，不把培养均值误称人口。

新增 services/analytics/history.py：validate_sql_message(ctx,message,readonly)按当前授权使用原SQL沙箱只读重跑，结果与原图表一致才保留；无来源/未完成/失权清输出。validate_message新增可选readonly；GET messages已传get_pg_readonly_db。共享chat_service.begin建议同样使用请求独立只读会话参数重验SQL历史；不提供readonly时旧SQL继续失败关闭（不直接使用ctx.pg执行SQL）。

本轮原失败保留：新增快照测试首次headers重复TypeError已修；继任调用后访问过期ORM对象MissingGreenlet已修，最终隔离验证事务。S8专项修复后19 passed, 1 warning in19.16s；联合第一轮28 passed,1 warning in31.32s；后续隔离事务/无commit处理器回归24 passed,1 warning in31.12s。最终summary空值补丁正进行最后联合回归，待追加结果。所有为合成数据、本地SQLite ORM+真实FastAPI、模型/向量受控替身，不是Standard实库验收；费用0。未启动新整库后台，原整库8失败完整保留如上。03/05未进入。

最终补记（源码7ccddb8）：backend uv run ruff check . -> All checks passed。最终联合命令（TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime）：uv run --project backend pytest backend/tests/standard/S8-01 backend/tests/test_analytics_m8_contracts.py backend/tests/test_decision_hitl.py::test_ask_data_event_order_and_chart_history_and_dept_scope backend/tests/standard/S3-01/test_access_services.py::test_export_recalculates_from_server_source_under_export_scope backend/tests/test_access_streams.py::test_export_revoked_during_render_is_not_stored_or_returned backend/tests/test_decision_hitl.py::test_report_exports_embed_png_and_support_table_fallback -q --tb=short -> exit0，29 passed,1 warning in32.86s。原整库中的两个导入缺失及旧SQL历史兼容三项已定向通过；其余五项未宣称解决。所有命令进程已退出回收，无后台遗留。下一步协调审查合并7ccddb8并接公共任务/下载链，S8-01仍需联合门禁；03/05未放行。

## S8-03 已放行并推进（基线d2b7263）
协调依据用户轻量快推授权放行03，05保持门禁。工作树起初干净，已fast-forward codex/standard到d2b7263，读取首组acceptance。未cherry-pick共享改动。

当前实现两个占位接口：ai/mcp四只读工具显式注册，search_talent按可见字段搜索并mask投影、search_job复用岗位授权、search_policy复用有效版本/文件/条款重验、query_metrics严格AnalyticsScope JSON（未知权限/SQL字段拒绝）并调用S8统计。身份/epoch/技能启停/速率与可选运行取消栅栏在执行前后重验；无模型调用，故不新增外发或绕预算调用；允许/拒绝以call_id写审计，不记录原query/结果。

ai/supervisor/briefings按“本人已完成且有checks/evidence、当前来源有效、memory_generation一致、对应技能启用且资源获准”规则触发确定性摘要，稳定key按身份/epoch/page/source版本去重；只给已授权模块入口，不执行写或复活删除对象。复用M4 owned/运行/记忆/取消机制，未改助手业务图与HITL。

测试首轮3失败为测试预期与现行响应契约不符：未知tool全局验证错误为400非422；无角色绑定employee由AccessService直接403，非空列表200。按实际安全契约修订新测试（未修改既有测试/断言/skip）。专项/必要真API正在回归。无共享Schema/Models/router/Tokens/锁/docs修改，费用0。

### S8-03 轻量交付
实现文件：backend/app/ai/mcp/__init__.py、backend/app/ai/supervisor/briefings.py、backend/app/api/v1/assistant.py；专项backend/tests/standard/S8-03/test_tools_briefings.py。本Task未改assistant_service.py/共享资产，无新增契约提案。

MCP仅四工具，Talent列表基本字段按原授权列表规则开放，phone/radar等不输出，不从任意query解析角色/SQL。空授权直接拒绝；本人范围搜索他人为空；trace_graph/写工具在Schema即拒。query_metrics的limit不截断同一统计结果的行与分母，外层仅一个统计对象。无模型/外发，所以没有独立Prompt或新增模型预算路径；以后若引入模型必须走M4，不可使用本工具链绕开其预算/来源网关。

摘要触发范围：目前仅本人已有completed检查点且有checks/results的待人工核对提醒；无历史检查点返回空，不制造主动业务推断。复用owned验证来源和身份，memory_generation变化/删除对象不复活；稳定key去重，入口只按对应资源授权产生；没有自动写/调级/审批/派发。专项不等于所有页面业务规则或真实模型摘要质量验收。

原失败：首轮3项测试错误预期（400/403与实际契约不一致）；第二轮1项停用技能HTTP预期错误（既有42301/HTTP423，已按精确契约验证）。实查修复人才投影只含MASK_FIELDS导致基本姓名/部门丢失，按既有talent list基础字段重建，并新增命中数量/不输出敏感字段及本人范围真实API断言。未修改任何既有测试。

最终命令（在backend目录等价执行；TC_STANDARD=m0, UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime）：
- uv run ruff check . -> All checks passed。
- uv run pytest tests/standard/S8-03 tests/standard/S4-03/test_assistant.py::test_run_graph_checkpoint_owner_and_checks tests/standard/S4-03/test_assistant.py::test_repeat_stops_without_false_done_and_tags_removed tests/standard/S4-03/test_assistant.py::test_memory_delete_fence_and_disable tests/standard/S4-03/test_assistant.py::test_removed_tag_during_delayed_step_never_writes_old_result -q --tb=short -> exit0，8 passed,1 warning in19.48s（vanna/Pydantic弃用警告保留）。
- git diff --check -> exit0。
全部本地合成、真实FastAPI/SQLite ORM，既有M4模型链为受控替身；新工具/摘要没有模型调用。Standard真实服务/外部MCP客户端/真实模型质量未测；按协调最新轻量要求未再跑整库，原8失败/34skip不改写。费用0，未启停服务/迁移/push/部署，无遗留进程。S8-03提交后等待协调与S8-04联合门禁，未进入05。

## S8-05 实查与公共接线提案（基线c9d4199）
已干净fast-forward并读03/04验收、原派单及workflows_m8共享类型。WorkflowVersion仅code/version_no/workflow_ref/test_status/publish_status/snapshot（无row_version），动作expected_version使用version_no并通过数据库锁串行；snapshot保存不可变code/skill/本地binding_hash/definition_hash，状态列独立更新。

拟提供services/workflows/service.py：async execute(ctx, task_id)->None（共享Worker重建原actor/auth_epoch/space Context后调用）；KIND='workflow_m8'，ControlEvent.action同KIND，task.plan绑定workflow_version_id/version_no/body/source_hash/inputs/external_run_id/hash/refs。execute单次发送前提交状态dispatching，开始事件保存external_run_id；异常未知不再POST，只允许reconcile GET。PG ExecutionReceipt按task.task_key唯一，result_ref保存经过严格校验的draft JSON，回放/读run重验来源/权限。公共Worker只需按KIND发布并调用，不允许复用admin的权限代替原actor。

本地绑定方案：SkillComponent.config_json['workflow_bindings'][workflow_ref] = {base_url:'http://127.0.0.1:28088/v1', api_key:<隔离应用key>, workflow_id:<固定历史发布UUID>, code:<三code之一>, definition_hash:<本地DSL SHA256>, deterministic: true}。只允许该本机隔离URL，禁止公网/任意端口/重定向；version snapshot冻结非敏感绑定摘要及key hash，不存密钥。Dify调用使用本地源码已支持的POST /workflows/{workflow_id}/run（固定发布版本）streaming，GET /workflows/run/{external_run_id}对账。无LLM/HTTP/插件节点，三DSL为start-code-end确定性节点，仅处理最小授权payload；输出严格等于平台规则草稿，不接受Dify自造写动作。

共享需协调接公共workers/workflows.py及队列任务路由；本Worker不修改公共Worker/Models/锁或启动服务。旧execute_workflow无绑定上下文时默认拒绝，旧skills/{code}/execute外部Dify拒绝改走版本化流程，内置核心不依赖Dify。

S8-05 DSL已就绪：services/workflows/talent_monthly.yml、department_training.yml、policy_impact.yml（JSON格式合法YAML，start/code/end无LLM/HTTP/插件）。definitions.definition_hash(code)给出绑定SHA256。无需启动我侧服务；协调可导入专用隔离应用、发布后读取固定workflow UUID，按上方workflow_bindings配置。桥接已使用指定workflow_id路径与streaming开始事件保存外部ID。

已实现service.execute(ctx,task_id)固定签名。重要存储说明：ExecutionReceipt.result_ref仅workflow_message:<id>（远小于512），草稿JSON正文存同一PG事务创建的ChatMessage，配套ChatSession绑定workflow_task_id/actor/epoch；run_view每次先重收来源再读正文，现有通用人才聊天读取因无talent_result而失败关闭，不把流程草稿作为普通人才聊天上下文。没有新增模型/迁移。公共Worker只管投递与重建ctx，未知stage不可再次执行POST，需显式reconcile。

首轮轻量3 passed,1 warning in17.66s：真实FastAPI/SQLite/Task/PG回执、Word无关；Dify传输为本地受控替身，覆盖test→publish确认→run幂等/冲突→第二版本测试发布→rollback→旧排队任务固定原ref/一回执→disable拒新run、跨账号、旧任意execute拒绝、嵌套密钥不泄露；另覆盖未知状态不重发→GET对账与三DSL代码节点本地执行。不是三条真实Dify实栈证据。正继续最小来源/错误输出守卫专项。

### S8-05 完整实现补充
代码7a12de0后补齐：动作reconcile亦持久化幂等键；run/test走技能速率限制。来源失效会清除同actor持久化草稿正文并标记source_invalid，避免恢复后复活。外部workflow_id、run id必须匹配固定绑定/已保存开始事件，total_tokens必须为0；异常输出标记测试失败且不写PG回执。README位于独占services/workflows/，公共Worker签名保持execute(ctx,task_id)。DSL文件/绑定SHA未改。

回归分轮：
- 初版生命周期/超时/本地三代码节点3 passed,1 warning in17.66s。
- 增加真实ORM培养报告/制度来源与失效清理、错误输出后首次2失败：测试直接只改PolicyVersion.repealed_at触发Immutable snapshot（已按既有规则status=retired与repealed_at同时设置，未削弱保护）；测试漏pytest导入（已补）。修复后5 passed,1 warning in20.16s。
- 共享工作流与Standard契约11 passed,1 warning in15.24s。
- SSE固定版本路径/开始事件捕获MockTransport测试单独通过；错误输出测试增加WorkflowVersion断言漏导入首次NameError，已补齐，未改业务守卫。
最终S8-05六项专项正在回归，随后补结果；上述全部真实FastAPI/SQLite/PG表结构受控ORM、Dify为本地受控替身/本地DSL节点，不是独立Dify实栈证据。真实三流程仍由协调按7a12de0中DSL导入/绑定/运行。

S8-05最终验证：backend uv run ruff check . -> All checks passed；backend uv run pytest tests/standard/S8-05 -q --tb=short -> exit0，6 passed,1 warning in17.62s；契约单独11 passed如上；git diff --check通过。测试进程均已退出，无后台遗留。没有修改公共Worker/Models/Schema/锁/docs，没有服务启停/付费/推送部署；费用0。交付范围为后端完整生命周期与三DSL，真实独立Dify三运行由协调单独记录，不将受控替身冒充实栈。此后等待S8-05/06联合检查及S9共享契约续派，不自行进入M9。
