# M6 前端进度与交付记录（Antigravity）

- **工作目录**：`C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026`
- **分支**：`codex/m6-frontend`
- **当前 Task**：`S6-02`（人才档案上传恢复、标签二级入口、画像历史抽屉、2～3人叠加雷达与局部图）
- **后续 Task 状态**：`S6-04`、`S6-06` 严格等待主协调合并联调与明确放行，未提前启动。

---

## 1. S6-02 修改与新增文件（仅限独占范围）

- 新增 `frontend/src/services/talents.ts`：基于 `apiClient.ts`（`apiRequest`）与 `services/versions.ts` 的 M6 人才接口适配器，涵盖：
  - `GET /api/v1/talents/{id}/profile-history`
  - `GET /api/v1/talents/tags`、`POST /api/v1/talents/tags`（`Idempotency-Key`）、`PUT /api/v1/talents/tags/{tag_id}`（`If-Match` + `Idempotency-Key`）
  - `GET /api/v1/talents/tasks/{task_id}`（任务进度回查与 `sessionStorage` 按用户隔离恢复）
  - 复用 `GET /api/v1/versions` 与 `GET /api/v1/versions/diff`（`object_type=archive`）
  - 统一错误分类与失权（401/403）判断
- 新增 `frontend/src/pages/talents/evidence.ts`：纯逻辑模块（供业务与 `node --test` 单测复用），实现：
  - 严格同人证据过滤（`ev.talent_id === talentId`）
  - 缺证据不填分（有分值但无同人来源/版本证据时按 `null` 未评分留空，真实 `0` 分带证据时保留）
  - 2～3 人维度对齐、差值计算（缺项不计算差值）与同义词归一化去重
- 新增 `frontend/src/pages/talents/SkillTagsDrawer.tsx`：人才档案页内二级入口「标签治理」抽屉，支持分类/关键词筛选、新增/编辑标准标签与同义词、409 并发冲突自动刷新、非 HR/管理员只读态、404 待联调与 403 失权清理。
- 新增 `frontend/src/pages/talents/ProfileHistoryDrawer.tsx`：画像历史快照抽屉与内嵌面板，展示分期画像维度、同人来源/版本/页码/摘录证据、未评分留空、档案版本留痕与前后字段差异对比，以及失权即时隐藏。
- 新增 `frontend/src/pages/talents/TalentLocalGraphPanel.tsx`：复用 M5 已确认的 `LocalGraphCanvas` 与 `EdgeEvidenceDrawer`，支持单人及 2～3 人切换查看 1～3 跳局部关系图、事实/推断分层、离线受限提示与失权清理。
- 修改 `frontend/src/pages/talents/TalentProfile.tsx`：保留已确认的「画像概览 / 履历与项目 / 成长记录」三页签，新增「画像历史」与「局部关系图」页签。
- 修改 `frontend/src/pages/talents/TalentComparison.tsx`：保留已确认的 2～3 人叠加雷达与分项对比表，接入 `profile-history` 逐人证据核验区（点击维度行逐人对照来源与版本，剔除跨人证据，未评分留空），新增「局部关系图」对比页签。
- 修改 `frontend/src/pages/talents/TalentsPage.tsx`：
  - 挂载时自动恢复活跃上传轮询并持久化最近任务编号（按 `user.id` 隔离），上传抽屉增加「按任务编号回查解析进度」及 403 失权清理，明确标注重复挂起审批通过不等于自动生效；
  - 列表工具栏增加「标签治理」二级入口按钮，全景画像抽屉底栏增加「画像历史与版本」快捷抽屉入口；
  - 完善流式 AI 研判的中断提示与 403/401 失权隐藏。
- 新增 `frontend/tests/talents-m6.test.mjs`：4 项专项单元测试。
- 新增 `frontend/tests/e2e/S6-02/talents.spec.mjs`：2 组 1920×1080 100% 缩放 Playwright E2E 用例（覆盖上传切页/刷新恢复、任务号回查、标签治理新增/409冲突、画像历史同人证据过滤、档案版本差异、局部图、2～3人叠加雷达与流式研判失权清理）。

> 未修改任何共享资产（`services/api.ts`、`stores/`、`types/`、`tokens.css`、全局路由、Context、`capabilities`、`vite.config.ts`、`playwright.config.mjs`、锁文件及 `docs/`）。

---

## 2. 执行命令与验证结果

| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `git rev-parse --show-toplevel --abbrev-ref HEAD` | 通过 | `C:/Users/Windows/.codex/worktrees/m6-frontend/TalentChain_AI_2026`，分支 `codex/m6-frontend` |
| `cd frontend; pnpm install --frozen-lockfile` | 通过 | 工作树初始化 `node_modules`，锁文件未改动 |
| `cd frontend; pnpm lint` | **通过** | 0 errors, 0 warnings（`no-hardcoded-colors` / `no-hardcoded-spacing` 全绿） |
| `cd frontend; pnpm tsc --noEmit` | **通过** | 0 errors |
| `cd frontend; pnpm exec tsc -b` | **通过** | 0 errors |
| `cd frontend; pnpm test` | **通过** | **24/24 通过**（原有 20 项 + 新增 `talents-m6.test.mjs` 4 项） |
| `cd frontend; pnpm build` | **环境阻塞失败** | 详见第 4 节：`[vite:esbuild-transpile] remove ...\esbuild-<hash>: Access is denied` |
| `cd frontend; pnpm exec playwright test tests/e2e/S6-02/talents.spec.mjs` | **环境阻塞未执行到浏览器断言** | `playwright.config.mjs` 的 `webServer` 调用 `pnpm build` 时触发上述同一 `esbuild` 临时文件删除权限拒绝 |

---

## 3. Mock 与真实部分边界

- **既有后端接口（沿用既有契约）**：`POST /api/v1/talents/upload`、`GET /api/v1/talents/tasks/{task_id}`、`GET /api/v1/talents`、`/talents/{id}`、`POST /api/v1/talents/semantic-search`、`POST /api/v1/talents/rag/stream`、`GET /api/v1/versions`、`GET /api/v1/versions/diff`、`POST /api/v1/graph/paths`。
- **首批新增契约接口（前端已按 `types/talentM6.ts` 对接，尚待后端 S6-01 合并联调，不宣称已可用）**：
  - `GET /api/v1/talents/{id}/profile-history`
  - `GET /api/v1/talents/tags`、`POST /api/v1/talents/tags`、`PUT /api/v1/talents/tags/{tag_id}`
- **测试范围说明**：`frontend/tests/talents-m6.test.mjs` 与 `frontend/tests/e2e/S6-02/talents.spec.mjs` 均为纯前端合成数据/路由拦截测试，未连接真实后端基础设施，不以 Mock 越过 S6-01/S6-02 联合联调门禁。

---

## 4. 失败 / 跳过 / 未测项与证据路径

- **失败与阻塞**：
  - `pnpm build`（尝试默认 `TEMP`、`.standard-local/build-temp`、`frontend/node_modules/.cache/build-temp` 以及 `vite build --minify false` 均在 `✓ 2761 modules transformed` -> `rendering chunks...` 阶段触发 `[vite:esbuild-transpile] remove ...\esbuild-<hash>: Access is denied`，临时文件大小 7,603,956 字节；随后 PowerShell `Remove-Item` 可正常删除，确认系本机 Windows 环境下 `esbuild@0.25.12` 清理 >2MB 临时文件句柄竞争/权限阻塞）。
  - `pnpm exec playwright test`（含 `tests/e2e/S6-02/talents.spec.mjs` 及全量回归）因 `playwright.config.mjs` 的 `webServer` 依赖 `pnpm build` 未能启动预览服务，故 **1920×1080 实测视口截图与浏览器断言尚待主协调在无 `esbuild` 删文件阻塞的环境中复跑补齐**。
- **证据路径**：
  - 单元测试：`frontend/tests/talents-m6.test.mjs`
  - Playwright 用例：`frontend/tests/e2e/S6-02/talents.spec.mjs`（实测截图待主协调执行 `pnpm exec playwright test` 后生成于 `.standard-local/browser/`）

---

## 5. 契约变更与共享配置提案（供主协调评审）

1. **上传任务恢复列表接口提案（可选增强）**：
   - 现状：当前仅开放按已知任务号查询的 `GET /api/v1/talents/tasks/{task_id}`，前端通过 `sessionStorage` 自动恢复当前会话任务并支持手动输入任务编号回查，未猜测列表接口。
   - 提案：若需支持跨标签页/重新登录后自动列出本人近期批量上传解析任务，建议主协调评估新增 `GET /api/v1/talents/tasks`（仅返回当前授权用户本人的上传解析批次摘要）。
2. **FR-108 标签治理剩余字段契约提案**：
   - 现状：首批 `types/talentM6.ts` 已硬化 `SkillTagWrite` / `SkillTagOut` / `SkillTagList`（分类、标准名、同义词、乐观锁版本）。
   - 提案：FR-108 提及的「标签审核状态/审核动作、熟练度分级、图谱节点映射」尚无后端 Schema 与生成 TS，前端已在抽屉底部明确提示待后续契约扩展；请主协调在后续批次统一硬化后通知前端适配。
3. **前端共享构建配置提案（`vite.config.ts`）**：
   - 现状：主包体积约 7.6 MB，超过 `esbuild` 2 MB 管道阈值而落盘临时文件，在本机 Windows Worker 环境中触发 `remove ...: Access is denied`。
   - 提案：建议主协调在 `frontend/vite.config.ts` 评估合理的 `build.rollupOptions.output.manualChunks` 拆包（如拆分 `echarts` / `three`），既解决长期大分包提示，也可避免 `esbuild` 写 >2 MB 临时文件导致 Windows 构建失败。

---

## 6. 提交记录

- S6-02 独占代码与测试提交 SHA：`2730627`（分支 `codex/m6-frontend`，未推送）


---

## 7. S6-02 第二批补齐交付记录（2026-12-16，基于主仓合入 `786cfc1` / `8040c09`）

- **当前 Task**：`S6-02`（补齐技能审核与熟练度、标签图谱映射版本与复核、本人近期上传任务列表恢复）
- **后续 Task 状态**：`S6-04`、`S6-06` 保持未启动，严格等待主协调在主仓 `README.md` 明确写明 `S6-01/02` 联合验收通过后放行。
- **独占代码与测试提交 SHA**：`a979efd`（分支 `codex/m6-frontend`，未推送）

### 7.1 修改与新增文件（仅限独占范围）
- 修改 `frontend/src/pages/talents/evidence.ts`：新增 `normalizeProficiency`、`isValidSkillNodeKey`（仅允许 `skill:` 前缀且非空后缀）、`resolveMappingIfMatchVersion`（首版绑定 `tag.row_version`，已有版本绑定最新 `mapping.row_version`）、`pickApprovedGraphMapping`（仅采用 `review_status === 'approved'` 最高版本）、`verifyTalentSkill` / `normalizeTalentSkills`（同人证据校验、`null` 未评分与 `0` 真实零分区分、审核前不作为事实）、`canReviewSubmittedRecord`（禁止自审）。
- 修改 `frontend/src/services/talents.ts`：导入已生成类型 `TalentSkillWrite/ReviewRequest/Out/List`、`TagGraphMappingWrite/Out/List`，新增适配器：
  - `GET /api/v1/talents/tasks`（`listUploadTasks`，返回 `{ items: UploadTaskProgressData[] }`）
  - `GET/POST /api/v1/talents/{id}/skills`（写入携带 `Idempotency-Key`）、`POST /api/v1/talents/{id}/skills/{skill_id}/review`（携带 `If-Match` 与 `Idempotency-Key`）
  - `GET/PUT /api/v1/talents/tags/{tag_id}/graph-mapping`（`If-Match` 按首版/已有版本绑定，携带 `Idempotency-Key`）、`POST /api/v1/talents/tags/{tag_id}/graph-mapping/{mapping_id}/review`（`If-Match` 绑定被审核版本）
- 新增 `frontend/src/pages/talents/TalentSkillsPanel.tsx` 并接入 `frontend/src/pages/talents/TalentProfile.tsx`（新增「技能与审核」页签）：展示技能原始表述、关联标准标签、熟练度（`null` 显示未评分、`0` 显示真实 0 分）、本人来源版本/页码/摘录证据、审核状态、审核历史，支持提交新技能与异人复核（禁止自审、审核前标注不作为正式事实），切号/失权（401/403）/409 冲突重验并清空受限内容。
- 修改 `frontend/src/pages/talents/SkillTagsDrawer.tsx`：移除原“待契约扩展”占位提示，新增每条标签的「图谱映射」版本历史与复核面板，展示当前已批准采用映射（未批准不采用）、保留旧版本、`skill:` 前缀校验、禁止自审、409 冲突刷新及切号/失权清空。
- 修改 `frontend/src/pages/talents/TalentsPage.tsx`：保留 `GET /api/v1/talents/tasks/{task_id}` 兼容与 `sessionStorage` 恢复，新增上传抽屉「本人近期解析批次」列表（对接 `GET /api/v1/talents/tasks`），切号/失权立即清空。
- 扩展测试：
  - `frontend/tests/talents-m6.test.mjs`：新增 2 项单测（共 6 项，覆盖技能同人证据/真实零分/未评分/审核前非事实、图谱映射 `skill:` 前缀/`If-Match` 版本绑定/仅采已批/禁止自审）。
  - `frontend/tests/e2e/S6-02/talents.spec.mjs`：保留主仓已复测的 `S6-02-01`、`S6-02-02` 选择器不变，新增 `S6-02-03` 用例（1920×1080、DPR=1、scale=1 断言，覆盖近期上传任务列表、标签图谱映射首版/二版 `If-Match` 与只采已批、技能真实零分/未评分/禁止自审/异人复核与 403 失权清空）。

### 7.2 执行命令与结果
| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `cd frontend; pnpm lint` | **通过** | 0 errors, 0 warnings（全量 Tokens 校验通过） |
| `cd frontend; pnpm tsc --noEmit` | **通过** | 0 errors |
| `cd frontend; pnpm test` | **通过** | **26/26 通过**（含 `talents-m6.test.mjs` 6 项） |
| `cd frontend; pnpm build`（默认 `TEMP` 与 `.standard-local/build-temp`） | **环境阻塞失败** | 主仓拆包已生效（临时文件拆分为 1.4MB / 2.7MB / 3.4MB），但在本机 Worker 终端环境中 `esbuild@0.25.12` 删除临时文件仍报 `Access is denied`；未关闭压缩、未改锁文件或共享配置 |
| `cd frontend; pnpm exec playwright test` | **因构建阻塞未执行** | `playwright.config.mjs` 的 `webServer` 依赖 `pnpm build`，1920×1080 实测视口与截图（含新增 `S6-02-03`）需主协调在宿主机环境复跑验证 |

### 7.3 Mock 与真实部分边界及提案
- **真实 API 与 Mock 边界**：`GET/POST /talents/{id}/skills`、`POST /talents/{id}/skills/{skill_id}/review`、`GET/PUT /talents/tags/{tag_id}/graph-mapping`、`POST /talents/tags/{tag_id}/graph-mapping/{mapping_id}/review`、`GET /talents/tasks` 均已按已生成 `types/talentM6.ts` 完成前端适配，后端端点尚在 S6-01 完善与联调中，**不以 Mock 宣称真实端点已接通或完整 M6 完成**。
- **新增契约提案**：本批无新增字段缺失，全部使用已生成共享类型，无新的契约变更提案。


---

## 8. S6-04 组织树、编制下钻、周期盘点九宫格与校准交付记录（2026-12-16，基于主仓合入 `29a0b42` / `137720a`）

- **当前 Task**：`S6-04`（组织树、部门岗位编制下钻、周期盘点九宫格与人工校准）
- **后续 Task 状态**：`S6-06` 严格等待 `S6-03/04` 联合验收通过及主协调明确放行，未提前启动。
- **独占代码与测试提交 SHA**：`f588f5b`（分支 `codex/m6-frontend`，未推送）

### 8.1 修改与新增文件（仅限独占范围）
- 新增 `frontend/src/pages/talents/orgReviewLogic.ts`：纯逻辑模块（供业务与 `node --test` 复用），实现：
  - `buildOrgTree`：按 `parent_id` 构建层级组织树（含循环引用防护），严格独立汇总 `target / in_service / candidate_pool / vacant / overstaffed`，不将外部储备计入在职编制；
  - `computeNineBoxPosition` & `partitionNineBoxTalents`：按后端返回 `low_threshold / high_threshold`（默认 40/70）执行 `>=high` 高、`>=low` 中、否则低与 `position=(潜力档-1)*3+绩效档`（1～9）；`status === 'missing_evidence'` 或 `position === null` 归入「待补充依据区」，不补 0、不从 AI 潜力评级推分；
  - `buildCalibrationPreview`：校准前差异预览与可核验规则解释（不伪造 AI 建议，明确标注不改变正式职级）。
- 新增 `frontend/src/services/orgReviews.ts`：复用 `apiClient.ts`（`apiRequest` 自动拆信封），严格导入已生成 `types/orgReviews.ts`，对接：
  - `GET /api/v1/reviews/cycles` -> `ReviewCycleList`
  - `POST /api/v1/reviews/cycles`（`ReviewCycleCreate` + `Idempotency-Key`） -> `ReviewCycleDetail`
  - `GET /api/v1/reviews/cycles/{cycle_id}` -> `ReviewCycleDetail`
  - `POST /api/v1/reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations`（`ReviewCalibrationRequest` + `If-Match` 绑定 `calibration_version` + `Idempotency-Key`） -> `ReviewCycleDetail`
- 新增 `frontend/src/pages/talents/OrgReviewWorkspace.tsx`（含 `OrgReviewDrawer`）：
  - 周期与历史版本切换、HR/管理员新建周期新版本（旧快照不覆盖）、`executive` 只读态；
  - 顶部显式展示 `scope_note`（当前授权可见口径），不展示隐藏数据人数或标题；
  - 「组织树与编制下钻」子页签：展示历史固化组织树（不随当前部门改名回填）、独立指标卡（目标编制/在职占编/外部储备不计入在职/空缺/超编/单列 `unassigned_in_service` 无岗位在职）及岗位编制明细表；
  - 「周期盘点九宫格与校准」子页签：3×3 九宫格（7-8-9 / 4-5-6 / 1-2-3）、待补充依据区、人员下钻抽屉（展示来源版本、依据明细、校准历史只追加、HR 人工校准前差异预览）；409 冲突刷新最新快照并保留待提交草稿，401/403 失权与切号立即清空受限内容。
- 修改 `frontend/src/pages/talents/TalentsPage.tsx` 与 `frontend/src/pages/admin/AdminPage.tsx`：在人才台账工具栏及系统管理「组织部门」页签增加「组织编制与盘点」二级入口，复用既有抽屉、卡片与 Tokens，无数据库/框架术语裸露。
- 专项测试：
  - 新增 `frontend/tests/org-reviews.test.mjs`：3 项单元测试（组织树构树与储备独立统计/防环、九宫格阈值边界与缺项不补零、待补充区与校准差异预览）。
  - 新增 `frontend/tests/e2e/S6-04/org-reviews.spec.mjs`：2 组 1920×1080（DPR=1、scale=1、scrollWidth=1920）Playwright 用例（覆盖 HR 历史快照防改名污染、编制下钻、九宫格缺依据、409 冲突刷新保留草稿、校准历史追加与 403 失权清理；以及 `executive` 只读视角）。

### 8.2 执行命令与结果
| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `cd frontend; pnpm lint` | **通过** | 0 errors, 0 warnings（全量 Tokens 校验通过） |
| `cd frontend; pnpm tsc --noEmit` | **通过** | 0 errors |
| `cd frontend; pnpm exec tsc -b` | **通过** | 0 errors |
| `cd frontend; pnpm test` | **通过** | **29/29 通过**（含新增 `org-reviews.test.mjs` 3 项） |
| `cd frontend; pnpm build` | **本机环境阻塞失败** | 与 S6-02 同源：本机 Worker 终端环境下 `esbuild@0.25.12` 删除临时文件报 `Access is denied`；未关闭压缩、未改动锁文件或共享配置 |
| `cd frontend; pnpm exec playwright test` | **因构建阻塞未执行** | `playwright.config.mjs` 的 `webServer` 依赖 `pnpm build`，1920×1080 实测视口与截图（含 `tests/e2e/S6-04/org-reviews.spec.mjs`）待主协调在宿主机无阻塞环境复跑验收 |

### 8.3 Mock 与真实部分边界及提案
- **真实 API 与 Mock 边界**：4 个 `/api/v1/reviews/cycles*` 端点均已按 `types/orgReviews.ts` 完成前端适配，后端 S6-03 尚在同步实现与联调，**不以 Mock 冒充后端已接通**；关键真实 API 联调由主协调完成后与 Mock 测试分列记录。
- **新增契约提案**：本批全部字段均直接来自 `types/orgReviews.ts`，无新增字段缺失或共享契约变更提案。


---

## 9. S6-06 双向匹配证据、两版权重试算对照、继任差距与培养草稿交付记录（2026-12-16，基于合入 `codex/standard` `80098a2`）

- **当前 Task**：`S6-06`（保留旧圆环排名、四维证据与硬条件核验、两版权重试算对照、AI 权重建议草稿、继任差距与准备周期依据、局部图与培养草稿）
- **后续状态**：已完成 M6 前端全部三项任务（S6-02 / S6-04 / S6-06）独占交付，严格等待主协调整 M6 联合验收，不提前进入 M7。
- **独占代码与测试提交 SHA**：`27e3a11`（分支 `codex/m6-frontend`，未推送）

### 9.1 修改与新增文件（仅限独占范围）
- 新增 `frontend/src/pages/matching/m6Logic.ts`：纯逻辑模块（供业务与 `node --test` 复用），实现：
  - `partitionMatchPairs`：严格分流 `passed` 且有有效分者进入旧圆环排名，`pending_verification` 或缺分者单列「待核实」（不画假 0 分、不进正式名次），`failed` 归入明确排除区；
  - `validateWeights`：校验四项权重 `0..1` 且总和等于 `1`；
  - `computeRankDelta`：计算正式名次与试算名次变化；
  - `filterCandidateEvidence`：按本人 `talent_id` 过滤证据，剔除跨人证据；
  - `formatExpectedMonths`：`null/undefined` 展示「待核实」，不编造 0 个月，真实 0 保留展示。
- 新增 `frontend/src/services/matching.ts`：复用 `apiClient.ts`（`apiRequest` 自动拆信封）与 `services/versions.ts`，严格导入生成类型 `types/matchingM6.ts`，对接：
  - `POST /matching/m6/job-to-talents`、`POST /matching/m6/talent-to-jobs` -> `MatchingResults`
  - `POST /matching/weight-simulations` -> `WeightComparison`
  - `POST /positions/{id}/weight-suggestions`（无 body）-> `WeightSuggestion`
  - `POST /positions/{id}/succession` -> `SuccessionPlan`
  - `POST /positions/{id}/succession-drafts`（`If-Match` 绑定 `job_version` + `Idempotency-Key`）-> `SuccessionDraftOut`
  - `GET /positions/{id}/succession-drafts/{draft_id}` -> `SuccessionDraftOut`
  - 复用 `GET /versions?object_type=weights&object_id={job_id}`
- 新增 `frontend/src/pages/matching/WeightSimulationPanel.tsx`：四项权重试算输入、显式触发 AI 权重建议（Thinking/Error/Empty/恢复，显式「采纳为试算草稿」不自动保存）、显式试算对照表（`snapshot_hash`、`scope_note`、`official_weights` vs `simulated_weights`、同一候选人正式/试算分与名次变化、硬条件失败者调高权重仍不排名）、正式权重历史展开及换岗/切号/失权中止与清空。
- 新增 `frontend/src/pages/matching/SuccessionPanel.tsx`：展示岗位编制（`target/in_service/candidate_pool` 不占编制、`vacant/overstaffed`、单列 `qualified_count` 与 `qualification_pending_count`）、继任候选 `tier / expected_months / preparation_basis / gaps / evidence / uncertainty`、2 人能力对比复用 `TalentComparison`、局部图复用 `TalentLocalGraphPanel`（受控 `graphApi`）、以及培养草稿起草（绑定 `snapshot_hash` 与 `If-Match: job_version`，重试保持 `Idempotency-Key`，409 保留草稿说明要求刷新证据重新确认，返回 `status=draft / dispatched=false`，支持 `GET` 重新鉴权回读；不创建/派发培训计划、不任命、不改职级）。
- 修改 `frontend/src/pages/matching/MatchEvidence.tsx` 与 `frontend/src/pages/matching/MatchingPage.tsx`：
  - 保留已批准旧圆环排名（`ScoreRing`）、青脉小呱（`LumiMascot`）、预警条带与当前 4:8 决策画布风格；左侧锚点卡补充展示 `PositionOut.required_qualifications_json`；
  - 双向匹配切至 `/matching/m6/*`，内置 `AbortController` + 序号防旧响应覆盖 + 401/403 失权清空，API 失败直显错误不切 Mock；
  - 匹配依据抽屉展示 4 项 `factors`（真实 0 按实显示，`null` 标「暂无依据」）与逐项证据、`hard_conditions` 核验表（不假定无证书即未持证）、复用 `AbilityComparison` 与受控局部图 `TalentLocalGraphPanel`。
- 专项测试：
  - 新增 `frontend/tests/matching-m6.test.mjs`：3 项单元测试（分流不画假零分、权重校验与名次变化/周期格式化、跨人证据过滤）。
  - 新增 `frontend/tests/e2e/S6-06/matching.spec.mjs`：1920×1080（DPR=1、scale=1、scrollWidth=1920）Playwright 用例（覆盖旧圆环排名保留、待核实/硬条件排除、真实 0 分与 `null` 暂无依据、AI 权重建议显式采纳草稿、两版权重名次变化与硬条件失败仍不排名、继任编制与 `null` 周期待核实、培养草稿 409 保留草稿刷新重提与唯一 `Idempotency-Key`、`status=draft / dispatched=false` 回读及 403 失权清空）。

### 9.2 执行命令与结果
| 命令 | 结果 | 说明 |
| --- | --- | --- |
| `git merge codex/standard --no-edit` | **通过** | 无冲突合入 `80098a2` 共同基线，保留主仓 S6-04 修复 |
| `cd frontend; pnpm lint` | **通过** | 0 errors, 0 warnings（全量 Tokens 校验通过） |
| `cd frontend; pnpm tsc --noEmit` | **通过** | 0 errors |
| `cd frontend; pnpm exec tsc -b` | **通过** | 0 errors |
| `cd frontend; pnpm test` | **通过** | **32/32 通过**（含新增 `matching-m6.test.mjs` 3 项） |
| `cd frontend; pnpm build` | **本机环境阻塞失败** | 同源：本机 Worker 终端环境下 `esbuild@0.25.12` 删除临时文件报 `Access is denied`；未关闭压缩或改动锁文件/配置 |
| `cd frontend; pnpm exec playwright test` | **因构建阻塞未执行** | `playwright.config.mjs` 的 `webServer` 依赖 `pnpm build`，1920×1080 实测视口与截图（含 `tests/e2e/S6-06/matching.spec.mjs`）待主协调在宿主机环境复跑并与真实后端 API 联调验收 |

### 9.3 Mock 与真实部分边界及提案
- **真实 API 与 Mock 边界**：7 个新增 M6 匹配/试算/建议/继任/草稿端点均已按 `types/matchingM6.ts` 完整对接，`matching-m6.test.mjs` 与 `e2e/S6-06/matching.spec.mjs` 使用显式受控替身，**不以 Mock 替代真实 API 联调，也不宣称整 M6 已联合验收**。
- **新增契约提案**：本批全部字段均直接来自 `types/matchingM6.ts` 与既有 `PositionOut`，无新增共享契约变更提案。
