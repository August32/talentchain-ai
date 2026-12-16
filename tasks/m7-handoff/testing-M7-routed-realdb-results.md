# M7 受控执行事务实库验证报告（`1c81251`）

- **测试执行方**：Antigravity（独立测试执行，零生产源码/契约/锁文件/默认配置改动，零业务库回退，零外部调用与付费）
- **主仓工作目录**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **主仓分支 / 基线提交 SHA**：`codex/standard` @ `1c812514f3d2ca74063da47f08c6e2575c4e15bc`（`test(m7): archive worker checks and isolate routed execution database blocker`）
- **验证日期**：2026-12-16
- **基础设施状态**：**Standard Core 当前仍保持运行状态（测试期间未启停服务、未改账号权限、未迁移、未触碰业务库表或数据卷），请协调者按需注入受限管理员 DSN 复跑或收尾停止 Core 留卷。**
- **结论门禁**：**实库验证受限于默认应用账号 `std_app` 无 `CREATE SCHEMA` 权限而按规范明确失败（未回退业务表）；SQLite 原失败保持不动；M7 仍待收口，不进入 M8。**

---

## 1. 新增独立实库测试文件与设计边界

- **文件**：`backend/tests/standard/S7-03/test_routed_execution_live_databases.py`（以 `TC_TRAINING_ROUTED_LIVE=1` 显式启用）
- **Namespace 隔离与安全护栏**：
  - 复用 `S7-01/test_live_databases.py` 的 Standard 校验（`await st.check(settings)`）与随机隔离 namespace 规则：`tc_m7_routed_<uuid32>`（正则强校验，显式排除 `std_core`、`std_analytics`、`talentchain`、`mysql`、`public` 及当前配置的业务库名）。
  - 支持通过既有测试的受限管理员环境变量注入：`TC_ASSESSMENT_MYSQL_ADMIN_DSN` / `TC_ASSESSMENT_PG_ADMIN_DSN`（默认回落至 `settings.mysql_dsn` / `settings.pg_dsn`），强制校验注入 DSN 与 Standard 配置的 `host`、`port`、`database` 完全一致；全程不输出任何 DSN 密码或私密配置。
  - DDL 仅使用 SQLAlchemy `CreateSchema` / `MetaData.create_all` / `DropSchema`，业务操作 100% 异步 ORM；为 MySQL 设置 `innodb_lock_wait_timeout = 10`、为 PG 设置 `lock_timeout = 10000` / `statement_timeout = 20000`，并用 `asyncio.wait_for(..., 45)` 防止无限挂起。
- **覆盖的完整场景（在具备 `CREATE/DROP SCHEMA` 权限的临时 namespace 下执行）**：
  1. **路径一（HR1 `draft_plan`）**：外层 MySQL 执行 `ctx.skill("skill_training_plan", rate=True)` + `flush()`，外层 PG 写入未提交 `GrowthEvent` + `flush()`，调用 `draft_plan(..., succession_id=draft_id)`，涵盖全部 5 次真实 `RoutedExecution` 调用（`prepare()` 内的 `embedding` + `matching_m6_explain`、`coach()` 的 `training_m7_plan`、`create_plan_approval -> validate()` 内的 `embedding` + `matching_m6_explain`），核对外层写入保全、`BudgetBatch.reserved == 0`、`spent > 0`、`ModelDispatch == 5` 全部 `completed`。
  2. **路径二（独立 HR2 `validate` + `approval_service.process` 批准生效）**：外层 MySQL 写入未提交 `AuditLog` + `flush()`，外层 PG 写入未提交 `GrowthEvent` + `flush()`，执行 `evidence.validate` 与 `approval_service.process(..., approved=True)`，核对外层写入保全、`TrainingPlan.status == "active"`、`HITLApproval.status == "approved"`、预算与 `ModelDispatch == 11` 一致。
  3. **守卫与并发/未知结果**：未批准 `pending` 预算批次零传输拦截、并发重复 `call_key` 单发与重放回读、未知传输超时（`TimeoutError`）保留 `BudgetBatch.reserved > 0` 且同键重放禁止重发、撤权（`AuthEpoch` 递增）与来源漂移（`TalentArchive.work_years` 变更）拒绝。

---

## 2. 执行命令、退出码与实际阻塞结果

环境：`TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime`、`PYTHONUTF8=1`，`workdir=C:/Users/Windows/Desktop/TalentChain_AI_2026/backend`。

| # | 命令 | 退出码 | 结果摘要 | 证据文件 |
| :--- | :--- | :---: | :--- | :--- |
| 1 | `uv run ruff check .` | `0` | All checks passed | 终端实测 |
| 2 | `$env:TC_TRAINING_ROUTED_LIVE="1"; uv run pytest tests/standard/S7-03/test_routed_execution_live_databases.py -q --junitxml=../.standard-local/m7-routed-realdb.xml` | `1` | **0 passed / 1 failed**（3.84s）；`st.check(settings)` 通过，但在 MySQL 执行 `CREATE SCHEMA tc_m7_routed_d749a32c7cbe4f869b6707335b3ed7c1` 时因默认应用账号 `std_app` 无跨库建库权限被拒：`OperationalError (1044, "Access denied for user 'std_app'@'%' to database 'tc_m7_routed_d749a32c7cbe4f869b6707335b3ed7c1'")` | `.standard-local/m7-routed-realdb.xml` |

---

## 3. Namespace 创建与清理清单（不含任何密码）

- **本次生成临时 namespace**：`tc_m7_routed_d749a32c7cbe4f869b6707335b3ed7c1`
  - MySQL 临时数据库：`created=False`（`std_app` 无 `CREATE SCHEMA` 权限，未创建，未触碰 `std_core` 或任何业务表）
  - PostgreSQL 临时 schema：`created=False`（在 MySQL 阶段已提前失败退出，未创建，未触碰 `std_analytics` 或任何业务表）
  - 引擎清理：`admin` 双引擎在 `finally` 中正常 `dispose()`，无残留连接或临时 schema。

---

## 4. 真实与替身边界、失败/跳过/未测与费用声明

- **真实组件**：Standard Core 运行中的真实 MySQL (`asyncmy`) 与真实 PostgreSQL (`asyncpg`)、`RoutedExecution`、`BudgetBatch` / `ModelRoute` / `ModelExecutionApproval` / `ModelDispatch` ORM 持久层、`evidence.prepare` / `evidence.validate` / `draft_plan` / `approval_service.process` / `matching_service` 生产服务。
- **显式替身（单列，不声称全 Core 同次贯通）**：
  - 模型传输端：本地 `httpx.MockTransport`（`https://synthetic.local`），零真实外部网络套接字、零真实供应商/密钥；
  - Redis：内存 `_MemoryRedis` 替身（非 Standard Core Redis）；
  - 向量检索：内存 `_EmptyVectors` 替身（非 Milvus）；
  - LangGraph Checkpointer：内存 `MemorySaver` 替身（避免触碰业务 PG `public.checkpoints` 表）。
- **失败 / 跳过 / 未测**：
  - 失败（1 项）：`test_routed_execution_real_mysql_pg_outer_writes_and_guards` 因未注入具备 `CREATE/DROP SCHEMA` 权限的 `TC_ASSESSMENT_MYSQL_ADMIN_DSN`（及按需 `TC_ASSESSMENT_PG_ADMIN_DSN`）而在 `CREATE SCHEMA` 阶段被 `std_app` 权限边界明确拦截。
  - 保留原 SQLite 失败：`tests/standard/S7-03/test_routed_execution_training.py` 与 `.standard-local/m7-final-offline.xml` 原样保留，未改 skip/xfail。
  - 跳过：`0` 项。
  - 未测：因上述 `1044` 权限拦截，实库 MySQL InnoDB + PG 下的 `RoutedExecution` 外层未提交写锁行为尚未完成实际执行；待协调者注入受限管理员 DSN 后即可直接复跑同一命令。
- **费用**：`0`。
