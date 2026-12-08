# Milestone 2 后端交付验收记录

日期：2026-12-08。分支：`feat/backend`。范围：按 T-05 → T-06 → T-07 → T-08 顺序实现。

## 修改文件

完整清单见 [modified-files.txt](modified-files.txt)，共 63 个文件，全部位于 `backend/`。
包含 AI 网关、版本化 YAML Prompt、五个 StateGraph Agent、权限检索与 Vanna 沙箱、业务服务、API 路由、应用挂载和测试。
数据库 Models、Alembic、共享 Schemas、前端、根目录规范和设计文档均未修改；没有提交 `.env`、密钥或 `.venv`。

## 最终机器校验

在 `backend/` 执行：

- `uv run ruff check .`：通过。
- `uv run pytest -q --tb=short`：63 passed，1 项 Vanna 上游 Pydantic 弃用警告。
- `git diff --check`：通过。
- 业务读写检查：新增业务代码通过 SQLAlchemy 异步 ORM；唯一业务 SQL 执行点位于 Vanna 的 `execute_with_repair`，执行前经过 SQLGlot 守卫。

覆盖四角色权限、员工所有权、部门隔离、列表脱敏、档案查重挂起、正反向向量匹配、缺口预警、考试锁时和答案隔离、阅卷自动接力、旧审批作废、培训测验及成长台账。
安全回归同时覆盖 SQL CTE 遮蔽/私有字段/多语句拦截、Prompt 隔离与上下文预算、审批微调校验、跨库提交失败后的幂等重试、错误调用审计、SSE 先持久化后 done、真实 HTTP 中断后关闭上游和保存部分文本。

## 真实服务核验

以下核验使用已有容器和实际百炼模型；运行时验收临时档案、账号、审批及业务记录已清理：

- `uv run python -m tests.live_smoke`：通过。结果见 [live-smoke.json](live-smoke.json)。
  包含 Windows 下 PgSQL Checkpointer 挂起/恢复、`vanna_readonly` 身份与 20 条统计范例、真实登录、Embedding/Milvus 搜人、人岗解释、Vanna 多阶段 SSE、Word/PDF 导出和制度重排问答。
- `uv run python -m tests.live_exam_smoke`：通过。结果见 [live-exam-smoke.json](live-exam-smoke.json)。
  包含真实 AI 出卷、HR 确认派发、服务器计时、切屏、阅卷、调级与培训双草稿接力、微调批准、课程打卡、课后测验及成长台账。
- 最终续跑时发现原容器已退出；仅启动原有 `tc_mysql`、`tc_postgres`、`tc_redis` 和 Milvus 及其依赖，没有重建底座、执行迁移或重新灌库。恢复后 MySQL/PgSQL/Redis/Milvus 均健康，全量测试通过。

## 运行说明

- `AI_MOCK_MODE=auto` 有 Key 时使用真实服务，无 Key 时使用确定性仿真；不以仿真掩盖真实模型失败。
- 当前百炼端点的 `qwen-turbo` 返回 404，制度问答按设计自动降级至 `qwen-plus`，真实链路已验证。
- 私有 OpenAI 兼容服务的重排须显式配置 `RERANK_BASE_URL` 和重排密钥，避免将私有凭证或文档发往默认公网服务。
- 首次启动或切换 Embedding 模式/模型时对齐五个向量集合；百炼向量调用自动按最多 10 条分批。
- 未开考任务有效期默认从派发起计算 7 天；开始作答后按服务器时间及 30 秒交卷宽限处理。培训派发默认 21 天，HR 可在审批载荷中微调。

契约变更提案：无。
