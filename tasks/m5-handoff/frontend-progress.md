# M5 前端进度与检查点汇报（S5-02）

- **工作树**：`C:/Users/Windows/.codex/worktrees/m5-frontend/TalentChain_AI_2026`
- **分支**：`codex/m5-frontend`
- **初始 HEAD**：`34a6bc9cd53c6621b7ccd0e100af1d4f7ddbb9b3`（`feat(m5): bridge authorized policy files and versioned citations`）
- **当前 Task**：`S5-02`（已完成并提交，等待协调者合并 S5-01/S5-02 联调与 S5-03 验收放行后再启动 `S5-05`）
- **协调者会话**：`01a279a7-e138-75f0-8a5e-989211946d42`
- **未越界确认**：仅写入 `frontend/src/pages/knowledge/`、`frontend/src/services/knowledge.ts`、`frontend/tests/e2e/S5-02/` 与本进度文件；共享 Schema/Models/Alembic/OpenAPI/生成 TS/Tokens/路由/App/导航/Context/capabilities/依赖锁/docs 均保持只读未改；`frontend/src/pages/graph`、`frontend/src/components/graph` 与 `S5-05` 保持未触碰。

---

## 1. 修改与新增文件清单

| 文件路径 | 变更类型 | 说明 |
| --- | --- | --- |
| `frontend/src/services/knowledge.ts` | 新增 | 制度版本维护与问答客户端（`GET/POST /kb/documents/{id}/versions`、`POST /policy-versions/{id}/retire`、`GET /chat/messages/{id}/sources`、`POST /policy/stream` 的 `PolicyQuestion` 构造，固定 `retrieval_mode: 'single'`）；提供错误分级（严格区分权限失效、版本冲突、服务异常）、条款坐标格式化（显式过滤文件路径类字段）与拒答原因中文化映射；无失败后 Mock 兜底 |
| `frontend/src/pages/knowledge/PolicyEvidencePanel.tsx` | 新增 | 制度出处与拒答结果面板：支持版本徽章 `vN`、条款号与页码/表格坐标定位、重新核验出处；撤权（403/401）后立即隐藏全部受限正文及标题，不回退旧缓存；严格区分无有效依据拒答（展示脱敏 `elimination_reasons`）、需补充条件、同期条款冲突与服务暂不可用 |
| `frontend/src/pages/knowledge/PolicyVersionsDrawer.tsx` | 新增 | 分级制度与版本维护抽屉（沿用已确认 `SlideOverDrawer` 与内联确认条，无 `window.confirm`）：支持文档上传/删除、版本列表 Loading/Empty/Error 恢复、发布新版本（日期校验、同意图重试复用 `Idempotency-Key`、`If-Match` 乐观并发）、409 冲突自动刷新不覆盖、内联填写原因废止版本 |
| `frontend/src/pages/knowledge/KnowledgePage.tsx` | 修改 | 接入 `/policy/stream` 与 `as_of` 历史适用日期选择；历史会话加载及回答完成后通过 `/chat/messages/{id}/sources` 重新鉴权，撤权后同步移除行内 `[来源 N]` 浮层防泄露；切账号（`sessionNonce` 变化）立即中止流式并清空会话、文档与出处缓存；业务文案零技术黑话 |
| `frontend/tests/e2e/S5-02/knowledge.spec.mjs` | 新增 | 4 组 S5-02 专项 Playwright E2E 用例（Edge 1920×1080、DPR=1、100% 缩放、零横向溢出），覆盖版本维护全生命周期与 409/503 恢复、历史适用日期与条款坐标定位（零路径泄露）、`no_evidence` 与 `503`/`service_unavailable` 严格区分、撤权后旧引用立即隐藏及切账号清理 |

---

## 2. 验证命令与结果（模拟浏览器与真实联调分列）

> 注：本工作树首次安装依赖使用 `pnpm install --frozen-lockfile --offline --package-import-method=copy --force`（零锁文件改动、零联网下载），以规避全局 pnpm store 中旧 `esbuild.exe` 遗留低完整性标签导致的 Windows 临时文件删除拒绝问题；构建与 Playwright 均将 `TEMP`/`TMP` 指向本树 `.standard-local/build-temp`。

### A. 静态校验、单测、构建与受控（Mock）浏览器测试

| 命令（在 `frontend/` 执行） | 结果 | 详情 |
| --- | --- | --- |
| `pnpm lint` | **通过** | 0 errors, 0 warnings（`no-hardcoded-colors` / `no-hardcoded-spacing` 全通过） |
| `pnpm tsc --noEmit` | **通过** | 0 errors |
| `pnpm test` | **通过** | 20 passed, 0 failed, 0 skipped |
| `pnpm build` | **通过** | `tsc -b && vite build` 通过（14.66s；保留既有 >500kB 分包提示） |
| `pnpm exec playwright test tests/e2e/S5-02` | **通过** | 4 passed, 0 failed, 0 skipped（Edge 1920×1080, DPR=1, scale=1, scrollWidth=1920） |
| `pnpm exec playwright test`（全量回归） | **通过** | 30 passed, 0 failed, 0 skipped（含全部既有工作台/权限/运维/模拟/质量/模型/审批/版本用例） |

### B. 真实接口联调与真实基础设施

| 检查项 | 状态 | 说明 |
| --- | --- | --- |
| 真实后端 FastAPI 接口联调（S5-01 + S5-02） | **未测** | 等待协调者合并 S5-01 与 S5-02 后统一执行真实接口联调，不以 Mock 浏览器回归替代 |
| 真实 Standard 基础设施 / 真实付费模型 | **未测** | 按边界禁止 Worker 启停/迁移服务或调用付费模型 |
| `S5-05` 图谱探索/局部图/纠错入口 | **未开始** | 严格等待协调者在主仓 `tasks/m5-handoff/README.md` 记录 S5-03 合并验收放行后启动 |

---

## 3. 1920×1080（100% 缩放）截图与人工检查记录

全部截图均在 `1920×1080`、DPR `1`、`visualViewport.scale = 1`、`documentElement.scrollWidth = 1920` 下采集并完成逐张人工视觉核验（布局、对比度、间距、零遮挡、零技术黑话均通过）：

1. `.standard-local/browser/e2e-S5-02-knowledge-S5-02--679fd-y-同幂等键重试发布-409冲突不覆盖-废止内联确认）/s502-empty-state.png` — 空态、左栏深曜石制度库与底部适用日期输入坞。
2. `.standard-local/browser/e2e-S5-02-knowledge-S5-02--679fd-y-同幂等键重试发布-409冲突不覆盖-废止内联确认）/s502-versions-drawer.png` — 分级制度与版本维护抽屉、v2 发布成功提示、生效区间与废止入口。
3. `.standard-local/browser/e2e-S5-02-knowledge-S5-02-02：历史适用日期、流式思考与中断、条款精准定位（零文件路径泄露）/s502-answered-citations.png` — 历史适用日期标签、行内 `来源 1` 与版本/章节/页码/表格坐标定位卡片（零路径泄露）。
4. `.standard-local/browser/e2e-S5-02-knowledge-S5-02--02424-503-service-unavailable-恢复）/s502-refusal-vs-service-error.png` — 员工视角下无据拒答（含脱敏原因）与服务异常重试态明确区分。
5. `.standard-local/browser/e2e-S5-02-knowledge-S5-02-04：撤权后旧引用立即隐藏受限正文，且切账号清空旧会话与旧制度列表/s502-revoked-hidden.png` — 撤权后受限正文及行内引用立即隐藏，仅显示脱敏提示与重新核验入口。

---

## 4. 契约变更提案（提交协调者审查，前端未私改共享文件）

1. **`KBDocumentOut` 与上传响应补充版本并发及原件引用字段**：
   - 现状：`frontend/src/types/api.ts` 中 `KBDocumentOut` 与 `POST /kb/documents/upload` 返回值尚未声明 `row_version`、`file_id`、`current_version_id`。
   - 提案：建议协调者在 `KBDocumentOut`（后端 schema 及前端共享类型）补充可选或必选字段 `row_version: number`、`file_id: number | null`、`current_version_id: number | null`，并在 `POST /kb/documents/upload` 返回 `file_id` 与 `row_version`，使前端发起 `POST /kb/documents/{id}/versions`（需 `file_id` 与 `expected_version`）和 `POST /policy-versions/{id}/retire`（需 `expected_version`）时无需手填原件编号且可严格传递服务端真实 `row_version`。
2. **`GET /chat/messages/{id}/sources` 响应信封确认**：
   - 提案：建议明确 `GET /chat/messages/{id}/sources` 的 `data` 字段直接返回 `PolicyResult`（含 `outcome`、`answer`、`sources`、`elimination_reasons`），以便在既有 SSE 语义不新增事件名的前提下完整承载拒答原因、条款冲突与服务不可用区分；当前前端 `normalizeMessageSources` 已兼容直接 `PolicyResult` 与 `{ items: PolicySource[] }` 两种结构。
3. **能力开关命名确认（`capabilities`）**：
   - 提案：建议在 S5-01/S5-02 合并时于 `/capabilities` 明确制度维护动作标识（如 `actions: ["policy:manage"]`）及后续 S5-03 放行后的补检能力开关（如 `features: ["policy:bounded"]`），当前前端在未返回 `policy:manage` 时按既有 `hr`/`admin` 角色兼容显隐维护入口，且问答固定发送 `retrieval_mode: "single"`。
