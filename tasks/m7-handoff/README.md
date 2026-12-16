# M7 主协调记录

2026-12-16：用户授权推进M7；基线71d1389，主协调独占主仓、共享契约与基础设施。Standard迭代期，沿用83项决策和M6轻量验收限制。

顺序：S7-01后端与S7-02前端并行；合并并联合验收后主协调放行S7-03与S7-04。最终必须验收E03、E04、E06，不自动进入M8。

## 首批代码差距和共享基线
已有ExamQuestion/QuestionVersion/Paper/PaperVersion/PaperItem/ScoreReview、AssessmentTask.deadline_at/row_version及审批执行回执，不需先新建同义表。现有接口只有generate/list/detail/tab-switch/submit；需要接入题库版本、去重组卷、续答CAS和追加复核历史。持久报告分项证据的存储适配须由后端尽早提案，协调者处理。

Python契约backend/app/schemas/assessment_m7.py；生成TS frontend/src/types/assessmentM7.ts；漂移检查scripts/assessment_contracts.py --check。这些是待实现接口的共同协议，不能当成已上线能力。旧接口请求形状保持，版本冻结和派发检查须同样执行。

新增接口计划（后端实现后协调者审核OpenAPI并登记漂移清单）：GET/POST /api/v1/questions；PUT /api/v1/questions/{id}；POST /api/v1/papers；GET /api/v1/papers/{id}；PUT /api/v1/assessments/{id}/answers；GET /api/v1/assessments/{id}/session；GET/POST /api/v1/assessments/{id}/reviews。QuestionWrite/QuestionOut，PaperCreate/PaperOut，AssessmentAnswersSave/AssessmentSessionState，ScoreReviewCreate/ScoreReportOut分别对应；列表沿用分页信封，复核列表items。更新题目If-Match、所有新增写操作Idempotency-Key；保存答案使用expected_version。需扩展契约必须先提案。派发复用既有HR审批，新增paper_version_id传入生成请求需协调者另行硬化。

## 验收边界
仅合成材料，无付费/外发授权。冻结660不调参；生产ACCESS_POLICY_ENABLED默认、Lite/Dify及M1快照不变。基础设施由协调者预检/备份/升级/启停；资源不足不绕过。真实供应商质量、生产性能另列，保留全部失败和跳过。本记录尚不表示M7验收通过。
