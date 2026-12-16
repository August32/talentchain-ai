# M7 完整链路缺陷修复复测报告（`ed8fd2f`）

- **测试执行方**：Antigravity（独立测试执行，零生产源码修改、零契约/锁文件修改、零外部付费调用）
- **主仓工作目录**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **主仓分支 / 基线提交 SHA**：`codex/standard` @ `ed8fd2fcc6ffca0ed69f426434c99f232c847cf8`（`fix(m7): isolate succession validation and optional assessment relays`）
- **前置提交对比**：保留原 `9f92bd6` 报告 `tasks/m7-handoff/testing-M7-training-chain-results.md` 及原失败 XML（`m7-chain-s703.xml`、`m7-chain-existing-baseline.xml`），未改写任何历史记录
- **复测日期**：2026-12-16
- **结论门禁**：**本批修复验证通过 2/3 项（Ruff E501 全部通过、Assessment 接力故障隔离全部通过、隔离会话 PG 事务保全在隔离单元下通过），但完整 HTTP E06→E04 链路仍被新暴露的真实后端跨连接写锁缺陷阻断（`sqlite3.OperationalError: database is locked`）；M7 仍未验收，不进入 M8。**

---

## 1. 检出的真实后端缺陷与交互边界（需交回 Codex 修复，测试未私改源码）

### 1.1 【阻断缺陷】`evidence.py:23-41` (`succession_source`) 隔离会话内 `skill_job_match` 写 `call_count` 触发跨连接写锁死锁（HTTP 500）
- **复现用例**：`tests/standard/S7-03/test_training_chain.py::test_e06_to_e04_full_chain_same_talent_and_retest_effects`（`POST /api/v1/training/plans/generate` 携带 `succession_candidate_id`）
- **异常栈关键路径**：
  1. 外层请求 `app/services/training/drafting.py:49` 执行 `await ctx.skill("skill_training_plan", rate=True)`，在外层 `ctx.mysql` 上修改 `skill_components.call_count` 并持有未提交写锁。
  2. `draft_plan` -> `evidence.py:74` 调用 `await succession_source(ctx, candidate_job_id, succession_id, owner=True)`，新开独立 `AsyncSession(bind=ctx.mysql.bind)`（`isolated.mysql`）。
  3. `matching/service.py:121` 执行 `await ctx.skill("skill_job_match", rate=False)`——即使 `rate=False`，`Context.skill()` 仍对 `isolated.mysql` 的 `skill_components` 自增 `call_count += 1`。
  4. 紧接着 `matching/service.py:122` -> `matching/engine.py:79` 执行 `await ctx.mysql.get(Position, job_id)`，触发 `isolated.mysql._autoflush()`，发出：
     `UPDATE skill_components SET call_count=?, updated_at=CURRENT_TIMESTAMP, row_version=? WHERE skill_components.id = ? AND skill_components.row_version = ?`
  5. 外层 `ctx.mysql` 与内层 `isolated.mysql` 同时持有写事务：在 SQLite 上立即抛出 `sqlalchemy.exc.OperationalError: (sqlite3.OperationalError) database is locked`（HTTP 500）；在实库 MySQL 上同样属于冗余无效写入（`isolated` 随后 rollback）并存在行锁竞争风险。
  6. 同一机制在 `approved_plan` -> `evidence.validate(ctx, row)` 审批执行路径下也会触发（审批前外层 `ctx.mysql` 已写入 `HITLApproval` / `AccessMutationReceipt`）。
- **建议修复方向（供 Codex 参考）**：
  - `matching/service.py:succession(..., rate=False)` 在只读重验模式下仅校验 `skill_job_match` 启用状态而不写 `call_count`（例如 `ctx.skill(..., rate=False, record=False)` 或在 `isolated` 会话上禁用 `skill_components` 写计数）；或在调用 `succession_source` 前保证隔离会话对 MySQL 完全只读不产生任何 dirty flush。

### 1.2 【次级交互边界】未预先生成 `PositionVersion` 的岗位在 `evidence.prepare()` 触发 `capture` 后会改变 `source_signature`
- **发现过程**：在 `tests/standard/S7-03/test_evidence_isolation.py` 中，若岗位在保存继任草稿前未曾执行 `capture("position", ...)`（`current_version_id` 与当前字段不一致），`evidence.prepare()` 第 77 行调用 `capture(ctx.mysql, "position", job, ...)` 会新建 `PositionVersion` 并更新 `job.current_version_id` 与 `row_version`；提交后 `evidence.validate()` 重算 `matching/engine.py:382` `source_signature`（对 `Position` 全列求哈希，含 `current_version_id` / `row_version` / `updated_at`），导致 `saved_snapshot_hash != current["snapshot_hash"]` 并报 `409 继任来源投影已变化，请重新生成培养计划`。
- **说明**：生产路径通过岗位编辑接口保存时会同步 `capture`，但在种子/测试或历史未版本化岗位上会触发此 409；建议 Codex 评估是否在保存继任草稿（`create_draft`）时先确保岗位 `capture`，或让 `source_signature` 排除纯版本号/时间戳抖动列。

---

## 2. 本轮新增与升级的测试文件（零源码/契约改动）

1. **新增 `backend/tests/standard/S7-03/test_evidence_isolation.py`**（1 项，已通过）：
   - `test_evidence_prepare_and_validate_preserve_outer_pg_writes_and_reject_revoked_or_drifted`：
     - **不 Mock `matching.freeze` 真实 `rollback`**。
     - `prepare()` 分支：调用前在外层 `ctx.pg` 写入未提交 `GrowthEvent` 并 `flush()`，重验后显式 `pg.get()` 回读非空、同事务写入 `TrainingPlan(status="draft")` 并 `commit()`，新会话复读确认落库。
     - `validate()` 分支：使用独立审批人 `HR2` 打开新外层事务，写入未提交 `GrowthEvent` 并 `flush()`，调用 `evidence.validate(ctx2, draft_plan)` 后显式回读非空并成功提交。
     - 撤权回归：递增 `HR2` 的 `AuthEpoch` 后，`validate()` 抛出 `ErrorCode.FORBIDDEN` 拒绝。
     - 漂移回归：恢复 `HR2` 授权后修改 `TalentArchive.work_years`，`validate()` 抛出 `ErrorCode.VERSION_CONFLICT`（409）拒绝。
2. **升级 `backend/tests/standard/S7-03/test_gaps.py`**（6 项，6/6 全部通过）：
   - 前 3 项纯函数边界测试（`test_capability_gaps_boundary_and_real_zero`、`test_capability_gaps_invalid_actual_values_listed_as_missing`、`test_capability_gaps_invalid_target_values_never_produce_valid_gap`）**原样保留**。
   - `test_diagnosis_api_excludes_missing_dimensions_and_enforces_scope`：改为通过真实冻结单维试卷交卷产出有效 `AssessmentReport`（`专业技术` 真实 `0` 分，缺 `业务理解`），保留本人诊断真 `0` 缺口 `80.0`、不补 `0`、他人 `403` 与 HR `200` 全部断言。
   - `test_generate_plan_rejects_unknown_only_dimensions_without_plan_or_approval`：无有效报告时断言 `409` 提示测评且 `TrainingPlan == 0`、`HITLApproval == 0`。
   - `test_generate_plan_rejects_incomplete_report_while_capability_gaps_separates_missing`：保留 `capability_gaps` 分离已知短板/未知维度的函数断言，并验证真实单维报告缺少岗位必需维度时 API 返回 `409`（提示补测）且零计划/审批副作用。
3. **升级与新增 `backend/tests/test_exam_training.py`**（10 项，10/10 全部通过）：
   - `test_submit_relays_two_approval_drafts_and_supersedes_old`：试卷夹具补齐岗位双维度（`专业技术` 权 80 答对得 100、`业务理解` 权 20 答错得 0，总分 80 同时触发 `level_change` 与 `task_dispatch`），保持双 `pending`、旧建议 `superseded`、正式等级维持 `L2`、重复交卷报告/成长事件唯一断言。
   - **新增** `test_submit_relay_isolates_incomplete_training_baseline_from_level_and_index`：单维试卷触发 `draft_plan` 基线缺失 `409`，验证 `completed` 报告唯一、`level_change` 保留 `pending` 且旧建议 `superseded`、零 `TrainingPlan` / 零 `task_dispatch`、正式等级不变、`AuditLog` 记录 `assessment_relay_failed` 且 `detail_json["stage"] == "training"`、`index_talent` 接力仍被独立调用 1 次（无真实模型/向量外发）、重复交卷不重复报告或成长事件。
   - `test_training_checkin_quiz_and_growth_are_owned_and_idempotent`：通过真实双维冻结试卷交卷建立报告，HR 生成草稿并由独立 `HR2` 审批生效，随后验证本人打卡幂等 100%、HR 代打卡 `403`、测验无 `reference_answer` 泄露、测验提交通过、凭真实 `LearningRecord` 完成阶段、成长台账可读、且学习/测验/阶段完成不改变正式职级与 `radar_scores`。
   - `test_qualified_talent_needs_advanced_course_before_creating_draft`：改为通过真实双维测评产出全达标有效报告（100/100），保持无更高职级课程时 `400` 且零计划/审批、添加 `L4` 课程后返回 `draft` / `pending` / `recommended_course_ids == [1]`。

---

## 3. 执行命令、退出码与证据清单

环境：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`、`PYTHONUTF8=1`，`workdir=C:/Users/Windows/Desktop/TalentChain_AI_2026/backend`，未启停 Standard Core，未迁移，未执行付费外发。

| # | 命令 | 退出码 | 结果摘要 | 证据文件 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `uv run ruff check .`（修复后基线） | `0` | All checks passed（2 处源码 E501 已清除） | 终端实测 |
| 2 | `uv run pytest tests/standard/S7-03/test_training_chain.py -q --junitxml=../.standard-local/m7-chain-fixes.xml` | `1` | **3 passed / 1 failed**（27.94s）；`test_e06_to_e04_full_chain_same_talent_and_retest_effects` 触发 `sqlite3.OperationalError: database is locked` | `.standard-local/m7-chain-fixes.xml` |
| 3 | `uv run ruff check .`（新增与升级测试后） | `0` | All checks passed | 终端实测 |
| 4 | `uv run pytest tests/standard/S7-03/test_evidence_isolation.py -q --junitxml=../.standard-local/m7-chain-fixes-isolation.xml` | `0` | **1 passed**（8.85s）；隔离会话 PG 事务保全（`prepare` + `validate` + 独立 HR2 + 撤权 + 漂移）通过 | `.standard-local/m7-chain-fixes-isolation.xml` |
| 5 | `uv run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-chain-fixes-integrated.xml` | `1` | **53 passed / 1 failed / 1 skipped**（96.42s）；唯一失败为 `test_e06_to_e04_full_chain_same_talent_and_retest_effects`（`database is locked`）；1 skipped 为 opt-in `TC_ASSESSMENT_LIVE=1` 实库并发测试 | `.standard-local/m7-chain-fixes-integrated.xml` |
| 6 | `TC_TRAINING_BROWSER=1 uv run pytest tests/test_training_browser_integration.py -q --junitxml=../.standard-local/m7-chain-fixes-browser.xml` | `0` | **1 passed**（18.01s）；真实 FastAPI + 隔离 SQLite + Edge 1920×1080 E04 全流程联调通过（零业务 API Mock） | `.standard-local/m7-chain-fixes-browser.xml`、`.standard-local/m7-training-live.png` |

---

## 4. 失败 / 跳过 / 未测与 Mock/真实边界声明

- **失败（1 项，保留原始失败、未改 skip）**：
  - `tests/standard/S7-03/test_training_chain.py::test_e06_to_e04_full_chain_same_talent_and_retest_effects`：真实后端缺陷 `evidence.succession_source` 隔离会话内 `skill_job_match` 写 `call_count` 导致 SQLite `database is locked`（HTTP 500）。
- **跳过（1 项）**：
  - `tests/standard/S7-01/test_live_db_race.py`：opt-in 独立实库并发测试（`TC_ASSESSMENT_LIVE=1`，由协调者在 Standard Core 就绪后放行）。
- **未测 / 保留既有证据**：
  - 前端 44 项 Playwright 回归保留 `9f92bd6` 通过证据（`m7-chain-playwright.log`），本批无前端改动未重复凑数。
  - E06→E04 浏览器级继任桥接联调待 `evidence.succession_source` 锁冲突修复后补充执行。
  - Standard Core 实库、全后端整库与 `workers/training.py --once` 待协调者确认后执行。
- **Mock / 真实边界与费用**：
  - 后端单测与 `test_training_browser_integration.py` 均运行真实 FastAPI 路由、真实 SQLAlchemy 异步 ORM、真实权限/审批/版本校验与隔离 SQLite 数据库；AI 模型走本地合成 mock 网关（`TC_STANDARD=m0`），零真实外部模型/向量/短信/邮件调用，费用 `0`。
