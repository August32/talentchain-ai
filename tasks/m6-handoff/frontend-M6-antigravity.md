# M6 前端完整包（复制本文件全部内容给Antigravity）

工作目录 C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026，分支codex/m6-frontend。先核实路径与分支，不在主仓工作。
先读取 AGENTS.md、docs/00、06、tasks/m5-handoff/acceptance-M5-20261216.md，并按路由读取01、03、07及代码契约。Standard迭代期，不重做设计问卷。一次只推进一个Task。
主协调独占主仓、共享Models/Alembic/Schema/OpenAPI/生成TS、路由总注册、Context、capabilities、Tokens、锁文件和docs。Worker仅提契约变更提案；不得修改共享资产，不push、不发布、不操作旧工作树。
档案合并、正式职级调整、测评培训派发复用HR HITL及经办复核分离；审批通过不等于业务生效。复用版本化回执和任务outbox；撤权、字段脱敏、范围、图谱/记忆/导出读取重验。缺证据不填分，缺硬条件待核实。继任培养仅草稿，不提前M7。异步SQLAlchemy ORM，业务零裸SQL，模型/检索/图谱走受控执行链。
仅合成材料，不付费、不外发、不用冻结660调参。生产ACCESS_POLICY_ENABLED默认不改。基础设施只由主协调预检、启停、备份迁移；结束停止留卷，不动Lite/Dify。
每次交付记录：当前Task、修改文件、执行命令/结果、Mock和真实部分、失败/跳过/未测、证据路径、契约提案、提交SHA；仅提交独占文件。后续Task必须收到主协调明确放行。

顺序与独占：
1. S6-02现在放行：frontend/src/pages/talents/、services/talents.ts与对应专项测试。上传进度切页/刷新恢复，标签二级入口、画像历史抽屉、2～3人叠加雷达及局部图。分数来源逐人对齐，未评分留空。现有services/api.ts只读，新适配器放services/talents.ts复用apiClient。
2. S6-04等待01/02合并联调：pages/admin/、pages/talents/及专项。组织树、编制下钻、周期盘点/校准；历史快照不因当前改名变化。
3. S6-06等待03/04合并联调：pages/matching/、services/matching.ts及专项。保留已批准旧圆环排名，增加两版权重/候选顺序对照、继任差距、准备周期依据、局部图与培养草稿。
首批现有接口：POST /api/v1/talents/upload（multipart files/person_status/dept_id/job_id）；GET /api/v1/talents/tasks/{task_id}；GET /api/v1/talents、/talents/{id}；POST /api/v1/talents/semantic-search；POST /api/v1/talents/rag/stream。既有请求/响应以schemas/talent.py及types为准，统一响应信封与SSE事件。
首批新增约定（契约已准备，端点由后端实现，不能宣称已可用）：GET /api/v1/talents/{id}/profile-history -> TalentProfileHistory；GET /api/v1/talents/tags -> SkillTagList；POST /api/v1/talents/tags（SkillTagWrite，Idempotency-Key） -> SkillTagOut；PUT /api/v1/talents/tags/{tag_id}（SkillTagWrite，If-Match + Idempotency-Key） -> SkillTagOut。静态tags路由须在/{id}之前。Python契约schemas/talent_m6.py，生成TS types/talentM6.ts，scripts/talent_contracts.py --check。没有分数返回null；数值必须携带同一人才的来源、版本、定位证据，历史读取重验授权。标签审核/熟练度/图谱映射等剩余契约由Worker早报提案，主协调硬化后继续。新增任务恢复列表若需要同样先提案，不猜接口。
复用 /versions、/versions/diff（object_type=archive）和既有审批/任务状态，不以approved冒充effective。九宫格和权重模拟增量待依赖门禁前硬化。

前端先读DESIGN-HUB.md、DESIGN.md、tokens.css。保留人才画像新版/人才对比新版、旧匹配圆环、青脉小呱及当前工作台/检索风格。已确认组件复用；新增美化按DESIGN-HUB§3.5先跨站21st.dev等选款给用户确认再适配Tokens，不一律shadcn、不硬编码色值间距。覆盖加载、空、思考、流式、中断、失败、恢复、成功、失权状态。测试mock只作为前端测试，不以mock越过联调门禁；尚无端点需明确未接通。

执行pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test。仅PC 1920×1080、100%缩放，记录实测视口。进度/提案/命令结果/提交写tasks/m6-handoff/frontend-progress.md，交付SHA给协调者。后续Task无须用户重新派单，但必须协调者放行。不要启动基础设施或修改全局router/Context/Tokens/types/锁文件；需要共享改动提案给协调者。
