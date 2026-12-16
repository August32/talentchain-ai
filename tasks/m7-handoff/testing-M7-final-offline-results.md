# M7 剩余门禁集中检查报告（`c044fa7`）

- **测试执行方**：Antigravity（独立测试执行，零生产源码/契约/锁文件/默认配置改动，零真实外发与付费）
- **主仓工作目录**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **主仓分支 / 基线提交 SHA**：`codex/standard` @ `c044fa7ce37b3474ac0a88171bcbba3309a9777c`（`test(m7): archive passing succession and training joint checkpoint`）
- **检查日期**：2026-12-16
- **结论门禁**：
  - **门禁 2（`app/workers/training.py` 真实 `tick` 与 `run(once=True)` 隔离入口）**：**3/3 全部通过**。
  - **门禁 1（真实 `RoutedExecution` + 本地 `httpx.MockTransport`）**：**1/2 通过、1/2 真实失败（已保留原始失败，未跳过/未提交外层事务绕过）**——外层 MySQL 持未提交写锁时，`RoutedExecution.execute -> reserve()` 在独立 MySQL 会话写 `budget_batches` 触发隔离 SQLite 跨连接写锁冲突（`sqlite3.OperationalError: database is locked`）。
  - **M7 仍未进入生产验收，不进入 M8**；Core 实库、全后端最终整库及上述 `RoutedExecution` 事务边界均待 Codex 评估修复与协调者放行。

---

## 1. 两项新增门禁的具体断言与结果

### 1.1 门禁 1：真实 `RoutedExecution` + 本地 `httpx.MockTransport`（`backend/tests/standard/S7-03/test_routed_execution_training.py`）
- **实现边界**：直接接入生产 `app.services.model_routes.execution.RoutedExecution` 与真实 `BudgetBatch` / `ModelRoute` / `ModelExecutionApproval` / `ModelDispatch` ORM 持久层；通过局部 `monkeypatch` 将 `app.ai.llm_gateway.get_settings` 切为 `Settings(ai_mock_mode="false")`，传输端仅使用本地 `httpx.MockTransport`（`https://synthetic.local`），无真实网络套接字、无真实密钥/供应商端点，且未复制简化版 `RoutedExecution`。
- **用例 1（通过）** `test_routed_execution_blocks_unapproved_budget_or_scope_before_transport`：
  - `BudgetBatch.status="pending"`（未批准预算）与不存在的 `approval_id=999999`（未批准来源）调用 `draft_plan` 均抛出 `AppException`，本地 `httpx.MockTransport` 调用次数严格为 `0`（`transport_calls == []`），且 `TrainingPlan == 0`。
- **用例 2（真实失败，交回 Codex）** `test_routed_execution_local_transport_training_and_succession_with_outer_writes`：
  - **失败原因**：外层事务执行 `await ctx.skill("skill_training_plan", rate=True); await mysql.flush()` 与外层 PG `GrowthEvent` + `flush()` 后调用 `draft_plan(..., succession_id=draft_id)`，在未提交外层事务的情况下触发真实跨连接写锁冲突：
    - 异常：`sqlalchemy.exc.OperationalError: (sqlite3.OperationalError) database is locked`
    - SQL：`UPDATE budget_batches SET reserved=?, updated_at=?, row_version=? WHERE budget_batches.id = ? AND budget_batches.row_version = ?`
    - 关键调用栈：`draft_plan` (`training_service.py:50`) -> `evidence.prepare` (`evidence.py:74`) -> `succession_source` (`evidence.py:40`) -> `matching.service.get_draft` (`service.py:322`) -> `matching.service.succession` (`service.py:125`) -> `matching.engine.freeze` (`engine.py:473`) -> `LLMGateway.embed` (`llm_gateway.py:395`) -> `RoutedExecution.execute` (`execution.py:102`) -> `budget.reserve` (`budget.py:60`, `await db.flush()`)。
  - **架构与数据库限制说明**：
    1. 隔离 SQLite（`aiosqlite`）为单文件单写者锁：任何时刻外层 `ctx.mysql` 持有未提交写事务（例如 `drafting.py:49` 的 `ctx.skill("skill_training_plan", rate=True)` 或审批路径的 `HITLApproval` 写入），而内层 `RoutedExecution.execute()` 按设计打开独立 `world.mysql` 会话执行 `reserve()` + `commit()`（在 `matching.freeze` 的 `embed` 与 `training_coach` 的 `structured` 均会发生），都会在 SQLite 上立即锁死。
    2. 在实库 MySQL InnoDB 下虽为行级锁（`skill_components` 与 `budget_batches` 属不同表），但外层仍会在 90s 模型调用期间长时间持有 MySQL 事务写锁并嵌套独立 `RoutedExecution` 提交；建议 Codex 评估是否在进入 `RoutedExecution` 之前延迟外层 `ctx.skill` 写入、或将 `RoutedExecution` 预算预留/模型调用与外层写事务解耦，并在实库 MySQL 环境下独立验证。
  - **重要边界区分**：即使后续本用例通过，也仅证明「**`RoutedExecution` 真实服务 + 本地 `httpx.MockTransport` 传输**」跑通，**不代表真实外部供应商端点、密钥或公网调用已验证**。

### 1.2 门禁 2：`app/workers/training.py` 真实 `tick` 与 `run(once=True)`（`backend/tests/standard/S7-03/test_training_worker.py`）
- **实现边界**：全部成功路径均基于真实冻结试卷、有效 `AssessmentReport`、冻结岗位/课程与独立 HR2 审批激活的 `active` 计划（零裸旧计划）；在隔离 SQLite（MySQL+PG 双工厂）与测试进程局部 `Settings(access_policy_enabled=True)` 下执行，未改任何默认配置文件。
- **用例 1（通过）** `test_training_worker_tick_dedup_non_overdue_and_state_invariants`：
  - 到期 `active` 计划连续执行两次 `training_worker.tick(world.mysql, world.pg)`：仅生成 **1 条** 本人 `Notification`（`receiver_user_id == 3`，`event_key == f"training-overdue:{overdue_plan_id}"` 稳定），计划状态转为 `overdue`；
  - 同批未到期 `active`、已完成 `completed`、未生效 `draft` 计划均 **0 条** 通知且状态不被误改；
  - 员工 `radar_scores` 与正式 `talent_level` 保持不变。
- **用例 2（通过）** `test_training_worker_isolates_disabled_blocked_revoked_and_drifted_plans`：
  - 局部启用 `ACCESS_POLICY_ENABLED=true` 并初始化 `"m0"` 角色与 `UserRoleBinding`，验证 4 类受限/漂移场景：**禁用账号**（`is_active=0`）、**`AuthEpoch.blocked_by` 封锁**、**撤销 `training:read` 授权**、**冻结课程内容漂移**均 **0 条** 新增通知；
  - 同批排在末尾的合法员工到期计划仍正常收到 1 条通知，证明单个受限计划不会导致整批漏跑。
- **用例 3（通过）** `test_training_worker_run_once_isolated_entry_and_engine_cleanup`：
  - 通过本地 session 工厂与受控 readiness 替身调用 `await training_worker.run(once=True)`，确认完成 1 次 `tick`（生成 1 条本人逾期通知）并调用 MySQL/PG 两个引擎的 `dispose()` 清理；
  - **边界声明**：本用例为隔离入口测试，**不声称 Standard 真实独立 Worker 进程已在实库运行**。

---

## 2. 执行命令、退出码与证据清单

环境：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`、`PYTHONUTF8=1`，`workdir=C:/Users/Windows/Desktop/TalentChain_AI_2026/backend`。

| # | 命令 | 退出码 | 结果摘要 | 证据文件 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `uv run ruff check .` | `0` | All checks passed | 终端实测 |
| 2 | `uv run pytest tests/standard/S7-03/test_training_worker.py -q` | `0` | **3 passed / 0 failed**（16.88s） | 终端实测 |
| 3 | `uv run pytest tests/standard/S4-01/test_execution_chain.py tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-final-offline.xml` | `1` | **65 passed / 1 failed / 1 skipped**（120.17s，1 上游 `vanna` warning） | `.standard-local/m7-final-offline.xml` |

---

## 3. 失败 / 跳过 / 未测与费用汇总

- **失败（1 项，保留原始失败）**：
  - `tests/standard/S7-03/test_routed_execution_training.py::test_routed_execution_local_transport_training_and_succession_with_outer_writes`（外层 MySQL 持未提交写锁时，`RoutedExecution.execute -> reserve()` 在隔离 SQLite 触发 `database is locked`）。
- **跳过（1 项）**：
  - `tests/standard/S7-01/test_live_db_race.py`（opt-in `TC_ASSESSMENT_LIVE=1` 实库并发测试）。
- **未测项（不冒充生产验收）**：
  - 真实外部模型供应商端点与密钥调用（本批仅用本地 `httpx.MockTransport`）；
  - Standard Core 实库（MySQL / PostgreSQL / Redis）并发锁与独立 `workers/training.py --once` 实库运行；
  - 全后端最终整库回归；
  - 既有 2 条真实浏览器与 44 项前端回归无源码变更，保留 `f751817` / `9f92bd6` 通过证据。
- **外部调用与费用**：零外部网络请求，费用 `0`。
