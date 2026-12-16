# Antigravity M6续派（一次交付完整剩余包）

用户要求持续推进到M6验收。继续既有M6完整包，工作树C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026，codex/m6-frontend。协调者刚在该树干净状态合入主仓8040c09，唯一同源E2E冲突保留主仓已复测选择器；不得回退构建拆包、完成上传进度恢复或共享Schema。

先读AGENTS.md、docs/00、docs/06、原frontend-M6-antigravity.md及README当前状态。仍一次一个Task。

当前只放行补齐S6-02：共享types/talentM6.ts已增加TalentSkillWrite/ReviewRequest/Out/List、TagGraphMappingWrite/Out/List。后端正在完成实际端点，不能以Mock冒充接通。独占范围沿用pages/talents、services/talents.ts、专项tests。

- 在人才画像/标签二级入口补技能原始表述、熟练度（null未评分，0真实零分）、来源版本/定位、审核状态、复核原因及历史；复核不可自审、审核前不当作事实。证据逐人校验，不串用。
- 对接GET/POST /talents/{id}/skills，POST /talents/{id}/skills/{skill_id}/review（TalentSkillReviewRequest）。写入Idempotency-Key；审核If-Match。response根为TalentSkillOut或TalentSkillList。切号/失权/409重验并清空受限内容。
- 标签映射历史GET /talents/tags/{tag_id}/graph-mapping -> TagGraphMappingList；PUT同路径 -> TagGraphMappingOut，首版If-Match绑定tag.row_version，已有版本绑定最新mapping.row_version。body TagGraphMappingWrite，node_key只能skill:前缀。新增版本不覆盖旧版；POST /talents/tags/{tag_id}/graph-mapping/{mapping_id}/review用ReviewRequest，If-Match被审核版本。禁止自审，只采用已批准映射。原本显示“待契约”的提示改为实际操作，不展示内部数据库/框架术语。
- 进度仍兼容GET /talents/tasks/{task_id}；新GET /talents/tasks为本人且当前权限有效的列表（{items:UploadTaskProgressData[]}），可在刷新/重登时找回近期任务，不猜其他字段。
- 模型/Schema/类型由主协调写，前端只导入已生成类型。需要新字段先记录准确提案，不改共享资产。

仅在主协调在主仓README明确写出S6-01/02联合验收通过后，继续S6-04（组织树、部门岗位编制下钻、周期盘点、九宫格及校准前后历史，历史组织快照不随当前改名），共享接口届时从代码/OpenAPI读取，禁止先猜。仅在S6-03/04联合通过后，继续S6-06（保留旧圆环排名、权重前后试算对照、继任差距和周期依据、局部图及培养草稿），无实际派发/M7。

延续青脉小呱、画像/对比新版、匹配旧圆环。现有组件复用；新增美化按DESIGN-HUB§3.5先跨站21st.dev等选款，不擅自改风格。全部Tokens。SSE覆盖思考/流式/中断/错误/恢复/完成，权限变化即时隐藏。

执行pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test。1920×1080、100%缩放，记录实际viewport/DPR/scale。TEMP/TMP可用该树.standard-local/build-temp，目录存在才设。主仓已修复manualChunks，勿关闭压缩或改锁来规避。

交付每批独占commit SHA、文件、命令结果、失败修复和未测、真实API与Mock边界到frontend-progress.md。不要宣称完整M6完成。基础设施、共享契约、全局stores/router/capabilities/Tokens/locks只读。仅合成、不付费不外发、不动冻结集、Lite/Dify及旧树，不push发布。
