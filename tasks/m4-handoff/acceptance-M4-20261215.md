# M4 项目内轻量验收 · 2026-12-15

**结论：M4 四项任务按用户明确要求的轻量口径完成。** 本结论针对合成数据、程序安全门禁、界面和隔离联调，不是生产上线或真实模型质量批准；不进入 M5。此前的[首批拒绝记录](acceptance-first-batch-20261215.md)和[集成检查点](integration-checkpoint-20261215.md)保留为当时结果。

## 四项任务

| Task | 完成内容与验收证据 |
| --- | --- |
| S4-01 | 服务端最终载荷摘要绑定、来源重验与保守敏感分级；持久批准范围、预算预留、调用占用与回执；同域选择、共享尝试上限、一次格式修复；超时不释放不明费用；同键重放不再调用。网关structured/stream/embed/rerank可注入受控执行器，默认无批准仍阻断。竞争预算只一个请求进入合成传输、重复结算与重放无重复扣款；固定探测已走相同批准执行链。数字/证据/独立复核原语保留，未独立复核仍待人工 |
| S4-02 | 模型配置、端点元数据、未知价格/多币种、固定探测及复核差异界面已合并。配置409不自动覆盖、切号清理与取消通过。真实Edge→FastAPI→隔离SQLite配置新建、回读、模拟探测、停用通过；页面无密钥与私有上游URL |
| S4-03 | 持久AssistantRun按主体、授权代次和Session绑定，关联真实Task；主控调用档案、测评、匹配、培养、限定授权统计图，最多5子任务/8业务调用/2检索，失败尝试与受控重试计入额度；重复无进展步骤停止。检查点可继续，移除对象/删除记忆使迟到结果失效。工作内容结束清理、会话记忆2小时、偏好枚举可纠正、任务按检查点恢复；复用历史需同会话/同对象且重新授权，删除后不会从旧ChatMessage回填。匹配→培养预览→明确确认→真实pending审批草稿通过，未自动派发 |
| S4-04 | 全局助手复用现有抽屉、按钮、流式及核验组件；运行详情、版本化来源、标签、记忆查看/删除/偏好纠正/关闭、错误恢复和检查点继续可用。真实浏览器验证停止后不假done、移除标签清空旧结果；切账号及权限核验失效时取消并清空状态。仅PC 1920×1080、100%缩放 |

## 提交与主要修改文件

- `337a866`：执行范围与预算调度。`backend/app/services/model_routes/execution.py`、`backend/app/models/model_execution.py`、`backend/alembic/versions/mysql/0006_mysql_model_scope.py`、网关/Context与专项测试。
- `41e9c69`：主控、记忆、共享契约及界面。`backend/app/models/assistant.py`、`backend/app/schemas/assistant.py`、`backend/app/services/assistant_service.py`、`backend/app/api/v1/assistant.py`、`backend/alembic/versions/pgsql/0004_pgsql_assistant.py`、`backend/app/services/model_routes/{api,authority,execution}.py`、`backend/app/ai/agents/data_decision.py`、`backend/app/ai/prompts/model_probe.yaml`、Context、capabilities和路由注册。
- `85eee66`：`backend/app/ai/supervisor/__init__.py` 五图适配器。
- 最终停止栅栏：网关四入口与每次受控尝试前重新检查运行/记忆有效性，移除标签后连模拟embedding也不会再执行。收尾专项另计17通过，`.standard-local/m4-stop-guard-final.xml`；不把这17项与联合98项相加冒称为不同测试数。
- 前端：`frontend/src/components/assistant/AssistantPanel.tsx`、`frontend/src/services/assistant.ts`、`frontend/src/components/layout/AppShell.tsx`、`frontend/src/pages/skills/RunChecksPanel.tsx`、生成类型`assistant.ts`/`modelRoutes.ts`及S4-02专项。生成器`scripts/assistant_contracts.py`、`scripts/model_route_contracts.py`及后端端点清单同步。
- 新增测试：`backend/tests/standard/S4-01/test_execution_chain.py`、`backend/tests/standard/S4-03/{test_assistant,test_m4_migration_contracts}.py`。只提交本会话负责的内容，Worker与旧M2/M3工作树未覆盖、删除或硬重置。

## 本轮验证

- Standard Python：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`，使用`$HOME/.local/bin/uv.exe`。`uv run ruff check .`、两份生成契约的`--check`、`git diff --check`通过。新增业务使用异步ORM，未引入手写业务SQL。
- 联合轻量命令：`TC_MODEL_BROWSER=1 uv run pytest tests/standard/S4-01 tests/standard/S4-03 tests/test_standard_contracts.py tests/test_ai_engine.py tests/test_model_browser_integration.py -q`，**98通过、0失败**，1条上游Pydantic弃用警告；本地`.standard-local/m4-acceptance-final.xml`。
- 包含原网关/AI兼容性抽验、S4-01完整专项、主控与记忆、接口基线、两项真实Edge/API测试及两份新增迁移的ORM结构对照。迁移对照是离线DDL/元数据核验，不能当作物理数据库升级演练。
- 前端`pnpm lint`、`pnpm tsc --noEmit`、`pnpm test`20项、`pnpm build`通过。TEMP/TMP沿用项目`.standard-local/build-temp`；保留大分包提示。
- `pnpm exec playwright test tests/e2e/S4-02`：4通过。真实Edge、合成API响应，1920×1080、DPR=1、缩放1。未重跑所有旧页面的完整浏览器套件，历史26通过仍为历史结果。
- 两项真实浏览器API联调使用随机本机端口、实际FastAPI和隔离SQLite；接口没有用拦截响应冒充后端。配置链与助手链均通过。助手链覆盖运行完成、删除记忆、偏好纠正、关闭记忆、停止生成与移除标签。模型响应为明确标记的模拟模式；不是真实供应商连通性证据。
- 截图本地`.standard-local/m4-assistant-live-completed.png`和`m4-assistant-live.png`，已人工查看布局与结果状态；配置截图保留。实际视口1920×1080、DPR=1、visualViewport.scale=1。

## 历史失败与修复

首批实现未接执行链，原验收拒绝有效，后由本轮代码补齐。此前完整回归491通过/16跳过/1失败，修订后493通过/17跳过，不改写为本轮全量结果。原预算演练造数唯一键失败、原浏览器文案断言失败均保留。

本轮开发过程曾有测试夹具申请不支持的资源动作、SSE阶段名不符合旧枚举、暂停原因被清理、前端hook返回值误用、离线迁移测试错误比较列顺序等失败，均修正后再测；报告保留在`.standard-local/m4-supervisor*.xml`、`m4-light-final.xml`等文件。没有删除失败样本或以跳过代替修复。

## 明确边界

1. 未调用真实付费模型、未验证真实供应商质量/可用性；没有默认注册实际供应商传输或批准任何批次。固定live探测分支使用合成传输验证，默认缺批准或通道时仍blocked。批准范围由服务器持久记录校验，浏览器不能自行批准。
2. SourceAuthority对完整内容采取保守敏感分级，不靠手机号扫描判公开。实际云端公开数据接入仍须服务器提供相应权威来源与批准范围；本轮不默认向云端发送业务材料。OCR、历史、工具、偏好和派生内容都必须进入最终批准载荷；缺来源或载荷变化停止。
3. 本轮不启动Standard服务：此前预检因可用RAM约1.4GiB拒绝启动，不绕过、不关闭用户应用。新增MySQL0006/PgSQL0004尚未在保留业务卷上执行；Standard仍停止、卷保留。下次实际启动业务前必须完成两库迁移及ready检查。Lite/Dify未启停或改动。
4. 未跑生产并发、Linux实机、性能门槛或灾难恢复。既有真实MySQL预算并发证据来自上轮账本测试；新执行链竞争场景在隔离SQLite与可计数合成传输验证，不冒称为MySQL端到端并发。
5. 未使用冻结660条调参、改写或做模型评测，未改M1原快照、Lite标签或生产ACCESS_POLICY_ENABLED默认值，未发布、推送。
6. 主控首版以明确模块选择和确定性意图路由生成有限计划，无法处理的请求暂停或要求补充对象，不以模拟模型效果宣称通用自然语言规划质量。培养正式派发仍走既有HITL。

共享契约增量已由主协调落实为Models、迁移、OpenAPI和生成TS；本轮无待批准的契约变更提案。后续生产接入与真实模型评测单列，不改写上述轻量验收范围。
