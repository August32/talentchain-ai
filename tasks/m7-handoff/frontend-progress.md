# M7 前端进度与差距/阻塞记录（S7-02）

- **工作树**：`C:/Users/Windows/.codex/worktrees/m7-frontend/TalentChain_AI_2026`
- **分支**：`codex/m7-frontend`
- **当前放行 Task**：`S7-02`（测评页增强：保留已选 21st.dev 测评进度卡，增加题库质量、冻结试卷版本、刷新续答/服务端倒计时、复核前后报告与历史/原量规）
- **未放行 Task**：`S7-04`（待 S7-01/S7-02 合并联合验收并由协调者明确放行后启动）
- **最后更新**：2026-12-16

## 1. 现状代码差距分析（开工前盘点）

1. **现有页面与接入层差距（`frontend/src/pages/assessments/`）**：
   - 原 `AssessmentsPage.tsx` 仅对接旧 5 个端点（`generate / list / detail / tab-switch / submit`），无独立 `frontend/src/services/assessments.ts` 接入层。
   - **题库与质量管理缺失**：缺少题库列表、人工/AI 题新增与编辑（`If-Match` + `Idempotency-Key`）、重复题干/知识点缺口/量规完整性质量分析视图。
   - **冻结试卷版本缺失**：缺少冻结试卷创建（`POST /papers`）、按编号回读不可变快照（`GET /papers/{id}`）及重复题/缺口维度预检界面。
   - **刷新续答与服务端倒计时不足**：原考场仅用 `localStorage` 暂存答案与 `Date.now() + remaining_seconds * 1000` 推算本地截止时间，未接入 `GET /assessments/{id}/session` 权威 `server_now` / `deadline_at` / `answers_json` 与 `PUT /assessments/{id}/answers`（`expected_version` 乐观锁）。
   - **复核前后报告、历史版本与原量规缺失**：原报告抽屉仅展示单版成绩雷达与 AI 评语，无 `GET/POST /assessments/{id}/reviews` 复核历史对照、原分/新分差值、原量规展示及获授权复核提交表单。
   - **陈旧响应与中断/撤权防护不足**：缺少请求代次与撤权丢弃旧响应机制，以及断流/中断不可误判完成的显式恢复态。
   - **参考答案防泄露**：需在前端层面对未交卷员工强制剥离 `reference_answer` 字段，双重兜底防止泄露。

2. **共享协议与后端依赖状态**：
   - 新增 M7 端点（`GET/POST /api/v1/questions`、`PUT /api/v1/questions/{id}`、`POST /api/v1/papers`、`GET /api/v1/papers/{id}`、`PUT /api/v1/assessments/{id}/answers`、`GET /api/v1/assessments/{id}/session`、`GET/POST /api/v1/assessments/{id}/reviews`）仍待 S7-01 后端实现，前端独立开发与浏览器受控回归均不能冒充真实后端联合验收。

## 2. 共享文件阻塞与契约变更提案（只读红线，未私自修改）

1. **【阻塞/配置提案】`frontend/playwright.config.mjs` 测试目录与匹配规则**：
   - 现状：`testDir: './tests'`，`testMatch: '**/*.spec.mjs'`。
   - 阻塞：S7-02 独占 E2E 文件路径为 `frontend/e2e/m7-assessments*.spec.ts`，默认的 `pnpm exec playwright test` 不会自动发现 `frontend/e2e/` 下的 `.spec.ts` 文件。
   - 提案：请协调者在集成时调整 `frontend/playwright.config.mjs`（如增加 `e2e` project 或放宽 `testDir`/`testMatch` 以同时覆盖 `tests/**/*.spec.mjs` 与 `e2e/**/*.spec.ts`）。

2. **【环境阻塞】Windows 工作树下 `esbuild.exe` 文件访问被拒（`Access is denied`）**：
   - 现象：`pnpm exec tsc -b` 通过（0 错误），Vite 完成全部 2774 个模块转换后，在 `[vite:esbuild-transpile]` 阶段报错 `remove <TEMP>/esbuild-<hash>: Access is denied`；更换 `TEMP/TMP`（`../.standard-local/build-temp`、独立 scratch 目录）、`GOMAXPROCS=1`、`--minify false` 均复现同一 `esbuild.exe` 权限错误；Vite dev server 预构建同样在 `esbuild.exe` 写入 `node_modules/.vite/deps_temp_*/` 时报 `Access is denied`。
   - 影响：`pnpm build` 与依赖 `pnpm build` / `vite` 的 `pnpm exec playwright test`（含 `frontend/e2e/m7-assessments.spec.ts`）在本会话沙箱环境下均被 `esbuild.exe` 权限阻断，**未跳过、未隐瞒、不伪造构建或截图通过**。请协调者在具备正常 `esbuild` 写入/删除权限的宿主机或主仓集成环境复跑 `pnpm build` 与 Playwright 1920×1080 实测。

3. **【契约提案】`AssessmentGenerateRequest` 绑定冻结试卷版本**：
   - 现状：`frontend/src/types/api.ts` 中 `AssessmentGenerateRequest` 尚无 `paper_version_id?: number`（README 已注明需协调者另行硬化）。
   - 提案：协调者硬化 `paper_version_id` 后，前端出卷弹窗可直接将已冻结试卷版本传入派发审批流程；当前 UI 仅展示已冻结 `paper_version_id` 并提示待后端硬化绑定。

4. **【契约提案】冻结试卷列表端点 `GET /api/v1/papers`**：
   - 现状：README 仅列出 `POST /api/v1/papers` 与 `GET /api/v1/papers/{id}`，未列出分页列表端点 `GET /api/v1/papers`。
   - 提案：建议补充 `GET /api/v1/papers` 分页列表，便于 HR 刷新页面后回看全部已冻结试卷版本；当前前端支持按 ID 回读 `GET /api/v1/papers/{id}` 并维护当次会话已冻结列表。

5. **【契约提案】`AssessmentOut` / `ExamQuestionItem` / `ScoreReportOut` 展示扩展字段**：
   - 现状：
     - `AssessmentOut`（`types/api.ts`）尚无 `paper_version_id`、`row_version`、`deadline_at`、`report_version` 可选字段；
     - `ExamQuestionItem`（`types/api.ts`）尚无冻结 `rubric`（原量规）与 `question_version_id` 可选字段；
     - `ScoreReportOut`（`types/assessmentM7.ts`）尚无 `question_idx`、`evidence_quote`、`reviewer_name` 字段。
   - 提案：当前前端严格遵循已生成的 `types/assessmentM7.ts` 与 `types/api.ts` 线协议，未修改任何共享类型文件；通过 `GET /assessments/{id}/session` 读取 `paper_version_id / row_version / deadline_at / server_now`，并在原量规视图中兼容快照扩展字段与题库匹配。

## 3. S7-02 交付清单与验证结果

### 已交付独占文件
- `frontend/src/services/assessments.ts`（M7 测评接入层：题库读写 `If-Match`/`Idempotency-Key`、冻结试卷读写、服务端续答 `GET /session` 与 `PUT /answers` `expected_version`、评分复核 `GET/POST /reviews`、统一业务错误与断流/撤权分类）
- `frontend/src/pages/assessments/m7Logic.ts`（服务端倒计时防偏移计算、刷新续答服务端权威合并、未交卷员工参考答案强制剥离、题库质量巡检、冻结试卷去重校验、复核前后对照与历史汇总、陈旧/撤权响应丢弃守卫）
- `frontend/src/pages/assessments/QuestionBankPanel.tsx`（题库质量巡检、新增/修订版本弹窗与 409 冲突刷新）
- `frontend/src/pages/assessments/PaperFreezePanel.tsx`（去重组卷冻结与按编号回读不可变快照）
- `frontend/src/pages/assessments/ScoreReviewSection.tsx`（复核前后总分对比、历次报告历史、原量规与题目快照、获授权复核提交表单）
- `frontend/src/pages/assessments/AssessmentCard.tsx`（保留 21st.dev 测评进度卡，仅增可选卷版标识）
- `frontend/src/pages/assessments/AssessmentsPage.tsx`（HR 三页签切换、员工端仅可见本人任务、刷新自动续答、服务端倒计时、CAS 保存与冲突/断流/撤权恢复、报告抽屉集成复核与原量规）
- `frontend/tests/m7-assessments.test.mjs`（7 项纯逻辑单测）
- `frontend/e2e/m7-assessments.spec.ts`（HR 端与员工端 1920×1080 受控响应 E2E 用例，已通过 `pnpm lint`）

### 命令验证结果（2026-12-16，`frontend/`）
- `pnpm install --frozen-lockfile`：**通过**（238 packages，未修改 lockfile）
- `pnpm lint`：**通过**（0 errors, 0 warnings；覆盖 `src/` 与 `e2e/m7-assessments.spec.ts`，无硬编码色值/间距违规）
- `pnpm tsc --noEmit`：**通过**（0 errors）
- `pnpm exec tsc -b`：**通过**（0 errors）
- `pnpm test`：**通过**（39/39 通过，含既有 32 项及新增 `m7-assessments.test.mjs` 7 项）
- `pnpm build`：**失败（环境阻塞）**——`tsc -b` 通过，`vite build` 转换 2774 模块后因 Windows 沙箱下 `esbuild.exe` 删除临时文件报 `Access is denied`
- `pnpm exec playwright test`：**受阻未通过**——既受 `pnpm build` / `vite` 的 `esbuild.exe` `Access is denied` 阻塞，又受只读 `playwright.config.mjs` 未纳入 `e2e/*.spec.ts` 限制；尚未获得 1920×1080 实测截图，须待协调者在正常宿主机环境复跑

## 4. 状态
- S7-02 独占代码与测试已实现并准备提交；**等待协调者复核 `esbuild` 宿主机复跑、合并 S7-01/S7-02 联合验收及明确放行 S7-04**，不视作 M7 完成。


---

## 5. S7-04 交付进度与验证记录（2026-12-16，已放行）

- **同步基线**：`074ea8f`（主仓 S7-01/02 首组轻量联合验收后放行 S7-04；保留原 S7-02 分支 `codex/m7-frontend-s702-delivered`）
- **独占交付文件**：
  - `frontend/src/services/training.ts`（S7-04 接入层：`GET /positions/{job_id}/succession-drafts/{draft_id}` 继任草稿重验、`POST /training/plans/generate` 携带可选 `succession_candidate_id` / `baseline_assessment_id` + `Idempotency-Key`、`GET /training/plans/{id}/steps`、`POST /training/plans/{id}/steps/{step_id}/complete` 携带 `expected_version` / `learning_record_id` + `Idempotency-Key`、`POST /training/plans/{id}/retests` + `Idempotency-Key`、`GET /training/plans/{id}/effects`、统一业务错误与断流/撤权分类）
  - `frontend/src/pages/training/m7Logic.ts`（继任桥接参数解析、员工仅本人档案锁定、仅已生效计划允许学习/阶段完成守卫、同卷同量规可比性校验与不可比 `delta=null` 强制兜底、身份/对象/授权代次/撤权响应有效性守卫）
  - `frontend/src/pages/training/TrainingStepsSection.tsx`（阶段任务、服务端 `due_at`/`reminder`、冻结课版 `course_version_id`、阶段完成 `expected_version` + `learning_record_id` 及 409 保留输入后重载、复测草稿发起与独立审批引导）
  - `frontend/src/pages/training/TrainingEffectsSection.tsx`（逐维基线/复测测评编号、报告版本、冻结卷版、分值与差值对照；不同卷/缺源明确标示不可比且差值为空，不从均分推断个人提升，明示正式职级未自动变化）
  - `frontend/src/pages/training/TrainingPage.tsx`（保留现有短板诊断深曜石锚点、打卡计划、随堂测验、成长台账 ECharts 曲线与雷达、课程库抽屉与青脉小呱；集成继任桥接重验条、待审批草稿只读区、阶段任务与效果对照、切号/撤权清空敏感状态）
  - `frontend/tests/m7-training.test.mjs`（5 项 S7-04 纯逻辑单测）
  - `frontend/e2e/m7-training.spec.ts`（HR 继任桥接→有来源草稿→复测草稿→可比/不可比效果对照，及员工仅本人隔离→阶段完成 409 冲突重载恢复，1920×1080 / DPR 1 / scale 1 受控响应 E2E 用例）

### 命令验证结果（2026-12-16，`frontend/`）
- `pnpm lint`：**通过**（0 errors, 0 warnings；覆盖 `src/` 与 `e2e/m7-training.spec.ts`）
- `pnpm tsc --noEmit`：**通过**（0 errors）
- `pnpm exec tsc -b`：**通过**（0 errors；首轮发现 `SuccessionDraftOut.candidate.candidate.talent_name` 嵌套字段后已修正）
- `pnpm test`：**通过**（**44/44 通过**，含既有 39 项与新增 `m7-training.test.mjs` 5 项）
- `pnpm build`（`TEMP/TMP` 指向本树 `.standard-local/build-temp`）：**失败（同 S7-02 环境阻塞）**——`tsc -b` 通过、`vite build` 转换全部 2778 模块后，在 `[vite:esbuild-transpile]` 阶段因本会话 Windows 沙箱下 `esbuild.exe` 删除临时文件报 `Access is denied`（未改动压缩或依赖规避）
- `pnpm exec playwright test`：**受阻未执行**——`playwright.config.mjs` 的 `webServer` 依赖 `pnpm build`，受上述 `esbuild.exe` 沙箱权限阻断；本轮未产出 S7-04 实测 1920×1080 截图，须待协调者在正常宿主机/主仓环境复跑 `pnpm build` 与 `pnpm exec playwright test`

### 契约提案与边界说明
- 本轮 S7-04 严格对齐 `schemas/training_m7.py` 与 `types/trainingM7.ts`，**无阻断性共享契约缺口**，未修改任何只读共享文件。
- 后端 S7-03 端点尚未联调，所有前端单测与 `m7-training.spec.ts` 均为受控 Mock，**不冒充真实 API 联合验收**；未私启 Standard 服务，未执行付费/外发或 push。
- **状态**：S7-04 独占代码与测试已就绪并提交，等待协调者在宿主机复跑 `pnpm build` / Playwright 及 S7-03/S7-04 联合验收；不将 S7-04 或首组当作全部 M7 完成，不自动进入 M8。
