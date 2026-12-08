# DESIGN-HUB.md — 通用 AI UI 设计路由与工程闭环协议（Universal UI Harness）

> **定位**：一份**零工具耦合、跨任意项目、单文件自包含**的 UI 设计控制面（Control Plane）。  
> **适用工具**：Antigravity / Cursor / Claude Code / Codex / OpenCode / Windsurf 等任意 Coding Agent（`@DESIGN-HUB.md` 或直接粘贴即可运行）。  
> **核心理念**：**双层解耦**——本文件只负责在初始化/提取/验收阶段做「项目嗅探 → 自动按需安装并编排 Skills → 自动采集 UI 网站创意 → 生成/校验规范」；真正留给日常开发的，是项目根目录那份**干净、轻量、无冗余**的专属 `DESIGN.md`。

---

## 0. 快速触发口令（Quick Start）

把本文件放到全局知识库或任意项目参考区，用下面任意一句即可启动：

- **新项目初始化（Init）**：`@DESIGN-HUB.md 根据当前需求/PRD 初始化本项目的 UI 设计系统，自动匹配 Skills、采灵感并生成 DESIGN.md`
- **老项目接入（Reverse）**：`@DESIGN-HUB.md Reverse 模式：扫描现有前端代码，反向提取当前设计规范生成 DESIGN.md`
- **老项目推倒重来（Rebuild）**：`@DESIGN-HUB.md Rebuild 模式：后端接口与路由不变，推倒原有 UI 骨架，给我 3~4 个差异化重构方向，选定后重写 DESIGN.md 并重新生成全套符合 Skills 规范的前端 UI`
- **完工评审与视觉自检（Audit）**：`@DESIGN-HUB.md Audit 模式：对照项目 DESIGN.md 对当前页面执行 UI 评审、反 AI Slop 检查与视觉验收`

---

## 1. Agent 执行总协议（Execution Protocol）

当你（AI Agent）被赋予本文件时，**严禁把本文件原样复制到项目中冒充项目 `DESIGN.md`**。必须严格按以下协议执行：

### 1.1 模式自动判定（Auto-Routing Mode）

若用户未显式声明模式，按以下优先级自动判定：

| 判定条件 | 激活模式 | 核心动作 |
| :--- | :--- | :--- |
| 项目无前端 UI 代码，或用户仅需初始化/视觉换肤 | **Mode A: `Init`** | 嗅探需求与技术栈 → 自动装匹配 Skills → 自动采网站灵感 → 直接产出项目 `DESIGN.md` |
| 项目已有成熟前端代码且尚无 `DESIGN.md`，用户希望增量开发保持一致 | **Mode B: `Reverse`** | 扫描样式/主题/组件代码 → 反向提炼现有设计系统 → 产出贴合现状的 `DESIGN.md` |
| 项目已有 `DESIGN.md` 且已完成页面开发，用户要求评审/优化/去 AI 味 | **Mode C: `Audit`** | 切入验收阶段 Skills → 对照 `DESIGN.md` 做代码审计 + 浏览器视觉自检循环 → 修复偏差 |
| 项目已有后端与旧 UI，用户要求**推倒原有 UI 重来**（保留后端/业务，彻底重构布局与交互） | **Mode D: `Rebuild`** | 冻结后端 API/路由契约 → 装匹配 Skills → 提出 3~4 个差异化重构方向供用户选定 → 重写 `DESIGN.md` 并从零重构全部前端 UI |

### 1.2 自治执行与防卡死原则（Autonomy & Fallback Rules）

1. **按模式区分自治边界**：
   - 在 `Init` / `Reverse` 模式下**高自治推进**，不要反复追问细节——完成全链路并落盘 `./DESIGN.md` 后再向用户汇报供微调。
   - 在 `Rebuild` 模式下，**必须在「提出 3~4 个差异化重构方向」后暂停一次让用户拍板**（严禁跳过选方向直接换肤）；用户选定方向后再高自治完成 `DESIGN.md` 重写 + 全量前端重构 + 校验闭环。
2. **阶段互斥门控（Stage Gating）**：**绝对禁止**同时启用多个同阶段审美 Skill（例如同时运行 `taste-skill` 和 `interface-design`），必须按「决策 → 生成 → 验收」分阶段单点激活。
3. **最优优先防偷懒原则（Best-Fit Over Convenience）**：必须先依据项目原型与任务诉求确定**效果最优**的目标 Skill，再去检查本地是否已装；**严禁**因为最优 Skill 尚未安装、嫌麻烦或怕耗时，而偷懒降级凑合使用本地已装的次优 Skill。只有实际尝试安装且确因环境无 Shell / 无 `npx` / 网络受限失败时，才允许降级，并必须在交付摘要中如实写明原因。
4. **优雅降级（Graceful Fallback）**：
   - 若环境无 Shell / 无 `npx` / 网络受限导致 Skill 安装失败 → **不中断流程**，记录告警并直接启用本文件第 6 节内置规范与第 7 节模板兜底。
   - 若某个 UI 网站超时、需登录或有验证码/反爬限制 → **严禁绕过验证或死等**，立即切换同品类备选网站或 `awesome-design-md` 基准库，并在输出中如实注明参考来源。
5. **防缝合怪原则（Anti-Frankenstein Rule）**：每次项目融合灵感，最多采用 **1 个主视觉基准源 + 1 个局部组件/动效增强源**，禁止拼凑 3 个以上风格迥异的网站。

---

## 2. 项目原型 × 技术栈 自动嗅探矩阵（Context Sniffer）

在开始路由前，先快速扫描项目根目录（`package.json`、`PRD.md`、`README.md`、`app.json`、`pubspec.yaml`、`Cargo.toml`、`src/` 等）完成两个维度的识别：

### 2.1 六大项目原型（Project Archetypes）

| 原型代号 | 典型场景 | 视觉气质关键词 | 信息密度 | 动效预算 |
| :--- | :--- | :--- | :--- | :--- |
| **`B-END`** | 后台管理系统、ERP/CRM、金融/运营工作台、复杂表单表格 | 克制、清晰、高扫描效率、低视觉噪音 | 高（Compact/Dense） | 极克制（仅状态反馈 ≤ 180ms） |
| **`SAAS-AI`** | 现代 SaaS、AI 对话/Agent 工作台、开发者工具、效率应用 | 精密、现代、高对比层级、Linear/Notion/Stripe 感 | 中（Balanced） | 轻巧顺滑（微交互 150–250ms） |
| **`MARKETING`** | 品牌官网、产品发布页、高转化 Landing Page、Waitlist | 强叙事、强首屏张力、差异化品牌记忆点 | 低–中（Editorial） | 中–高（滚动揭示/视差/Hero 动效） |
| **`CREATIVE`** | 3D/动效作品集、独立创意网页、视觉微工具、实验性产品 | 先锋、强艺术指导（Art Direction）、惊喜感 | 低（Canvas-first） | 高（WebGL/GSAP/物理弹簧） |
| **`DATA-VIZ`** | BI 分析看板、实时监控大屏、指标驾驶舱、金融行情 | 严谨数据层级、等宽数字、语义色严格区分 | 中–高（Grid-locked） | 克制（数据过渡/高亮引导） |
| **`MOBILE-MINI`** | H5 移动页、微信小程序、跨端 App、轻量化工具 | 拇指友好、单手操作、大触控热区、清晰手势反馈 | 中（Touch-first） | 贴合原生手势物理反馈 |

### 2.2 全栈组件生态自动映射（Tech Stack Sniffer）

| 探测信号 | 目标技术栈 | 推荐组件底座（按原型叠层） |
| :--- | :--- | :--- |
| `react` / `next` / `vite` + `.tsx` | **React / Next.js** | 通用：`Tailwind CSS` + `shadcn/ui` + `Radix UI`<br>高颜值区块：`21st.dev` 组件直取<br>动效：`Motion (Framer Motion)` / `GSAP`<br>B 端重表格：`TanStack Table` / `Ant Design`（定制去默认感） |
| `vue` / `nuxt` / `.vue` | **Vue 3 / Nuxt** | B 端底座：`Element Plus`（必须覆写 CSS 变量去默认蓝白感）<br>现代 SaaS：`shadcn-vue` + `Reka UI`<br>高颜值动效区块：`Inspira UI` / `nxui`（局部按需拷贝） |
| 无框架 / `astro` / 纯 `.html` | **Native HTML / Static** | `Tailwind CSS` + 原生 CSS Custom Properties + `GSAP` / 原生 `View Transitions API` |
| `uni-app` / `taro` / `app.json` / `react-native` / `flutter` | **Mobile / Mini-Program** | 对应端组件库（如 `Vant` / `NativeWind` / `TDesign`），强制遵守 44px 最小触控热区、底部安全区 `env(safe-area-inset-bottom)` 与单列信息流 |
| `electron` / `tauri` | **Desktop App** | 复用 Web 栈，但强制叠加桌面级规范：紧凑间距、自定义标题栏/拖拽区、快捷键提示（`⌘K`）、系统明暗色跟随 |

---

## 3. UI Skills 自动安装与阶段路由表（Skill Orchestrator）

### 3.1 核心 Skill 工具箱与互斥分层

> 以下命令优先安装至项目级目录（如 `.agents/skills`），确保项目独立可复现、不污染全局；若目标 Skill 已存在于本地常见目录（`.agents/skills/`、`.claude/skills/`、`.cursor/skills/`、`~/.agents/skills/`、`~/.gemini/config/skills/`、`~/.claude/skills/`），则**直接复用，无需重复安装**。

| 所属阶段 | Skill 标识 | 安装命令（Skills CLI） | 核心职责 | 互斥规则 |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1: 设计决策** | `ui-ux-pro-max` | `npx skills add nextlevelbuilder/ui-ux-pro-max-skill` | 按行业/原型检索配色、字体搭配、布局、图表与 UX 规则 | 可与任意原型组合（决策完即退场） |
| **Stage 1B: 反向提取** | `design-md` | `npx skills add google-labs-code/stitch-skills --skill design-md` | 从已有前端代码反向提取视觉系统为 `DESIGN.md` | 仅 `Reverse` 模式启用 |
| **Stage 2: 页面生成（主）** | `frontend-design` | `npx skills add anthropics/skills --skill frontend-design` | 通用高质量前端设计，强力抑制 AI 模板套路 | **三选一互斥**（同项目只激活 1 个） |
| **Stage 2: 页面生成（主）** | `taste-skill` | `npx skills add Leonxlnx/taste-skill --skill design-taste-frontend` | 极高审美上限与 Art Direction，专攻多屏官网/展示站品牌辨识度 | **三选一互斥** |
| **Stage 2: 页面生成（主）** | `interface-design` | `npx skills add Dammyjay93/interface-design` | 真实软件/后台/Dashboard/SaaS 界面一致性与密度 | **三选一互斥** |
| **Stage 2B: 微交互增强** | `emil-design-eng` | `npx skills add emilkowalski/skill --skill emil-design-eng` | 按钮反馈、弹窗、菜单、过渡物理曲线与交互打磨（精准单装，不拉全仓库 21 个子技能） | 可叠加在任意 Stage 2 主 Skill 上 |
| **Stage 2C: Web 平台现代规范** | `modern-web-guidance` | `npx skills add GoogleChrome/modern-web-guidance` | 引导优先采用原生现代 Web Baseline 能力（`<dialog>` / Popover / Container Queries / `:has()` / View Transitions）并淘汰过时 JS 写法（Google Chrome 官方维护） | 可叠加在任意 Web 栈项目；非浏览器端（小程序 / RN / Flutter）禁用 |
| **Stage 3: 验收审计** | `impeccable` | `npx skills add pbakaus/impeccable` | UI 诊断、Critique、Audit，精准捕捉 AI Slop | 仅 `Audit` 模式启用 |
| **Stage 3: 规范检查** | `web-design-guidelines` | `npx skills add vercel-labs/agent-skills --skill web-design-guidelines` | Web 界面工程规范、无障碍（a11y）、交互一致性检查 | 仅 `Audit` 模式启用 |

### 3.2 按项目原型自动选装映射表

在 `Init` 阶段，仅按命中行自动检测并补装缺失 Skill（每次最多安装 2~3 个）：

| 项目原型 | Stage 1（决策） | Stage 2（主生成 · 唯一） | Stage 2B（可选增强） | Stage 3（Audit 阶段按需补装） |
| :--- | :--- | :--- | :--- | :--- |
| **`B-END`** | `ui-ux-pro-max` | `interface-design` | —（保持克制） | `impeccable` + `web-design-guidelines` |
| **`SAAS-AI`** | `ui-ux-pro-max` | `interface-design`（重工作台）或 `frontend-design`（重展示/沉浸交互端） | `emil-design-eng` | `impeccable` + `web-design-guidelines` |
| **`MARKETING`** | `ui-ux-pro-max` | `taste-skill` | `emil-design-eng` | `impeccable` + `web-design-guidelines` |
| **`CREATIVE`** | `ui-ux-pro-max` | `taste-skill`（多屏展示站）或 `frontend-design`（单屏交互/3D 应用） | `emil-design-eng` | `impeccable` |
| **`DATA-VIZ`** | `ui-ux-pro-max` | `interface-design` | — | `impeccable` + `web-design-guidelines` |
| **`MOBILE-MINI`** | `ui-ux-pro-max` | `frontend-design` | `emil-design-eng` | `impeccable` |

> **Stage 2C 按需触发规则（`modern-web-guidance`）**：当目标技术栈为标准 Web（Native HTML / React / Vue / Astro / Electron / Tauri）且涉及原生交互组件（弹窗/抽屉/过渡/响应式容器）或进入老项目 **`Rebuild` 现代化重写**时，按需叠加 `modern-web-guidance`（与审美类 Skill 零冲突）；小程序 / React Native / Flutter 跨端项目不启用。

---

## 4. UI 创意网站路由与自动采集矩阵（Inspiration Harvester）

### 4.1 精选 UI 创意资源站总表

| 站点 / 仓库 | 地址 | 核心强项（拿什么？） | 推荐采集方式 | 适用原型 |
| :--- | :--- | :--- | :--- | :--- |
| **StyleKit** | https://www.stylekit.top/en | 150+ 结构化设计风格、精准 Design Tokens、Component Recipes、防漂移规则 | **优先 `stylekit-mcp`**；其次联网抓取风格与 Token | 全原型（风格定调首选） |
| **DesignPrompts** | https://www.designprompts.dev/ | 同内容多美学画廊、完整着陆页区块编排与结构化 AI 提示词 | 联网/浏览器抓取对应模板风格与 Prompt 约束 | `MARKETING`、`SAAS-AI` |
| **21st.dev** | https://21st.dev/ | 高颜值 React/Tailwind/shadcn 现代组件库（Hero/Bento/Pricing/AI Chat） | **优先 MCP / Registry 代码直取**；Vue 项目取视觉结构后转译为 `shadcn-vue`/`Inspira UI` | `SAAS-AI`、`MARKETING`、`CREATIVE` |
| **MotionSites** | https://motionsites.ai/ | 获奖级动效网站、3D/Hero 视觉张力模板与可复用动效提示词 | 联网/浏览器提取首屏动效结构、节奏与视觉风格 | `MARKETING`、`CREATIVE` |
| **Collect UI** | https://collectui.com/ | Daily UI 按功能页面分类的界面灵感（Login/Dashboard/Checkout/Settings 等） | 浏览器按业务场景关键词检索局部信息架构与排版 | `B-END`、`MOBILE-MINI`、`SAAS-AI` |
| **SuperOPC Web** | https://www.superopc.app/web | 独立开发者/AI 创意网页、微交互工具、Shader/ASCII/视觉特效实验 | 浏览器或检索提炼差异化视觉亮点与微工具交互 | `CREATIVE`、`SAAS-AI`（独立工具） |
| **HugginGPT UI Prompts** | https://huggingpt.com/ui-prompts | AI UI 提示词参考集合（如遇站点不可达自动回退至 StyleKit / DesignPrompts） | 联网尝试获取提示词范式；不可达时静默回退 | 全原型（辅助 Prompt 灵感） |
| **awesome-design-md** | https://github.com/VoltAgent/awesome-design-md | Stripe / Linear / Notion / Vercel / Apple 等成熟大厂真实 `DESIGN.md` 标杆 | 直接拉取 GitHub 对应产品 `DESIGN.md` 原文作基准 | `SAAS-AI`、`B-END`、`DATA-VIZ` |

### 4.2 按原型一键路由（选 1 主基准 + 1 局部增强）

| 项目原型 | 主视觉基准源（选 1） | 局部组件 / 动效 / 页面增强源（选 1） | 建议检索焦点 |
| :--- | :--- | :--- | :--- |
| **`B-END`** | `awesome-design-md`（Linear/Stripe/Notion 类）或 `stylekit.top` | `collectui.com`（Dashboard / Settings / Tables） | 信息层级、表格密度、中性灰阶、状态语义色 |
| **`SAAS-AI`** | `stylekit.top` 或 `awesome-design-md`（Vercel/Linear/Raycast 类） | `21st.dev`（组件）或 `superopc.app/web`（AI 微交互） | 现代精密感、命令面板、卡片层次、微动效 |
| **`MARKETING`** | `designprompts.dev` 或 `stylekit.top` | `motionsites.ai`（首屏动效）或 `21st.dev`（Hero/Pricing/Bento） | 叙事节奏、排版对比度、视觉记忆点、CTA 焦点 |
| **`CREATIVE`** | `motionsites.ai` 或 `superopc.app/web` | `21st.dev`（特效组件）或 `stylekit.top`（先锋风格 Token） | Art Direction、非常规网格、光影/材质、动效编排 |
| **`DATA-VIZ`** | `stylekit.top`（Editorial/Technical/Dark Precision）或 `awesome-design-md` | `collectui.com`（Analytics / Monitoring） | 图表色盲友好色板、等宽字体（`tabular-nums`）、KPI 视觉锚点 |
| **`MOBILE-MINI`** | `stylekit.top` 或 `huggingpt.com/ui-prompts`（回退 `designprompts.dev`） | `collectui.com`（Mobile / Onboarding / Checkout / Profile） | 单列流、拇指热区、清晰状态切换、极简层级 |

### 4.3 能力自适应采集顺序（Capability-Adaptive Harvesting）

Agent 依次尝试当前环境拥有的最高效通道，**拿到足够提炼出完整 Tokens 与布局骨架的素材即停止，不无休止浏览**：

1. **Tier 1（结构化直连）**：若已配置 `stylekit-mcp` / `21st.dev` MCP，或需读取 `awesome-design-md` GitHub 文件，直接查询拉取精确设计规则。
2. **Tier 2（网页检索抓取）**：使用 Web Search / Fetch 检索目标站点的对应风格（如 `site:stylekit.top`、`site:designprompts.dev`、`site:motionsites.ai`、`site:21st.dev`），提取色值倾向、字体组合、布局原则与动效语言。
3. **Tier 3（浏览器视觉采集）**：若环境具备浏览器能力，打开匹配的 1~2 个站（尤其是 `collectui.com`、`superopc.app/web`、`motionsites.ai`），定位对应品类页面，提炼版式、色彩配比、留白比例与交互细节。
4. **Tier 4（离线/受限兜底）**：若目标站无法访问，立即切换同组备选站；若完全离线，则结合 Stage 1 `ui-ux-pro-max` 知识库完成原创定制，并在 `DESIGN.md` 的「灵感溯源」中如实写明 `Offline / Skill-derived`。

---

## 5. 四大模式标准执行步骤（Standard Operating Procedures）

### Mode A: `Init`（新项目全自动初始化）

1. **Step 1 · 嗅探与定型**：读取项目目录与用户需求，确定 `Project Archetype`、`Tech Stack`、`Component Stack`、业务领域与目标受众。
2. **Step 2 · 技能按需装载**：查第 3.2 节路由表 → 检查本地/项目级已装 Skills → 仅自动安装缺失项（失败则降级记录）。
3. **Step 3 · 决策与灵感采集**：
   - 先运行 Stage 1（`ui-ux-pro-max` 思维）定调行业适配的配色逻辑、字体配对与避坑项；
   - 再查第 4.2 节自动采集 **1 主源 + 1 增强源** 的真实设计语言；
   - 将灵感内化为贴合本项目业务语境的原创设计系统（**禁止照搬无关品牌名、文案或拼凑冲突风格**）。
4. **Step 4 · 落盘项目 `DESIGN.md`**：严格使用第 7 节模板，在项目根目录生成干净、可执行、含具体 Hex/CSS 变量与组件规则的 `./DESIGN.md`。
5. **Step 5 · 交付摘要（供人微调）**：用不超过 15 行向用户汇报：
   - 判定的项目原型 & 技术栈
   - 自动安装/复用的 Skills（以及各阶段激活分工）
   - 采纳的灵感参考源与最终定调（风格名、主/辅色、字体、动效级别）
   - 提示用户：「已生成 `./DESIGN.md`，你可以直接调整其中的颜色/字体/风格偏好，满意后即可开始按规范开发页面。」

### Mode B: `Reverse`（老项目反向提取规范）

1. **Step 1 · 样式资产扫描**：检查项目中的 `tailwind.config.*`、`*.css` / `variables.scss`、主题配置文件（如 Element Plus / Ant Design / shadcn `globals.css`）及核心布局组件。
2. **Step 2 · 反向提炼**：若已安装或可装 `design-md` Skill，调用其规则；否则人工分析并归纳现有真实的色板、字体、圆角、阴影、间距与组件用法。
3. **Step 3 · 现状固化 + 增量纠偏**：按第 7 节模板生成 `./DESIGN.md`，并在 `Anti-AI-Slop & Consistency` 章节显式标注「现有历史不一致项（Technical Debt）」与「后续新增页面必须遵守的统一标准」。

### Mode C: `Audit`（验收期 UI 评审与视觉 QA 闭环）

1. **Step 1 · 切换验收阶段**：暂时屏蔽 Stage 2 生成 Skill，激活 Stage 3（`impeccable` + `web-design-guidelines`，缺失则自动补装或退回第 6 节审计清单）。
2. **Step 2 · 规范一致性审计（Drift Check）**：逐项比对已实现页面与 `./DESIGN.md`：
   - 是否出现未定义的硬编码颜色、圆角、阴影或字体？
   - 是否触发第 6 节任何一条 Anti-AI-Slop 红线？
   - 响应式断点（桌面 `1440px` / 平板 `768px` / 移动 `390px`）是否溢出或错位？
   - 空态（Empty）、加载态（Loading）、错误态（Error）、长文本截断与键盘焦点（Focus-visible）是否齐全？
3. **Step 3 · 浏览器视觉自检循环（Visual QA Loop）**：
   - 若环境具备浏览器/Playwright 能力：启动或访问本地预览页 → 分别在桌面与移动端视口截图 → 视觉审查排版层级、对比度、对齐、留白呼吸感 → 修复问题并重拍复检（**最多循环 3 轮**，防止无限微调）。
   - 若无浏览器能力：执行构建/样式静态检查，输出结构化问题清单并自动修复高优先级代码级 UI 缺陷。

### Mode D: `Rebuild`（后端不变 · 前端 UI 推倒重写）

> **核心原则**：严禁只做「保留旧布局的换皮（Reskin）」。必须冻结后端契约，彻底推倒原有信息架构、布局骨架与旧样式，按选定方向与匹配 Skills 从零重写全套前端 UI。

1. **Step 1 · 后端契约冻结（API & Route Contract Freeze）**：
   - 扫描后端控制器、路由与现有前端请求，梳理并锁定不可破坏的契约清单：页面路由、HTTP API 路径、请求/响应字段、必须支持的业务动作（如上传、检索、表单提交、状态轮询）。
   - 明确识别旧 UI 的结构性痛点（如冗余 Hero、指标墙占屏、信息层级扁平、AI 模板脸），作为推倒重构的靶点。
2. **Step 2 · 技能按需装载**：
   - 查第 3.2 节路由表 → 复用本地已有或自动补装缺失的 Stage 1（`ui-ux-pro-max`）与唯一 Stage 2 主生成 Skill（`interface-design` / `frontend-design` / `taste-skill`）+ 可选 `emil-design-eng`；若为标准 Web 栈，建议按需叠加 Stage 2C（`modern-web-guidance`）以淘汰旧版过时前端写法。
3. **Step 3 · 给出 3~4 个差异化重构方向（等待用户拍板）**：
   - 结合 Stage 1 决策与第 4.2 节灵感源，向用户提供 **3~4 个真正拉开结构差距的重构方向**（禁止仅换配色充数）。每个方向必须包含：
     - **架构怎么推倒**（如：全屏三栏 App Shell / 左侧边栏暗黑工作台 / 单栏搜索优先 + 抽屉 / 锐利工程网格）
     - **核心交互升级点**（贴合本项目的 Signature 交互，如独立溯源面板、命令式输入坞、快捷键流等）
     - **视觉气质与色系倾向**
     - 明确标注 **1 个推荐方向**，暂停等待用户选择（或融合用户补充意见）。
4. **Step 4 · 重写 `DESIGN.md` 并从零重建前端 UI**：
   - 严格按用户选定的方向，使用第 7 节模板覆盖重写项目根目录 `./DESIGN.md`。
   - 激活 Stage 2 唯一主生成 Skill（及可选 `emil-design-eng`），严格遵守新 `./DESIGN.md` 与第 6 节 Anti-AI-Slop 红线，**从零重写页面模板/组件、CSS 设计令牌样式表与前端交互脚本**，确保：
     - 所有后端 API 与路由 100% 接通，不修改后端业务逻辑；
     - 完整实现 `Loading / Empty / Error` 异步状态与桌面/平板/移动端响应式适配；
     - 彻底清除旧版硬编码样式、Emoji/字符占位图标与冗余 DOM 骨架。
5. **Step 5 · 静态校验与验收衔接**：
   - 执行 JS/TS 语法检查、模板渲染或前端构建校验、CSS 完整性与旧样式残留排查；
   - 汇报改动文件与核心架构变化，并提示用户可继续运行 `Audit` 模式执行浏览器多视口视觉验收。

---

## 6. 内置兜底：Anti-AI-Slop 审美红线（Universal Guardrails）

> 无论是否成功安装第三方 Skill，任何项目产出的 `DESIGN.md` 与前端代码**必须强制执行**以下底线：

1. **禁止「AI 经典默认脸」**：严禁无理由使用紫蓝渐变（`#6366f1 → #a855f7`）、深黑底配霓虹青紫发光、满屏大圆角玻璃拟态（Glassmorphism）和毫无信息密度的三栏均分 Icon 卡片。
2. **色彩严格遵循 60-30-10 与语义克制**：中性背景与表面层次占主体，主强调色（Accent）只留给核心 CTA 与激活状态；正文文字对比度必须满足 WCAG AA（≥ 4.5:1），大字/UI 控件 ≥ 3:1。
3. **字体与排版有呼吸感**：明确区分 Display/Heading、Body 与 Monospace/Data 字体；数字指标与表格金额强制 `font-variant-numeric: tabular-nums`；中文界面避免滥用过细字重（正文不低于 `400`），行高保持 `1.5–1.7`。
4. **阴影与边框只选一种主导层级语言**：要么「极细边框 + 表面色差（Flat/Linear 风格）」，要么「克制分层柔和阴影（Elevated 风格）」，禁止粗黑边框配厚重彩色投影。
5. **交互状态完整闭环**：每个可交互控件必须定义 `default / hover / active / focus-visible / disabled`；每个数据区块必须处理 `loading（骨架屏优先）/ empty（有引导行动）/ error（可重试）`。
6. **动效服务于认知而非炫技**：优先只对 `transform` 与 `opacity` 做动画；严禁给页面每个元素都加弹跳入场；必须兼容 `@media (prefers-reduced-motion: reduce)`。
7. **真实感内容优先**：禁止用 `Lorem ipsum`、`Feature 1 / Feature 2`、`12,345` 等敷衍假数据，占位文案必须贴近真实业务语境。

---

## 7. 项目级 `DESIGN.md` 标准输出模板（Output Blueprint）

> 在 `Init`、`Reverse` 或 `Rebuild` 模式执行完毕后，请**仅输出以下结构的精简干净版**写入目标项目的 `./DESIGN.md`（删去所有模板注释与未选中的占位项，确保全文紧凑高信噪比，适合日常开发每次加载）：

```markdown
# DESIGN.md — <项目名称> 设计系统与前端视觉规范

> 本文档为本项目唯一权威 UI 规范（Single Source of Truth）。日常新增或修改页面时，优先遵守本文档与声明的 Stage 2 生成 Skill，无需再加载外部路由表。

## 1. Project Identity & Stack Manifest
- **项目定位**：<一句话说明产品核心功能与目标用户>
- **项目原型**：`<B-END | SAAS-AI | MARKETING | CREATIVE | DATA-VIZ | MOBILE-MINI>`
- **技术栈与组件底座**：`<例如：Vue 3 + Vite + Tailwind CSS + Element Plus（主题覆写）+ shadcn-vue>`
- **阶段 Skills 配置**：
  - Stage 1（设计决策）：`<已用 Skill 或 Built-in>`
  - Stage 2（日常页面生成 · 唯一主激活）：`<interface-design | frontend-design | taste-skill>` + `<可选：emil-design-eng>`
  - Stage 3（验收审计 · Audit 模式调用）：`<impeccable + web-design-guidelines>`
- **灵感溯源（1 主 + 1 辅）**：
  - 主视觉基准：`<站点/产品名 + 链接 + 采纳的核心风格特征>`
  - 局部组件/动效参考：`<站点 + 链接 + 采纳的局部模式>`

## 2. Visual Theme & Aesthetic Direction
- **核心氛围（Atmosphere）**：<3~5 个精准视觉形容词 + 一句感官描述，避免空洞的“现代美观”>
- **主题模式**：`<Light-first | Dark-first | Adaptive（默认浅/深）>`
- **视觉原则（3 条）**：
  1. <原则一：如「数据优先于装饰，边框轻于内容」>
  2. <原则二>
  3. <原则三>

## 3. Design Tokens（设计令牌）

### 3.1 Color Palette & Semantic Roles
| Token（CSS 变量） | 色值（Light / Dark） | 角色与使用边界 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#...` / `#...` | 页面底层画布 |
| `--bg-surface` | `#...` / `#...` | 卡片、侧栏、弹窗表面 |
| `--bg-subtle` | `#...` / `#...` | 表头、输入底色、Hover 弱反馈 |
| `--text-primary` | `#...` / `#...` | 主标题、核心正文（对比度 ≥ 7:1） |
| `--text-secondary` | `#...` / `#...` | 次级说明、标签（对比度 ≥ 4.5:1） |
| `--text-muted` | `#...` / `#...` | 占位符、辅助时间戳 |
| `--border-default` | `#...` / `#...` | 分割线、输入与卡片边框 |
| `--accent-primary` | `#...` / `#...` | 主 CTA、激活态、焦点环（严格限用 ≤10% 面积） |
| `--accent-hover` | `#...` / `#...` | 主操作悬停态 |
| `--status-success` | `#...` | 成功/正向指标 |
| `--status-warning` | `#...` | 预警/待处理 |
| `--status-danger` | `#...` | 错误/危险破坏性操作 |

### 3.2 Typography（排版与字阶）
- **标题字体（Display/Heading）**：`<字体栈>`
- **正文字体（Body/UI）**：`<字体栈，含中文无衬线回退>`
- **等宽字体（Code/Data）**：`<字体栈，数据表格启用 tabular-nums>`
- **字阶规范**：
  - `Page Title`：`<size / weight / line-height / tracking>`
  - `Section Heading`：`<size / weight / line-height>`
  - `Card Title`：`<size / weight / line-height>`
  - `Body`：`<size / weight / line-height>`
  - `Caption / Label`：`<size / weight / line-height>`

### 3.3 Spacing, Radius & Elevation
- **基础栅格单位**：`4px` 基准（常用间距：`8 / 12 / 16 / 24 / 32 / 48px`）
- **内容密度**：`<Compact | Balanced | Editorial>`
- **圆角体系**：`sm: ...` / `md: ...` / `lg: ...` / `full: 9999px`（按钮与输入框保持统一圆角家族）
- **层级表达（Elevation）**：`<明示「极细边框+色差」或「轻柔和阴影」的具体 CSS 值>`

## 4. Component & State Rules（组件规范）
- **Buttons**：Primary / Secondary / Ghost / Destructive 样式与高度规范；统一内边距与加载态
- **Inputs & Forms**：高度、边框、Focus Ring 样式、错误提示位置与校验态
- **Cards & Panels**：内边距、标题区与操作区布局、Hover 是否允许位移/变色
- **Tables / Lists**（若适用）：行高、斑马纹或细线分割、固定操作列、空态与分页
- **Modals / Drawers / Toasts**：遮罩透明度、最大宽度、关闭机制、反馈停留时长
- **通用状态兜底**：所有异步区域必须实现 `Skeleton Loading`、`Actionable Empty State` 与 `Retryable Error State`

## 5. Layout & Responsive Architecture
- **导航骨架**：`<如：左侧可折叠 240px 侧栏 + 56px 顶栏 / 顶部吸顶 64px 导航 + 最大宽 1200px 内容区>`
- **响应式断点**：`Mobile < 640px` / `Tablet 640–1024px` / `Desktop > 1024px`
- **移动端适配要点**：`<导航折叠形式、表格转卡片规则、最小 44px 触控热区>`

## 6. Motion & Micro-Interaction Spec
- **动效等级**：`<Minimal | Subtle | Expressive>`
- **标准缓动曲线与时长**：
  - 微反馈（Hover/Press）：`120–160ms ease-out`
  - 面板/弹窗切换：`200–280ms cubic-bezier(0.16, 1, 0.3, 1)`
  - 页面/滚动编排（若适用）：`<具体规则或明确“禁用”>`
- **强制降级**：全局支持 `prefers-reduced-motion: reduce`

## 7. Project Do's & Don'ts（本项目反 AI 味红线）
- **DO**：
  - <结合本项目业务与风格的具体正例，3~4 条>
- **DON'T**：
  - <结合本项目禁止的视觉套路、色彩滥用与布局反例，3~4 条>

## 8. Core Page Blueprints（核心页面蓝图）
- **`<页面 1 名称>`**：<核心区域拆分 + 关键交互组件映射>
- **`<页面 2 名称>`**：<核心区域拆分 + 关键交互组件映射>

## 9. Verification Checklist（供 Audit 模式验收）
- [ ] 所有色值、字体、圆角与间距均来自第 3 节 Tokens，无随意硬编码
- [ ] 主强调色占比克制，正文与控件满足 WCAG AA 对比度
- [ ] 无第 7 节列出的 AI Slop 反例与风格漂移
- [ ] 桌面端与移动端视口无横向滚动溢出与文字重叠
- [ ] 交互控件具备完整 Hover / Focus / Disabled 态，异步区域具备 Loading / Empty / Error 态
```
