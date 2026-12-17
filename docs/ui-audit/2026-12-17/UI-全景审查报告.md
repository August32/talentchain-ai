# TalentChain AI 2026 — 全账号界面实拍与 Codex 审查文档

> 本文档由真实 Microsoft Edge 浏览器（`1920×1080`，`100%` 缩放，连本机 `Graph + real` 真实前后端及 Neo4j / MySQL / PostgreSQL / Milvus / Redis 运行态）自动遍历全部 5 个本地测试账号的所有有权限页面与子标签页生成，供 **Codex** 从功能异常、权限合理性、数据口径、信息架构与视觉交互体验四个维度进行全面审查并提出优化建议。

---

## 1. 采集环境与设计基线

| 项目 | 实拍配置 |
| :--- | :--- |
| 采集时间 | `2026-12-17T15:50:26.603Z` |
| 目标分支 / 模式 | `codex/standard` · Standard `Graph + real`（合成专用空间 + 真实百炼模型 + Neo4j 图库） |
| 浏览器与视口 | Microsoft Edge（Playwright Chromium Engine），`1920x1080 @ 100%`，`deviceScaleFactor = 1` |
| 截图总数 | **87 张**（覆盖登录页 + 全部 5 个账号的全部可见导航路由及子标签页） |
| 截图存放目录 | [`./screenshots/`](./screenshots/)（正文全部使用相对路径引用，亦附结构化元数据 [`audit-manifest.json`](./audit-manifest.json)） |
| 设计规范真理源 | [`DESIGN-HUB.md`](../../../DESIGN-HUB.md)、[`DESIGN.md`](../../../DESIGN.md)、[`frontend/src/styles/tokens.css`](../../../frontend/src/styles/tokens.css) |

---

## 2. 给 Codex 的审查指引（Review Checklist）

请结合下方每张实拍截图与运行态诊断表，重点按以下 4 个维度给出审查意见（请引用具体**账号 + 路由 + 截图文件名**）：

1. **功能异常与阻断缺陷（P0 / P1）**：是否存在红框报错、HTTP 4xx/5xx、空态误报成异常、权限按钮误露出（点了必报 403）、白屏、死链或骨架屏卡死。
2. **权限隔离与角色合理性（RBAC / 职责分离）**：核对下方 5 账号权限矩阵，检查是否存在越权信息泄露、不该显示的菜单/子标签、或合法业务账号缺少必要入口（例如 `hr_demo` 与 `synthetic.demo.hr_reviewer` 的权限差异、`exec_demo` 看到 `/admin` 是否合理、`emp_zhangwei` 看到 `/operations` 任务中心是否合理等）。
3. **业务数据口径与状态一致性**：跨页面数字是否自洽（如工作台岗位缺口 vs 人岗匹配预警 vs 继任编制；审批角标数字 vs 审批中心列表数；图谱实体与关系是否与档案一致）。
4. **界面设计、排版美学与交互优化建议（UI / UX）**：对照 `DESIGN-HUB.md`（深曜石锚点 × 瓷白浮岛 × 精密光学钴蓝），指出信息密度过高/过空、表格溢出/截断、文字对比度、卡片层级混乱、图谱可读性、重复操作路径（如页面间多余跳转或重复加载）等可优化项，并给出优先级排序。

---

## 3. 五账号实测权限矩阵（实拍侧边栏可见路由）

| 路由 / 模块 | `hr_demo`<br>人力资源专员·王敏<br>(hr / all) | `exec_demo`<br>分管领导·李总<br>(executive / all) | `emp_zhangwei`<br>研发骨干·张伟<br>(employee / self) | `admin_demo`<br>系统管理员·陈工<br>(admin / all) | `synthetic.demo.hr_reviewer`<br>合成演示·独立HR复核<br>(hr / all) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **我的工作台** `/dashboard` | ✅ | ✅ | ✅ | ✅ | ✅ |
| **人才档案与画像** `/talents` | ✅ | — | — | — | ✅ |
| **人岗匹配与预警** `/matching` | ✅ | ✅ | — | — | ✅ |
| **智能测评与研判** `/assessments` | ✅ | — | ✅ | — | ✅ |
| **个性化培养台账** `/training` | ✅ | — | ✅ | — | ✅ |
| **智能分析** `/analytics` | ✅ | ✅ | — | — | ✅ |
| **制度知识库问答** `/knowledge` | ✅ | ✅ | ✅ | ✅ | ✅ |
| **关系图谱探索** `/graph` | ✅ | ✅ | ✅ | ✅ | ✅ |
| **AI 待办审批中心** `/approvals` | ✅ | ✅ | — | — | ✅ |
| **AI 技能中心** `/skills` | ✅ | — | — | ✅ | ✅ |
| **任务中心** `/operations` | ✅ | ✅ | ✅ | ✅ | ✅ |
| **组织与安全审计** `/admin` | — | ✅ | — | ✅ | — |

### 各账号后端下发 Capabilities 摘要

- **`hr_demo`（人力资源专员·王敏，`hr` / `all`）**：
  - Visible Nav (11): `/dashboard`, `/talents`, `/matching`, `/assessments`, `/training`, `/analytics`, `/knowledge`, `/graph`, `/approvals`, `/skills`, `/operations`
  - Features (21): `access:v1`, `assistant:v1`, `nav:analytics`, `nav:approvals`, `nav:assessments`, `nav:dashboard`, `nav:graph`, `nav:knowledge`, `nav:matching`, `nav:operations`, `nav:skills`, `nav:talents`, `nav:training`, `policy:bounded`, `reviews:v1`, `versions:archive`, `versions:course`, `versions:policy`, `versions:position`, `versions:v1`, `versions:weights`
  - Actions (1): `skills:manage`
- **`exec_demo`（分管领导·李总，`executive` / `all`）**：
  - Visible Nav (8): `/dashboard`, `/matching`, `/analytics`, `/knowledge`, `/graph`, `/approvals`, `/operations`, `/admin`
  - Features (17): `access:grants`, `access:v1`, `assistant:v1`, `nav:admin`, `nav:analytics`, `nav:approvals`, `nav:dashboard`, `nav:graph`, `nav:knowledge`, `nav:matching`, `nav:operations`, `policy:bounded`, `reviews:v1`, `versions:policy`, `versions:position`, `versions:v1`, `versions:weights`
  - Actions (2): `access_grants:approve`, `access_grants:revoke`
- **`emp_zhangwei`（研发骨干·张伟，`employee` / `self`）**：
  - Visible Nav (6): `/dashboard`, `/assessments`, `/training`, `/knowledge`, `/graph`, `/operations`
  - Features (11): `access:v1`, `assistant:v1`, `nav:assessments`, `nav:dashboard`, `nav:graph`, `nav:knowledge`, `nav:operations`, `nav:training`, `policy:bounded`, `versions:policy`, `versions:v1`
  - Actions (0): 无
- **`admin_demo`（系统管理员·陈工，`admin` / `all`）**：
  - Visible Nav (6): `/dashboard`, `/knowledge`, `/graph`, `/skills`, `/operations`, `/admin`
  - Features (23): `access:grants`, `access:mask_rules`, `access:roles`, `access:v1`, `admin:operations`, `assistant:v1`, `audit:v1`, `backups`, `graph:sync`, `models:v1`, `nav:admin`, `nav:dashboard`, `nav:graph`, `nav:knowledge`, `nav:operations`, `nav:skills`, `policy:bounded`, `quality`, `reviews:templates`, `simulations`, `tasks`, `versions:policy`, `versions:v1`
  - Actions (12): `access_grants:apply`, `access_grants:revoke`, `backups:manage`, `graph:rebuild`, `health:probe`, `mask_rules:manage`, `models:manage`, `policy:manage`, `quality:scan`, `roles:manage`, `simulations:manage`, `skills:manage`
- **`synthetic.demo.hr_reviewer`（合成演示·独立HR复核，`hr` / `all`）**：
  - Visible Nav (11): `/dashboard`, `/talents`, `/matching`, `/assessments`, `/training`, `/analytics`, `/knowledge`, `/graph`, `/approvals`, `/skills`, `/operations`
  - Features (21): `access:v1`, `assistant:v1`, `nav:analytics`, `nav:approvals`, `nav:assessments`, `nav:dashboard`, `nav:graph`, `nav:knowledge`, `nav:matching`, `nav:operations`, `nav:skills`, `nav:talents`, `nav:training`, `policy:bounded`, `reviews:v1`, `versions:archive`, `versions:course`, `versions:policy`, `versions:position`, `versions:v1`, `versions:weights`
  - Actions (0): 无

---

## 4. 自动采集到的运行态异常与告警汇总（共 9 处）

> 下表如实记录实拍期间捕获到的全部 HTTP `>= 400` 响应、页面 `[role="alert"]` 提示或异常文案（含预期内的历史旧版计划 409 提示等），供 Codex 区分「真实 Bug」与「预期降级态」。

| 账号 | 路由 | 视图 | 截图 | 失败接口 (HTTP >= 400) | 页面 Alert / 异常标记 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| hr_demo (人力资源专员·王敏) | `/training` | 个性化培养台账 / 默认视图 | [01_hr_demo_05_training.png](./screenshots/01_hr_demo_05_training.png) | `404 GET /api/v1/training/diagnosis/1` 请求的数据不存在或已被删除<br>`404 GET /api/v1/talents/1/growth-timeline` 请求的数据不存在或已被删除<br>`404 GET /api/v1/training/diagnosis/1` 请求的数据不存在或已被删除<br>`404 GET /api/v1/talents/1/growth-timeline` 请求的数据不存在或已被删除<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批 | 无 |
| hr_demo (人力资源专员·王敏) | `/analytics` | 智能分析 / 默认视图 | [01_hr_demo_06_analytics.png](./screenshots/01_hr_demo_06_analytics.png) | `409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批 | 无 |
| hr_demo (人力资源专员·王敏) | `/skills` | AI 技能中心 / 子标签：模型路由与复核未启用 | [01_hr_demo_10_skills_tab2_模型路由与复核未启用.png](./screenshots/01_hr_demo_10_skills_tab2_模型路由与复核未启用.png) | `403 GET /api/v1/admin/model-runtime` 当前账号角色无权执行此操作<br>`403 GET /api/v1/admin/model-runtime` 当前账号角色无权执行此操作 | 当前账号角色无权执行此操作 |
| emp_zhangwei (研发骨干·张伟) | `/training` | 个性化培养台账 / 默认视图 | [03_emp_zhangwei_03_training.png](./screenshots/03_emp_zhangwei_03_training.png) | `409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批 | 无 |
| admin_demo (系统管理员·陈工) | `/dashboard` | 我的工作台 / 默认视图 | [04_admin_demo_01_dashboard.png](./screenshots/04_admin_demo_01_dashboard.png) | 无 | 数据加载或 AI 服务响应异常当前账号角色无权执行此操作重新尝试 |
| admin_demo (系统管理员·陈工) | `/admin` | 组织与安全审计 / 子标签：数据质量中心 | [04_admin_demo_06_admin_tab7_数据质量中心.png](./screenshots/04_admin_demo_06_admin_tab7_数据质量中心.png) | `500 GET /api/v1/quality/issues?space=sim-anomaly-01&page=1&page_size=10` 系统内部服务异常，请稍后重试 | 数据质量异常列表加载失败系统内部服务异常，请稍后重试重新尝试 |
| synthetic.demo.hr_reviewer (合成演示·独立HR复核) | `/training` | 个性化培养台账 / 默认视图 | [05_synthetic_demo_hr_reviewer_05_training.png](./screenshots/05_synthetic_demo_hr_reviewer_05_training.png) | `404 GET /api/v1/training/diagnosis/1` 请求的数据不存在或已被删除<br>`404 GET /api/v1/talents/1/growth-timeline` 请求的数据不存在或已被删除<br>`404 GET /api/v1/training/diagnosis/1` 请求的数据不存在或已被删除<br>`404 GET /api/v1/talents/1/growth-timeline` 请求的数据不存在或已被删除<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批 | 无 |
| synthetic.demo.hr_reviewer (合成演示·独立HR复核) | `/analytics` | 智能分析 / 默认视图 | [05_synthetic_demo_hr_reviewer_06_analytics.png](./screenshots/05_synthetic_demo_hr_reviewer_06_analytics.png) | `409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/steps` 旧培养计划未冻结有效报告和课程，请重新生成并审批<br>`409 GET /api/v1/training/plans/1/effects` 旧培养计划未冻结有效报告和课程，请重新生成并审批 | 无 |
| synthetic.demo.hr_reviewer (合成演示·独立HR复核) | `/skills` | AI 技能中心 / 子标签：模型路由与复核未启用 | [05_synthetic_demo_hr_reviewer_10_skills_tab2_模型路由与复核未启用.png](./screenshots/05_synthetic_demo_hr_reviewer_10_skills_tab2_模型路由与复核未启用.png) | `403 GET /api/v1/admin/model-runtime` 当前账号角色无权执行此操作<br>`403 GET /api/v1/admin/model-runtime` 当前账号角色无权执行此操作 | 当前账号角色无权执行此操作 |

---

## 5. 公共登录界面（未登录态）

### 登录页（默认态）
- 路由：`/login` · 截图：`00_login_default.png`

![登录页（默认态）](./screenshots/00_login_default.png)

### 登录页（展开 5 账号快捷切换面板）
- 路由：`/login` · 截图：`00_login_accounts_panel.png`

![登录页（展开 5 账号快捷切换面板）](./screenshots/00_login_accounts_panel.png)

---

## 6. 账号：`hr_demo`（人力资源专员·王敏 · `hr` / `all`）

- 可见导航（11 项）：我的工作台 (`/dashboard`) · 人才档案与画像 (`/talents`) · 人岗匹配与预警 (`/matching`) · 智能测评与研判 (`/assessments`) · 个性化培养台账 (`/training`) · 智能分析 (`/analytics`) · 制度知识库问答 (`/knowledge`) · 关系图谱探索 (`/graph`) · AI 待办审批中心3 (`/approvals`) · AI 技能中心 (`/skills`) · 任务中心 (`/operations`)
- 本账号共采集页面/子视图：**21 个**（共 **24 张**截图）

### 我的工作台 — 默认视图 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 我的工作台 默认视图](./screenshots/01_hr_demo_01_dashboard.png)

### 我的工作台 — 子标签：人才驾驶舱 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 我的工作台 子标签：人才驾驶舱](./screenshots/01_hr_demo_01_dashboard_tab2_人才驾驶舱.png)

### 人才档案与画像 — 默认视图 (`/talents`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1655px`

![hr_demo 人才档案与画像 默认视图](./screenshots/01_hr_demo_02_talents.png)

![hr_demo 人才档案与画像 默认视图（向下滚动下半屏）](./screenshots/01_hr_demo_02_talents_lower.png)

### 人才档案与画像 — 人才档案详情抽屉 (`/talents`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1667px`

![hr_demo 人才档案与画像 人才档案详情抽屉](./screenshots/01_hr_demo_02_talents_detail_drawer.png)

### 人岗匹配与预警 — 默认视图 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1904px`

![hr_demo 人岗匹配与预警 默认视图](./screenshots/01_hr_demo_03_matching.png)

![hr_demo 人岗匹配与预警 默认视图（向下滚动下半屏）](./screenshots/01_hr_demo_03_matching_lower.png)

### 人岗匹配与预警 — 子标签：权重试算对照 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 人岗匹配与预警 子标签：权重试算对照](./screenshots/01_hr_demo_03_matching_tab2_权重试算对照.png)

### 人岗匹配与预警 — 子标签：继任梯队与培养草稿 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2498px`

![hr_demo 人岗匹配与预警 子标签：继任梯队与培养草稿](./screenshots/01_hr_demo_03_matching_tab3_继任梯队与培养草稿.png)

### 智能测评与研判 — 默认视图 (`/assessments`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 智能测评与研判 默认视图](./screenshots/01_hr_demo_04_assessments.png)

### 个性化培养台账 — 默认视图 (`/training`)
- **运行态检测**：⚠️ API>=400(8) · 视口高度 `1080px` / 主区内容高 `2108px`
- **失败接口**：`404 GET /api/v1/training/diagnosis/1` (请求的数据不存在或已被删除)；`404 GET /api/v1/talents/1/growth-timeline` (请求的数据不存在或已被删除)；`404 GET /api/v1/training/diagnosis/1` (请求的数据不存在或已被删除)；`404 GET /api/v1/talents/1/growth-timeline` (请求的数据不存在或已被删除)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)

![hr_demo 个性化培养台账 默认视图](./screenshots/01_hr_demo_05_training.png)

![hr_demo 个性化培养台账 默认视图（向下滚动下半屏）](./screenshots/01_hr_demo_05_training_lower.png)

### 智能分析 — 默认视图 (`/analytics`)
- **运行态检测**：⚠️ API>=400(2) · 视口高度 `1080px` / 主区内容高 `1012px`
- **失败接口**：`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)

![hr_demo 智能分析 默认视图](./screenshots/01_hr_demo_06_analytics.png)

### 制度知识库问答 — 默认视图 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 制度知识库问答 默认视图](./screenshots/01_hr_demo_07_knowledge.png)

### 制度知识库问答 — 子标签：知识图谱探索 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 制度知识库问答 子标签：知识图谱探索](./screenshots/01_hr_demo_07_knowledge_tab2_知识图谱探索.png)

### 关系图谱探索 — 默认视图 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2269px`

![hr_demo 关系图谱探索 默认视图](./screenshots/01_hr_demo_08_graph.png)

### 关系图谱探索 — 布局模式：分层放射 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2269px`

![hr_demo 关系图谱探索 布局模式：分层放射](./screenshots/01_hr_demo_08_graph_radial.png)

### AI 待办审批中心3 — 默认视图 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo AI 待办审批中心3 默认视图](./screenshots/01_hr_demo_09_approvals.png)

### AI 待办审批中心3 — 子标签：收件箱 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo AI 待办审批中心3 子标签：收件箱](./screenshots/01_hr_demo_09_approvals_tab2_收件箱.png)

### AI 待办审批中心3 — 子标签：单步兼容待办 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo AI 待办审批中心3 子标签：单步兼容待办](./screenshots/01_hr_demo_09_approvals_tab3_单步兼容待办.png)

### AI 技能中心 — 默认视图 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1213px`

![hr_demo AI 技能中心 默认视图](./screenshots/01_hr_demo_10_skills.png)

### AI 技能中心 — 子标签：模型路由与复核未启用 (`/skills`)
- **运行态检测**：⚠️ API>=400(2) · ⚠️ Alert(1) · 视口高度 `1080px` / 主区内容高 `1012px`
- **失败接口**：`403 GET /api/v1/admin/model-runtime` (当前账号角色无权执行此操作)；`403 GET /api/v1/admin/model-runtime` (当前账号角色无权执行此操作)
- **页面告警文案**：当前账号角色无权执行此操作

![hr_demo AI 技能中心 子标签：模型路由与复核未启用](./screenshots/01_hr_demo_10_skills_tab2_模型路由与复核未启用.png)

### AI 技能中心 — 子标签：流程版本与运行 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo AI 技能中心 子标签：流程版本与运行](./screenshots/01_hr_demo_10_skills_tab3_流程版本与运行.png)

### 任务中心 — 默认视图 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![hr_demo 任务中心 默认视图](./screenshots/01_hr_demo_11_operations.png)

---

## 7. 账号：`exec_demo`（分管领导·李总 · `executive` / `all`）

- 可见导航（8 项）：我的工作台 (`/dashboard`) · 人岗匹配与预警 (`/matching`) · 智能分析 (`/analytics`) · 制度知识库问答 (`/knowledge`) · 关系图谱探索 (`/graph`) · AI 待办审批中心3 (`/approvals`) · 任务中心 (`/operations`) · 组织与安全审计 (`/admin`)
- 本账号共采集页面/子视图：**14 个**（共 **14 张**截图）

### 我的工作台 — 默认视图 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 我的工作台 默认视图](./screenshots/02_exec_demo_01_dashboard.png)

### 我的工作台 — 子标签：人才驾驶舱 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 我的工作台 子标签：人才驾驶舱](./screenshots/02_exec_demo_01_dashboard_tab2_人才驾驶舱.png)

### 人岗匹配与预警 — 默认视图 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 人岗匹配与预警 默认视图](./screenshots/02_exec_demo_02_matching.png)

### 人岗匹配与预警 — 子标签：权重试算对照 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 人岗匹配与预警 子标签：权重试算对照](./screenshots/02_exec_demo_02_matching_tab2_权重试算对照.png)

### 人岗匹配与预警 — 子标签：继任梯队与培养草稿 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 人岗匹配与预警 子标签：继任梯队与培养草稿](./screenshots/02_exec_demo_02_matching_tab3_继任梯队与培养草稿.png)

### 智能分析 — 默认视图 (`/analytics`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 智能分析 默认视图](./screenshots/02_exec_demo_03_analytics.png)

### 制度知识库问答 — 默认视图 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 制度知识库问答 默认视图](./screenshots/02_exec_demo_04_knowledge.png)

### 制度知识库问答 — 子标签：知识图谱探索 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 制度知识库问答 子标签：知识图谱探索](./screenshots/02_exec_demo_04_knowledge_tab2_知识图谱探索.png)

### 关系图谱探索 — 默认视图 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1050px`

![exec_demo 关系图谱探索 默认视图](./screenshots/02_exec_demo_05_graph.png)

### AI 待办审批中心3 — 默认视图 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo AI 待办审批中心3 默认视图](./screenshots/02_exec_demo_06_approvals.png)

### AI 待办审批中心3 — 子标签：收件箱 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo AI 待办审批中心3 子标签：收件箱](./screenshots/02_exec_demo_06_approvals_tab2_收件箱.png)

### AI 待办审批中心3 — 子标签：单步兼容待办 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo AI 待办审批中心3 子标签：单步兼容待办](./screenshots/02_exec_demo_06_approvals_tab3_单步兼容待办.png)

### 任务中心 — 默认视图 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 任务中心 默认视图](./screenshots/02_exec_demo_07_operations.png)

### 组织与安全审计 — 默认视图 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![exec_demo 组织与安全审计 默认视图](./screenshots/02_exec_demo_08_admin.png)

---

## 8. 账号：`emp_zhangwei`（研发骨干·张伟 · `employee` / `self`）

- 可见导航（6 项）：我的工作台 (`/dashboard`) · 智能测评与研判 (`/assessments`) · 个性化培养台账 (`/training`) · 制度知识库问答 (`/knowledge`) · 关系图谱探索 (`/graph`) · 任务中心 (`/operations`)
- 本账号共采集页面/子视图：**7 个**（共 **8 张**截图）

### 我的工作台 — 默认视图 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 我的工作台 默认视图](./screenshots/03_emp_zhangwei_01_dashboard.png)

### 智能测评与研判 — 默认视图 (`/assessments`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 智能测评与研判 默认视图](./screenshots/03_emp_zhangwei_02_assessments.png)

### 个性化培养台账 — 默认视图 (`/training`)
- **运行态检测**：⚠️ API>=400(4) · 视口高度 `1080px` / 主区内容高 `1988px`
- **失败接口**：`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)

![emp_zhangwei 个性化培养台账 默认视图](./screenshots/03_emp_zhangwei_03_training.png)

![emp_zhangwei 个性化培养台账 默认视图（向下滚动下半屏）](./screenshots/03_emp_zhangwei_03_training_lower.png)

### 制度知识库问答 — 默认视图 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 制度知识库问答 默认视图](./screenshots/03_emp_zhangwei_04_knowledge.png)

### 制度知识库问答 — 子标签：知识图谱探索 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 制度知识库问答 子标签：知识图谱探索](./screenshots/03_emp_zhangwei_04_knowledge_tab2_知识图谱探索.png)

### 关系图谱探索 — 默认视图 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 关系图谱探索 默认视图](./screenshots/03_emp_zhangwei_05_graph.png)

### 任务中心 — 默认视图 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![emp_zhangwei 任务中心 默认视图](./screenshots/03_emp_zhangwei_06_operations.png)

---

## 9. 账号：`admin_demo`（系统管理员·陈工 · `admin` / `all`）

- 可见导航（6 项）：我的工作台 (`/dashboard`) · 制度知识库问答 (`/knowledge`) · 关系图谱探索 (`/graph`) · AI 技能中心 (`/skills`) · 任务中心 (`/operations`) · 组织与安全审计 (`/admin`)
- 本账号共采集页面/子视图：**17 个**（共 **17 张**截图）

### 我的工作台 — 默认视图 (`/dashboard`)
- **运行态检测**：⚠️ Alert(1) · 视口高度 `1080px` / 主区内容高 `1012px`
- **页面告警文案**：数据加载或 AI 服务响应异常当前账号角色无权执行此操作重新尝试

![admin_demo 我的工作台 默认视图](./screenshots/04_admin_demo_01_dashboard.png)

### 制度知识库问答 — 默认视图 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 制度知识库问答 默认视图](./screenshots/04_admin_demo_02_knowledge.png)

### 制度知识库问答 — 子标签：知识图谱探索 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 制度知识库问答 子标签：知识图谱探索](./screenshots/04_admin_demo_02_knowledge_tab2_知识图谱探索.png)

### 关系图谱探索 — 默认视图 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 关系图谱探索 默认视图](./screenshots/04_admin_demo_03_graph.png)

### AI 技能中心 — 默认视图 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1213px`

![admin_demo AI 技能中心 默认视图](./screenshots/04_admin_demo_04_skills.png)

### AI 技能中心 — 子标签：模型路由与复核已开放 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2859px`

![admin_demo AI 技能中心 子标签：模型路由与复核已开放](./screenshots/04_admin_demo_04_skills_tab2_模型路由与复核已开放.png)

### AI 技能中心 — 子标签：流程版本与运行 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo AI 技能中心 子标签：流程版本与运行](./screenshots/04_admin_demo_04_skills_tab3_流程版本与运行.png)

### 任务中心 — 默认视图 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 任务中心 默认视图](./screenshots/04_admin_demo_05_operations.png)

### 任务中心 — 子标签：审计与报告 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 任务中心 子标签：审计与报告](./screenshots/04_admin_demo_05_operations_tab2_审计与报告.png)

### 任务中心 — 子标签：运行任务 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 任务中心 子标签：运行任务](./screenshots/04_admin_demo_05_operations_tab3_运行任务.png)

### 组织与安全审计 — 默认视图 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1373px`

![admin_demo 组织与安全审计 默认视图](./screenshots/04_admin_demo_06_admin.png)

### 组织与安全审计 — 子标签：业务安全审计日志 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1097px`

![admin_demo 组织与安全审计 子标签：业务安全审计日志](./screenshots/04_admin_demo_06_admin_tab2_业务安全审计日志.png)

### 组织与安全审计 — 子标签：部门组织与角色账号 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 组织与安全审计 子标签：部门组织与角色账号](./screenshots/04_admin_demo_06_admin_tab3_部门组织与角色账号.png)

### 组织与安全审计 — 子标签：角色与字段脱敏 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2369px`

![admin_demo 组织与安全审计 子标签：角色与字段脱敏](./screenshots/04_admin_demo_06_admin_tab4_角色与字段脱敏.png)

### 组织与安全审计 — 子标签：限时访问授权 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 组织与安全审计 子标签：限时访问授权](./screenshots/04_admin_demo_06_admin_tab5_限时访问授权.png)

### 组织与安全审计 — 子标签：模拟数据管理 (`/admin`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![admin_demo 组织与安全审计 子标签：模拟数据管理](./screenshots/04_admin_demo_06_admin_tab6_模拟数据管理.png)

### 组织与安全审计 — 子标签：数据质量中心 (`/admin`)
- **运行态检测**：⚠️ API>=400(1) · ⚠️ Alert(1) · 视口高度 `1080px` / 主区内容高 `1012px`
- **失败接口**：`500 GET /api/v1/quality/issues?space=sim-anomaly-01&page=1&page_size=10` (系统内部服务异常，请稍后重试)
- **页面告警文案**：数据质量异常列表加载失败系统内部服务异常，请稍后重试重新尝试

![admin_demo 组织与安全审计 子标签：数据质量中心](./screenshots/04_admin_demo_06_admin_tab7_数据质量中心.png)

---

## 10. 账号：`synthetic.demo.hr_reviewer`（合成演示·独立HR复核 · `hr` / `all`）

- 可见导航（11 项）：我的工作台 (`/dashboard`) · 人才档案与画像 (`/talents`) · 人岗匹配与预警 (`/matching`) · 智能测评与研判 (`/assessments`) · 个性化培养台账 (`/training`) · 智能分析 (`/analytics`) · 制度知识库问答 (`/knowledge`) · 关系图谱探索 (`/graph`) · AI 待办审批中心3 (`/approvals`) · AI 技能中心 (`/skills`) · 任务中心 (`/operations`)
- 本账号共采集页面/子视图：**19 个**（共 **22 张**截图）

### 我的工作台 — 默认视图 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 我的工作台 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_01_dashboard.png)

### 我的工作台 — 子标签：人才驾驶舱 (`/dashboard`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 我的工作台 子标签：人才驾驶舱](./screenshots/05_synthetic_demo_hr_reviewer_01_dashboard_tab2_人才驾驶舱.png)

### 人才档案与画像 — 默认视图 (`/talents`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1655px`

![synthetic.demo.hr_reviewer 人才档案与画像 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_02_talents.png)

![synthetic.demo.hr_reviewer 人才档案与画像 默认视图（向下滚动下半屏）](./screenshots/05_synthetic_demo_hr_reviewer_02_talents_lower.png)

### 人岗匹配与预警 — 默认视图 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1904px`

![synthetic.demo.hr_reviewer 人岗匹配与预警 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_03_matching.png)

![synthetic.demo.hr_reviewer 人岗匹配与预警 默认视图（向下滚动下半屏）](./screenshots/05_synthetic_demo_hr_reviewer_03_matching_lower.png)

### 人岗匹配与预警 — 子标签：权重试算对照 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 人岗匹配与预警 子标签：权重试算对照](./screenshots/05_synthetic_demo_hr_reviewer_03_matching_tab2_权重试算对照.png)

### 人岗匹配与预警 — 子标签：继任梯队与培养草稿 (`/matching`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2498px`

![synthetic.demo.hr_reviewer 人岗匹配与预警 子标签：继任梯队与培养草稿](./screenshots/05_synthetic_demo_hr_reviewer_03_matching_tab3_继任梯队与培养草稿.png)

### 智能测评与研判 — 默认视图 (`/assessments`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 智能测评与研判 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_04_assessments.png)

### 个性化培养台账 — 默认视图 (`/training`)
- **运行态检测**：⚠️ API>=400(5) · 视口高度 `1080px` / 主区内容高 `2108px`
- **失败接口**：`404 GET /api/v1/training/diagnosis/1` (请求的数据不存在或已被删除)；`404 GET /api/v1/talents/1/growth-timeline` (请求的数据不存在或已被删除)；`404 GET /api/v1/training/diagnosis/1` (请求的数据不存在或已被删除)；`404 GET /api/v1/talents/1/growth-timeline` (请求的数据不存在或已被删除)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)

![synthetic.demo.hr_reviewer 个性化培养台账 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_05_training.png)

![synthetic.demo.hr_reviewer 个性化培养台账 默认视图（向下滚动下半屏）](./screenshots/05_synthetic_demo_hr_reviewer_05_training_lower.png)

### 智能分析 — 默认视图 (`/analytics`)
- **运行态检测**：⚠️ API>=400(5) · 视口高度 `1080px` / 主区内容高 `1012px`
- **失败接口**：`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/steps` (旧培养计划未冻结有效报告和课程，请重新生成并审批)；`409 GET /api/v1/training/plans/1/effects` (旧培养计划未冻结有效报告和课程，请重新生成并审批)

![synthetic.demo.hr_reviewer 智能分析 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_06_analytics.png)

### 制度知识库问答 — 默认视图 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 制度知识库问答 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_07_knowledge.png)

### 制度知识库问答 — 子标签：知识图谱探索 (`/knowledge`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 制度知识库问答 子标签：知识图谱探索](./screenshots/05_synthetic_demo_hr_reviewer_07_knowledge_tab2_知识图谱探索.png)

### 关系图谱探索 — 默认视图 (`/graph`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `2269px`

![synthetic.demo.hr_reviewer 关系图谱探索 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_08_graph.png)

### AI 待办审批中心3 — 默认视图 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer AI 待办审批中心3 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_09_approvals.png)

### AI 待办审批中心3 — 子标签：收件箱 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer AI 待办审批中心3 子标签：收件箱](./screenshots/05_synthetic_demo_hr_reviewer_09_approvals_tab2_收件箱.png)

### AI 待办审批中心3 — 子标签：单步兼容待办 (`/approvals`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer AI 待办审批中心3 子标签：单步兼容待办](./screenshots/05_synthetic_demo_hr_reviewer_09_approvals_tab3_单步兼容待办.png)

### AI 技能中心 — 默认视图 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1213px`

![synthetic.demo.hr_reviewer AI 技能中心 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_10_skills.png)

### AI 技能中心 — 子标签：模型路由与复核未启用 (`/skills`)
- **运行态检测**：⚠️ API>=400(2) · ⚠️ Alert(1) · 视口高度 `1080px` / 主区内容高 `1012px`
- **失败接口**：`403 GET /api/v1/admin/model-runtime` (当前账号角色无权执行此操作)；`403 GET /api/v1/admin/model-runtime` (当前账号角色无权执行此操作)
- **页面告警文案**：当前账号角色无权执行此操作

![synthetic.demo.hr_reviewer AI 技能中心 子标签：模型路由与复核未启用](./screenshots/05_synthetic_demo_hr_reviewer_10_skills_tab2_模型路由与复核未启用.png)

### AI 技能中心 — 子标签：流程版本与运行 (`/skills`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer AI 技能中心 子标签：流程版本与运行](./screenshots/05_synthetic_demo_hr_reviewer_10_skills_tab3_流程版本与运行.png)

### 任务中心 — 默认视图 (`/operations`)
- **运行态检测**：✅ 0报错 · 视口高度 `1080px` / 主区内容高 `1012px`

![synthetic.demo.hr_reviewer 任务中心 默认视图](./screenshots/05_synthetic_demo_hr_reviewer_11_operations.png)
