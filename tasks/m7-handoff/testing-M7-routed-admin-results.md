# M7 实库权限阻断解除后重跑报告（`2609933`）

- **测试执行方**：Antigravity（独立测试执行，零源码/契约/锁文件/Runner 哈希改动，零凭据输出，零外部调用与付费）
- **主仓工作目录**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **主仓分支 / 基线提交 SHA**：`codex/standard` @ `2609933795956fb3bfd15b26a23e8051f8a849f0`（`test(m7): provide guarded credential injection for isolated database verification`）
- **旧证据保留**：完整保留 `tasks/m7-handoff/testing-M7-routed-realdb-results.md`、`.standard-local/m7-routed-realdb.xml` 及 `.standard-local/m7-final-offline.xml`
- **执行日期**：2026-12-16
- **基础设施状态**：**Standard Core 当前仍保持运行状态（未自行停止，待协调者修复测试 1 处函数名并更新 Runner SHA256 锁定后复跑，或由协调者收尾停止 Core 留卷）。**
- **结论门禁**：**实库建库/建表/清理权限阻断已解除，但测试在准备继任草稿阶段因测试代码调用名笔误（`matching_service.create_draft` 应为 `matching_service.save_draft`）提前退出，尚未执行到 `RoutedExecution` 路径一/路径二与守卫断言；M7 尚未最终验收，不进入 M8。**

---

## 1. 执行命令、退出码与证据清单

环境：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`、`PYTHONUTF8=1`，`workdir=C:/Users/Windows/Desktop/TalentChain_AI_2026`（未传 `-s`/`--showlocals`，未输出任何 DSN 或凭据）。

| # | 命令 | 退出码 | 结果摘要 | 证据文件 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `& "$HOME/.local/bin/uv.exe" run --project backend ruff check .`（仓库根目录） | `1` | 检出 `scripts/` 下 11 处格式/lint 项（含 `scripts/m7_run_routed_realdb.py:24` `I001` import 排序，以及 `scripts/access_contracts.py`、`scripts/assistant_contracts.py`、`scripts/evaluation/score_baseline.py`、`scripts/standard_probe.py`）；`backend/` 自身零错误 | 终端实测 |
| 2 | `backend/` 下 `& "$HOME/.local/bin/uv.exe" run ruff check .`（补充核对） | `0` | All checks passed | 终端实测 |
| 3 | `& "D:/TalentChain-Standard/runtime/Scripts/python.exe" scripts/m7_run_routed_realdb.py` | `1` | **0 passed / 1 failed**（9.80s）；`CREATE SCHEMA`、`create_all`、业务基线种子写入、`matching_service.succession` 及 `finally` `DropSchema` 清理均成功，在 `test_routed_execution_live_databases.py:375` 因测试代码笔误报 `AttributeError` | `.standard-local/m7-routed-realdb-admin.log`、`.standard-local/m7-routed-realdb-admin.xml` |

---

## 2. 实际通过阶段、失败原因与待协调者审阅的 1 处测试修复

- **已实证通过的实库阶段**：
  1. `scripts/m7_run_routed_realdb.py` SHA256 锁定校验通过并安全注入管理员凭据（零凭据泄露）；
  2. `await st.check(settings)` 通过；
  3. 在真实 Standard MySQL 与 PostgreSQL 上独占创建随机临时 namespace `tc_m7_routed_<uuid32>`（`CreateSchema` 无 `IF NOT EXISTS`），并执行 `MySQLBase.metadata.create_all` 与 `PgSQLBase.metadata.create_all` 成功；
  4. 写入全部合成业务 ORM 数据（`Department`、`User`、`AuthEpoch`、`Position`、`TrainingCourse`、`SkillComponent`、`capture` 岗位/课程版本、`TalentArchive`、`Paper`、`PaperVersion`、`AssessmentTask`、`AssessmentReport`）并运行 `matching_service.succession` 成功；
  5. 失败后 `finally` 块正常执行 `DropSchema(label, cascade=...)`、`not has_schema(label)` 校验及引擎 `dispose()`，**零清理错误、零残留临时库/schema**。
- **失败阶段与精确修复点（未私自修改测试或绕过 Runner 哈希）**：
  - 位置：`backend/tests/standard/S7-03/test_routed_execution_live_databases.py:375`
  - 异常：`AttributeError: module 'app.services.matching.service' has no attribute 'create_draft'. Did you mean: 'get_draft'?`
  - 原因：`app/services/matching/service.py:224` 中实际函数名为 `save_draft(ctx, job_id, body, version, key)`（参数签名与测试当前传参完全一致）。
  - 交回动作：请协调者将第 375 行 `matching_service.create_draft(` 改为 `matching_service.save_draft(`，审阅并更新 `scripts/m7_run_routed_realdb.py` 的 SHA256 锁定（顺手可整理 `scripts/m7_run_routed_realdb.py:24` 的 `I001` import 顺序），之后交由 Antigravity 重跑。

---

## 3. 未测项、边界声明与费用

- **尚未执行到的断言（待上述 1 词修正后重跑验证）**：
  - 路径一：HR1 外层 MySQL(`skill_training_plan` 计数 flush) + PG(`GrowthEvent` flush) 未提交时调用 `draft_plan`（5 次真实 `RoutedExecution`）；
  - 路径二：独立 HR2 外层 MySQL(`AuditLog` flush) + PG(`GrowthEvent` flush) 未提交时调用 `evidence.validate` + `approval_service.process` 批准生效；
  - 守卫：未批准预算零传输、并发重复键单发、超时保留预留禁重发、撤权与来源漂移拒绝。
- **真实与替身边界**：
  - 真实组件：Standard Core 运行中的 MySQL (`asyncmy`) + PostgreSQL (`asyncpg`)、生产 ORM 与服务代码；
  - 显式替身：模型传输端为本地 `httpx.MockTransport`（不代表真实外部模型供应商）、Redis 为 `_MemoryRedis`、向量为 `_EmptyVectors`、LangGraph Checkpointer 为 `MemorySaver`（避免触碰业务 PG `public.checkpoints`）。
- **费用**：`0`。
