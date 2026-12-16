# S6-06 放行：匹配权重对照与继任草稿（Antigravity 完整尾包）

S6-03/04项目内轻量联合通过，见acceptance-S6-03-04-20261216.md。主协调明确放行S6-06；完成后等待整M6联合验收，不进入M7。用户已授权完整包继续，无需重问需求。

工作树 `C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026`，分支codex/m6-frontend。先确认git status干净、读取AGENTS/00/06、DESIGN-HUB/DESIGN/tokens及本派单，再合入codex/standard的已提交共同基线（不覆盖本地未提交内容）。主仓已修复S604真实证据payload、HR角色、AI建议入口和嵌套抽屉Escape，合并时保留这些修复。独占frontend/src/pages/matching、可新建services/matching.ts、tests专项；其他服务适配、共享types/router/stores/Tokens/locks/docs只读。00等主仓文档由协调者写。

准确共享类型是 `frontend/src/types/matchingM6.ts`，由 `scripts/matching_contracts.py` 生成，不能手写修改。后端同批实现中，禁止失败后切Mock冒充可用。新接口均现有响应信封（apiRequest拆封）：

- POST `/matching/m6/job-to-talents`，body既有JobToTalentsMatchRequest -> MatchingResults。
- POST `/matching/m6/talent-to-jobs`，body既有TalentToJobsMatchRequest -> MatchingResults。
- POST `/matching/weight-simulations`，WeightSimulationRequest -> WeightComparison。
- POST `/positions/{id}/weight-suggestions`，无body -> WeightSuggestion，只建议不保存正式配置。
- POST `/positions/{id}/succession`，SuccessionRequest -> SuccessionPlan。
- POST `/positions/{id}/succession-drafts`，SuccessionDraftRequest + If-Match岗位job_version + Idempotency-Key -> SuccessionDraftOut。
- GET `/positions/{id}/succession-drafts/{draft_id}` -> SuccessionDraftOut，按当前范围与来源版本重验。
- 既有 GET `/positions/shortage-alerts` 预警、GET `/versions?object_type=weights&object_id={job_id}` 权重历史继续复用；正式保存仍既有PUT `/positions/{id}/weights`，本Task主要试算，不自动发布权重。

行为要求：

1. 保留已批准旧圆环排名、青脉小呱和当前页风格。新双向接口返回MatchPair（岗位/版本/weights/candidate），适配圆环只显示有分且hard_filter_status=passed者；pending_verification单列“待核实”，failed明确排除，不能画假0分或进入正式名次。空、权限拒绝、失败、取消与重试清晰。
2. candidate.factors按四个key展示数值与逐项evidence、hard_conditions逐项通过/失败/待核实。真实0可显示，null为暂无依据。岗位必备资质来自PositionOut.required_qualifications_json（可能旧岗位无值）；不要假定档案没证书就是未持证。
3. 权重四项0..1总和1；显式点击试算展示official_weights/simulated_weights、同一candidate的official/simulated score与rank、排序变化。snapshot_hash表示本次冻结证据；不在前端重造服务端分项或悄悄改正式配置。AI建议需用户显式采用为输入草稿，Thinking/Error/Empty/恢复，默认不调用或保存。
4. 继任展示编制target/in_service/candidate_pool/vacant/overstaffed，qualified_count单列；储备不占编制。候选gaps、tier、expected_months和preparation_basis/evidence/uncertainty逐人核对，null周期显示待核实，不编造0月。对照两人可复用已有能力对比组件。
5. 局部图用已批准graphApi受控查询入口、按人才ID和现有权限，不使用任意Cypher或自行推断节点。已有MatchEvidence/图谱组件优先复用；图缺数据给空态。
6. 培养草稿显式选择候选/输入reason，body携带本次SuccessionPlan.snapshot_hash及talent_id，If-Match绑定job_version，重试保持相同Idempotency-Key；409保留用户草稿但要求刷新证据重新确认。返回status=draft/dispatched=false，刷新用GET回读。不创建/派发TrainingPlan、不任命、不调职级、不提前做M7审批派发。
7. 请求中止或换岗位/换人/角色失权时防旧响应覆盖，敏感旧结果清空；每次API失败正常显示错误不切Mock。

仅PC1920×1080/100%，记录viewport/DPR/visualViewport.scale。复用已批准组件不重选；若新增美化，遵守DESIGN-HUB§3.5先跨站选款再Tokens适配，禁止硬编码。新增请求层使用apiRequest及生成类型。

执行pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test（测试可使用显式受控替身，必须与真实联调分列）。专项至少断言：硬条件失败调高权重仍不排名、同一分项两版权重可复算、pending/null不画零分、继任周期依据与草稿唯一请求键、409/403/思考/失败恢复、旧圆环保留。root最终真实API验收。记录frontend-progress.md并提交独占变更，回报SHA/文件/命令结果/失败修复/截图/提案，不push不启停服务。后端未就绪可先做显式Mock专项但不能声称联合验收。
