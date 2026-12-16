# M8 前端完整派单（整份交给Antigravity）

立即实际工作。独立前端工作树C:/Users/Windows/.codex/worktrees/m8-frontend/TalentChain_AI_2026，分支codex/m8-frontend。每条命令显式workdir为该树或frontend，禁止主仓写入。完整承接S8-02→S8-04→S8-06，每次只做一个Task，无需用户重派完整包。

先读AGENTS.md、docs/00、06、03、对应01/07、M7验收、tasks/m8-handoff/README.md、DESIGN-HUB.md/DESIGN.md、tokens.css与当前OpenAPI/生成TS。使用frontend/src/types/analyticsM8.ts和已有任务/助手类型；新增接口仍待后端实现，不用mock冒充完成。协议精确见README，接口未接通明确显示不可用并上报。

现在仅放行S8-02：独占frontend/src/pages/dashboard/、pages/analytics/、services/analytics.ts、frontend/tests/e2e/S8-02/、frontend/tests/analytics-m8.test.mjs和tasks/m8-handoff/frontend-progress.md。保留用户选定快捷问数、管理层原首页、智能分析新版分栏，补驾驶舱第二视图/时间部门下钻/导出。长右侧回答独立滚动，图表与提问框位置保持可见；图表切换无额外模型调用，筛选/口径/分母/数据时间/解释/报告一致。未知和0明确区别，歧义先澄清，异步报告用真实任务状态和授权下载。失权清旧正文/图表/附件；错误JSON不能保存文件。需要公共API方法/全局类型/共享Context修改先提案。

S8-01/02经协调者合并联合验收后才放行S8-04：独占components/assistant/、components/layout/、对应专项和进度；可收起助手、提醒依据与获授权入口，保留快捷问数。切页/切号隔离上下文，旧对象移除或取消后不能回填。复用M4助手运行/取消/记忆，不自行生成权限或直接触发敏感业务写。

S8-03/04联合通过后才放行S8-06：独占pages/skills/、services/skills.ts及专项；展示流程版本/运行进度/失败和回退确认，旧运行查原版本，未授权不可发布，测试/平台业务发布/停用/回退有明确用户意图。三流程月报、部门培养草稿、制度变更影响；输出只能草稿/审批，Dify离线核心可用。发布按钮不能绕过平台授权，不能直接合并/调级/派发。

只使用桌面PC SPA，1920×1080、100%缩放，记录实际viewport。沿用选定工作台和青脉小呱、旧快捷问数/首页及已选分栏；已确认组件复用不重复选款。新增美化必须按DESIGN-HUB §3.5跨站检索开源组件给用户选款，未选前继续可做的功能/测试。样式仅Tokens，无魔法色值/间距，面向用户不展示实现术语。覆盖适用加载/Empty/Thinking/Streaming/中断/失败/恢复/成功。

共享Schema/Models/Alembic/OpenAPI生成TS/Tokens/Context/router/capabilities/依赖锁/docs由协调者独占。需要变更提交精确契约变更提案，继续不依赖部分。不要写后端或旧工作树，不改Lite/M1/冻结660，不push/部署/生产发布、不外发业务材料/付费。Standard服务启停和迁移仅协调者负责。

自检frontend下pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test；检查实际视口、截图和适用状态。受控响应浏览器与真API联调证据分列，不混称真实服务。首份差距与接线提案尽早写frontend-progress.md。每次报告Task、文件、提交SHA、命令/原结果/失败跳过、截图/证据、模拟/真实范围、费用和契约变更提案。S8-02完成等待协调者联合放行；不自行越过03/04或05/06门禁。完整前端包持续由你负责。
