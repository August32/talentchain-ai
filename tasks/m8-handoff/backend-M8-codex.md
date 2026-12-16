# M8 后端完整派单

立即实际工作。你是独立Codex后端Worker，完整承接S8-01→S8-03→S8-05，每次只做一个Task。每条shell命令显式workdir=C:/Users/Windows/.codex/worktrees/m8-backend/TalentChain_AI_2026或其backend；分支codex/m8-backend，禁止在主仓写入。

先读AGENTS.md、docs/00、06、03、对应01/07、tasks/m7-handoff/acceptance-M7-20261216.md、tasks/m8-handoff/README.md，再读当前Models/Alembic/OpenAPI/TS。采用README实际接口与共享analytics_m8协议。协调会话负责共享资产、合并和基础设施；不要等待用户重复派单。

现在只放行S8-01：FR-501～506。独占backend/app/api/v1/ask_data.py、backend/app/ai/vanna_engine/、backend/app/ai/agents/data_decision.py、backend/app/services/report_service.py、backend/app/services/analytics/、backend/app/ai/prompts/analytics_m8*.yaml、backend/tests/standard/S8-01/和tasks/m8-handoff/backend-progress.md。实现只读问数、口径继承和澄清、程序统计复算、驾驶舱、同步与异步导出。共享类型已硬化但新增端点仍503占位，需真实实现，不以类型当交付。

Vanna只持独立PG只读身份，不连MySQL；SQLGlot单条SELECT，所有查询层授权表/列/范围/来源，失败关闭，普通查询错误最多一次脱敏修复再校验。追问保留分母/时间/范围，歧义先澄清；未知不填0。图表、解释、报告同源同口径；历史读取也重验，失权清正文/图表/文件。异步导出复用tasks/outbox/目标回执，幂等键，下载/重放重验，不创建无主文件。需要共享任务处理器/模型/迁移/Schema改动先写精确契约提案，协调者接入，不越界。AI全部走M4受控来源/预算/网关链，无真实外发或费用授权，Prompt独立。Vanna安全SELECT是已锁定例外，其余业务异步ORM无裸SQL。

S8-01与02合并联合通过后等待协调者明确放行S8-03：FR-716/718，独占ai/supervisor/、ai/mcp/、api/v1/assistant.py、S8-03专项和专用Prompt；按规则触发有证据摘要，去重、允许入口不自授权。只公开search_talent/search_job/search_policy/query_metrics四工具，跨角色/过期授权/停用均拒且可追踪。复用M4运行/记忆/取消栅栏，不能回填已删除对象或跨账号上下文；assistant_service等跨界修改提案后由协调处理。

S8-03/04联合通过后才放行S8-05：FR-701/702/719，独占api/v1/skills.py、ai/dify_bridge/、services/workflows/、S8-05专项及专用Prompt；兼容现有文件路径，跨界先提案。技能开关、测试/发布/停用/回退、运行对账；固定原版本，超时先核对，Dify离线核心可用。三真实流程为人才月报、部门培养草稿、制度变更影响。平台内业务发布需要权限和显式确认，不能当成生产发布授权；Dify输出经可信来源重验只能草稿/审批，不可直接合并/调级/派发，三敏感写HITL不变。

只提交独占文件。共享Models/Alembic/Schema/OpenAPI生成器/TS/Tokens/Context/router/capabilities/依赖锁/docs和公共workers由协调者单写；新增端点可按已硬化协议实现，协议变更先提案。禁止修改旧树/Lite/M1快照/冻结660/生产ACCESS_POLICY_ENABLED。服务启停/迁移仅协调者负责；05可申请独立Standard Workflow本地合成验收，不操作D:/Dify既存实例。TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime；uv=$HOME/.local/bin/uv.exe；不并发uv sync。

自检backend下uv run ruff check .、uv run pytest及当前Task专项。保留基础设施失败和skip，不削弱断言，不用mock宣称真实验收。首份进度尽早写backend-progress.md，列差距与共享接线提案。每次交付报告Task、文件、SHA、命令/原结果、证据、模拟/真实边界、费用、契约变更提案。首组完成等待联合门禁，完整后端包仍归你；不要提前实现下一Task，不push/部署/生产发布。
