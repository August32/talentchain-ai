# M7 后端完整派单（独立Codex桌面会话）

立即实际工作。每次命令显式workdir=C:/Users/Windows/.codex/worktrees/m7-backend/TalentChain_AI_2026（或backend）。分支codex/m7-backend。先读AGENTS.md、docs/00、06、03、相关01/07、tasks/m6-handoff/acceptance-M6-20261216.md和tasks/m7-handoff/README.md，再看Models/Alembic/OpenAPI/生成TS。

你承接完整后端包S7-01→S7-03，一次只做一个Task。现在仅放行S7-01：题库版本、去重组卷、审批派发、服务器限时、阅卷复核。独占backend/app/services/assessment_service.py、backend/app/api/v1/assessments.py、backend/app/ai/agents/assessment_analyst.py、backend/app/services/assessments/、backend/tests/standard/S7-01/、backend/app/ai/prompts/assessment_m7*.yaml，以及tasks/m7-handoff/backend-progress.md。
S7-01和S7-02合并联合通过后，等待协调者明确放行S7-03：真实能力缺口生成计划，经独立HR审批派发，学习/测验/复测/画像。届时独占backend/app/services/training_service.py、backend/app/api/v1/training.py、backend/app/ai/agents/training_coach.py、backend/app/services/training/、backend/tests/standard/S7-03/、backend/app/ai/prompts/training_m7*.yaml。不能擅自提前。

共享Models/Alembic/Schema/OpenAPI/生成TS/总router/Context/capabilities/Tokens/锁文件/docs及workflow/approval/review/workers仅主协调写。需要跨边界时在backend-progress写精确契约提案和必要改动，继续独立工作。不修改旧M2～M6树、不push发布。
首批协议和端点见README及schemas/assessment_m7.py。复用既有版本表与执行回执，先审查缺口，尽早报持久报告/审批冻结的跨界提案，不临时绕过。

未派发不可答；仅受试者本人作答；服务端锁时、超时/手交竞争一次结果、刷新恢复已存答案；不信本地时钟分数。冻结题目/量规/答案版本；客观程序复算、主观逐项原量规及作答证据、独立复核追加报告，历史可回溯。兼容旧API不得绕过版本/审批/范围。HR经办与复核分离；审批approved和业务effective分别跟踪，通知唯一。读取历史/来源/导出/图谱/记忆重验授权，撤权或源版本变化停止旧响应。
培养沿用M6有来源草稿，不凭空生成能力分；打卡不加能力分，同口径分项才能比较，不同卷/量规标不可比；正式职级仍审批。AI走M4受控网关/预算/来源批准，Prompt独立，全部业务异步SQLAlchemy ORM，禁止裸SQL。

仅合成材料，无真实付费/外发授权，不碰冻结660、Lite/Dify、M1快照或生产ACCESS_POLICY_ENABLED默认值。服务生命周期/迁移由协调者负责，不自行启动/停止。TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime；uv=$HOME/.local/bin/uv.exe；不得并发uv sync。
交付运行backend下uv run ruff check .和uv run pytest及Task专项；保留失败/跳过/未测与真实/受控模拟界限。每次报告Task、文件、命令、断言、证据、费用、契约提案、提交SHA。只提交独占文件；完成S7-01后等待联合门禁，不终结整个M7。现在开始差距检查并将首份进度写入backend-progress.md，不等待用户重派。
