# 05. API 与通信契约设计

## 1. 全局接口规范

- **Base URL**：`/api/v1`（自动生成交互式 OpenAPI 文档地址：`/docs` 与 `/openapi.json`）
- **认证与会话时效**：
  - 除公开接口（`GET /api/v1/health`、`GET /api/v1/auth/demo-accounts`、`POST /api/v1/auth/login`）外，其余接口均须在请求头携带 `Authorization: Bearer <access_token>`；
  - `access_token` 默认有效期锁定为 **`24 小时`（`86400s`）**，保障全天办公、限时在线测评与多角色闭环演示绝不中途掉线；主动登出时将 `jti` 写入 `Redis` 黑名单立即失效。
- **字段命名风格（零翻译误差契约）**：
  - 全项目 JSON 请求体、响应体、SSE 事件载荷及前端 TypeScript 类型定义 **100% 统一锁定 `snake_case`（小写下划线）**，实体属性名与 `04-数据模型与存储设计.md` 数据库列名及枚举值一字不差，严禁前后端私自做驼峰转换。
- **分页与文件上传防呆限制**：
  - 标准分页查询参数：`page`（默认 `1`）、`page_size`（默认 `20`，最大 `100`）；分页响应 `data` 固定包含 `{ "items": [...], "total": 42, "page": 1, "page_size": 20 }`。
  - 文件上传接口（`multipart/form-data`）：单次批量上传最多 **`20` 个文件**，单个文件体积 **`<= 20MB`**，仅允许白名单后缀（简历：`.pdf/.docx/.txt/.png/.jpg/.jpeg`；制度：`.pdf/.docx/.txt/.xlsx`），超限或非法后缀直接返回 `40002 / 40003`。
- **统一 JSON 响应信封（REST 接口）**：
  ```json
  {
    "code": 0,
    "message": "ok",
    "data": {},
    "request_id": "req_20261208_8f3a1c"
  }
  ```

---

## 2. 流式实时通信协议（Unified SSE Protocol）

- **适用接口**：
  1. `POST /api/v1/kb/chat/stream`（企业制度零幻觉溯源问答）
  2. `POST /api/v1/talents/rag/stream`（单档案 / 多候选人对比研判问答）
  3. `POST /api/v1/ask-data/stream`（`Vanna.ai` 自然语言问数 + 图表 + 异常解读）
- **传输协议**：`POST` 请求携带 JSON 参数与 `Bearer Token`（前端使用 `@microsoft/fetch-event-source`），响应头 `Content-Type: text/event-stream; charset=utf-8`，`Cache-Control: no-cache`。
- **客户端主动中断（停止生成）**：前端绑定 `AbortController`；用户点击“停止生成”断开连接时，后端捕获 `asyncio.CancelledError` 立即停止下游 LLM 流并将已生成的部分文本落库标记完结，不抛服务器异常。
- **标准 SSE 事件序列定义**：

| Event 名称 | Data JSON 载荷结构 | 触发时机与前端渲染行为 |
| :--- | :--- | :--- |
| `meta` | `{"session_id": 101, "message_id": 502, "request_id": "req_..."}` | 连接建立首包返回，前端绑定当前会话与消息 ID |
| `step_status` | `{"step": "retrieving \| reranking \| generating_sql \| querying_db \| analyzing", "label": "正在执行安全只读数据统计..."}` | 后台检索、重排、生成/自愈 SQL 阶段实时推送，驱动界面 Thinking 步骤条 |
| `citations` | `{"citations": [{"kb_doc_id": 1, "doc_title": "人才晋升办法.pdf", "section_title": "第三章第四条", "snippet": "原文片段..."}]}` | 制度问答重排完成后第一时间推送，前端在回答区预先渲染可展开原文出处卡片 |
| `chart_data` | `{"generated_sql": "SELECT ...", "recommended_chart": "bar \| pie \| line \| radar \| table", "columns": ["dept_name", "cnt"], "rows": [{"dept_name": "AI创新中心", "cnt": 8}]}` | `Vanna` 只读查询 `PgSQL` 成功后立刻推送，前端秒级渲染 ECharts 图表 |
| `delta` | `{"content": "增量文字片段"}` | 主模型流式输出回答或数据异常研判建议，前端打字机追加渲染 |
| `done` | `{"token_usage": {"prompt_tokens": 620, "completion_tokens": 310}, "latency_ms": 1840}` | 流正常结束，关闭加载态并持久化至 `PgSQL.chat_messages` 与 `MySQL.ai_call_logs` |
| `error` | `{"code": 50001, "message": "AI 模型服务响应超时，请点击重试"}` | 流式首包或中途发生异常，前端保留已有内容并展示可点击重试按钮 |

---

## 3. 接口详细定义（按 8 大代码模块全量覆盖 29 项 `P0` FR）

### 3.1 认证、组织权限与站内消息模块（`auth_org` · 对应 `FR-704`）

#### 1) 获取快捷演示账号与用户登录
- **`GET /api/v1/auth/demo-accounts`**（公开）：当 `ENABLE_DEMO_QUICK_LOGIN=true` 时返回 `{ "enabled": true, "accounts": [{ "username": "hr_demo", "display_name": "王专员", "role_code": "hr" }, ...] }`；为 `false` 时返回 `{ "enabled": false, "accounts": [] }`。
- **`POST /api/v1/auth/login`**（公开）：
  - **请求体**：`{ "username": "hr_demo", "password": "string" }`
  - **成功响应 `data`**：
    ```json
    {
      "access_token": "eyJhbGciOiJIUzI1Ni...",
      "expires_in": 86400,
      "user": {
        "id": 2,
        "username": "hr_demo",
        "display_name": "人力资源专员",
        "role_code": "hr",
        "dept_id": 5,
        "data_scope": "all",
        "bound_talent_id": null
      }
    }
    ```
- **`POST /api/v1/auth/logout`**（全角色）：将当前 Token 记入 `Redis` 黑名单。
- **`GET /api/v1/auth/me`**（全角色）：获取当前登录用户信息及未读消息角标数 `unread_notification_count`。

#### 2) 部门组织、用户账号与站内消息小铃铛
- **`GET /api/v1/departments`**（全角色）：返回部门树列表。
- **`POST /api/v1/departments`** / **`PUT /api/v1/departments/{id}`** / **`DELETE /api/v1/departments/{id}`**（仅 `admin`）：增改软删部门；**`PUT` 修改 `dept_name` 时事务内同步刷写 `PgSQL.talent_archives.dept_name` 快照**。
- **`GET /api/v1/users`** / **`POST /api/v1/users`** / **`PUT /api/v1/users/{id}`**（仅 `admin`）：账号与 `role_code`、`data_scope` 管理。
- **`GET /api/v1/notifications`**（全角色，支持 `?unread_only=true`）：前端顶栏小铃铛轻量轮询接口，返回 `{ "unread_count": 2, "items": [{ "id": 1, "notify_type": "hitl_pending", "title": "...", "link_path": "/approvals", "is_read": 0, "created_at": "..." }] }`。
- **`POST /api/v1/notifications/{id}/read`** & **`POST /api/v1/notifications/read-all`**（全角色）：标记单条或全部通知已读。

---

### 3.2 AI 人才档案与数字画像模块（`talent_archive` · 对应 `FR-101` ~ `FR-105`）

#### 1) 多格式简历批量异步上传与进度轮询（`FR-101`, `FR-103`）
- **`POST /api/v1/talents/upload`**（权限：`hr`, `admin` | `multipart/form-data`）：
  - **表单字段**：`files`（1~20 个文件）、`person_status`（默认 `"candidate_pool"`）、`dept_id`（可选）、`job_id`（可选）。
  - **成功响应 `data`**：`{ "task_id": "tsk_01J9...", "file_count": 5, "status": "pending" }`（后台立即启动 `archive_parser` 图工作流）。
- **`GET /api/v1/talents/tasks/{task_id}`**（权限：`hr`, `admin`）：
  - **成功响应 `data`**：`{ "task_id": "tsk_01J9...", "total": 5, "done": 4, "failed": 0, "hitl_count": 1, "status": "completed", "items": [{ "filename": "张伟简历.pdf", "result_status": "awaiting_approval", "talent_id": 12, "approval_id": 3 }] }`。

#### 2) 人才档案 CRUD 与在职转正绑定（`FR-101`, `FR-102`）
- **`GET /api/v1/talents`**（权限：`hr`, `executive`, `admin`）：支持 `page`、`page_size`、`dept_id`、`person_status`、`highest_education`、`talent_level`、`keyword` 筛选；**响应列表中 `phone` 默认掩码为 `"138****5678"`**。
- **`GET /api/v1/talents/{id}`**（权限：`hr`, `executive`, `admin` 或绑定的 `employee` 本人）：返回 `04 §3.9` 定义的完整档案、百级 `profile_tags`、六维 `radar_scores` 与 `ai_summary`（`hr/admin` 可见完整手机号）。
- **`PUT /api/v1/talents/{id}`**（权限：`hr`, `admin`）：支持人工修订字段及将外部储备候选人一键转为 `in_service` 并绑定 `user_id`，同步刷新 `Milvus` 标量元数据。
- **`DELETE /api/v1/talents/{id}`**（权限：`hr`, `admin`）：设置 `deleted_at` 软删除，并立即从 `Milvus.col_talent_resumes` 移除该 `talent_id` 向量。

#### 3) 自然语言语义搜人与档案 RAG 问答（`FR-104`, `FR-105`）
- **`POST /api/v1/talents/semantic-search`**（权限：`hr`, `executive`, `admin`）：
  - **请求体**：`{ "query": "查找有3年以上政企AI项目经验的技术骨干", "top_k": 10, "person_status": null, "dept_id": null }`
  - **响应 `data`**：`{ "items": [{ "talent": { ... }, "similarity_score": 91.5, "matched_highlights": ["主导省政务大模型智能体平台落地..."] }] }`
- **`POST /api/v1/talents/rag/stream`**（权限：`hr`, `executive`, `admin` | **SSE 流式**）：
  - **请求体**：`{ "talent_ids": [12, 15], "question": "对比这两位候选人的技术优劣势与培养风险", "session_id": null }`

---

### 3.3 AI 智能测评与能力研判模块（`assessment` · 对应 `FR-201` ~ `FR-204`）

- **`POST /api/v1/assessments/generate`**（权限：`hr`, `admin` | 对应 `FR-201`, `FR-202`）：
  - **请求体**：`{ "talent_ids": [12], "job_id": 1, "difficulty_level": "L3", "question_count": 10, "time_limit_minutes": 30 }`
  - **行为与响应**：`assessment_analyst` 生成差异化试卷并挂起，在 `hitl_approvals` 创建 `task_dispatch` 待办审批单；返回 `{ "approval_ids": [8], "preview_papers": [...] }`。
- **`GET /api/v1/assessments`**（全角色，`employee` 强制仅返回本人 `assigned / completed` 试卷）：返回测评任务列表。
- **`GET /api/v1/assessments/{id}`**（对应员工本人或 `hr/admin`）：**安全规则：当 `status == "assigned"` 尚未交卷时，后端必须剥离 `questions_snapshot` 中的 `reference_answer` 标准答案字段后再返回给员工端**；`completed` 后返回总分、`dimension_scores` 雷达分、`ai_evaluation_report` 与 `suggested_level`（`FR-203`）。
- **`POST /api/v1/assessments/{id}/tab-switch`**（权限：`employee` | 对应 `FR-202`）：前端监听 `visibilitychange / blur` 时调用，原子递增 `tab_switch_count` 并返回 `{ "tab_switch_count": 2, "warning": "系统已记录第 2 次切屏操作，请专注作答" }`。
- **`POST /api/v1/assessments/{id}/submit`**（权限：`employee` | 对应 `FR-202`, `FR-203`, `FR-204`）：
  - **请求体**：`{ "answers_json": [{ "question_idx": 0, "answer": "B" }, { "question_idx": 9, "answer": "主观题回答文本..." }], "auto_submitted_by_timeout": false }`
  - **行为**：完成主客观题判分、更新人才 `radar_scores`、写入 `growth_events`；若触发调级或存在能力短板，**自动接力生成【能力等级调整草稿】与【个性化培训计划草稿】写入 `hitl_approvals`** 并通知 `hr`。

---

### 3.4 AI 岗位建模、精准匹配与空缺预警模块（`job_matching` · 对应 `FR-301` ~ `FR-304`）

- **`POST /api/v1/positions/parse-jd`**（权限：`hr`, `admin` | 对应 `FR-301`）：输入 `{ "dept_id": 2, "job_name": "AI智能体架构师", "target_headcount": 4, "jd_raw_text": "..." }`，AI 自动抽取 `min_education`、`min_work_years`、`standard_radar_json`、`required_skills_json` 写入 `MySQL.positions` 并同步向量至 `Milvus.col_job_models`。
- **`GET /api/v1/positions`** / **`PUT /api/v1/positions/{id}`**（改名同步 `PgSQL` 快照）/ **`DELETE /api/v1/positions/{id}`**（软删同步清向量）。
- **`POST /api/v1/matching/job-to-talents`**（权限：`hr`, `executive`, `admin` | 对应 `FR-302`, `FR-303`）：
  - **请求体**：`{ "job_id": 1, "include_in_service": true, "include_candidates": true, "top_k": 10 }`
  - **响应 `data`**：返回按 `total_score (0~100)` 降序排列的候选人匹配卡片列表，每项含 `dimension_scores` 与 `explanation_json`（`advantages`, `shortcomings`, `recommendation`, `explanation`）。
- **`POST /api/v1/matching/talent-to-jobs`**（权限：`hr`, `executive`, `admin` | 对应 `FR-302`）：输入 `{ "talent_id": 12, "top_k": 5 }`，反向推荐最适配岗位列表。
- **`GET /api/v1/positions/shortage-alerts`**（权限：`hr`, `executive`, `admin` | 对应 `FR-304`）：返回所有 `在岗达标人数 < target_headcount` 或缺乏后备梯队的预警岗位清单，并附带每个缺口岗位的 Top 3 内部高匹配储备补位人选。

---

### 3.5 AI 个性化培训成长模块（`training` · 对应 `FR-401` ~ `FR-404`）

- **`GET /api/v1/training/courses`** & **`POST /api/v1/training/courses`**（课程资源库查询与新增）。
- **`GET /api/v1/training/diagnosis/{talent_id}`**（权限：本人或 `hr/admin` | 对应 `FR-401`）：对比当前岗位 `standard_radar_json` 与个人最新 `radar_scores`，返回低于达标线的能力缺口项列表。
- **`POST /api/v1/training/plans/generate`**（权限：`hr`, `admin` | 对应 `FR-402`）：针对指定 `talent_id` 手动触发 `training_coach` 生成千人千面培训计划草稿并送入 `hitl_approvals`。
- **`GET /api/v1/training/plans`**（全角色，`employee` 仅看本人 `active/completed/overdue` 计划）。
- **`POST /api/v1/training/plans/{id}/checkin`**（权限：`employee` | 对应 `FR-403`）：输入 `{ "course_id": 3 }` 完成单门课件学习打卡，自动重算 `progress_pct`。
- **`POST /api/v1/training/plans/{id}/quiz/generate`** & **`POST /api/v1/training/plans/{id}/quiz/submit`**（权限：`employee` | 对应 `FR-403`）：完课后动态获取 AI 随堂测验并提交批改，通过后更新计划为 `completed` 并追加 `growth_events` 记录。
- **`GET /api/v1/talents/{id}/growth-timeline`**（权限：本人或 `hr/executive/admin` | 对应 `FR-404`）：返回时间轴事件数组 `events` 与历次能力分趋势序列，直接驱动前端成长台账折线图与雷达对比图。

---

### 3.6 `Vanna.ai` 自然语言数据决策与会话历史模块（`ask_data` · 对应 `FR-501` ~ `FR-504`）

#### 1) 口语化安全问数与流式解读（`FR-501` ~ `FR-503`）
- **`POST /api/v1/ask-data/stream`**（权限：`executive`, `hr`, `admin` | **SSE 流式**）：
  - **请求体**：`{ "question": "统计各部门35岁以下本科及以上骨干人才分布", "session_id": null }`
  - **执行契约**：按第 2 节 SSE 协议依次推送 `meta` → `step_status` → `chart_data`（含 `generated_sql`、`recommended_chart`、`columns`、`rows`）→ `delta`（流式异常剖析与决策建议）→ `done`（并将完整 `chart_payload` 永久存入 `PgSQL.chat_messages`）。

#### 2) 所见即所得图文分析报告导出（`FR-504`）
- **`POST /api/v1/ask-data/export`**（权限：`executive`, `hr`, `admin`）：
  - **请求体**：
    ```json
    {
      "session_id": 101,
      "message_id": 502,
      "report_title": "2026年度数字化青年骨干人才结构专项研判报告",
      "export_format": "docx",
      "chart_image_base64": "data:image/png;base64,iVBORw0KGgoAAAANS..."
    }
    ```
  - **响应**：直接返回二进制文件下载流（`Content-Disposition: attachment; filename="..."`），后端将前端传入的 `2x` 高清 ECharts 图表快照（若未传则自动降级渲染统计数据表）、结构化指标表与 AI 决策建议排版落盘至 `storage/reports/` 并记入 `MySQL.audit_logs`。

#### 3) 跨模块统一历史对话与问数图表回溯
- **`GET /api/v1/chat/sessions?session_type=ask_data|policy_rag|talent_rag`**（全角色，仅返回本人会话列表）。
- **`GET /api/v1/chat/sessions/{id}/messages`**（本人）：返回历史消息明细（问数历史包含原完整 `chart_payload` 与 `citations`，前端零大模型消耗秒级还原历史图表并支持随时补导报告）。
- **`DELETE /api/v1/chat/sessions/{id}`**（本人）：删除会话及 `Redis` 短期缓存。

---

### 3.7 人才制度 RAG 知识库模块（`policy_kb` · 对应 `FR-601` ~ `FR-603`）

- **`GET /api/v1/kb/documents`**（权限：`hr`, `admin` 管理全量；其余角色仅见授权文档列表）。
- **`POST /api/v1/kb/documents/upload`**（权限：`admin`, `hr` | `multipart/form-data` | 对应 `FR-601`, `FR-603`）：
  - **表单字段**：`file`、`doc_title`、`visibility_level`（`public | hr | executive`）。
  - **响应**：完成切片与 `Milvus.col_policy_chunks` 向量入库后返回 `{ "id": 4, "chunk_count": 38, "index_status": "ready" }`。
- **`DELETE /api/v1/kb/documents/{id}`**（权限：`admin`, `hr`）：软删除记录并同步清理 `Milvus` 中所有 `kb_doc_id == id` 的切片向量。
- **`POST /api/v1/kb/chat/stream`**（全角色 | **SSE 流式** | 对应 `FR-602`, `FR-603`）：
  - **请求体**：`{ "question": "技术序列晋升L4需要满足什么测评条件？", "session_id": 88 }`
  - **权限硬约束**：后端强制从 JWT `role_code` 计算可见白名单注入 `Milvus` 标量过滤，严禁信任前端传入任何权限等级参数；重排最高分 `< 0.35` 时直接流式返回标准零幻觉拒答文案且 `citations: []`。

---

### 3.8 Skills 技能中心、`Dify` 扩展、HR 审批 (HITL) 与审计日志模块（`skills_hitl_audit` · 对应 `FR-701`~`703`, `FR-705`）

#### 1) Skills 技能超市开关、业务偏好微调与 `Dify` 扩展挂载（`FR-701`, `FR-702`）
- **`GET /api/v1/skills`**（权限：`admin`, `hr`）：返回全部内置与已挂载 `Dify` 技能卡片列表。
- **`PUT /api/v1/skills/{skill_code}`**（权限：`admin`, `hr`）：
  - **请求体**：`{ "is_enabled": 1, "custom_preference_rule": "今年优先看重具有省级政务数字化转型落地经验的候选人", "config_json": {} }`（更新 `MySQL` 并立即刷新 `Redis` 配置缓存）。
- **`POST /api/v1/skills/dify/register`**（仅 `admin`）：注册新的 `Dify` 扩展工作流 `{ "skill_code": "dify_custom_audit", "skill_name": "Dify季度梯队盘点流", "dify_base_url": "http://...", "dify_api_key": "app-..." }`。
- **`POST /api/v1/skills/{skill_code}/execute`**（权限：`admin`, `hr`）：手动触发可独立运行的盘点技能或 `Dify` 扩展工作流，返回运行结果。

#### 2) HR 人工介入待办审批中心（支持一键直批与微调后批准 · `FR-703`）
- **`GET /api/v1/approvals?status=pending&approval_type=...`**（权限：`hr`, `admin`）：分页查询待办/已办审批单（含 `draft_payload` 前后对比明细与 `ai_reason`）。
- **`POST /api/v1/approvals/{id}/approve`**（权限：`hr`, `admin`）：
  - **请求体**：
    ```json
    {
      "modified_payload": null,
      "review_comment": "确认无误，同意执行"
    }
    ```
  - **核心契约规则**：当 `modified_payload` 为 `null` 时按 AI 原始 `draft_payload` 执行；当 HR 在审批弹窗顺手修改了草稿（例如调整了目标等级 `new_level: "L3"`、增删了推荐培训课程列表或勾选了合并保留字段）传入非空 `modified_payload` 时，后端将微调后的载荷作为 `Command(resume=modified_payload)` 唤醒 `PgSQL` 中挂起的 `LangGraph` `thread_id` 完成落库并发送员工站内消息通知！
- **`POST /api/v1/approvals/{id}/reject`**（权限：`hr`, `admin`）：输入 `{ "review_comment": "两人仅同名，非同一人，取消合并" }`，终止对应挂起线程并保留原数据不变。

#### 3) 全局业务安全审计与 AI 监控日志（`FR-705`）
- **`GET /api/v1/admin/audit-logs`**（仅 `admin`）：按 `action`、`username`、起止时间分页检索业务审计记录。
- **`GET /api/v1/admin/ai-call-logs`**（仅 `admin`）：按 `agent_type`、`model_name`、`status` 分页检索 AI 调用明细，并附带顶部汇总指标 `{ "total_calls": 128, "total_tokens": 184500, "avg_latency_ms": 1420, "error_rate": 0.0 }`。

---

## 4. 统一业务错误码表

| 业务错误码 | HTTP 状态码 | 标识常量 | 默认前端提示文案 | 典型触发场景与处理策略 |
| :--- | :---: | :--- | :--- | :--- |
| `0` | 200 | `OK` | `ok` | 请求正常完成 |
| `40001` | 400 | `INVALID_PARAMS` | 请求参数校验未通过 | 必填项缺失、枚举值非法或分页超限 |
| `40002` | 400 | `FILE_LIMIT_EXCEEDED` | 单次最多上传 20 个文件，且单文件不超过 20MB | 上传文件数量或体积触发防呆限制 |
| `40003` | 400 | `UNSUPPORTED_FILE_TYPE` | 不支持的文件格式，请上传 PDF/Word/图片等允许格式 | 上传了可执行文件、视频或未知后缀 |
| `40004` | 400 | `SQL_GUARD_BLOCKED` | 智能问数仅支持统计查询，已拦截修改类指令 | `Vanna` 输入或生成了非 `SELECT` 语句被 `SQLGlot` 拦截 |
| `40101` | 401 | `UNAUTHORIZED` | 登录状态已失效，请重新登录 | JWT 缺失、签名错误、已满 24h 过期或在登出黑名单中 |
| `40301` | 403 | `FORBIDDEN` | 当前账号角色无权执行此操作 | 角色越权访问接口或跨部门访问未授权人才数据 |
| `40401` | 404 | `NOT_FOUND` | 请求的数据不存在或已被删除 | 目标 ID 无效或 `deleted_at IS NOT NULL` |
| `40901` | 409 | `APPROVAL_ALREADY_PROCESSED` | 该审批事项已处理，请勿重复提交 | 多名 HR 同时点击同一条 `HITL` 待办单 |
| `42301` | 423 | `SKILL_DISABLED` | 该 AI 技能当前已被管理员停用 | 调用的 `SkillComponent.is_enabled == 0` |
| `42901` | 429 | `RATE_LIMITED` | AI 调用过于频繁，请稍候再试 | 触发 `Redis` 单用户每分钟 20 次防刷阈值 |
| `50001` | 502 / 504 | `AI_UPSTREAM_ERROR` | AI 模型服务响应超时或繁忙，请点击重试 | 百炼 / 外部 LLM 经 2 次退避重试后仍超时或异常 |
| `50301` | 503 | `DIFY_BRIDGE_UNAVAILABLE` | Dify 扩展中台未启动或连接失败（内置核心智能体不受影响） | 未开启 `--profile dify` 容器时点击了 `Dify` 扩展技能 |
