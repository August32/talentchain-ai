# S3-01 部分交付校验（2026-12-14）

- 工作树：C:/Users/Windows/.codex/worktrees/m3-backend/TalentChain_AI_2026；分支 codex/m3-backend；起点 c1c9e332b39645cfb960434f6249e76d8da9454c，开始时干净。
- 执行目录 backend/；TC_STANDARD=m0；UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime；使用 $HOME/.local/bin/uv.exe，均带 --frozen，未改依赖锁。
- `uv run --frozen ruff check .`：退出0，All checks passed。
- `uv run --frozen pytest tests/standard/S3-01 -q`：退出0，28 passed，最终复测8.92秒。验证六范围、范围移除、空目标/组织异常、deny及未知效果拒绝、授权时间窗/主体/用途/禁自审前置、UTC持久时间、代次缺回填/旧代次拒绝/事务回滚。
- `uv run --frozen pytest -q`：退出1，205 passed、13 skipped、1 failed，181.31秒。失败 `tests/test_core.py::test_live_four_db_infrastructure_probe`：MySQL unreachable（连接被拒），同时日志显示PostgreSQL/Redis连接被拒。按派单未自行启动Standard或停止Dify。13项按默认演练开关跳过（迁移、投影、备份、模拟、质量等真实服务演练），不能当作通过。
- 全量运行期间加强了代次的锁定当前读、强制刷新identity map及拒绝布尔代次；以上最终专项与Ruff覆盖最后版本。未再次运行完整耗时门禁，实库前置仍不满足。
- 保留现有 pytest_asyncio fixture scope、Vanna/Pydantic、Alembic配置弃用提示，未越界修改。
- `git diff --check`通过；只新增 services/access/ 与 tests/standard/S3-01/ 内文件。业务访问只使用异步SQLAlchemy ORM，无裸SQL。

## 实测与未测

原语算法为真实Python执行；代次测试使用临时SQLite及现有world夹具，外部Redis/向量/模型为内存或Mock。没有真实MySQL锁/并发、多进程撤权、跨库项目变更、真实旧JWT/缓存/流式输出撤权测试。测试标题中的旧token/cache指相同代次参数被拒绝，不是完整入口联调。

尚未实现绑定/规则目标解析、四预设初始化、自定义角色配置、字段遮盖、限时授权申请批准/幂等/审计、auth/access路由、capabilities开启以及旧入口接入。原因及最小提案见 CONTRACT_PROPOSAL.md，等待主会话硬化并同步共享契约。

本次未改主仓、前端、schema/models/迁移/路由注册、冻结评测材料，未运行模型/裁判付费调用、未启停基础设施、未推送或合并、未进入S3-03。S3-01不标完整验收。
