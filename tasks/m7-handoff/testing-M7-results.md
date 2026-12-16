# M7 测试执行与证据报告（Antigravity 接手首轮 · S7-04 前端受控回归 + 既有 S7-01/02 真 API 浏览器复验）

- **执行时间**：2026-12-16
- **目标主仓**：`C:/Users/Windows/Desktop/TalentChain_AI_2026`
- **分支 / 提交 SHA**：`codex/standard` @ `96b92a2ed64438a1fb477d27c2bea90984fa15e0`（执行前 `git status --short` 确认工作区完全干净）
- **当前执行边界**：因后端 S7-03 尚未交付实现提交，本轮按交接单仅执行**前端受控回归、静态/契约检查与既有 S7-01/02 真 API 隔离 SQLite/Edge 浏览器复验**；真实 S7-03 / E04 / E06 后端及联合验收待 Codex 交付 S7-03 后再执行。**本报告不代表 M7 验收通过，不进入 M8。**
- **实际产生外部付费费用**：`0`（全程仅合成材料，零外部付费模型调用、零外发、未启停 Standard Core 服务）

---

## 1. 环境与命令逐条结果

> 每条命令均显式指定工作目录并单独核验退出码；前端构建与 Playwright 均按要求设置 `TEMP` / `TMP` 为本仓已存在的 `.standard-local/build-temp`，未关闭压缩或改动依赖。

| 序号 | 工作目录 | 命令原文 | 退出码 | 结果摘要 | 证据/日志绝对路径 |
| :--- | :--- | :--- | :---: | :--- | :--- |
| 1 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `pnpm lint` | `0` | **通过**（0 errors, 0 warnings；覆盖 `src/` 及 `e2e/*.spec.ts`，通过 `no-hardcoded-colors`/`no-hardcoded-spacing`） | 控制台输出 |
| 2 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `pnpm tsc --noEmit` | `0` | **通过**（0 errors） | 控制台输出 |
| 3 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `pnpm test` | `0` | **通过**（**44 passed / 0 failed / 0 skipped**，含 `m7-assessments.test.mjs` 7 项与 `m7-training.test.mjs` 5 项） | 控制台输出 |
| 4 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path; $env:TMP=$env:TEMP; pnpm build` | `0` | **通过**（`tsc -b && vite build`，2778 modules，10.52s；保留既有大 chunk warning） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-antigravity-build.log` |
| 5 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path; $env:TMP=$env:TEMP; pnpm exec playwright test` | `1` | **43 passed / 1 failed / 0 skipped**（2.8m）；4 项新增 M7 用例（`m7-assessments.spec.ts` ×2、`m7-training.spec.ts` ×2）全部首次通过；1 项既有 `tests/e2e/S6-06/matching.spec.mjs:241` 触发 30s 超时（原始失败完整保留） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-antigravity-playwright.log` |
| 6 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/frontend` | `$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path; $env:TMP=$env:TEMP; pnpm exec playwright test tests/e2e/S6-06/matching.spec.mjs` | `0` | **定向复测 1 passed / 0 failed**（5.9s），确认上述 30s 超时为长串行回归偶发超时，非代码回归（不改写第 5 项原始 43/44 结果） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-antigravity-s606-retest.log` |
| 7 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend` | `$env:TC_STANDARD='m0'; $env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'; $env:PYTHONUTF8='1'; & "$HOME/.local/bin/uv.exe" run python ../scripts/assessment_contracts.py --check` | `0` | **通过**（S7-01/02 Python↔TS 契约零漂移） | 控制台输出 |
| 8 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend` | `$env:TC_STANDARD='m0'; $env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'; $env:PYTHONUTF8='1'; & "$HOME/.local/bin/uv.exe" run python ../scripts/training_contracts.py --check` | `0` | **通过**（S7-03/04 Python↔TS 契约零漂移） | 控制台输出 |
| 9 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend` | `$env:TC_STANDARD='m0'; $env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'; $env:PYTHONUTF8='1'; & "$HOME/.local/bin/uv.exe" run ruff check .` | `0` | **通过**（All checks passed） | 控制台输出 |
| 10 | `C:/Users/Windows/Desktop/TalentChain_AI_2026/backend` | `$env:TC_STANDARD='m0'; $env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'; $env:PYTHONUTF8='1'; $env:TC_ASSESSMENT_BROWSER='1'; & "$HOME/.local/bin/uv.exe" run pytest tests/test_assessment_browser_integration.py -q --junitxml=../.standard-local/m7-antigravity-browser.xml` | `0` | **通过**（**1 passed, 1 warning**, 15.88s；真实 FastAPI + 隔离 SQLite + Edge 基于最新 `frontend/dist` 验证续答恢复与交卷） | `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/m7-antigravity-browser.xml` |

---

## 2. UI 视口、截图与视觉核验（1920×1080 / 100% 缩放）

- **实测视口断言**：所有 M7 用例均执行严格断言 `[screen.width, screen.height, innerWidth, innerHeight, devicePixelRatio, visualViewport.scale, scrollWidth] === [1920, 1080, 1920, 1080, 1, 1, 1920]`，全部通过，零横向溢出。
- **已目视核验的 S7-04 关键截图（绝对路径）**：
  - HR 端（继任桥接重验 → 培养草稿审批单 7701 → 阶段任务与复测草稿审批单 7702 → 同卷可比 `+14` 与跨卷不可比 `—` 逐维效果表）：
    `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/browser/e2e-m7-training-S7-04-HR-端：继任桥接重验、有来源草稿审批、复测发起与可比-不可比效果对照/m7-training-hr-flow.png`
  - 员工端（URL 传入他人 `talent_id=999` 被强制隔离至本人 `101`、隐藏 HR 按钮、阶段完成 409 冲突重载后更新至 `版本 v4`、效果对照与成长台账）：
    `C:/Users/Windows/Desktop/TalentChain_AI_2026/.standard-local/browser/e2e-m7-training-S7-04-员工端：仅本人隔离、阶段完成-409-冲突保留输入后重载恢复/m7-training-emp-steps.png`
- **视觉检查结论**：保留原有浅岩蓝侧栏、深曜石岗位短板诊断锚点卡、青脉小呱、Things 3 质感打卡进度条与成长台账；层次、对比度、间距与 Tokens 风格一致，无元素遮挡或文字截断。
- **运行观察记录**：`m7-assessments.spec.ts` 员工用例结束退出时，预览服务器日志出现 1 条 `/api/v1/assessments/201/tab-switch` 代理至 `127.0.0.1:8000` 的 `ECONNREFUSED`（与首组记录一致，属受控浏览器离开考场时的失焦请求，不影响断言且不计作真实 API 通过）。

---

## 3. 关键业务断言核验摘要

- **S7-02（受控 E2E + 单测）**：21st.dev 测评进度卡保留；题库重复题干与维度缺口巡检；冻结试卷版本与内容指纹回读；未交卷员工强制剥离参考答案；服务端倒计时与刷新续答；交卷 503 断流停留考场不伪完成；评分复核前后对比、历史保留与原量规展示。
- **S7-04（受控 E2E + 单测）**：
  - 继任桥接 `/training?succession_candidate_id=901&talent_id=101&job_id=11` 通过 `GET /positions/11/succession-drafts/901` 重验来源，不将 URL 当授权或直接生效；
  - 生成培养计划携带 `succession_candidate_id`、`baseline_assessment_id` 与 `Idempotency-Key`，返回 `draft` 与 `approval_id`，需独立审批；
  - 员工仅可见本人计划/成长/效果，URL 传入他人 `talent_id=999` 不发起越权请求；
  - 阶段完成携带 `expected_version`、`learning_record_id` 与 `Idempotency-Key`，409 冲突保留输入并提供重载恢复；打卡与测验明确不增加能力分；
  - 复测申请仅生成 `draft` 测评草稿与 `approval_id`；
  - 效果对照逐维列出基线/复测测评、报告版本、冻结卷版与分数，同卷可比计算 `+14`，跨卷不可比强制 `delta=null`（`—`），明示正式职级未自动变化。
- **既有 S7-01/02 真 API 浏览器复验（`test_assessment_browser_integration.py`）**：基于合入 S7-04 后的最新 `frontend/dist`，真实 FastAPI + 隔离 SQLite + Edge 复验通过（1 passed）。

---

## 4. Mock 与真实边界、失败/跳过/未测项与契约状态

- **Mock 与真实传输边界**：
  - `pnpm test`（44 项）与 `pnpm exec playwright test`（44 项，含 S7-02/S7-04）均为**受控 Mock 响应**，仅证明前端交互、状态守卫与线协议对接，**不可充当真实后端联合验收**。
  - `test_assessment_browser_integration.py` 为真实 FastAPI + 隔离 SQLite + Edge（非完整 Standard Core/MySQL/PG/Milvus 实服务，亦仅覆盖 S7-01/02 测评续答交卷段）。
- **失败 / 跳过 / 未测项（完整保留）**：
  - **原始失败**：主仓全量 Playwright 首轮 `tests/e2e/S6-06/matching.spec.mjs:241` 30s 超时（43 passed / 1 failed）；定向复测 1 passed（5.9s），未将两轮拼合为单轮 44/44 全绿。
  - **未测项（待条件就绪后执行）**：
    1. 后端 S7-03 实现、专项 `tests/standard/S7-03` 及 E06→E04 完整真 API 审批/学习/复测/画像链路（因 S7-03 后端尚未提交）；
    2. 后端全量 `uv run pytest`（需协调者预检并启动 Standard Core）；
    3. 真实 MySQL/PG 并发竞争专项（`TC_ASSESSMENT_LIVE=1`）；
    4. 真实外部供应商模型质量、660 冻结集评测、生产性能与生产门禁。
- **契约提案 / 源码缺陷**：本轮未发现新的前端源码缺陷或共享契约缺口；未修改任何源码、共享类型、配置或锁文件。
