---
version: alpha
name: TalentChain Optical Desk
description: 锚定 Stripe Dashboard、Mercury、Figma UI3、Linear、Things 3、Notion 与 Manus 的原生桌面级数智人才工作台。三层通透光学空间（冰浅底色 + 纯白浮岛 + 深海墨色 + 光学钴蓝微光），配备原创 App-Icon 级 SVG 链核徽标、五态光学几何小精灵「链灵 Lumi」与物理弹簧微动效。
colors:
  primary: "#2563eb"
  on-primary: "#ffffff"
  primary-container: "#eff6ff"
  on-primary-container: "#1d4ed8"
  secondary: "#0284c7"
  on-secondary: "#ffffff"
  surface: "#ffffff"
  on-surface: "#0f172a"
  on-surface-variant: "#475569"
  surface-container-low: "#f4f6fa"
  surface-container: "#f8fafc"
  surface-container-high: "#eef2f6"
  inverse-surface: "#0f172a"
  inverse-on-surface: "#f8fafc"
  outline: "#cbd5e1"
  outline-variant: "#e2e8f0"
  error: "#b91c1c"
  on-error: "#ffffff"
  error-container: "#fef2f2"
  success: "#047857"
  success-container: "#ecfdf5"
  warning: "#b45309"
  warning-container: "#fffbeb"
typography:
  headline-display:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: -0.4px
  headline-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.2px
  body-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
  body-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0px
  label-md:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: 0.1px
  mono-metric:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0px
    fontFeature: tnum
rounded:
  none: 0px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 20px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 20px
  xl: 24px
  xxl: 32px
motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 1, 1)
  mascot-breathe:
    duration: 3200ms
    delay: 0ms
    timingFunction: ease-in-out
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 0px 16px
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 0px 14px
  button-soft:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.on-primary-container}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 0px 14px
  surface-island:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    padding: 20px
  ask-dock:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    height: 56px
    padding: 0px 16px
  nav-item-active:
    backgroundColor: "{colors.primary-container}"
    textColor: "{colors.on-primary-container}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 36px
  chart-switcher-pill:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.sm}"
    height: 30px
  mascot-visor:
    backgroundColor: "{colors.inverse-surface}"
    textColor: "{colors.inverse-on-surface}"
    rounded: "{rounded.lg}"
  badge-success:
    backgroundColor: "{colors.success-container}"
    textColor: "{colors.success}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    padding: 2px 10px
  badge-warning:
    backgroundColor: "{colors.warning-container}"
    textColor: "{colors.warning}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    padding: 2px 10px
  notice-error:
    backgroundColor: "{colors.error-container}"
    textColor: "{colors.error}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.lg}"
    padding: 16px
  sql-drawer:
    backgroundColor: "{colors.surface-container}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.mono-metric}"
    rounded: "{rounded.md}"
    padding: 12px 16px
---

# TalentChain Optical Desk Design System

## Overview

**TalentChain Optical Desk** 是一套面向桌面端（≥1280px）的原生质感 AI 数智人才工作台，审美坐标锚定在 **Figma UI3 / Arc / Things 3 / macOS** 的浮岛空间感、**Linear / Raycast / Ashby** 的物理弹簧微交互、**Stripe Dashboard / Mercury / Hex** 的清透数据可视化，以及 **Notion / Craft / Manus / Intercom Fin** 的有温度 AI 伴随式体验。

全站彻底告别传统“灰框套白框”的拼凑式后台，由原创 App-Icon 级链核徽标（`TalentChain`）与五态光学几何小精灵 **「链灵 Lumi」** 贯穿品牌灵魂，让 AI 能力成为看得见、有呼吸感、可随时对话的桌面协作伙伴。

## Colors

一套极度克制、耐看且全链路满足 WCAG AA 对比度的三层光学色系：

- **冰浅空间底**（`{colors.surface-container-low}` `#f4f6fa`）：托起所有悬浮工作岛的环境基底，柔和无眩光。
- **纯净浮岛面**（`{colors.surface}` `#ffffff`）与 **次级微灰层**（`{colors.surface-container}` `#f8fafc`、`{colors.surface-container-high}` `#eef2f6`）：通过极细半透明光学边与双层柔和环境影实现原生桌面质感，绝不出现生硬黑框。
- **深海墨色文字**（`{colors.on-surface}` `#0f172a`）与 **沉稳板岩次字**（`{colors.on-surface-variant}` `#475569`）：带微妙冷蓝底调，比纯黑更温润、比普通灰更具高级感。
- **光学钴蓝主色**（`{colors.primary}` `#2563eb`）配 **晴空青微光**（`{colors.secondary}` `#0284c7`）与 **淡雾蓝容器**（`{colors.primary-container}` `#eff6ff`）：仅用于主行动按钮、焦点光环、激活态与数据主序（占屏 `< 8%`）。
- **语义状态色**：安全绿（`{colors.success}` `#047857` / `{colors.success-container}`）专用于 `SELECT_ONLY` 只读沙箱与达标反馈；警示琥珀（`{colors.warning}` / `{colors.warning-container}`）用于待审与温和提示；拦截红（`{colors.error}` `#b91c1c` / `{colors.error-container}`）专用于 SQLGlot 40004 非法写操作拦截与异常态。

## Typography

采用 **Inter**（中文回退 `'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', sans-serif`）承载界面与叙事正文，**JetBrains Mono** 承载 SQL 溯源语句、Token 消耗、耗时与统计指标。

- 页面标题使用 `{typography.headline-display}`（`24px / 600 / -0.4px`），沉稳清晰而不浮夸；
- 正文统一 `14px / 400 / 1.6`（`{typography.body-md}`），拒绝中文过细字重（禁止 `300`）；
- 所有人数、占比、得分、耗时、Token 数与表格数值列强制启用 `tabular-nums` 等宽对齐。

## Layout

采用 **Figma UI3 × Arc 浮岛式空间架构**：

- **外层空间**：`12px` 环绕留白将左侧导航岛（`236px` 浮岛圆角 `20px`）与右侧主内容区自然托起在 `{colors.surface-container-low}` 空间底上。
- **金丝雀核心页（AI 智能问数）**：采用 **Hex 对话画布 × Manus 步骤流** 结构——左侧 `260px` 历史快照浮岛（零消耗秒还原）+ 右侧居中聚焦问数坞（内置「链灵 Lumi」、支持 `⌘K` 聚焦与一键追问胶囊）+ Manus 透明推理步骤条 + `7:5` 双栏可视化画布（左：出版级定制 ECharts 与弹簧滑块 5 图型切换 + 折叠 SQL 溯源；右：Lumi 伴随式异常解读与 2x 高清 Word/PDF 导出）。
- **全站页面差异化蓝图**：人才台账（Ashby/Linear 浮岛台账 + `⌘K`）、人岗匹配（沉浸式能力光谱决策画布）、审批中心（Linear Inbox 分栏收件箱）、培训成长（Things 3 触感清脆打卡流）。

## Elevation & Depth

抛弃厚重黑框与突兀大阴影，统一使用**光学半透明边 + 双层柔和环境影**：

- **Level 0（空间底）**：`{colors.surface-container-low}`，无边框、无阴影；
- **Level 1（浮岛面）**：`{colors.surface}` + `1px solid rgba(15, 23, 42, 0.06)` + 双层环境影 `0 1px 2px rgba(15,23,42,0.04), 0 8px 24px -6px rgba(15,23,42,0.07)`；
- **Level 2（聚焦命令坞 / 浮层）**：微蓝光环边界 `rgba(37, 99, 235, 0.24)` + 弥散微光影 `0 4px 20px -6px rgba(37,99,235,0.16)`；
- **Level 3（深色光学材质）**：仅用于「链灵 Lumi」光学面罩（`{colors.inverse-surface}`）与高对比 Tooltip。

## Shapes

遵守**嵌套圆角递减法则（内圆角 = 外圆角 - 间距）**：

- 顶级浮岛容器：`{rounded.xl}`（`20px`）
- 问数输入坞与重点子面板：`{rounded.lg}`（`16px`）
- 按钮、导航激活项、SQL 抽屉：`{rounded.md}`（`12px`）
- 分段滑块内项、快捷按键帽：`{rounded.sm}`（`8px`）
- 状态徽章、示例问题胶囊：`{rounded.full}`（`9999px`）

## Motion & Micro-interaction

由 `motion`（Framer Motion）物理弹簧曲线驱动，脆爽、灵动、不拖泥带水：

- **共享元素滑块**：左侧导航激活背景与 5 种图表类型切换器使用 `layoutId` 弹簧滑动（`stiffness: 420, damping: 32`）；
- **浮岛与结果揭示**：新图表与 AI 洞察以轻微上移 + 淡入（`{motion.surface-enter}`）自然呈现，绝不生硬闪烁；
- **Lumi 5 态活体动效**：`idle` 轻呼吸眨眼（`{motion.mascot-breathe}`）、`thinking` 光环旋转扫描、`streaming` 光学声波律动、`celebrate` 弯眼星芒微庆、`empty/error` 温和歪头；
- **无障碍兜底**：严格遵守 `@media (prefers-reduced-motion: reduce)`，减弱动态偏好下所有循环与位移动画平滑归零。

## Voice & Content Strategy

- **语气**：敏锐、温和、像一位资深数智人才顾问。用准确数据说话，拒绝空洞口号与感叹号堆砌。
- **术语统一**：统一使用“智能问数”“只读安全沙箱”“结构异常研判”“历史快照”，不混用模糊近义词。
- **动作文案**：按钮采用结果导向动词短语（“安全问数”“导出高清 PDF”“展开 SQL 溯源”“追问此维度”），拒绝笼统的“提交”“确定”。
- **异常与空态**：SQLGlot 40004 拦截必须明确告知安全机制已生效且数据零风险；空态由 Lumi 给出可直接点击的高频统计示例。
- **数字格式**：日期使用 `YYYY-MM-DD`，数字与单位留空格（`142 ms`、`6 条聚合维度`）。

## Components

- **BrandLogo**：App-Icon 级圆角微光徽标（`40×40` / `34×34`），双交织链环 + 中心光学四芒晶核，悬浮时轻微上浮旋转 `2deg`。
- **LumiMascot**：原创 SVG 光学几何小精灵，支持 `idle / thinking / streaming / celebrate / empty` 五态平滑切换，全部色彩读取 CSS 语义令牌。
- **AskDataDock**：Hex/Raycast 风格居中聚焦问数坞，内嵌 Lumi 小精灵、支持 `⌘K` 全局快捷键一键聚焦、底部集成可点击的高频业务示例胶囊（含安全拦截体验用例）。
- **ManusReasoningStrip**：透明实时推理步骤胶囊条，分步展示 `意图检索 → 只读 SQL 生成 → SQLGlot 校验 → 聚合出图 → 异常解读`，支持一键中止。
- **PublicationChartIsland**：深度定制的 ECharts 出版级可视化画布——柱状图采用顶部大圆角柔光渐变柱，折线图配平滑渐变面积，饼图采用柔和间距圆环，悬浮 Tooltip 采用深海墨磨砂微卡片。

## Do's and Don'ts

### Do
- **Do** 用三层光学空间（空间底 + 纯白浮岛 + `rgba` 光学细边与双层轻影）营造原生桌面质感。
- **Do** 在关键 AI 交互节点联动「链灵 Lumi」的 5 个活体状态，赋予产品记忆点与情绪反馈。
- **Do** 让业务组件与 SVG 100% 读取 `tokens.css` 语义变量，通过 `talentchain/no-hardcoded-colors` 与 `@google/design.md lint` 双门禁。
- **Do** 为所有异步区域提供完整的骨架屏、流式步骤、可恢复错误态与可点击空态。

### Don't
- **Don't** 使用粗黑边框、刺眼荧光撞色、三层圆角卡片套娃或默认丑陋的 ECharts 网格样式。
- **Don't** 用纯文字或单字母方块敷衍 Logo，或在正式功能控件中使用系统 Emoji。
- **Don't** 在业务代码中写死任何 `#hex` / `rgb()` / `rgba()` 色值，或引入紫粉霓虹渐变。
- **Don't** 让动画超过 `350ms` 或阻断用户连续点击与键盘操作。
