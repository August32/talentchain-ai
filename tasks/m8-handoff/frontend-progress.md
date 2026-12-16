# M8 前端进度与交付记录（codex/m8-frontend）

工作树：`C:/Users/Windows/.codex/worktrees/m8-frontend/TalentChain_AI_2026`
分支：`codex/m8-frontend`
当前完成任务：`S8-02`（等待协调者合并与 S8-01/S8-02 联合验收放行，**未越过 S8-03/04 或 S8-05/06 门禁**）

---

## 1. S8-02 交付范围与修改文件（全部在独占目录内）

| 文件 | 变更说明 |
| --- | --- |
| `frontend/src/pages/analytics/m8Helpers.ts` | 新增 M8 统计口径校验/序列化、业务文案映射（去技术化）、`未知` 与 `0` 严格区分、内嵌 `AnalyticsResult` 解析（非 `ready` 禁填伪值）、下载响应防错误 JSON 落盘校验、授权下载地址解析与失权码/终态判断 |
| `frontend/src/services/analytics.ts` | 新增 M8 分析服务层：`GET /api/v1/dashboard/metrics`、`POST /api/v1/ask-data/exports`（带 `Idempotency-Key`）、`GET /api/v1/tasks/{id}`、`GET /api/v1/ask-data/exports/{task_id}/download` 与同步导出防误存封装；50302/失权绝不回退 mock |
| `frontend/src/pages/dashboard/overview.ts` | 复用既有 `talentApi.summary()` 透出授权部门列表给第二视图，原首页零额外请求 |
| `frontend/src/pages/dashboard/TalentCockpitView.tsx` | 新增「人才驾驶舱」第二视图：六大指标、授权部门/时间区间/对象/维度下钻、零额外调用切图、`未知` 与 `0` 区分、50302 明确不可用态、40101/40301 失权清空旧数据、同口径一键跳智能分析导出 |
| `frontend/src/pages/dashboard/DashboardPage.tsx` | 保留原首页默认展示与四角色零回归，为 `executive / hr / admin` 增加「工作台首页 / 人才驾驶舱」视图切换 |
| `frontend/src/pages/analytics/AnalyticsPage.tsx` | 保留选定快捷问数、青脉小呱与 7:5 新版分栏；修复长右侧回答独立滚动时左侧图表与底部提问框保持可见；接入连续统计口径与驾驶舱带入、歧义澄清态、`未知` 与 `0` 区分、异步报告真实任务状态与授权下载、错误 JSON 禁落盘、以及失权（含 `sse.streamedText`）立即清空旧正文/图表/附件 |
| `frontend/tests/analytics-m8.test.mjs` | 新增 5 项 M8 单元测试（口径校验、未知与 0 区分、`AnalyticsResult` 约束、防错误 JSON 落盘、授权下载地址与终态/失权判断） |
| `frontend/tests/e2e/S8-02/analytics-m8.spec.mjs` | 新增 3 项 Edge 1920×1080（100% 缩放）Playwright 专项回归，覆盖驾驶舱第二视图（503/就绪/下钻/零调用切图/失权）、长回答独立滚动与歧义澄清、异步报告任务轮询/错误 JSON 拦截/授权下载/失权清空 |
| `tasks/m8-handoff/frontend-progress.md` | 本文档（进度、验证记录与契约变更提案） |

> 未修改任何共享文件（`backend/`、`docs/`、`frontend/src/types/`、`tokens.css`、`api.ts`、`apiClient.ts`、`useUnifiedSSE.ts`、`package.json`、`pnpm-lock.yaml`、Lite/M1/冻结 660 等均未改动）。

---

## 2. 自检命令与原始结果（显式 `frontend/` 目录）

> 注：本工作树首次依赖安装按既有 M5 经验使用 `pnpm install --frozen-lockfile --offline --package-import-method=copy --force`（零锁文件改动、零联网）以规避全局 pnpm store 硬链接 `esbuild.exe` 低完整性标签导致的 Windows 临时文件删除拒绝；构建与 Playwright 均将 `TEMP/TMP` 指向本树 `.standard-local/build-temp`。

| 命令 | 结果 | 原始明细与失败/跳过记录 |
| --- | --- | --- |
| `pnpm lint` | **通过**（exit 0） | `eslint .` 0 errors, 0 warnings（`no-hardcoded-colors` / `no-hardcoded-spacing` 全通过） |
| `pnpm tsc --noEmit` | **通过**（exit 0） | 0 类型错误 |
| `pnpm test` | **通过**（exit 0） | `tests 49 \| pass 49 \| fail 0`（含新增 `analytics-m8.test.mjs` 5/5 与既有 `analytics.test.mjs` 3/3） |
| `pnpm build` | **通过**（exit 0） | `tsc -b && vite build` 成功（12.42s）；保留既有 >500 kB chunk warning。此前未重装 `copy` 模式前曾出现 `esbuild` Windows `Access is denied` 失败，保留原始记录 |
| `pnpm exec playwright test`（首轮全量） | **46 通过 / 1 失败**（exit 1） | 失败为新建 `analytics-m8.spec.mjs` 用例 2 澄清文案定位器严格模式匹配 2 处（已限定至 `status[name="口径澄清提示"]`）；该轮 `S6-06/matching.spec.mjs` 通过（2.5s），`workspace.spec.mjs` 4/4 通过 |
| `pnpm exec playwright test`（修复后全量） | **46 通过 / 1 失败**（exit 1） | `S8-02/analytics-m8.spec.mjs` **3/3 全部通过**，`workspace.spec.mjs` **4/4 全部通过**；唯一失败为未改动的既有 `tests/e2e/S6-06/matching.spec.mjs` 第 523 行抽屉遮罩点击 30s 超时（属既有非本任务文件偶发超时，未修改 `S6-06`，如实保留） |
| `pnpm exec playwright test tests/e2e/S8-02/analytics-m8.spec.mjs tests/e2e/S6-06/matching.spec.mjs` | **3 通过 / 1 失败**（exit 1） | `S8-02` 专项 **3/3 全部通过**（5.2s / 3.8s / 4.4s）；`S6-06/matching.spec.mjs` 同上抽屉遮罩超时 |

---

## 3. 视口、截图与视觉核验（受控响应浏览器 vs 真实服务边界）

- **运行环境与实际视口**：Edge（`channel: 'msedge'`），每张截图均由 `capture()` 断言 `screen=[1920, 1080]`、`inner=[1920, 1080]`、`devicePixelRatio=1`、`visualViewport.scale=1`、`documentElement.scrollWidth=1920`（无横向溢出）。
- **模拟 / 真实范围界限**：
  - **本轮已完成**：前端全部单元测试 + Edge 浏览器**受控合成响应**回归（Mock 拦截 `/api/v1/*`，覆盖加载、50302 不可用、空态、思考、流式、中断、歧义澄清、错误 JSON 拦截、失权清空、恢复与成功态）。
  - **未在本工作树执行**：真实 FastAPI / PostgreSQL / Redis / Worker / 真实模型 API 联调（新增后端接口仍为 50302 待 S8-01 合并后由协调者安排联合真 API 验收）。
  - **外部费用**：`0`（无真实模型调用、无外发、无付费）。
- **截图证据路径（位于工作树 `.standard-local/browser/`，不入库）**：
  - `tests-e2e-S8-02-analytics--b4816-03-不可用、时间-部门下钻、零额外调用切图与失权清理/cockpit-unavailable.png`
  - `tests-e2e-S8-02-analytics--b4816-03-不可用、时间-部门下钻、零额外调用切图与失权清理/cockpit-ready.png`（已人工视觉核查：6 指标栏、筛选条、口径胶囊、数据截至时间、柱状图、明细表 `0` vs 斜体 `未知`、下钻按钮对比度与间距正常，零遮挡）
  - `tests-e2e-S8-02-analytics--b4816-03-不可用、时间-部门下钻、零额外调用切图与失权清理/cockpit-drilldown.png`
  - `tests-e2e-S8-02-analytics--e94e5-图表与提问框可见、未知与0区分、切图零调用与歧义澄清态/analytics-long-scroll.png`（已人工视觉核查：右侧滚动至第 28 项洞察时，左侧明细表与底部快捷问数输入坞仍完整可见，`0` 与 `未知` 区分清晰）
  - `tests-e2e-S8-02-analytics--e94e5-图表与提问框可见、未知与0区分、切图零调用与歧义澄清态/analytics-clarification.png`
  - `tests-e2e-S8-02-analytics--6bfaf-状态、错误-JSON-禁落盘、授权下载与失权清空旧内容/analytics-async-export.png`
  - `tests-e2e-S8-02-analytics--6bfaf-状态、错误-JSON-禁落盘、授权下载与失权清空旧内容/analytics-revoked-cleared.png`

---

## 4. 契约变更提案（供协调者评审，前端未改共享文件）

### 提案 P1：`SSEChartDataPayload` 增加可选 `analytics_result` 字段
- **涉及共享文件**：`frontend/src/types/api.ts`（`SSEChartDataPayload`）
- **原因**：`tasks/m8-handoff/README.md` 约定统计结果嵌入 `chart_data` 附加字段且禁止新造 SSE 事件，当前 `SSEChartDataPayload` 缺少可选 `analytics_result?: AnalyticsResult | null` 声明。
- **建议变更**：在 `SSEChartDataPayload` 中补充 `analytics_result?: import('./analyticsM8').AnalyticsResult | null;`。
- **前端当前兼容**：已在 `m8Helpers.ts` 中做运行时字段解析与类型守卫，不改共享类型。

### 提案 P2：驾驶舱直接异步导出契约补齐
- **涉及共享文件**：`backend/app/schemas/analytics_m8.py`、`frontend/src/types/analyticsM8.ts`（或新增 `POST /api/v1/dashboard/exports`）
- **原因**：当前 `AnalyticsExportCreate` 必填 `session_id: number` 与 `message_id: number`，而 `GET /api/v1/dashboard/metrics` 返回的 `AnalyticsResult` 仅含 `query_id / scope / data_as_of`，无聊天会话消息 ID。
- **建议变更（二选一）**：
  - 方案 A：将 `AnalyticsExportCreate` 的 `session_id` / `message_id` 设为可选，并允许传 `scope?: AnalyticsScope | null`；
  - 方案 B：新增 `POST /api/v1/dashboard/exports`（带 `Idempotency-Key`，返回 `ApiResponse<TaskReceipt>`），下载复用 `GET /api/v1/ask-data/exports/{task_id}/download`。
- **前端当前兼容**：驾驶舱第二视图已提供「按当前口径分析并导出」一键携带完整 `AnalyticsScope` 进入 `/analytics`，待契约补齐后可无缝直连驾驶舱直出导出。

---

## 5. 门禁状态

- `S8-02`：已完成独占实现、单测、构建与 Edge 1920×1080 专项浏览器验收，待协调者审查合并与 S8-01/S8-02 联合验收。
- `S8-04` / `S8-06`：**保持等待协调者放行，未提前开发或修改其独占目录。**


---

## 6. S8-04 交付与自检记录（2026-12-16）

基线：`94187ca`（`git merge codex/standard` 快进合入协调共享基线）
放行范围：仅 **S8-04**（`S8-06` 保持等待 S8-03/04 联合验收门禁，未提前开发或修改其目录）。

### 6.1 S8-04 独占修改文件（零共享文件改动）

| 文件 | 变更说明 |
| --- | --- |
| `frontend/src/components/assistant/assistantHelpers.ts` | 新增已登记业务页面白名单映射（`resolveRegisteredPageKey`，剥离私密 query/ID）、提醒按 `key` 去重（`deduplicateBriefings`）、安全站内 `action_path` 校验（`sanitizeBriefingActionPath`）、时间与依据去技术化格式化 |
| `frontend/src/services/assistant.ts` | 在本 Task 专用服务中新增 `briefings(page, signal)`（对接 `GET /api/v1/assistant/briefings?page=...`）并为 `read`/`memory` 补充可选 `AbortSignal` |
| `frontend/src/components/assistant/AssistantPanel.tsx` | 接入当前页主动提醒与摘要（标题/依据/数据时间/获授权 `action_path` 仅导航/未授权显示只读徽章/503 明确不可用不回退 mock）；强化切页旧请求取消与防晚到回填、切号全清空（摘要/会话/正文/对象标签/记忆）、移除对象标签与停止生成即时清理栅栏；复用 M4 运行/停止/恢复/记忆与青脉小呱状态；不新增开发者 MCP 控制台 |
| `frontend/src/components/layout/AppShell.tsx` | 保留顶栏「向小呱问数」快捷入口，在其旁增加可收起「全局助手」顶栏切换按钮并传给 `AssistantPanel`（移除原右下角悬浮按钮，彻底消除对底部问数坞及主业务控件的遮挡），切号时同步收起 |
| `frontend/tests/assistant-m8.test.mjs` | 新增 3 项 S8-04 单元测试（页面名脱敏白名单、按 `key` 去重与依据格式化、安全站内路径校验） |
| `frontend/tests/e2e/S8-04/assistant.spec.mjs` | 新增 2 项 Edge 1920×1080（100% 缩放）Playwright 专项回归：可收起不遮挡快捷问数、503 不可用与恢复、按 `key` 去重、获授权与未授权入口隔离、切页取消旧请求禁晚到回填、仅传页面名、移除对象中断旧运行、切号清空上下文 |
| `tasks/m8-handoff/frontend-progress.md` | 本文档追加 S8-04 进度与自检记录 |

> 未修改 `api.ts`、`tokens.css`、`types/`、`router`、`stores/`、`package.json`、`pnpm-lock.yaml`、`docs/`、`backend/` 或 `pages/skills/`。

### 6.2 S8-04 轻量快推自检命令与原始结果（显式 `frontend/` 目录）

| 命令 | 结果 | 原始明细与失败/跳过记录 |
| --- | --- | --- |
| `pnpm lint` | **通过**（exit 0） | `eslint .` 0 errors, 0 warnings |
| `pnpm tsc --noEmit` | **通过**（exit 0） | 0 类型错误 |
| `pnpm test` | **通过**（exit 0） | `tests 52 \| pass 52 \| fail 0`（含新增 `assistant-m8.test.mjs` 3/3） |
| `pnpm build` | **通过**（exit 0） | `tsc -b && vite build` 成功（14.41s，TEMP/TMP 指向本树 `.standard-local/build-temp`；保留既有 >500 kB chunk warning） |
| `pnpm exec playwright test tests/e2e/S8-04/assistant.spec.mjs tests/workspace.spec.mjs`（首轮） | **4 通过 / 2 失败**（exit 1） | `workspace.spec.mjs` 4/4 全通过；`assistant.spec.mjs` 2 项因测试夹具将 `nav:*` 误放在 `capabilities.actions`（应为 `features`）失败，保留原始记录 |
| `pnpm exec playwright test tests/e2e/S8-04/assistant.spec.mjs`（次轮） | **1 通过 / 1 失败**（exit 1） | 用例 2 通过；用例 1 捕获 `AssistantPanel.tsx` 展开时两处 `useEffect` 重复请求 `/assistant/briefings` 的真实缺陷（已拆分切页重置与单次拉取逻辑并用 ref 记录记忆加载态修复） |
| `pnpm exec playwright test tests/e2e/S8-04/assistant.spec.mjs`（终轮） | **2 通过 / 0 失败**（exit 0） | 2/2 全部通过（5.0s / 5.1s），按用户轻量快推要求未重复全量 47 项 Playwright |

### 6.3 视口、截图、边界与契约提案
- **实际视口断言**：Edge `screen=[1920,1080]`、`inner=[1920,1080]`、`devicePixelRatio=1`、`visualViewport.scale=1`、`documentElement.scrollWidth=1920`。
- **截图证据（工作树 `.standard-local/browser/`，不入库）**：
  - `tests-e2e-S8-04-assistant--695c8--不可用恢复、按-key-去重与获授权-未授权入口隔离/assistant-503.png`
  - `tests-e2e-S8-04-assistant--695c8--不可用恢复、按-key-去重与获授权-未授权入口隔离/assistant-briefings-ready.png`（已人工核查：顶栏保留「向小呱问数」、右侧抽屉清晰展示小呱状态、依据、数据时间、去重后单卡片、授权「前往查看」与未授权只读徽章，无遮挡）
  - `tests-e2e-S8-04-assistant--49f6e-到回填、移除对象中断旧运行、切号清空上下文与仅传页面名/assistant-account-isolated.png`
- **受控响应 vs 真实服务边界**：本轮为单测 + Edge **受控合成响应**浏览器验证；真实 FastAPI / S8-03 后端联调待协调者合并后联合验收，不混称真实服务通过。
- **费用**：`0`。
- **新增契约变更提案**：无（现有 `frontend/src/types/assistant.ts` 与 `GET /api/v1/assistant/briefings?page=...` 契约完全满足 S8-04 需求）。
- **门禁状态**：S8-04 完成待协调者联合检查，**不进入 S8-06**。

## 7. S8-06 Codex接替交付（2026-12-16）
原Antigravity S8-04结束后，本Task实际实现者为Codex前端Worker。根据用户夜间自动收尾授权接替；启动核对本树干净并merge codex/standard至3b8236e，没有发现其他写入。只修改pages/skills/、services/skills.ts、tests/e2e/S8-06及本文，未动共享类型/Tokens/锁/router/backend/docs。

新增WorkflowPanel并在原技能中心增加“流程版本与运行”Tab。保留技能/模型管理，流程列表按原版本显示；登记从已注册Dify技能选择，无密钥输入；test/publish/disable/rollback/run/reconcile对接workflowsM8共享协议，动作各有Idempotency-Key。发布测试状态未成功不能提交；发布/停用/回退显式复选确认，管理操作只向管理角色/能力显示；服务端始终最终鉴权。运行读原workflow_version_id、version_no、external_run_id和limitations。未知结果提示先对账，不自动重发run。支持以运行编号恢复查询；503明确不可用不切mock；切号清结果/输入并拒晚到响应。失权/加载失败清旧结果。全部复用既有组件/Tokens，未新增美化方案。

轻量验证：pnpm lint、pnpm tsc --noEmit均退出0；node --test tests/assistant-m8.test.mjs 3通过（既有隔离Helper回归）；pnpm exec playwright test tests/e2e/S8-06/workflows.spec.mjs 2通过（1.0m，含真实Vite构建）。用例覆盖发布确认、版本固定、run/reconcile唯一动作序列/幂等头、离线及普通业务用户无发布/登记入口。Edge1920x1080、DPR1、100%缩放，截图位于.standard-local/browser内workflows-original-version.png。保留>500kB分包和NO_COLOR警告；初始TEMP路径不存在提示，构建仍成功，无锁或环境修改。末轮小补丁补齐切号表单清理和发布测试前置，lint/tsc再通过，浏览器结果不重复计为新轮。

本轮浏览器均受控合成响应，未在此树运行真实Dify、FastAPI或模型，不冒充三流程真实验收；费用0。后端接口联调由协调完成。无新增契约提案，等待05/06联合验收后再按实际评测契约推进S9-02。
