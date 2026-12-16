# M6 协调记录

基线：976b462；用户已授权M6，不代表完成验收。主协调独占共享契约、主仓与基础设施。

| 任务 | 状态 | 放行条件 |
| --- | --- | --- |
| S6-01 / S6-02 | 首批派发准备 | 共同基线专项通过 |
| S6-03 / S6-04 | 未放行 | 01/02合并联调通过 |
| S6-05 / S6-06 | 未放行 | 03/04合并联调通过 |

差距：已有上传轮询、查重审批、档案版本、语义搜人、RAG与匹配基础；已有ProfileVersion、SkillTag/TagAlias/TalentSkill、ExecutionReceipt等模型。画像历史、证据维度与标签治理前端契约缺失，先添加talent_m6.py及生成类型；模型不重复建表。现有上传进度只可按task_id取回，任务发现/授权恢复与持久化需专项核验。审批执行已有回执与outbox，复用并补历史合并回归。九宫格与模拟尚未验收。

首批契约见下文。新增端点尚待实现，不能当作完成。

首批现有接口：POST /api/v1/talents/upload（multipart files/person_status/dept_id/job_id）；GET /api/v1/talents/tasks/{task_id}；GET /api/v1/talents、/talents/{id}；POST /api/v1/talents/semantic-search；POST /api/v1/talents/rag/stream。既有请求/响应以schemas/talent.py及types为准，统一响应信封与SSE事件。
首批新增约定（契约已准备，端点由后端实现，不能宣称已可用）：GET /api/v1/talents/{id}/profile-history -> TalentProfileHistory；GET /api/v1/talents/tags -> SkillTagList；POST /api/v1/talents/tags（SkillTagWrite，Idempotency-Key） -> SkillTagOut；PUT /api/v1/talents/tags/{tag_id}（SkillTagWrite，If-Match + Idempotency-Key） -> SkillTagOut。静态tags路由须在/{id}之前。Python契约schemas/talent_m6.py，生成TS types/talentM6.ts，scripts/talent_contracts.py --check。没有分数返回null；数值必须携带同一人才的来源、版本、定位证据，历史读取重验授权。标签审核/熟练度/图谱映射等剩余契约由Worker早报提案，主协调硬化后继续。新增任务恢复列表若需要同样先提案，不猜接口。
复用 /versions、/versions/diff（object_type=archive）和既有审批/任务状态，不以approved冒充effective。九宫格和权重模拟增量待依赖门禁前硬化。

## 派单

- [后端完整包](backend-M6-codex.md)
- [前端完整包](frontend-M6-antigravity.md)

## 验证记录

2026-12-16：backend ruff check .通过；pytest tests/test_m6_contracts.py -q 5通过；生成/漂移检查通过。首次生成误在backend工作目录以scripts路径执行导致文件不存在，改根目录后成功。这里只验证首批契约，不是M6全量验收。全后端pytest及前端lint/types/test/build/Playwright待各Task交付；M5原有失败/跳过/真实服务边界保持。E01/E02/E05最终需逐项留证。
