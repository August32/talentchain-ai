# M7 增量测试报告：S7-03 能力缺口计算修补（`services/training/gaps.py`）

- **执行时间**：2026-12-16
- **目标主仓**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **分支 / 提交 SHA**：`codex/standard` @ `f040ebb0c1c1c0a5b461722a28660767171d2ba3`（测试期间未修改任何源码）
- **新增测试文件**：`C:/Users/Windows/Desktop/TalentChain_AI_2026/backend/tests/standard/S7-03/test_gaps.py`
- **外部调用与费用**：**零外部模型/网络调用，费用 `0`**（全程隔离 SQLite fixture 与本地确定性函数，未启动 Standard Core）
- **范围声明**：本轮仅验证 S7-03 能力缺口计算小增量，**不表示步骤/复测/效果接口或 S7-03 已完成，不改变 M7 状态，不放行 M8**。

---

## 1. 命令与退出码记录（工作目录：`C:/Users/Windows/Desktop/TalentChain_AI_2026/backend`）

> 环境变量：`TC_STANDARD='m0'`、`UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'`、`PYTHONUTF8='1'`。

| 序号 | 阶段 | 命令原文 | 退出码 | 结果 | 证据/XML 绝对路径 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 1 | 基线 | `& "$HOME/.local/bin/uv.exe" run ruff check .` | `0` | **通过**（All checks passed） | 控制台输出 |
| 2 | 基线 | `& "$HOME/.local/bin/uv.exe" run pytest tests/test_exam_training.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-gap-baseline.xml` | `0` | **11 passed, 0 failed, 0 skipped**（1 上游 warning，30.69s） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-gap-baseline.xml` |
| 3 | 新增测试后 | `& "$HOME/.local/bin/uv.exe" run ruff check .` | `0` | **通过**（All checks passed，含新 `test_gaps.py`） | 控制台输出 |
| 4 | 新增测试后 | `& "$HOME/.local/bin/uv.exe" run pytest tests/standard/S7-03/test_gaps.py tests/test_exam_training.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-gap-results.xml` | `0` | **17 passed, 0 failed, 0 skipped**（1 上游 warning，33.51s；含新增 6 项 + 原 11 项） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-gap-results.xml` |

*(注：编写 `test_gaps.py` 调试导入期间曾因误写模型名 `JobPosition` 触发 2 次 collection ImportError，修正为实际模型名 `Position` 后 `ruff` 与 `pytest` 17/17 一次全过，未触碰任何源码。)*

---

## 2. 新增断言明细（`backend/tests/standard/S7-03/test_gaps.py`）

1. **`test_capability_gaps_boundary_and_real_zero`**：`target=80`，`actual` 为 `0 / 60 / 80 / 90` 时，仅 `0`（缺口 `80.0`）与 `60`（缺口 `20.0`）列入短板，`80` 与 `90` 不列，真实 `0` 完整保留，`missing == []`。
2. **`test_capability_gaps_invalid_actual_values_listed_as_missing`**：缺失键、`None`、`True`、`False`、字符串 `"60"`、`NaN`、`+Inf`、`-Inf`、`-1`、`101` 均由 `finite_score` 返回 `None`，不生成分数或差值，全部列入 `missing`。
3. **`test_capability_gaps_invalid_target_values_never_produce_valid_gap`**：目标分为 `None`、`True`、`False`、`"80"`、`NaN`、`+Inf`、`-Inf`、`-1`、`101` 时，即使 `actual=50` 也不生成有效缺口，全部列入 `missing`。
4. **`test_diagnosis_api_excludes_missing_dimensions_and_enforces_scope`**：真实路由 `GET /training/diagnosis/{talent_id}` 对 `{"专业技术": 0}` 保留缺口 `80.0`，不把缺失的 `业务理解` 补成 `0`；员工可查本人（200）、越权查他人返回 `403`；HR 范围内可查（200）。
5. **`test_generate_plan_rejects_unknown_only_dimensions_without_plan_or_approval`**：当仅存在未知分项（`None` / `"60"`）且无已知短板时，即便课程库存在更高职级（L3）课程，`POST /training/plans/generate` 仍返回 `400` 拒绝假进阶，且库内 `TrainingPlan == 0`、`HITLApproval == 0`。
6. **`test_generate_plan_mixed_known_and_unknown_filters_only_evidenced_weakness`**：同时存在有据短板（`专业技术: 60 < 80`）与未知维度（`业务理解` 缺失）且两维度均有课程时，`POST /training/plans/generate` 仅针对 `专业技术` 筛选课程（排除 `业务理解` 课程，不把未知当作 0 或 100），且生成 `status="draft"` 与 `pending` 审批单。

---

## 3. 失败 / 跳过 / 未测项（不提前宣称通过）

- **失败 / 跳过**：本轮 17 项专项测试 0 失败 / 0 跳过（保留上游 `vanna` Pydantic V2 deprecation warning）。
- **仍未交付与未测项**：
  1. S7-03 完整有效报告基线与量规来源冻结（防绕过报告/量规来源冻结）；
  2. 课程/计划冻结审批、持久 `PlanStep` 与 `LearningRecord`、`POST steps/{id}/complete`、`POST retests` 二次审批派发、`GET effects` 同口径/跨卷对照；
  3. E06→E04 同人才完整真 API 链路、后端整库（需 Core）与真实 MySQL/PG 并发竞争；
  4. 真实外部供应商模型质量、660 冻结集评测与生产性能。
