# M7 S7-03/04 完整链路测试报告（基线 `9f92bd6`）

- **执行时间**：2026-12-16
- **目标主仓**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **分支 / 提交 SHA**：`codex/standard` @ `9f92bd6e757725c23e2aa2a11a9bad8f90f4e02e`（执行前 `git status --short` 确认工作区干净；测试期间未修改任何源码或共享契约）
- **新增测试文件**：
  - `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend/tests/standard/S7-03/test_training_chain.py`（4 项完整 API / 跨库恢复 / 不可变 / 同卷与跨卷对照专项，已通过 `ruff check`）
  - `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend/tests/test_training_browser_integration.py`（真实 FastAPI + 隔离 SQLite + Edge E04 浏览器联调，已通过 `ruff check`）
- **实际产生外部付费费用**：`0`（全程合成材料，零外部付费模型调用、零外发、未私启 Standard Core 服务）
- **结论提示**：本轮已检出 **1 处阻断 E06→E04 继任链的真实后端异步 ORM 缺陷**、**2 处源码 Ruff E501 行长超限**、**1 处 `assessment_service.py` 接力事务连带回滚现象**及 **5 处因新严格基线规则导致失败的旧裸数据夹具**。**当前未达到 S7-03/04 全部通过，请 Codex 修复下述源码问题后再复验；不进入 M8。**

---

## 1. 检出的源码缺陷与待 Codex 处理清单（严禁测试侧绕过或改源码）

### [阻断缺陷 1] `app/services/training/evidence.py:54`（及同类风险 `:120`）异步 ORM 过期访问触发 `MissingGreenlet` 500
- **触发路径**：携带真实已保存 `succession_candidate_id` 调用 `POST /api/v1/training/plans/generate`（用例：`tests/standard/S7-03/test_training_chain.py::test_e06_to_e04_full_chain_same_talent_and_retest_effects`）。
- **根因**：`evidence.py:53` 调用 `await get_draft(ctx, candidate.job_id, succession_id)` 后提交/过期了 `ctx.pg` 会话，随后第 54 行访问过期 ORM 实例的 `candidate.job_id`，引发 `sqlalchemy.exc.StatementError: (sqlalchemy.exc.MissingGreenlet)`（HTTP 500）。同样在 `evidence.py:113-120`，`await succession(ctx, job.id, ...)` 之后直接读取 `candidate.evidence` 存在相同过期访问风险。
- **建议修复**：在 `await get_draft(...)` 前先读取标量 `candidate_job_id = candidate.job_id`；在 `await succession(...)` 前先提取 `saved_snapshot_hash = candidate.evidence.get("snapshot_hash")`。

### [代码规范 2] `backend/` 全量 `uv run ruff check .` 2 处 `E501`（行长 113 > 108，无行为变更）
- `backend/app/services/training/learning.py:122`（`GrowthEvent(...)` 113 字符）
- `backend/app/services/training/retests.py:133`（`"reason": ...` 113 字符）

### [行为与旧用例冲突 3] `app/services/assessment_service.py:334-375` 接力异常连带回滚 `level_change` 审批
- **触发用例**：`backend/tests/test_exam_training.py::test_submit_relays_two_approval_drafts_and_supersedes_old`（`AssertionError: assert 'pending' == 'superseded'`）。
- **根因**：旧夹具 `assigned(world)` 仅含 1 维题目（`专业技术`），而岗位 `standard_radar_json` 含 2 维（`专业技术` + `业务理解`）。交卷后 `submit` 在同一 `try/except` 块内先创建 `level_change` 审批（并置旧审批为 `superseded`），再调用 `draft_plan`；`evidence.prepare` 因缺失 `业务理解` 抛出 `409`，导致 `except` 块回滚 MySQL/PG，**把原本已生成的 `level_change` 审批与 `superseded` 状态及 `index_talent` 一并回滚**。
- **建议**：除升级旧夹具覆盖全维度外，建议 Codex 确认 `level_change` 审批与可选 `draft_plan` 接力是否应拆开错误隔离，避免缺少培养课程/缺失分项时连带撤销职级调整建议。

### [旧裸数据夹具冲突 4] 5 项旧测试因新严格基线规则返回 `409`（已保留原失败，未改 skip）
- `tests/standard/S7-03/test_gaps.py` 后 3 项 API 用例（原为裸 `TalentArchive.radar_scores` 无 `AssessmentReport`；另注意 `evidence.py:59-61` 在存在任意 `missing` 维度时直接 `409` 拒绝，与原第 6 项“混合已知短板+未知维度仅按有据短板配课”存在严格度差异，需 Codex 明确是否以 `evidence.py` 全维度补测为准）。
- `tests/test_exam_training.py::test_training_checkin_quiz_and_growth_are_owned_and_idempotent`（原为直接插入 `status="active"` 裸 `TrainingPlan`，缺 `schema="training_m7:1"` 与冻结课程）。
- `tests/test_exam_training.py::test_qualified_talent_needs_advanced_course_before_creating_draft`（原为裸 `radar_scores` 无有效报告）。

---

## 2. 逐条命令与退出码证据

| 序号 | 目录 | 命令原文 | 退出码 | 结果摘要 | 证据/日志绝对路径 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 1 | `backend` | `& "$HOME/.local/bin/uv.exe" run ruff check .` | `1` | **失败**（2 处源码 `E501`：`learning.py:122`、`retests.py:133`） | 控制台输出 |
| 2 | `backend` | `uv run python ../scripts/assessment_contracts.py --check` / `training_contracts.py --check` | `0` / `0` | **通过**（双契约零漂移） | 控制台输出 |
| 3 | `backend` | `uv run pytest tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-chain-contracts.xml` | `0` | **11 passed / 0 failed**（14.55s，1 上游 warning） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-contracts.xml` |
| 4 | `backend` | `uv run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py -q --junitxml=../.standard-local/m7-chain-existing-baseline.xml` | `1` | **31 passed / 6 failed / 1 opt-in skipped**（66.61s；含上述 5 旧裸夹具 + 1 `submit` 接力回滚） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-existing-baseline.xml` |
| 5 | `backend` | `uv run pytest tests/standard/S3-01 -q --junitxml=../.standard-local/m7-chain-s3.xml` | `0` | **124 passed / 0 failed / 0 skipped**（64.08s） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-s3.xml` |
| 6 | `backend` | `uv run pytest tests/standard/S7-03/test_training_chain.py -q --junitxml=../.standard-local/m7-chain-s703.xml` | `1` | **3 passed / 1 failed**（23.10s）：同卷同量规可比(`+100`/`+25`)、跨卷不可比(`delta=null`)、PG/MySQL 恢复+防篡改+逾期去重+`LearningRecord` 不可变 **3 项通过**；E06 继任来源联调 **1 项失败于 `evidence.py:54` `MissingGreenlet`** | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-s703.xml` |
| 7 | `backend` | `uv run ruff check tests/standard/S7-03/test_training_chain.py tests/test_training_browser_integration.py` | `0` | **通过**（新增测试文件零 lint 违规） | 控制台输出 |
| 8 | `frontend` | `pnpm lint` / `pnpm tsc --noEmit` / `pnpm test` | `0` / `0` / `0` | **全部通过**（`pnpm test` 44/44 通过） | 控制台输出 |
| 9 | `frontend` | `$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path; $env:TMP=$env:TEMP; pnpm build` | `0` | **通过**（2778 modules，11.43s；保留既有 chunk warning） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-build.log` |
| 10 | `frontend` | `$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path; $env:TMP=$env:TEMP; pnpm exec playwright test` | `0` | **44 passed / 0 failed / 0 skipped**（2.3m；含 `S6-06/matching.spec.mjs`、`m7-assessments.spec.ts`、`m7-training.spec.ts` 全通过） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-playwright.log` |
| 11 | `backend` | `$env:TC_TRAINING_BROWSER='1'; uv run pytest tests/test_training_browser_integration.py -q --junitxml=../.standard-local/m7-chain-training-browser.xml` | `0` | **1 passed / 0 failed**（31.91s；真实 FastAPI + 隔离 SQLite + Edge，零业务 API Mock，1920×1080 / DPR 1 / scale 1） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-chain-training-browser.xml` |

---

## 3. 真实 API 浏览器截图与视觉核验（1920×1080 / 100% 缩放）

- **真实 FastAPI/隔离 SQLite/Edge 截图绝对路径**：
  `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-training-live.png`
- **视口断言**：`[innerWidth, innerHeight, devicePixelRatio, visualViewport.scale] === [1920, 1080, 1, 1]`，零 `pageerror`，零横向溢出。
- **目视检查**：真实后端数据渲染正常——左侧浅岩蓝侧栏与深曜石对标卡（`人才1 · L2`，正式职级未自动改变）+ 青脉小呱；右侧 `已结业通过`、`打卡进度 3/3 (100%)`、`随堂测验 100 分`、3 阶段 `已完成`（含冻结课版 `V1/V2/V3`、基线测评 1、复测 2、已核验学习记录 1 条）、逐维效果表（`专业技术` `0 → 100 (+100)`、`业务理解` `60 → 85 (+25)`、`同卷同量规可比`、底部正式职级未自动变化提示）。

---

## 4. Mock 与真实边界、未测项

- **Mock / 真实边界**：
  - `pnpm test`（44 项）与 `pnpm exec playwright test`（44 项）为前端受控 Mock 回归；
  - `test_training_chain.py` 与 `test_training_browser_integration.py` 均为**真实 FastAPI 业务路由 + 隔离 SQLite + 受控模型传输**（零业务 API Stub），但**不等同于真实 MySQL/PostgreSQL/Redis/Milvus Core 服务与真实外部模型**。
- **未测 / 阻断项**：
  1. **E06→E04 完整继任来源真 API 链（含 `matching` 桥接至 `POST /training/plans/generate`）**：被 `evidence.py:54` `MissingGreenlet` 阻断，待 Codex 修复后复跑；
  2. **后端整库（Core）与真实 MySQL/PG 并发竞争（`TC_ASSESSMENT_LIVE=1`）及 `workers/training.py --once`**：待协调者安排 Core 启停与隔离演练；
  3. **真实外部供应商模型质量、660 冻结集模型评测与生产性能**。
