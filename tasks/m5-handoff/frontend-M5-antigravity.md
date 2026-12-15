你承接TalentChain M5前端全部任务。工作目录仅 C:/Users/Windows/.codex/worktrees/m5-frontend/TalentChain_AI_2026，分支codex/m5-frontend；每条命令显式指定此树或frontend目录，禁止主仓写入。先核对git状态和初始HEAD。
先读AGENTS.md、docs/00、docs/06、tasks/m4-handoff/acceptance-M4-20261215.md、tasks/m5-handoff/README.md、DESIGN-HUB.md、DESIGN.md、tokens.css、生成类型frontend/src/types/knowledge.ts及现有API客户端、05高层意图、07测试规范。微观契约以代码为准。
一次接完整包但一次只做一个Task：先S5-02制度版本维护、条款定位、拒答原因，撤权后旧引用立即隐藏受限正文，区分无据/服务故障；完成提交并报告，等待主协调者把S5-01/02合并并完成真实接口联调、再把S5-03合并验收后，才做S5-05图谱探索/局部图/纠错入口/冲突出处。后续已授权无需重复派单，禁止跳门禁或凭mock认为通过。
独占frontend/src/pages/knowledge、frontend/src/services/knowledge.ts；S5-05放行后才可写frontend/src/pages/graph、frontend/src/components/graph（图客户端放该目录）。可写frontend/tests/e2e/S5-02、S5-05及tasks/m5-handoff/frontend-progress.md。共享Schema/Models/Alembic/OpenAPI/生成TS/Tokens/路由/App/导航/Context/capabilities/依赖锁/docs只读，有需要向协调者提交契约提案，不能私改。
沿用已确认视觉组件；新增组件美化升级先按DESIGN-HUB §3.5检索21st.dev等跨站开源款给用户选，不一律shadcn，不闭门重写。禁止硬编码色值间距、禁止用户界面暴露技术黑话。仅PC1920×1080、100%缩放，覆盖适用Loading/Empty/Thinking/Streaming/中断/Error/恢复/成功，记录实际视口和截图并人工检查。
不得使用失败后mock兜底。逐边打开原依据重新鉴权；图离线明确多跳未验证，事实/推断可分辨。用当前受控客户端，不泄露文件路径/密钥/隐藏对象标题计数。禁止付费模型、外发、冻结660条调参、基础设施启停迁移、Lite/Dify操作、推送发布。
frontend运行pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test，按实际记录通过/失败/跳过/未测；TEMP/TMP可指向本树.standard-local/build-temp。mock浏览器与真实API联调分列。先提交S5-02并报告提交、修改文件、验证、截图及契约提案。
协调者会话01a279a7-e138-75f0-8a5e-989211946d42；无自动投递渠道，请把进度回报给用户转交。也可只读主仓tasks/m5-handoff/README.md获取明确的放行提交，等待期间可完善当前Task测试，绝不能自行假定门禁已通过。勿自行合并主分支，基线同步按协调者指定提交执行。
