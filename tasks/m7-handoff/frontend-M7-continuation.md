# M7 前端尾包 S7-04（已放行）

当前状态：已放行。S7-01/02联合检查点主仓54通过/1 opt-in跳过、真API浏览器和独立实库竞争通过，立即推进S7-04。完整证据及原整库703/30/1的修补边界见acceptance-S7-01-02-20261216.md。

工作树C:/Users/Windows/.codex/worktrees/m7-frontend/TalentChain_AI_2026，codex/m7-frontend。已保留原S7-02交付分支codex/m7-frontend-s702-delivered，干净工作树已同步到de6bdc0（先fast-forward主仓最新协调派单提交）。不要reset到旧交付，先看git log和tasks/m7-handoff/coordinator-progress.md。每条命令显式workdir该树或frontend。原backend-M7/front-M7完整包、AGENTS、00/06/01/07、DESIGN-HUB/DESIGN/Tokens红线持续适用。

放行后只做S7-04：frontend/src/pages/training/、frontend/src/services/training.ts、frontend/tests/m7-training*.test.mjs、frontend/e2e/m7-training*.spec.ts及frontend-progress.md。共享Schema/生成TS/Tokens/Context/router/依赖锁/docs只读；遇到缺口写提案，协调者改。后端API仍在S7-03时，UI可接入协议但受控Mock不是联合验收。

协议见schemas/training_m7.py、types/trainingM7.ts、scripts/training_contracts.py --check及README第二组。GET steps、POST steps/{step_id}/complete、POST retests、GET effects。已有courses、diagnosis、plans/generate、plans、checkin、quiz/generate、quiz/submit、growth-timeline保持。新生成请求可带succession_candidate_id和baseline_assessment_id，需服务端核验来源；仅草稿，独立HR审批effective后才可学习/派发。

桥接/training?succession_candidate_id={draft.id}&talent_id={draft.talent_id}&job_id={draft.job_id}，读取保存的GET /positions/{job_id}/succession-drafts/{draft_id}。不要把URL当授权或直接激活培训。协调者负责matching页最小导航桥接，不在你的独占目录外修改。

保留现有课程/成长视图/雷达/青脉小呱与批准的组件，覆盖加载、空、Thinking/Streaming、断流、失败、撤权、冲突、恢复、成功。员工仅本人，已生效计划才允许打卡；打卡/课程测验不加能力分，复测必须独立测评派发审批。同卷/同量规/有效报告才显示可比delta，不同口径明确不可比且delta为空，原报告历史保留；正式等级仍审批。UI不信客户端自报分或本地时钟。

服务端步骤row_version与学习记录ID为准，完成/复测用Idempotency-Key与expected_version，409保留输入后重载。所有旧响应绑定身份/对象/授权版本，撤权与切号清空敏感数据。效果显示逐维基线/复测测评、报告、卷版/证据与差值，不从均分推断个人提升。

验证frontend下pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test。已修Playwright discovery可发现e2e/*.spec.ts；构建设TEMP/TMP为存在的本树.standard-local/build-temp（不要改压缩/依赖规避）。1920×1080/100%缩放，记录DPR1/scale1和截图。真API浏览器与Standard仅协调者管理；仅合成材料、零付费外发，不push。测试运行期间不要编辑。交付提交SHA、完整文件/命令/断言/证据、失败跳过未测及真实/受控Mock边界。只提交独占文件，不把S7-04或第一组当全部M7完成，不自动M8。

