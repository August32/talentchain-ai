# M7 主协调记录

**最新状态（2026-12-16）**：M7 S7-01～04及E03/E04/E06完成项目内轻量验收，见[最终验收记录](acceptance-M7-20261216.md)。Standard已停止、卷保留；不进入M8。下文为各轮历史，不覆盖原始失败/跳过/未测边界。

2026-12-16：用户授权推进M7；基线71d1389，主协调独占主仓、共享契约与基础设施。Standard迭代期，沿用83项决策和M6轻量验收限制。

顺序：S7-01后端与S7-02前端并行；合并并联合验收后主协调放行S7-03与S7-04。最终必须验收E03、E04、E06，不自动进入M8。

## 首批代码差距和共享基线
已有ExamQuestion/QuestionVersion/Paper/PaperVersion/PaperItem/ScoreReview、AssessmentTask.deadline_at/row_version及审批执行回执，不需先新建同义表。现有接口只有generate/list/detail/tab-switch/submit；需要接入题库版本、去重组卷、续答CAS和追加复核历史。持久报告分项证据的存储适配须由后端尽早提案，协调者处理。

Python契约backend/app/schemas/assessment_m7.py；生成TS frontend/src/types/assessmentM7.ts；漂移检查scripts/assessment_contracts.py --check。这些是待实现接口的共同协议，不能当成已上线能力。旧接口请求形状保持，版本冻结和派发检查须同样执行。

新增接口计划（后端实现后协调者审核OpenAPI并登记漂移清单）：GET/POST /api/v1/questions；PUT /api/v1/questions/{id}；POST /api/v1/papers；GET /api/v1/papers/{id}；PUT /api/v1/assessments/{id}/answers；GET /api/v1/assessments/{id}/session；GET/POST /api/v1/assessments/{id}/reviews。QuestionWrite/QuestionOut，PaperCreate/PaperOut，AssessmentAnswersSave/AssessmentSessionState，ScoreReviewCreate/ScoreReportOut分别对应；列表沿用分页信封，复核列表items。更新题目If-Match、所有新增写操作Idempotency-Key；保存答案使用expected_version。需扩展契约必须先提案。派发复用既有HR审批，新增paper_version_id传入生成请求需协调者另行硬化。

## 验收边界
仅合成材料，无付费/外发授权。冻结660不调参；生产ACCESS_POLICY_ENABLED默认、Lite/Dify及M1快照不变。基础设施由协调者预检/备份/升级/启停；资源不足不绕过。真实供应商质量、生产性能另列，保留全部失败和跳过。本记录尚不表示M7验收通过。

## 第二组共同协议准备（062676a，尚未放行业务实现）
Python schemas/training_m7.py、生成TS types/trainingM7.ts及scripts/training_contracts.py --check；契约/现有OpenAPI专项11通过。第二组只有首组联合门禁后才放行。

- POST /api/v1/training/plans/generate沿用TrainingPlanGenerateRequest，新增可选succession_candidate_id（M6已保存SuccessionCandidate.id）和baseline_assessment_id；应重验候选/岗位/人才/报告来源，不可直接信任客户端ID。返回既有approval_id+plan；必须保持draft，待独立HR审批生效。
- GET /api/v1/training/plans/{id}/steps → items: TrainingStepOut[]；course_version_id冻结，baseline_id/retest_id是测评ID；learning_record_ids只含当前本人该步骤的真实记录；due_at/reminder由服务器生成。
- POST /api/v1/training/plans/{id}/steps/{step_id}/complete，TrainingStepComplete(expected_version,learning_record_id)，Idempotency-Key；必须核对学习记录同人才/步骤/课程且计划已生效，不能填入自报能力分。
- POST /api/v1/training/plans/{id}/retests，TrainingRetestCreate(step_id,expected_version,paper_version_id?,time_limit_minutes)，Idempotency-Key → TrainingRetestOut。只创建待审批测评草稿，复用S7-01冻结/独立HR审批/派发链，不能直接assigned。
- GET /api/v1/training/plans/{id}/effects → TrainingEffectsOut。逐维携带基线/复测测评ID、报告版本、卷版和分数，delta程序复算。缺源/不同卷或量规不可比，delta=null，reason明确；正式职级不自动变化。
- 既有checkin/quiz/growth-timeline契约保留，请求只给行为和答案，分数服务器复算。PlanStep、LearningRecord、CourseVersion已有模型优先复用；需要Models/迁移/审批payload课程冻结扩展先提案，主协调单写。
- GET /positions/{job_id}/succession-drafts/{draft_id}重验读取已有草稿；前端桥接参数约定/training?succession_candidate_id={draft.id}&talent_id={draft.talent_id}&job_id={draft.job_id}。URL参数不代表授权/审批。
