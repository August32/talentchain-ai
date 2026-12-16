# S6-04 放行：组织编制与周期九宫格（Antigravity）

S6-01/02项目内轻量联合门禁已通过，见acceptance-S6-01-02-20261216.md；主协调现在明确放行S6-04，S6-06仍等待S6-03/04联合通过。用户已授权沿完整包继续，不必重新问需求。

工作树仍C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026，分支codex/m6-frontend。主协调已合入主仓137720a并在同源冲突保留主仓已通过选择器/真实skill编号校验，未丢S6-02提交。先读AGENTS/00/06、DESIGN-HUB/DESIGN/Tokens及本派单。独占pages/admin、pages/talents及专项；新增适配器frontend/src/services/orgReviews.ts可写。其他共享types/global stores/router/Tokens/locks/capabilities只读。

共享Python app/schemas/org_reviews.py、TS types/orgReviews.ts，生成检查scripts/org_review_contracts.py --check。后端正在实现以下准确API，不能以Mock冒充接通：
- GET /api/v1/reviews/cycles -> ReviewCycleList
- POST /api/v1/reviews/cycles，ReviewCycleCreate+Idempotency-Key -> ReviewCycleDetail；用户选择period/reason/low_threshold/high_threshold（默认40/70），生成本周期新版本，旧快照不覆盖。
- GET /api/v1/reviews/cycles/{cycle_id} -> ReviewCycleDetail
- POST /api/v1/reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations，ReviewCalibrationRequest+If-Match（人才calibration_version）+Idempotency-Key -> ReviewCycleDetail

响应均现有信封，适配器apiRequest自动拆信封。共享实际字段只能从已生成TS读取，缺字段提案给主协调。版本幂等409刷新不覆盖，保留待提交草稿供人工核对。

功能：在已有组织/人才页二级入口提供组织树（parent_id）、部门岗位编制下钻。岗位target/in_service/candidate_pool/vacant/overstaffed独立展示，不把储备计入在职编制；无岗位在职数单列unassigned_in_service。按周期与version选择历史，不以当前组织名称回填历史。界面标示scope_note为当前授权可见口径，隐藏数据不展示人数/标题。

盘点九宫格：横轴绩效、纵轴潜力；分界来自返回low_threshold/high_threshold，>=high高、>=low中，否则低。position=(潜力档-1)*3+绩效档，1～9；缺依据status=missing_evidence且position=null进待补充区，不补0、不从AI潜力评级推分。点击人员下钻来源版本/证据、校准前后/理由/actor/time。HR可人工校准，executive只读；正式职级不随盘点改变。校准前预览差异、提交版本与原因/证据，校准历史只追加。AI建议若后端未返回不可伪造，展示可核验规则解释即可。

保留已确认风格，复用组织树/抽屉/现有卡片和Tokens；新增美化按DESIGN-HUB§3.5跨站选款，不私自换版。PC1920×1080/100%，覆盖加载/空/缺依据/失败/409/失权/恢复/成功。页面不要出现数据库/框架缩写。

执行lint/tsc/test/build/Playwright，scope关键真实API由协调者完成，Mock与实测分列。截图记录viewport/DPR/scale。写frontend-progress.md：Task、文件、命令/失败修复/未测/提案/提交SHA。交付独占提交不push。基础设施/模型/迁移/生成types/共享文档归主协调，禁止改Lite/Dify/冻结集/生产默认开关。完成S6-04等待门禁，不先06。


补充已硬化AI建议接口：POST /api/v1/reviews/cycles/{cycle_id}/suggestions body ReviewSuggestionsRequest（talent_ids最多20），返回ReviewSuggestions（items含talent_id/calibration_version/signal/explanation/evidence）。用户显式点“AI盘点建议”时发起，覆盖思考/错误/409源已变化/失权清空，建议仅展示不自动校准。signal中文：supplement_evidence补充依据、verify_performance人工核验绩效、development_draft培养草稿建议、succession_review继任初筛复核。建议不能自动任命、改级或实际派发；依据和当前calibration_version对齐。最新共享类型已在主仓4c069f9，请只合入共享生成types/orgReviews.ts，不手写类型。后端当前实现中，未接通时明确报错不转Mock。
