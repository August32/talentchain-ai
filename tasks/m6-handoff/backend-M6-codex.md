# M6 后端完整包

工作树 C:/Users/Windows/.codex/worktrees/m6-backend/TalentChain_AI_2026，分支codex/m6-backend。每条shell调用显式workdir为该树或其backend，不在主仓执行。
先读取 AGENTS.md、docs/00、06、tasks/m5-handoff/acceptance-M5-20261216.md，并按路由读取01、03、07及代码契约。Standard迭代期，不重做设计问卷。一次只推进一个Task。
主协调独占主仓、共享Models/Alembic/Schema/OpenAPI/生成TS、路由总注册、Context、capabilities、Tokens、锁文件和docs。Worker仅提契约变更提案；不得修改共享资产，不push、不发布、不操作旧工作树。
档案合并、正式职级调整、测评培训派发复用HR HITL及经办复核分离；审批通过不等于业务生效。复用版本化回执和任务outbox；撤权、字段脱敏、范围、图谱/记忆/导出读取重验。缺证据不填分，缺硬条件待核实。继任培养仅草稿，不提前M7。异步SQLAlchemy ORM，业务零裸SQL，模型/检索/图谱走受控执行链。
仅合成材料，不付费、不外发、不用冻结660调参。生产ACCESS_POLICY_ENABLED默认不改。基础设施只由主协调预检、启停、备份迁移；结束停止留卷，不动Lite/Dify。
每次交付记录：当前Task、修改文件、执行命令/结果、Mock和真实部分、失败/跳过/未测、证据路径、契约提案、提交SHA；仅提交独占文件。后续Task必须收到主协调明确放行。

顺序与独占：
1. S6-01现在放行：backend/app/services/talent_service.py、api/v1/talents.py、ai/agents/archive_parser.py、对应专项tests/standard/S6-01。实现解析查重、审批合并、画像历史、标签治理、语义检索与多档案问答。扫描件/重复导入追溯，合并只一次，逐人证据。必要新辅助文件仅限services/talents/，Prompt独立管理，新增prompt可在ai/prompts/talent_m6*.yaml。其他重叠服务（approval_service/review_service/versions/chat_service/workers）只读，先报协调者修补提案。
2. S6-03等待01/02联调门禁：services/org_service.py、services/reviews/、api/v1/reviews.py和S6-03专项。周期盘点、九宫格校准、编制在职口径，空缺超编按周期复算，校准前后留版。
3. S6-05等待03/04门禁：services/match_service.py、api/v1/jobs.py、ai/agents/job_matcher.py及S6-05专项。结构化岗位、双向硬过滤、分项解释、权重试算、预警、继任建议；可复算排名、待核实、不污染正式权重。
首批现有接口：POST /api/v1/talents/upload（multipart files/person_status/dept_id/job_id）；GET /api/v1/talents/tasks/{task_id}；GET /api/v1/talents、/talents/{id}；POST /api/v1/talents/semantic-search；POST /api/v1/talents/rag/stream。既有请求/响应以schemas/talent.py及types为准，统一响应信封与SSE事件。
首批新增约定（契约已准备，端点由后端实现，不能宣称已可用）：GET /api/v1/talents/{id}/profile-history -> TalentProfileHistory；GET /api/v1/talents/tags -> SkillTagList；POST /api/v1/talents/tags（SkillTagWrite，Idempotency-Key） -> SkillTagOut；PUT /api/v1/talents/tags/{tag_id}（SkillTagWrite，If-Match + Idempotency-Key） -> SkillTagOut。静态tags路由须在/{id}之前。Python契约schemas/talent_m6.py，生成TS types/talentM6.ts，scripts/talent_contracts.py --check。没有分数返回null；数值必须携带同一人才的来源、版本、定位证据，历史读取重验授权。标签审核/熟练度/图谱映射等剩余契约由Worker早报提案，主协调硬化后继续。新增任务恢复列表若需要同样先提案，不猜接口。
复用 /versions、/versions/diff（object_type=archive）和既有审批/任务状态，不以approved冒充effective。九宫格和权重模拟增量待依赖门禁前硬化。

运行：TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，uv=$HOME/.local/bin/uv.exe。共享runtime不得并发uv sync或修改依赖。backend运行uv run ruff check .、uv run pytest及对应专项，真实基础设施由协调者安排；资源预检失败不绕过。保留原始失败日志，提交后报SHA并等待下一门禁。立即完成S6-01差距检查，尽早将阻塞共享契约清单写在tasks/m6-handoff/backend-progress.md（唯一允许写的handoff进度文件），继续可独立工作。不要等待用户再次派单。
