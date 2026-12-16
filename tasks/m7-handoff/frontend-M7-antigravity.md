# M7 前端完整派单（请完整转交Antigravity）

请立即在C:/Users/Windows/.codex/worktrees/m7-frontend/TalentChain_AI_2026，分支codex/m7-frontend工作；每条shell显式workdir。先读AGENTS.md、docs/00、06、相关01/07、DESIGN-HUB.md、DESIGN.md、tokens.css、tasks/m6-handoff/acceptance-M6-20261216.md及tasks/m7-handoff/README.md。Standard迭代期，沿用批准组件，无需重复选款。

完整前端包S7-02→S7-04，每次一个Task。现在只放行S7-02：保留已选21st.dev测评进度卡，增加题库质量、冻结试卷版本、刷新续答/服务器倒计时、复核前后报告与历史/原量规。独占frontend/src/pages/assessments/、frontend/src/services/assessments.ts（可新建）、frontend/tests/m7-assessments*.test.mjs、frontend/e2e/m7-assessments*.spec.ts及tasks/m7-handoff/frontend-progress.md。
S7-01/02合并联合验收、协调者明确放行后才S7-04：课程、阶段提醒、成长台账、效果对照；独占frontend/src/pages/training/、frontend/src/services/training.ts（可新建）、frontend/tests/m7-training*.test.mjs、frontend/e2e/m7-training*.spec.ts。走通继任建议→有来源培养草稿→独立HR审批→派发→学习测验→复测→画像，员工仅本人。正式职级不自动变化，同卷同量规才可比。

真实协议见README、schemas/modules.py、schemas/assessment_m7.py和生成types/assessmentM7.ts。新增端点仍待后端实现，不以Mock冒充联合验收。先做可独立UI与接入层、保留Error/Empty/Thinking/Streaming/中断/恢复/成功态。答案保存expected_version，服务端deadline/server_now及回读答案为准；断流不能完成，撤权/版本变化丢弃旧响应。禁止展示参考答案给未交卷员工。
共享类型/Schema/Tokens/依赖锁/Context/router/capabilities/docs及其他模块只读。跨边界报契约提案，不自己修改，不改他人未提交内容、旧树或Lite/Dify，不push发布。复用现有抽屉/雷达/成长视图及青脉小呱，全部样式Tokens；新增美化先DESIGN-HUB§3.5跨站选款。PC仅1920×1080、100%缩放，记录实际viewport。

验证：frontend下pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test；真实API浏览器由协调者安排，不私启Standard服务。仅合成材料，不真实付费/外发。报告Task/文件/命令结果/截图与证据/Mock和真实界限/失败跳过未测/契约提案/提交SHA。只提交独占文件。先将差距与任何共享文件阻塞写frontend-progress.md；S7-02完成后等待门禁，不当成M7完成。
