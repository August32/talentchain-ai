# M7 继任来源重验写锁复测报告（`f751817`）

- **测试执行方**：Antigravity（独立测试执行，零生产源码/契约/锁文件修改，零外部付费调用）
- **主仓工作目录**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **主仓分支 / 基线提交 SHA**：`codex/standard` @ `f75181733e8cf44be7dd288e2ff10b2c729c2779`（`fix(m7): suppress skill counters during isolated succession validation`）
- **历史证据保留**：完整保留 `testing-M7-results.md`、`testing-M7-gap-results.md`、`testing-M7-training-chain-results.md`、`testing-M7-training-fixes-results.md` 及全部既有失败/通过 XML 与截图
- **复测日期**：2026-12-16
- **结论门禁**：**本批 `f751817` 修复项在隔离 SQLite 与真实 FastAPI/Edge 浏览器联调下全部通过（56/56 后端用例 + 2/2 真实浏览器用例全绿，Ruff 退出码 0）。但不把 SQLite 通过等同于实库 MySQL/PG 锁验证或 M4 非 Mock 持久预算链验证；M7 仍待联合验收，不进入 M8。**

---

## 1. 复测验证范围与测试文件修改说明（仅修改测试文件，零源码改动）

1. **`backend/tests/standard/S7-03/test_training_chain.py`**（5 项，5/5 通过）：
   - `_prepare_courses_and_job(world, *, freeze_position: bool = True)`：默认在保存继任草稿前调用现有 `capture(db, "position", job, 2, "初始化岗位基线版本")` 并提交，模拟正常岗位编辑后的版本冻结；未篡改 `snapshot_hash`，未 Mock `succession`/`freeze`。
   - `test_e06_to_e04_full_chain_same_talent_and_retest_effects`：完整 HTTP E06→E04 链路**已全部通过**（同人才继任草稿 → `POST /training/plans/generate` → 独立 HR2 `POST /approvals/{id}/approve` 生效 → 本人打卡/测验/阶段完成 → 独立复测派发/审批/作答/HR3 复核 → 同口径 `effects` `+100`/`+25` 且正式职级维持 `L2`），原被写锁阻断的生成与审批两条路径均无锁通过。
   - **新增** `test_unversioned_succession_position_rejected_409_until_versioned_and_redrafted`：
     - 未冻结 `PositionVersion` 的旧岗位保存继任草稿后转培养，返回 `409`（提示岗位版本/继任草稿），`TrainingPlan == 0` 且审批数无新增；
     - 补执行 `capture("position", ...)` 后，旧继任草稿仍被 `409` 拒绝（不悄悄替换为新来源）；
     - 重新生成新继任草稿后，`POST /training/plans/generate` 返回 `200`（`draft`）并可由独立 HR2 审批通过。
2. **`backend/tests/standard/S7-03/test_evidence_isolation.py`**（2 项，2/2 通过）：
   - `test_evidence_prepare_and_validate_preserve_outer_mysql_and_pg_writes`：
     - 在调用 `evidence.prepare()` 前，外层 MySQL 执行 `ctx.skill("skill_training_plan", rate=True)` 并 `flush()`，外层 PG 写入未提交 `GrowthEvent` 并 `flush()`；
     - 在调用独立审批人 HR2 的 `evidence.validate()` 前，外层 MySQL 写入未提交 `AuditLog` 并 `flush()`，外层 PG 写入未提交 `GrowthEvent` 并 `flush()`；
     - 不 Mock `matching.freeze` 真实 `rollback`，断言 `skill_job_match.call_count` 在 `prepare` 与 `validate` 前后**保持不变**（`record=False`），外层 MySQL 与 PG 未提交行均未被回滚并最终持久提交；保留撤权（`AuthEpoch` 变更 -> `FORBIDDEN`）与来源漂移（`VERSION_CONFLICT` 409）拒绝断言。
   - **新增** `test_skill_record_false_enforces_disabled_and_default_records_and_rate_limits`：
     - 验证 `record=False` 不自增 `call_count`、不登记 `skills_seen`；
     - 验证默认 `record=True` 仍自增 `call_count` 并登记 `skills_seen`；
     - 禁用 `skill_job_match`（`is_enabled=0`）后，`record=False` 仍抛出 `ErrorCode.SKILL_DISABLED`；
     - 恢复启用并预置超限计数后，`rate=True` 仍抛出 `ErrorCode.RATE_LIMITED`。
3. **`backend/tests/test_training_browser_integration.py`**（2 项，2/2 通过，零业务 API Mock）：
   - 保留原 `test_training_e04_real_api_browser_effects`（通过）。
   - **新增** `test_e06_to_e04_real_api_browser_bridge`：真实 FastAPI + 隔离 SQLite + Edge `1920×1080` / `100%` 缩放（实测 `[innerWidth, innerHeight, devicePixelRatio, visualViewport.scale, scrollWidth] == [1920, 1080, 1, 1, 1920]`，零 `pageerror`）：
     - HR1 登录 `/matching` → 切换「继任梯队与培养草稿」→ 点击「起草培养草稿」→ 填写理由并点击「保存培养草稿」→ 确认「培养草稿已保存」→ 点击「转入个人培养计划」；
     - 自动跳转 `/training?succession_candidate_id=1&talent_id=1&job_id=1`，展示「继任建议来源已核验」、候选人「人才1（草稿单 1）」及理由（截图 `.standard-local/m7-e06-bridge-live.png` 已目视核验）；
     - 点击「基于继任草稿生成培养方案」→「确认生成并推送审批」→ 确认「草稿已入审批队列」；
     - 独立 HR2 审批生效 → 员工本人完成全部课程打卡、随堂测验、阶段完成与独立审批复测及 HR3 主观复核 → 员工本人登录 `/training` 核验「复测与培养效果逐维对照」显示「同卷同量规可比」、`+100`、`+25`，正式职级维持 `L2`（截图 `.standard-local/m7-e06-e04-live.png` 已目视核验）。

---

## 2. 执行命令、退出码与证据清单

环境：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`、`PYTHONUTF8=1`，`workdir=C:/Users/Windows/Desktop/TalentChain_AI_2026/backend`，未启停 Standard Core，未迁移，未外发或付费。

| # | 命令 | 退出码 | 结果摘要 | 证据文件 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `uv run ruff check .` | `0` | All checks passed | 终端实测 |
| 2 | `uv run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-succession-lock-integrated.xml` | `0` | **56 passed / 0 failed / 1 skipped**（101.87s，1 上游 `vanna` warning） | `.standard-local/m7-succession-lock-integrated.xml` |
| 3 | `$env:TC_TRAINING_BROWSER="1"; uv run pytest tests/test_training_browser_integration.py -q --junitxml=../.standard-local/m7-succession-lock-browser.xml` | `0` | **2 passed / 0 failed**（31.12s，E04 + E06→E04 真浏览器全链） | `.standard-local/m7-succession-lock-browser.xml`、`.standard-local/m7-e06-bridge-live.png`、`.standard-local/m7-e06-e04-live.png` |

---

## 3. 失败 / 跳过 / 未测、Mock/真实边界与费用声明

- **失败**：`0` 项。
- **跳过**：`1` 项 — `tests/standard/S7-01/test_live_db_race.py`（opt-in `TC_ASSESSMENT_LIVE=1` 实库并发测试，待协调者放行 Standard Core 后执行）。
- **未测项（明确声明，不冒充已验证）**：
  1. **M4 非 Mock 受控模型执行链（`RoutedExecution` 持久预算/调用写入）在继任来源重验中的锁与事务行为**：当前 `TC_STANDARD=m0` 使用本地模拟网关（`LLMGateway.mock=True`），`matching/engine.py:freeze` 未走 `RoutedExecution` 持久写库；非 Mock 执行链若引入 MySQL 写锁，需在具备本地受控执行适配或实库环境时单独验证。
  2. **Standard Core 实库 MySQL/PG/Redis 并发锁验证、全后端整库回归与 `workers/training.py --once`**：待协调者启动/确认 Core 后安排，不以隔离 SQLite 通过替代实库锁验证。
  3. **前端 44 项全量 Playwright 回归**：本批无前端源码修改，保留 `9f92bd6` 44/44 通过证据（`m7-chain-playwright.log`）。
- **Mock / 真实边界与费用**：
  - 后端集成与 2 项 Edge 浏览器联调均运行真实 FastAPI 路由、真实 SQLAlchemy 异步 ORM、真实权限/审批/版本冻结校验、真实 `matching.freeze` 回滚与隔离 SQLite；模型层使用本地 `TC_STANDARD=m0` 模拟网关，零真实外部 API/向量/短信/邮件调用，费用 `0`。
