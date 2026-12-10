---
version: "2.0"
name: "TalentChain AI 2026 — Warm Paper & AI Stage Spectrum"
exemplar_source: "VoltAgent/awesome-design-md :: cursor (https://getdesign.md/cursor/design-md)"
archetype: "SAAS-AI"
description: "An editorial warm-paper AI talent intelligence workbench anchored on #f7f7f4 cream canvas and #26251e warm charcoal ink. Display titles stay strictly at weight 400 with negative tracking for a calm magazine voice; JetBrains Mono governs every metric, trace header, and SQL/citation badge; zero drop shadows are used on workspace panels (relying on 1px #e6e5e0/#efeee8 hairlines and edge-to-edge split IDE panes); Vermilion Signal Orange (#f54e00) is rationed strictly to the single primary CTA per view, while a 5-stage pastel spectrum visualizes LangGraph & Vanna agent execution."

atmosphere_dials:
  density: 7
  variance: 5
  motion: 3

colors:
  canvas: "#f7f7f4"
  canvas-soft: "#fafaf7"
  surface: "#ffffff"
  surface-subtle: "#efeee8"
  surface-strong: "#e6e5e0"
  ink: "#26251e"
  ink-secondary: "#5a5852"
  ink-muted: "#807d72"
  hairline: "#e6e5e0"
  hairline-soft: "#efeee8"
  hairline-strong: "#cfcdc4"
  primary: "#f54e00"
  primary-hover: "#d04200"
  on-primary: "#ffffff"
  accent-subtle: "#f8ece6"
  timeline-thinking: "#dfa88f"
  timeline-thinking-bg: "#f8ede7"
  timeline-thinking-ink: "#6e351c"
  timeline-grep: "#9fc9a2"
  timeline-grep-bg: "#eaf4eb"
  timeline-grep-ink: "#1f5c24"
  timeline-read: "#9fbbe0"
  timeline-read-bg: "#eaf0f8"
  timeline-read-ink: "#224a78"
  timeline-edit: "#c0a8dd"
  timeline-edit-bg: "#f1ecf8"
  timeline-edit-ink: "#4f3473"
  timeline-done: "#c08532"
  timeline-done-bg: "#f7efe2"
  timeline-done-ink: "#6e4710"
  status-success: "#1f8a65"
  status-success-bg: "#eaf5f0"
  status-warning: "#b56812"
  status-warning-bg: "#f9f1e4"
  status-danger: "#cf2d56"
  status-danger-bg: "#fbecef"

typography:
  page-title:
    fontFamily: "'Inter', 'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 400
    lineHeight: 1.22
    letterSpacing: "-0.025em"
  section-heading:
    fontFamily: "'Inter', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 500
    lineHeight: 1.38
    letterSpacing: "-0.01em"
  card-title:
    fontFamily: "'Inter', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0"
  body:
    fontFamily: "'Inter', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.62
    letterSpacing: "0"
  caption:
    fontFamily: "'Inter', 'PingFang SC', 'HarmonyOS Sans SC', system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0"
  mono-trace:
    fontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Consolas', ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.03em"
  mono-metric:
    fontFamily: "'JetBrains Mono', 'Cascadia Mono', 'Consolas', ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
    fontFeature: "tnum"

rounded:
  none: "0px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  pill: "9999px"

spacing:
  unit: "4px"
  xs: "8px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  section: "48px"

components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.card-title}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "36px"
  button-ink:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.canvas}"
    typography: "{typography.card-title}"
    rounded: "{rounded.sm}"
    padding: "0 16px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    borderColor: "{colors.hairline-strong}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "36px"
  ide-workspace-sheet:
    backgroundColor: "{colors.surface}"
    borderColor: "{colors.hairline}"
    rounded: "{rounded.lg}"
    padding: "0"
  ide-sub-pane:
    backgroundColor: "{colors.canvas-soft}"
    borderColor: "{colors.hairline-soft}"
    rounded: "0px"
    padding: "{spacing.lg}"
  timeline-spectrum-pill:
    backgroundColor: "{colors.timeline-read-bg}"
    textColor: "{colors.timeline-read-ink}"
    typography: "{typography.mono-trace}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
---

# Design System: 2026AI数字化人才平台（暖纸光谱 · Warm Paper & AI Stage Spectrum）

> **唯一视觉真理源（Single Source of Truth）**：本系统锚定自 `VoltAgent/awesome-design-md` 中的 **`cursor`** 标杆（85% 像素级比例与色阶继承 + 15% 政企人才业务域转译），全面遵循 Google Stitch `design-md` 语义规范。日常编码与验收严禁硬编码魔法色值（由 ESLint `talentchain/no-hardcoded-colors` 强制守护）。

## 1. Visual Theme & Atmosphere

本界面摒弃传统 B 端 OA 后台的呆板框线套娃与 AI 泛滥的暗黑紫粉霓虹，转而营造一种 **安静自信的杂志级暖纸工程编辑台（Editorial Paper & Agent Workbench）** 氛围。全局底层画布与左侧导航轨统一铺陈在温润护眼的暖米纸张底色（`#f7f7f4`）之上，唯有承载核心业务焦点的一级工作纸页抬升为纯净白纸（`#ffffff`），多栏子窗格则以极微妙的半调软纸色（`#fafaf7`）与 `1px` 暖石灰细线（`#e6e5e0`）严丝合缝地拼接，全站常规面板 **零投影（Zero Drop Shadows）**。

排版走克制从容的印刷刊物路线：所有页面主标题一律采用 **`weight 400` 常规细字重配微负字距（`-0.025em`）**，拒绝喧哗粗黑体；同时在近半数技术与数据触点（智能体运行轨迹、工号脱敏手机、匹配得分、SQL 安全校验、Token 耗时）全面切换为 **`JetBrains Mono` 等宽字体**。色彩配给极度吝啬——高电压的 **朱砂信号橙（`#f54e00`）** 全屏仅授予唯一主提交 CTA 与品牌微圆点；其余色彩预算全部凝聚在标志性的 **五色低饱和 AI 推理阶段光谱胶囊（Thinking / Retrieving / Reranking / SQL-Guard / Verified）** 上，让五大 `LangGraph` 智能体的思考过程成为画面中最精致的视觉主角。

**Key Characteristics:**
- **标杆基因溯源**：像素级继承 `cursor` 的 `#f7f7f4` 暖纸底、`#26251e` 暖炭墨、`weight 400` 负字距大标题、`#f54e00` 稀缺行动色、零阴影 `1px` 细线分栏（`ide-mockup-card` 边缘对齐无套娃面板）以及专属 AI 时间轴五色光谱。
- **信息密度与版式刻度**：`Density 7/10（高密度无套娃台账）` · `Variance 5/10（非对称 IDE 分栏）` · `Motion 3/10（瞬时精准反馈）`
- **激活编码工艺 Skill**：`interface-design`（高密度软件一致性与去卡片套娃纪律）

## 2. Color Palette & Roles

### 2.1 Primary Foundation & Surface Ladder（暖纸画布与无影阶梯）
- **Warm Editorial Paper** (`{colors.canvas}` / `#f7f7f4` / `--bg-canvas`) — 全局底层画布与无框左侧导航轨底色，拒绝刺眼纯白。
- **Crisp Sheet White** (`{colors.surface}` / `#ffffff` / `--bg-surface`) — 一级业务工作台纸页、主表容器、模态弹窗与侧滑抽屉表面。
- **Soft IDE Sub-Pane** (`{colors.canvas-soft}` / `#fafaf7` / `--bg-elevated`) — 工作台内部次级分栏（如左侧会话栏、审批“变更前”对照窗格、代码/制度原文窗格），靠微色差而非嵌套卡片区分空间。
- **Tonal Oat Strip** (`{colors.surface-subtle}` / `#efeee8` / `--bg-subtle`) — 表头条带、常规职级徽章底色、列表行悬停弱反馈。

### 2.2 Accent & Committed Action（稀缺朱砂信号橙与浓墨次行动）
- **Cursor Signal Vermilion** (`{colors.primary}` / `#f54e00` / `--accent-primary`) — **全视口稀缺主电压（占屏比 `< 4%`）**，仅限每个视图唯一最高优先级主 CTA 按钮、品牌徽标微点与输入焦点指示，严禁涂抹常规标签或表头。
- **Vermilion Press** (`{colors.primary-hover}` / `#d04200` / `--accent-hover`) — 主按钮悬停与按压反馈态。
- **Warm Ink Action** (`{colors.ink}` / `#26251e` / `--ink-solid`) — 次级确认型实心按钮（对标 `cursor` 的 `button-download`，在无需动用朱砂橙的局部提交中使用暖炭墨底配暖纸字）。
- **Whisper Vermilion Wash** (`{colors.accent-subtle}` / `#f8ece6` / `--accent-subtle`) — 表格勾选高亮行与拖拽上传激活微底色。

### 2.3 Typography & Ink Hierarchy（同源暖炭墨阶与极细线）
- **Warm Charcoal Ink** (`{colors.ink}` / `#26251e` / `--text-primary`) — 页面主标题、核心姓名、关键指标读数（白底对比度 `15.1:1`）。
- **Running Stone Gray** (`{colors.ink-secondary}` / `#5a5852` / `--text-secondary`) — 正文段落、简历项目履历、AI 研判正文（对比度 `7.0:1`）。
- **Editorial Muted Taupe** (`{colors.ink-muted}` / `#807d72` / `--text-muted`) — 等宽智能体眉题、表头列名、时间戳与输入占位符（对比度 `4.5:1`）。
- **Paper Hairline** (`{colors.hairline}` / `#e6e5e0` / `--border-default`) — 一级工作纸页外框与分栏主分割线（`1px`）。
- **Whisper Row Rule** (`{colors.hairline-soft}` / `#efeee8` / `--border-soft`) — 列表行、课件条目与键值项之间的超细内部分割线（替代内层圆角盒）。
- **Tactile Control Stroke** (`{colors.hairline-strong}` / `#cfcdc4` / `--border-strong`) — 次级白底按钮描边与输入框悬停边框。

### 2.4 AI Timeline Spectrum & Functional States（五阶 AI 推理光谱与业务语义色）
- **Spectrum · Thinking Peach** (`#dfa88f` / 底 `#f8ede7` / 字 `#6e351c` / `--spectrum-thinking*`) — 仅限 AI 意图解析、深度研判生成中阶段胶囊。
- **Spectrum · Retrieval Mist Blue** (`#9fbbe0` / 底 `#eaf0f8` / 字 `#224a78` / `--spectrum-read*`) — 仅限 `Milvus` 向量召回与制度原文 `[出处 N]` 溯源胶囊。
- **Spectrum · Rerank Soft Lavender** (`#c0a8dd` / 底 `#f1ecf8` / 字 `#4f3473` / `--spectrum-edit*`) — 仅限 `gte-rerank-v2` 二次精排与 SQL 语法合成阶段胶囊。
- **Spectrum · Guard Sage Mint** (`#9fc9a2` / 底 `#eaf4eb` / 字 `#1f5c24` / `--spectrum-grep*`) — 仅限 `SQLGlot` 只读校验与 `PgSQL` 安全查询阶段胶囊。
- **Spectrum · Verified Ochre Gold** (`#c08532` / 底 `#f7efe2` / 字 `#6e4710` / `--spectrum-done*`) — 仅限推理完成耗时统计与 HITL 人工把关标记。
- **Functional Success / Warning / Danger**：`Emerald Sage (#1f8a65 / #eaf5f0)`、`Amber Ochre (#b56812 / #f9f1e4)`、`Crimson Rose (#cf2d56 / #fbecef)`。
- **ECharts 图表光谱六色序列**（`--chart-1` ~ `--chart-6`）：`#26251e`（暖炭主锚）、`#f54e00`（朱砂对比核心）、`#4b78a8`（雾钢蓝）、`#1f8a65`（松石绿）、`#c08532`（暖赭金）、`#7d629e`（烟紫灰）。

## 3. Typography Rules

- **Display & UI Sans**：`'Inter', 'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', system-ui, sans-serif`
- **Technical & Metric Mono**：`'JetBrains Mono', 'Cascadia Mono', 'Consolas', ui-monospace, monospace`（覆盖所有数字、工号、手机号、职级码 `L1~L5`、智能体状态眉题、SQL 与耗时 Token 指标，全局开启 `tabular-nums`）。

| Token | Size | Weight | Line Height | Tracking | Functional Use |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `{typography.page-title}` | `26px` | **`400` (Normal)** | `1.22` | **`-0.025em`** | 每个工作台顶部主标题（严禁使用 `700` 粗体） |
| `{typography.section-heading}` | `15px–16px` | `500` | `1.38` | `-0.01em` | 分栏窗格顶栏标题、抽屉主标题 |
| `{typography.card-title}` | `14px` | `600` | `1.40` | `0` | 列表主姓名、岗位名、按钮文字 |
| `{typography.body}` | `14px` | `400` | `1.65` | `0` | 简历详情、AI 分析报告、制度原文（最大行宽 `72ch`） |
| `{typography.mono-trace}` | `11px` | `500` | `1.40` | `+0.03em` | 页眉智能体轨迹标识（如 `agent :: job_matcher`）与光谱胶囊 |
| `{typography.mono-metric}` | `13px–20px` | `500` | `1.35` | `-0.02em` (`tnum`) | 综合匹配分、统计汇总数字、考试倒计时 |

## 4. Component Stylings（物理形态与去套娃纪律）

- **Buttons**：采用克制精密的 `6px` 技术微圆角（`rounded-sm`），标准高度 `36px`（紧凑行操作 `30px`）。
  - `primary`：朱砂信号橙实心填充（`#f54e00` → Hover `#d04200`），按压带 `-0.5px` 触感微缩，每屏限用 1 处主行动。
  - `ink`：暖炭墨实心填充（`#26251e` 底配 `#f7f7f4` 字），用于次级重要动作（如局部执行匹配、发送追问），避免满屏橙色泛滥。
  - `secondary`：纯净白纸底（`#ffffff`）配 `1px` 强暖灰描边（`#cfcdc4`），Hover 过渡至 `#efeee8`。
  - `ghost` & `destructive`：无框透明弱操作与 `#cf2d56` 玫瑰红危险操作。
- **IDE Split Workspace Sheets（反“卡片套娃”核心容器）**：
  - 继承 `cursor` 的 `ide-mockup-card` 范式：外层工作区采用 `12px` 圆角纯白纸页 + `1px #e6e5e0` 细边、**内边距归零（`p-0 overflow-hidden`）**；
  - 内部多栏与列表条目（如岗位列表 vs 匹配榜单、短板诊断 vs 课件打卡行、历史会话 vs 问数画布、审批变更前 vs 变更后）**直接贴边对齐，通过 `1px` `#e6e5e0 / #efeee8` 贯穿细线与 `#fafaf7` 软纸底色分割**，彻底废除“大圆角框套中圆角框再套小圆角框”的四层套娃！
- **Navigation & Left Rail**：
  - 左侧导航栏直接融入 `#f7f7f4` 暖纸画布（不设刺眼白底色块），仅右侧有一道 `1px #e6e5e0` 贯穿垂直细线；
  - 当前激活菜单项轻盈浮起为 `#ffffff` 纯白小纸条（`6px` 圆角 + `1px #e6e5e0` 细边 + 左侧一枚 `5px` `#f54e00` 朱砂信号圆点）；顶栏精简为无底色通透状态条。
- **AI Stage Spectrum Bar & Composer**：
  - 提问与语义检索坞采用 `#ffffff` 纯白纸面配 `1px #cfcdc4` 精细描边（Focus 时亮起 `#26251e` 细框与柔和暖光晕）；
  - AI 推理过程条（`ThinkingStepBar`）按步骤代码动态点亮五色低饱和光谱胶囊（`retrieving` 雾蓝、`reranking` 淡紫、`generating_sql` 暖桃、`querying_db` 鼠尾草绿、`done` 暖赭金），全部采用 `9999px` 胶囊态与 `JetBrains Mono` `11px` 追踪字。

## 5. Layout Principles

- **Grid & Max Width**：桌面端基准视口 `1440×900`（向下完整兼容 `1280×800` 零横向溢出），左侧导航轨 `224px`（可折叠为 `60px`），右侧主画布最大宽 `1400px` 居中，内边距 `24px 32px`。
- **Asymmetric Split Ratios**：双栏业务台优先采用主次分明的 `4:8` 或 `5:7` 贴边分栏网格，严禁出现营销味十足的三栏等宽大图标空洞卡片；顶部统计指标采用单行 `1px` 竖线分隔的紧凑等宽读数带（Stat Strip），拒绝四个肥硕独立大数字卡片占屏。

## 6. Depth & Elevation

| Level | Physical Treatment | Allowed Usage |
| :---: | :--- | :--- |
| **0 (Paper Floor)** | Flat on `#f7f7f4`, zero border, zero shadow | 全局画布、左侧导航轨、页眉标题区 |
| **1 (Workspace Sheet)** | `#ffffff` fill + `1px` `#e6e5e0` hairline, **zero shadow** | 一级业务主面板、数据台账表外框 |
| **2 (IDE Sub-Pane)** | `#fafaf7` or `#efeee8` tonal fill + `1px` `#efeee8` seam | 面板内嵌侧栏、表头条带、代码块、变更前快照区 |
| **3 (Floating Overlay)** | `#ffffff` + `1px #cfcdc4` + `0 16px 40px -12px rgba(38,37,30,0.14)` | 仅限模态审批弹窗、右侧滑出详情抽屉、消息抽屉 |
| **4 (Focus & Signal)** | `1px` `#26251e` border + `2px` `#f54e00` subtle ring | 当前聚焦输入坞与键盘无障碍焦点 |

## 7. Do's and Don'ts

### Do
- 页面大标题（`h1`）始终保持 `font-normal (400)` 与负字距 `tracking-[-0.025em]`，用字号反差与等宽小眉题营造杂志级层次。
- 用贴边 `divide-y` / `divide-x` 的 `1px` 细线行与 `#fafaf7` 分栏底色替代嵌套子卡片。
- 让 `JetBrains Mono` 承担一切编号、职级（`L1~L5`）、脱敏手机号、百分比、SQL 与智能体轨迹标识。
- 严格捍卫 `#f54e00` 朱砂橙的稀缺性（每屏仅 1 个核心 CTA），次要实心按钮一律改用 `#26251e` 暖炭墨（`variant="ink"`）或白底细边（`variant="secondary"`）。

### Don't
- **严禁**出现三层及以上带边框圆角盒套娃（Card-in-Card-in-Card）。
- **严禁**给常规工作面板添加任何 `box-shadow` 投影或悬停上浮弹跳。
- **严禁**把五色 AI 推理光谱胶囊滥用到普通删除/保存系统按钮上。
- **严禁**在 `.ts/.tsx` 中硬编码任何 `#hex / rgb / hsl` 或使用默认 Tailwind 紫蓝色系类。

## 8. Responsive & Viewport Behavior

- **Desktop-First Precision（`>= 1280px`）**：`1440px+` 完整展开多窗格分栏；`1280px` 自动收窄次栏比例并允许宽表格内部平滑滚动，确保外层视口 `0px` 横向溢出。
- **Compact Desktop Targets**：桌面按钮与输入框统一 `36px` 精密高度，表格行高 `44px–48px`，兼顾高扫描效率与呼吸感。

## 9. Agent & Stitch Prompt Guide

### 9.1 Quick Color Reference
- Page Floor & Left Rail: `"Warm Editorial Paper (#f7f7f4)"`
- Workspace Sheet: `"Crisp Sheet White (#ffffff) framed by 1px Paper Hairline (#e6e5e0)"`
- Sub-Pane Tint: `"Soft IDE Sub-Pane (#fafaf7)"`
- Primary Ink: `"Warm Charcoal Ink (#26251e)"`
- Scarce Primary CTA: `"Cursor Signal Vermilion (#f54e00)"`
- AI Spectrum Pills: `"Thinking Peach (#f8ede7), Retrieval Mist Blue (#eaf0f8), Rerank Soft Lavender (#f1ecf8), Guard Sage Mint (#eaf4eb), Verified Ochre (#f7efe2)"`

### 9.2 Ready-to-Use Stitch / Agent Component Prompts
- **人才工作台主界面**：`"Design an editorial warm-paper talent workbench on Warm Editorial Paper (#f7f7f4) with a borderless left navigation rail separated by a 1px Paper Hairline (#e6e5e0). Set the page headline in 26px regular-weight (400) Warm Charcoal Ink (#26251e) with tight -0.025em tracking and a 11px JetBrains Mono agent trace label above it. Place a single Cursor Signal Vermilion (#f54e00) primary CTA with crisp 6px corners on the right, and frame the talent table inside a shadowless Crisp Sheet White (#ffffff) container divided solely by 1px Whisper Row Rules (#efeee8)."`
- **多窗格贴边培训与问数台**：`"Create an edge-to-edge split IDE workspace sheet in Crisp Sheet White (#ffffff) with 12px outer corners, 1px Paper Hairline (#e6e5e0), and zero drop shadow. Tint the left diagnostic pane in Soft IDE Sub-Pane (#fafaf7) and keep the right course checklist on white separated by 1px horizontal hairlines instead of nested cards. Display multi-step AI agent progress using pill-shaped JetBrains Mono pastel spectrum tags."`

### 9.3 Verification Checklist
- [ ] 页面主标题全部采用 `weight 400` 负字距，搭配 `JetBrains Mono` 技术轨迹与等宽数值
- [ ] 全站消除三层以上圆角卡片套娃，多栏工作区采用贴边 `1px` 细线与 `#fafaf7` 分窗格结构
- [ ] `#f54e00` 朱砂信号橙仅出现在每屏唯一核心主操作与微圆点上，无色彩泛滥
- [ ] `pnpm lint`（`no-hardcoded-colors`）、`pnpm exec tsc --noEmit`、`pnpm build` 全部 0 错误通过
- [ ] 桌面浏览器 `1440×900` 与 `1280×800` 实测截图零溢出、对比度清晰、AI 四态齐全
