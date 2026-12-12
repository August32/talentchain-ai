# 05. API 与通信契约设计

**M0 · 待确认**　依据 [00 总控](00-项目总控与决策日志.md)、[01 需求](01-需求规格说明书.md)、[02 架构](02-系统与技术架构设计.md)、[03 AI 编排](03-AI能力与编排设计.md) 和 [04 数据模型](04-数据模型与存储设计.md)。第 3 节为 Lite 路由基线，第 4～5 节为 Standard 增量提案。M1 硬化后，微观字段由 FastAPI OpenAPI、[后端 Schema](../backend/app/schemas/common.py) 与[前端共享类型](../frontend/src/types/api.ts) 接管。

## 1. 通用协议

- 路径均相对 `/api/v1`。UTF-8 JSON，字段用 snake_case。除登录、基础健康检查及显式开放的合成演示账号入口外，业务请求带 `Authorization: Bearer <access_token>`。JWT 默认 24 小时，退出及撤权即时检查。Standard 限制深度探针为运维权限。严禁把密钥或令牌写入 URL、日志及模型输入。
- 登录传 username、password，成功 data 含 access_token、expires_in、user。身份和有效范围以服务端为准。切换账号清空会话标签、停止旧请求、隔离缓存。角色预设仅为初始配置。每次按动作、对象、用途、授权期限及字段过滤，明确拒绝优先，列表总数也在过滤后计算。管理员访问敏感内容须另获限时授权。
- 现有 ID 保持 JSON 整数契约，前端不得接受精度丢失的 ID。M1 校验安全整数边界，超限阻断并另行版本化。上传任务等现有字符串标识按原类型。时间采用带时区的 ISO 8601，日期用 YYYY-MM-DD。可省略字段表示不修改，只有可空字段允许显式 null。
- 通用 JSON 成功返回 HTTP 200。page 从 1 开始，page_size 默认 20，最大 100。分页 data 为 items、total、page、page_size，按业务排序后以 ID 稳定排序。无分页旧列表保留原格式。失败 data 默认 null，request_id 关联调用与审计。文件和 SSE 成功响应独立于 JSON 信封。

```json
{"code":0,"message":"ok","data":{"items":[],"total":0,"page":1,"page_size":20},"request_id":"req_example"}
```

### 1.1 兼容与重试

既有请求不新增必填项，不复用旧枚举表达新状态。独立新资源承载审批流程和任务结果。新客户端通过 GET /capabilities 读取当前授权下的 features 和 actions 字符串数组。旧服务未实现时回到既有界面，403 或 5xx 不得当作获得权限。旧端无法安全表达的新流程只读提示升级，服务端同样阻止绕过。

新增创建任务、派发、审批、发布、重置、恢复和付费批次请求必须携带 Idempotency-Key（客户端生成的不透明字符串，同一意图重试沿用）。服务端按空间、主体、方法、规范路径和键绑定请求摘要。并发相同请求只受理一次，重放前重新授权，同键异参返回 40902。持久任务键或审批决定记录保存对应关系，保留期内不得仅依赖 Redis。业务执行仍使用 ADR-021 的独立执行键。

新增版本化更新和审批使用 If-Match 传服务端返回的带引号版本标记。列表项附 row_version，详情给 ETag。缺少必要条件用 40001，版本不符用 40902。先核验重放记录，再检查新操作的版本，避免成功请求因网络重试被误判为冲突。超时先按原键重试查询受理结果，不换键重复提交。

## 2. POST SSE 与导出

请求 JSON，Accept 为 text/event-stream。制度与问数传 question（2～1000 字符）和可选 session_id，人才问答另传 1～10 个 talent_ids。服务端核验会话归属、类型和每个对象。建立流之前失败走 HTTP 错误信封。建立后按 UTF-8 的 event 和 data 两行加空行分帧，禁代理缓冲，注释心跳不算正文。

| 事件 | data 契约 | 客户端处理 |
| --- | --- | --- |
| meta | session_id、message_id 为整数，request_id 为字符串 | 正常首帧，绑定本轮消息 |
| step_status | step 取 retrieving、reranking、generating_sql、querying_db、analyzing，label 为字符串 | 可重复，展示阶段，不计首字 |
| citations | citations 数组，每项含 kb_doc_id 整数及 doc_title、section_title、snippet 字符串 | 仅显示可见原文，版本定位从消息证据读取 |
| chart_data | generated_sql 字符串、recommended_chart 取 bar、pie、line、radar、table，columns 字符串数组、rows 对象数组 | 独立固定图表区。查询文本按权限脱敏，无查看权保留空串 |
| delta | content 字符串 | 按到达顺序追加已核验的正文 |
| done | token_usage 含 prompt_tokens、completion_tokens，另有 latency_ms，均为整数 | 正常终态，单次生成完成 |
| error | code 整数、message 字符串 | 异常终态，保留未完成标记，禁止再发 done |

正常连接恰有一个终态。断网、AbortController 中断或无终态 EOF 标为未完成，按会话消息和持久任务核对。不自动重发 POST，不推定断点续流。中途撤权停止发送、清除不再可见内容。取消任务必须另调取消接口。无依据的正常拒答可用 delta 和 done，服务不可用走 error。多步骤主控沿用七个事件，额外进度查任务详情。

```text
event: meta
data: {"session_id":21,"message_id":35,"request_id":"req_example"}

event: delta
data: {"content":"当前可查的有效制度中未找到相关条款。"}

event: done
data: {"token_usage":{"prompt_tokens":120,"completion_tokens":18},"latency_ms":860}

```

问数导出传 session_id、message_id，可选 report_title、export_format（docx 或 pdf）、chart_image_base64（2 倍图表快照）。按服务端已授权结果核对，图像仅供排版，缺图或无法核对时退回统计表。原同步接口成功直接返回附件，新增长报告走任务和授权下载。不得把下载错误 JSON 保存成文件。

## 3. 现有接口基线

从 FastAPI app.openapi() 提取 64 个方法与路径。第二列为查询参数名或请求模型名，— 表示无额外业务输入。模型参见 [认证组织](../backend/app/schemas/auth_org.py)、[人才](../backend/app/schemas/talent.py)、[业务模块](../backend/app/schemas/modules.py)。表中结果为用途摘要，实际返回类型还需对照路由、前端与集成测试，未声明完整响应模型的操作不能只靠 OpenAPI 推断。

| 方法与路径 | 输入 | 结果或用途 | 需求 |
| --- | --- | --- | --- |
| `GET /health` | probe_db | 健康状态 | 系统 |
| `GET /auth/demo-accounts` | — | 可用演示账号 | FR-704 |
| `POST /auth/login` | LoginRequest | 令牌、有效期和用户 | FR-704 |
| `GET /auth/me` | — | 当前用户与未读数 | FR-704 |
| `POST /auth/logout` | — | 退出确认 | FR-704 |
| `GET /departments` | — | 部门列表 | FR-704 |
| `POST /departments` | DepartmentCreate | 新部门 | FR-704 |
| `PUT /departments/{id}` | DepartmentUpdate | 更新后部门 | FR-704 |
| `DELETE /departments/{id}` | — | 删除确认 | FR-704 |
| `GET /users` | page,page_size | 账号分页 | FR-704 |
| `POST /users` | UserCreate | 新账号 | FR-704 |
| `PUT /users/{id}` | UserUpdate | 更新后账号 | FR-704 |
| `GET /notifications` | unread_only | 本人通知 | FR-704 |
| `POST /notifications/read-all` | — | 全部已读确认 | FR-704 |
| `POST /notifications/{id}/read` | — | 单条已读确认 | FR-704 |
| `GET /positions/shortage-alerts` | — | 岗位缺口和推荐 | FR-304 |
| `GET /positions` | — | 岗位列表 | FR-301 |
| `POST /positions/parse-jd` | PositionParseJDRequest | 解析后的岗位 | FR-301 |
| `PUT /positions/{id}` | PositionUpdateRequest | 更新后岗位 | FR-301 |
| `DELETE /positions/{id}` | — | 删除确认 | FR-301 |
| `POST /matching/job-to-talents` | JobToTalentsMatchRequest | 岗位候选人排名 | FR-302、FR-303 |
| `POST /matching/talent-to-jobs` | TalentToJobsMatchRequest | 人才适配岗位排名 | FR-302、FR-303 |
| `POST /talents/upload` | multipart | 上传任务凭据 | FR-101、FR-103 |
| `GET /talents/tasks/{task_id}` | — | 解析进度、结果与查重提示 | FR-101、FR-103 |
| `GET /talents/summary` | — | 人才概览 | FR-102 |
| `GET /talents` | page,page_size,dept_id,person_status,highest_education,talent_level,core_only,keyword | 人才分页 | FR-102 |
| `POST /talents/semantic-search` | SemanticSearchRequest | 语义检索结果 | FR-104 |
| `POST /talents/rag/stream` | TalentRAGStreamRequest | SSE | FR-105 |
| `GET /talents/{id}` | — | 档案与画像 | FR-102 |
| `PUT /talents/{id}` | TalentUpdateRequest | 更新后档案 | FR-102 |
| `DELETE /talents/{id}` | — | 删除确认 | FR-102 |
| `POST /assessments/generate` | AssessmentGenerateRequest | 试卷草稿与审批引用 | FR-201、FR-202 |
| `GET /assessments` | page,page_size | 测评分页 | FR-202 |
| `GET /assessments/{id}` | — | 可见试卷详情 | FR-202 |
| `POST /assessments/{id}/tab-switch` | — | 切屏计数 | FR-202 |
| `POST /assessments/{id}/submit` | AssessmentSubmitRequest | 交卷与研判结果 | FR-203、FR-204 |
| `GET /training/courses` | — | 课程 | FR-402 |
| `POST /training/courses` | TrainingCourseCreate | 课程 | FR-402 |
| `DELETE /training/courses/{id}` | — | 删除确认 | FR-402 |
| `GET /training/diagnosis/{talent_id}` | — | 能力缺口 | FR-401 |
| `POST /training/plans/generate` | TrainingPlanGenerateRequest | 培养计划与审批引用 | FR-402 |
| `GET /training/plans` | page,page_size,talent_id | 培养计划与审批引用 | FR-402 |
| `POST /training/plans/{id}/checkin` | CourseCheckinRequest | 打卡与测验 | FR-403 |
| `POST /training/plans/{id}/quiz/generate` | — | 打卡与测验 | FR-403 |
| `POST /training/plans/{id}/quiz/submit` | QuizSubmitRequest | 打卡与测验 | FR-403 |
| `GET /talents/{id}/growth-timeline` | — | 成长时间线 | FR-404 |
| `POST /ask-data/stream` | AskDataStreamRequest | SSE | FR-501、FR-502、FR-503 |
| `POST /ask-data/export` | AskDataExportRequest | 文件 | FR-504 |
| `GET /chat/sessions` | session_type,page,page_size | 本人会话与消息 | FR-501、FR-602 |
| `GET /chat/sessions/{id}/messages` | — | 本人会话与消息 | FR-501、FR-602 |
| `DELETE /chat/sessions/{id}` | — | 删除确认 | FR-501、FR-602 |
| `GET /kb/documents` | — | 制度元数据 | FR-601、FR-603 |
| `POST /kb/documents/upload` | multipart | 制度元数据 | FR-601、FR-603 |
| `DELETE /kb/documents/{id}` | — | 删除确认 | FR-601、FR-603 |
| `POST /kb/chat/stream` | KBChatStreamRequest | SSE | FR-602、FR-603 |
| `GET /skills` | — | 技能与开关 | FR-701 |
| `PUT /skills/{skill_code}` | SkillComponentUpdateRequest | 技能与开关 | FR-701 |
| `POST /skills/dify/register` | DifySkillRegisterRequest | 流程注册与运行 | FR-702 |
| `POST /skills/{skill_code}/execute` | SkillExecuteRequest | 流程注册与运行 | FR-702 |
| `GET /approvals` | status,approval_type,page,page_size | 审批列表或审批单 | FR-703 |
| `POST /approvals/{id}/approve` | HITLApproveRequest | 审批列表或审批单 | FR-703 |
| `POST /approvals/{id}/reject` | HITLRejectRequest | 审批列表或审批单 | FR-703 |
| `GET /admin/audit-logs` | action,username,start_time,end_time,page,page_size | 审计及模型用量 | FR-705 |
| `GET /admin/ai-call-logs` | agent_type,model_name,status,page,page_size | 审计及模型用量 | FR-705 |

- 组织及账号维护由权限管理员操作，通知和会话仅本人可读写。HR 负责人才导入、岗位、出卷和培养配置，管理层按范围研判，员工限本人作答、打卡及查看获准报告。制度按版本及可见范围过滤，技能管理和审计分权。入口授权不替代服务层校验。
- 人才上传传 files、person_status（默认 candidate_pool）、可选 dept_id、job_id，最多 20 份、单份 20 MB。返回 task_id、file_count、status，沿用原进度路径。制度上传传 file、doc_title、visibility_level。存储路径由服务端生成。
- 交卷以服务端截止时间和冻结试卷为准，未派发不可作答。阅卷后只生成调级和培训建议。岗位试算、报告生成、合并候选和技能调用均不能直接生效敏感动作。

## 4. Standard 增量接口

以下为拟议方法、路径及最小交互字段。第 1 节的版本、幂等和授权规则同时适用。花括号为路径参数，GET 其余参数走查询串，POST、PUT 默认 JSON。列表采用分页，详情按对象返回，写入返回更新后的授权视图，异步操作统一返回第 5 节任务凭据。权限列列出业务职责，最终按当前有效授权裁剪。

### 4.1 人才、岗位与测训

| 需求 | 方法及路径 | 输入 → 结果与校验 | 权限 |
| --- | --- | --- | --- |
| FR-107 | GET /talents/{id}/profiles | 时间区间 → 画像版本、维度变化、证据引用 | 本人或 HR |
| FR-108 | GET、POST /skill-tags，PUT /skill-tags/{id} | 分类、规范名、别名、熟练度及审核结果 → 版本及图谱同步状态 | HR |
| FR-109 | GET /reviews，POST /reviews/{id}/calibrations | period、dept_id → 绩效与潜力分布。校准传调整值、原因 → 新快照 | HR 校准，管理层查看 |
| FR-305 | GET、POST /positions/{id}/weights，POST /positions/{id}/simulations | 权重、模板版本、候选范围 → 发布版本或前后排名。试算不发布 | HR |
| FR-306 | GET /positions/{id}/successors，POST /positions/{id}/succession-drafts | 周期、候选人 → 差距、预计周期、依据或培养草稿 | HR、管理层按授权 |
| FR-307 | GET /organization/headcounts | dept_id、统计日期 → 编制、在岗、空缺和超编，历史按快照 | HR、管理层 |
| FR-206 | GET、POST /questions，PUT /questions/{id}，POST /papers，GET /papers/{id} | 知识点、难度、题源、组卷规则 → 题目版本、去重结果和冻结试卷。作答端隐藏答案 | HR |
| FR-207 | GET、POST /assessments/{id}/reviews | 分项、依据、复核意见 → 原分、新分和报告版本。保留历史 | 本人可查，授权复核人可改 |
| FR-406 | GET /training/plans/{id}/steps，POST /training/plans/{id}/steps/{step_id}/complete | 学习记录引用 → 阶段状态、下一任务和提醒 | 本人操作，HR 查看 |
| FR-407 | POST /training/plans/{id}/retests，GET /training/plans/{id}/effects | 基线测评与目标 → 复测派发草稿或同口径差值，单列不可比项 | HR 发起，本人或 HR 查看 |
| FR-505 | GET /dashboard/metrics | period、dept_id、指标 → 统计口径、汇总、下钻与证据。导出复用同范围 | 管理层 |
| FR-506 | POST /analysis/stream | question、session_id、当前统计条件及变更项 → SSE。条件含糊先澄清 | HR、管理层 |
| FR-504、FR-505 | POST /reports，GET /reports/{id}/download | 消息或驾驶舱快照引用、格式 → 任务，完成后按结果 ID 取附件 | 原结果获授权者 |

### 4.2 制度、图谱与助手

| 需求 | 方法及路径 | 输入 → 结果与校验 | 权限 |
| --- | --- | --- | --- |
| FR-604 | GET、POST /kb/documents/{id}/versions，POST /policy-versions/{id}/retire | 原件引用、适用范围、生效区间或废止原因 → 版本、索引任务。历史版须明确日期 | 制度维护者 |
| FR-605 | POST /policy/stream，GET /chat/messages/{id}/sources | question、session_id、适用日期 → SSE。来源返回结论序号、证据序号、版本、页码或表格坐标、片段和检索轮次 | 会话所有者且仍有源权限 |
| FR-606 | GET /graph/entities，POST /graph/paths，POST /graph/stream | 名称或实体键、关系类型、1～3 跳、问题 → 可见节点、关系、证据或 SSE。隐藏整条受限路径 | 授权查询者 |
| FR-607 | POST /graph/corrections，GET /graph/sync，POST /graph/rebuilds | 关系键、证据、纠错理由或目标代次 → 待核验记录、同步水位或重建任务 | 业务纠错与运维重建分权 |
| FR-714 | POST /assistant/runs，POST /assistant/runs/{id}/stream | 问题、对象引用和页面标签 → 任务凭据。后者仅订阅该次运行，重复订阅不触发执行 | 当前主体 |
| FR-715 | GET /memories，PUT、DELETE /memories/{id}，PUT /memory-settings | 层次、纠正内容、开关 → 更新可用记忆，删除同步失效摘要。移除页面标签后不再随请求发送 | 仅本人 |
| FR-716 | GET /assistant/briefings | 页面、时间范围 → 提醒、统计日期、依据和允许动作。保留快捷问数 | 当前主体 |
| FR-717 | GET、PUT /admin/model-routes，POST /admin/model-routes/{id}/probe，GET /assistant/runs/{id}/checks | 场景、数据等级、端点配置引用 → 路由、连通性或核验分歧，不返回密钥 | 管理员配置，运行所有者查获准核验 |
| FR-718 | POST /mcp | MCP 协议请求，工具仅 search_talent、search_job、search_policy、query_metrics，参数语义见 03 §2.3 | 授权调用方，禁止写入 |
| FR-719 | GET、POST /workflows，POST /workflows/{id}/actions | 版本及 test、publish、disable、rollback、run → 状态或任务。限月报、部门培养草稿、制度影响分析 | 管理员维护，业务人员获准运行 |

MCP 独立协议端点沿用平台身份与审计，不套业务 JSON 信封。协议版本及传输适配在 M1 核验。Dify 运行标识由服务端绑定平台任务，先核对已有运行再重试，外部返回不能充当批准或业务执行回执。

### 4.3 权限、治理与运维

| 需求 | 方法及路径 | 输入 → 结果与校验 | 权限 |
| --- | --- | --- | --- |
| FR-706 | GET、PUT /admin/mask-rules | 角色、字段、场景和遮盖方式 → 新规则版本与生效范围 | 权限管理员 |
| FR-707 | GET /capabilities，GET、POST /admin/roles，PUT /admin/roles/{id}，PUT /admin/users/{id}/roles | 角色、动作、六类范围与对象 → 有效权限或新授权代次 | 本人查能力，权限管理员配置 |
| FR-708 | GET、POST /access-grants，POST /access-grants/{id}/actions | 对象、用途、范围、起止时间 → 申请。approve、reject、revoke → 授权状态，禁止自审 | 管理员申请，HR 负责人或管理层批准 |
| FR-709 | GET、POST /approval-templates，GET /reviews/approvals，GET /reviews/approvals/{id}，POST /reviews/approvals/{id}/decisions | 模板节点、会签方式或第 5 节决定 → 模板版本、流程与任务 | 模板维护者、经办人和指定审批人分权 |
| FR-710 | GET /inbox | 类别、未读筛选 → 消息、待办、原通知 ID 和可访问跳转目标。已读沿用 notifications | 本人 |
| FR-711 | GET /quality/issues，POST /quality/scans，POST /quality/issues/{id}/drafts | 规则、检查范围、证据 → 异常或修复草稿 | HR、授权运维 |
| FR-712 | GET /versions，GET /versions/diff，POST /versions/{id}/restore-drafts | 对象类型和 ID、两版引用或恢复原因 → 快照、差异或新版本草稿 | 获授权的对象维护者 |
| FR-713 | GET /admin/traces/{request_id}，GET /admin/alerts，POST /admin/audit-reports | 追踪键或时间范围 → 脱敏步骤、异常及报告任务 | 审计人员 |
| FR-720 | GET、POST /admin/prompts，GET、POST /eval/datasets，GET、POST /eval/runs，GET /eval/runs/{id}，POST /eval/runs/{id}/actions | 模板、数据集或运行版本，replay、compare、export → 脱敏轨迹、趋势、失败项或任务。冻结集只读 | 授权运维与评测人员 |
| FR-720 | POST /budget-batches，POST /budget-batches/{id}/decisions | 样本数、估算、币种、费用上限及停止条件 → 批次决定。未批准或余量不足暂停 | 经办与授权批准人分离 |
| FR-721 | POST /simulations，GET /simulations/{id}，POST /simulations/{id}/actions | 种子、规模、基准日，pause、advance、reset → 任务和游标。重置创建新空间 | 环境管理员 |
| FR-722 | GET /tasks，GET /tasks/{id}，POST /tasks/{id}/actions | 范围、状态或 cancel、retry、resume → 第 5 节任务视图 | 所有者或授权运维，重试重验原权限 |
| FR-722 | GET、POST /backups，PUT /backup-schedules/{id}，POST /backups/{id}/actions | 目标、周期、保留期限或 verify、restore_drill、expire → 清单或任务。仅隔离演练，覆盖另行确认 | 备份运维 |

## 5. 审批、恢复与任务

### 5.1 旧回调和新流程

旧 POST /approvals/{id}/approve 保留可选 modified_payload 和 review_comment，reject 保留 review_comment，响应仍为 HITLApprovalOut。服务端只接受该审批类型允许微调的业务字段。旧端只允许处理可完整表达的单步流程，微调必须创建新版本并按模板重验。若涉及多人审批、新状态、须重新确认的差异或异步生效，拒绝旧写入口并提示进入新版。旧列表仅返回能正确表达的项，按过滤后的总数分页。新版待办统一走 inbox 和流程详情，禁止把未生效任务显示成已完成。

新决定请求示例如下。审批 ID 取路径，版本由 If-Match 绑定，审批人从认证上下文取得。

```json
{"action":"approve","review_comment":"已核对岗位及接收对象","modified_payload":null}
```

- action 取 approve、reject、return、withdraw。退回或驳回须有理由，撤回限有权经办人且尚未终审。微调若改变草稿则保存新版本、清除旧版本审批效力并重走节点。禁止通过微调更换审批人、越权扩大范围或直接标记已执行。
- 详情 data 包含 id、approval_type、status、row_version、草稿版本、可见前后快照、steps、actions 和可空 task_id。状态沿用 pending、approved、rejected、superseded，新视图增加 returned、withdrawn。未完成会签保持 pending。超时只提醒。重要事项经办复核分离，三类敏感动作保留 HR 节点。
- 终审通过与待执行事件同事务提交。仅在执行凭据核对后展示业务生效。重复决定按幂等键返回原受理引用，另一次竞争决定返回 40901，刷新查看当前进度。

### 5.2 任务凭据与查询

```json
{"code":0,"message":"ok","request_id":"req_example","data":{"task_id":81,"status":"queued","progress":0}}
```

新任务 task_id 对应 04 的 tasks.id，与旧上传任务标识分开。progress 为 0～100 整数。详情另返回当前阶段、可执行动作、分项计数、可见结果引用和可空错误码。按 04 使用 queued、running、waiting_approval、paused、retrying、succeeded、failed、cancelled。详情返回时状态为准，禁止按进度条推断生效。等待审批从审批入口继续，普通 resume 不得越过审批。

客户端前台按 2 秒起步轮询，未变化逐步退避至 15 秒，终态停止。恢复页面按 ID 重新获取。失败项重试沿用执行键并检查旧回执，只处理未生效项。取消不回撤已生效记录，批任务列出成功、失败、未执行分项。租约到期、服务重启和消息重复按 04 §3.3 恢复。

## 6. 错误与回归门禁

既有错误以 [exceptions.py](../backend/app/core/exceptions.py) 为准。HTTP 列为默认映射，已开流的错误通过 error 事件传递。

| 业务码 | HTTP | 常量 | 处理 |
| --- | --- | --- | --- |
| 0 | 200 | OK | 按返回体处理 |
| 40001 | 400 | INVALID_PARAMS | 修正字段、页码或缺失条件 |
| 40002 | 400 | FILE_LIMIT_EXCEEDED | 缩小文件或批次 |
| 40003 | 400 | UNSUPPORTED_FILE_TYPE | 选择允许的格式 |
| 40004 | 400 | SQL_GUARD_BLOCKED | 提示仅支持授权只读统计，不自动重试 |
| 40101 | 401 | UNAUTHORIZED | 停流并重新登录 |
| 40301 | 403 | FORBIDDEN | 停止访问并清除受限缓存 |
| 40401 | 404 | NOT_FOUND | 资源不存在或已删除，不泄露隐藏对象 |
| 40901 | 409 | APPROVAL_ALREADY_PROCESSED | 刷新审批状态 |
| 40902 | 409 | VERSION_CONFLICT（拟增） | 版本过期或同键异参，重新核对差异 |
| 40903 | 409 | WORKFLOW_REQUIRED（拟增） | 旧端无法处理，请打开新版审批流程 |
| 42301 | 423 | SKILL_DISABLED | 停止调用已停用技能 |
| 42901 | 429 | RATE_LIMITED | 限流后退避，未批准付费不得自动重试 |
| 50000 | 500 | INTERNAL_ERROR | 提供追踪号，写入先核对结果 |
| 50001 | 502 | AI_UPSTREAM_ERROR | 模型超时或繁忙，允许人工重试 |
| 50301 | 503 | DIFY_BRIDGE_UNAVAILABLE | 提示扩展流程不可用，保留其他能力 |
| 50302 | 503 | DEPENDENCY_UNAVAILABLE（拟增） | 无法安全降级时报告对应服务不可用，禁止伪造空结果 |

M1 比对既有方法、路径、请求必填项、响应体、错误码、前端枚举和七类事件。补齐未显式声明的响应类型与文件、流式样例。新增方法必须同步 OpenAPI、共享类型、调用端及权限测试。静态路径优先于同级动态 ID 路径。MCP 独立验证协议协商与工具授权。

07 需覆盖旧端单步与新版会签、旧端绕过拦截、微调重审、重复提交、回执写入后断线、撤权后重连、部分派发取消、制度版本失效、图表独立滚动及导出复权。只通过文档检查不能计入服务联调或真实浏览器验收。
