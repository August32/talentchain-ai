---
version: alpha
name: QiMai Optical Desk (启脉智才)
description: 锚定 Apple Liquid Glass、Stripe Dashboard、Figma UI3、Linear 与 Things 3 的原生桌面级 AI 数智人才工作台。三层通透光学空间（冰浅底色 + 纯白浮岛 + 浅岩蓝轻盈导航 + 精密光学钴蓝），配备原创蓝青三阶星光徽标「启脉」、五态光学猫头鹰吉祥物「智羽小枭」与物理弹簧微动效。
colors:
  primary: "#1d4ed8"
  on-primary: "#ffffff"
  primary-container: "#e8f0fe"
  on-primary-container: "#1d4ed8"
  secondary: "#0284c7"
  on-secondary: "#ffffff"
  surface: "#ffffff"
  on-surface: "#0f172a"
  on-surface-variant: "#334155"
  surface-container-low: "#eef2f7"
  surface-container: "#f6f8fc"
  surface-container-high: "#e7edf5"
  inverse-surface: "#2b3c56"
  inverse-on-surface: "#f8fafc"
  outline: "#94a3b8"
  outline-variant: "#cbd5e1"
  error: "#b91c1c"
  on-error: "#ffffff"
  error-container: "#fee2e2"
  success: "#047857"
  success-container: "#e6f7f0"
  warning: "#b45309"
  warning-container: "#fef3c7"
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
  sm: 5px
  md: 8px
  lg: 10px
  xl: 12px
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
    backgroundColor: "{colors.inverse-surface}"
    textColor: "{colors.inverse-on-surface}"
    typography: "{typography.mono-metric}"
    rounded: "{rounded.md}"
    padding: 12px 16px
---

# 启脉智才（QiMai Optical Desk）Design System

## Overview

**启脉智才（QiMai Optical Desk）** 是一套面向桌面端（≥1280px，100% 缩放舒适呼吸感）的原生质感 AI 数智人才工作台，审美坐标锚定在 **Apple Liquid Glass / Figma UI3 / Things 3 / macOS** 的通透浮岛空间感、**Linear / Raycast / Cult UI** 的物理弹簧微交互、**Stripe Dashboard / Hex** 的清透数据可视化，以及有温度的 AI 伴随式体验。

全站彻底告别传统“灰框套白框”的拼凑式后台，由原创蓝青三阶星光徽标（**启脉**）与五态光学猫头鹰吉祥物 **「智羽小枭」** 贯穿品牌灵魂，前端全部文案严格遵循**终端业务用户视角（去技术化）**，让 AI 能力成为看得见、有呼吸感、自然易懂的桌面协作伙伴。

## Colors

一套克制轻盈、耐看且全链路满足 WCAG AA 对比度的三层光学色系（唯一真理源见 `frontend/src/styles/tokens.css`）：

- **冰浅空间底**（`{colors.surface-container-low}` `#eef2f7`）：托起所有悬浮工作岛的环境基底，柔和无眩光。
- **纯净浮岛面**（`{colors.surface}` `#ffffff`）与 **次级微灰层**（`{colors.surface-container}` `#f6f8fc`、`{colors.surface-container-high}` `#e7edf5`）：通过极细半透明光学边与双层柔和环境影实现原生桌面质感，绝不出现生硬黑框。
- **浅岩蓝导航锚点**（`#2b3c56` → `#354968`）：取代厚重纯黑侧栏，在轻盈通透的同时维持清晰的导航层级与 WCAG 高对比度。
- **深海墨色文字**（`{colors.on-surface}` `#0f172a`）与 **沉稳板岩次字**（`{colors.on-surface-variant}` `#334155`）：带微妙冷蓝底调，温润耐看。
- **光学钴蓝主色**（`{colors.primary}` `#1d4ed8`）配 **晴空青微光**（`{colors.secondary}` `#0284c7`）与 **蓝青品牌渐变**（`#1d4ed8 → #0284c7 → #0d9488`）：用于主行动按钮、品牌徽标、焦点光环与数据主序。
- **苹果风晶透液态玻璃（登录舞台）**：明亮冰川天青 × 浅海珠光流动折射底场 + 高饱和晶透毛玻璃（`blur(28px) saturate(195%)`）+ 白色高光折边与深墨清晰字色。
- **轻柔浅色表格头像（`PersonaAvatar`）**：采用低饱和浅底（浅冰蓝/浅薄荷/浅薰衣草/浅暖米/浅岩灰）+ 同色深墨字 + `1px` 细边，默认无右下角角标杂噪。
- **语义状态色**：安全绿（`{colors.success}` `#047857`）专用于只读安全保护与达标反馈；警示琥珀（`{colors.warning}`）用于待审与温和提示；拦截红（`{colors.error}` `#b91c1c`）专用于非法写操作拦截与异常态。

## Typography

采用 **Inter**（中文回退 `'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', sans-serif`）承载界面与叙事正文，**JetBrains Mono** 承载统计指标与单据编号；`≤1480px` 屏幕自动启用 `13px` 根字号保证 100% 缩放下的清爽密度与呼吸感。

- 页面标题使用 `{typography.headline-display}`（`24px / 600 / -0.4px`），沉稳清晰而不浮夸；
- 正文统一 `14px / 400 / 1.6`（`{typography.body-md}`），拒绝中文过细字重（禁止 `300`）；
- 所有人数、占比、得分、耗时与表格数值列强制启用 `tabular-nums` 等宽对齐。

## Layout

采用 **Figma UI3 × Arc 浮岛式空间架构**：

- **外层空间**：`12px` 环绕留白将左侧浅岩蓝分组导航岛（`196px` 展开 / `64px` 收起，分「人才全周期 / 智能决策 / 协同治理」三组，隐藏原生滚动条轨道、`1280×720` 下零溢出）与右侧主内容区自然托起在 `{colors.surface-container-low}` 空间底上。
- **登录页（`5:7` 精致双浮岛 `1040px` 居中）**：左侧为小巧精致的**苹果风 Liquid Glass 自动播放层叠卡片舞台**（4 组带独立微动效的业务场景卡 + 底部极简胶囊进度圆点，无冗余翻页/播放键）；右侧为宽敞留白的账密登录浮岛，底栏集成 **Cult UI `FloatingPanel`** 收纳四角色体验测试账号，点击后毛玻璃虚化背景并平滑弹出选择。
- **金丝雀核心页（智能问数台）**：左侧历史快照浮岛 + 右侧居中聚焦问数坞（内置「智羽小枭」、支持 `⌘K` 聚焦与高频示例胶囊）+ 透明推理步骤条 + `7:5` 双栏可视化画布（左：出版级 ECharts 5 图型切换 + 可折叠查询溯源；右：小枭伴随式异常解读与高清 Word/PDF 导出）。
- **全站页面差异化蓝图**：人才台账（浮岛台账 + 全局后台持久化批量上传进度坞 + 批量操作浮坞 + 录用入职弹窗）、人岗匹配（能力光谱决策画布）、审批中心（Linear Inbox 分栏收件箱 + 重复档案逐字段水平对照与「仅看差异」筛选）、培训成长（触感清脆打卡流）。

## Elevation & Depth

抛弃厚重黑框与突兀大阴影，统一使用**光学半透明边 + 双层柔和环境影**：

- **Level 0（空间底）**：`{colors.surface-container-low}`，无边框、无阴影；
- **Level 1（浮岛面）**：`{colors.surface}` + `1px solid rgba(15, 23, 42, 0.105)` + 双层环境影；
- **Level 2（聚焦命令坞 / Cult UI FloatingPanel 浮层）**：微蓝光环边界 `rgba(37, 99, 235, 0.32)` + 弥散微光影；
- **Level 3（浅岩蓝光学材质）**：用于侧栏锚点、批量操作悬浮坞与「智羽小枭」光学眼罩。

## Shapes

遵守**克制利落的嵌套圆角递减法则**（全面收紧一档，拒绝过度肥圆）：

- 顶级浮岛容器、侧栏、弹窗、抽屉：`{rounded.xl}`（`12px`）
- 问数输入坞、提示条、主按钮：`{rounded.lg}`（`10px`）
- 输入框、下拉框、导航激活项、Logo 容器：`{rounded.md}`（`8px`）
- 微标签、分段滑块内项、小头像：`{rounded.sm}`（`5px`）
- 状态徽章、胶囊进度点：`{rounded.full}`（`9999px`）

## Motion & Micro-interaction

由 `motion`（Framer Motion）物理弹簧曲线驱动，脆爽、灵动、不拖泥带水：

- **共享元素滑块与变形**：左侧导航激活背景、图表切换器以及登录页 **Cult UI `FloatingPanel`** 均使用 `layoutId` 弹簧滑动与变形；
- **登录页 4 组场景卡独立微动效**：光学扫描光带 + 数值跳升 + 液态能量条充能 + 柱状图依次拔起 + 左右对照卡片滑入；
- **智羽小枭 5 态活体动效**：`idle` 轻呼吸眨眼、`thinking` 光环旋转扫描、`streaming` 胸口三阶脉冲同步律动、`celebrate` 双翼扑扇与弯眼微庆、`empty/error` 温和歪头；
- **无障碍兜底**：严格遵守 `@media (prefers-reduced-motion: reduce)`，减弱动态偏好下所有循环与位移动画平滑归零。

## Voice & Content Strategy

- **业务去技术化铁律**：前端所有面向 HR、管理层与员工的静态文案**禁止出现** `LangGraph / Milvus / Vanna / SQLGlot / HITL / RBAC / RAG / Dify / Prompt / Token / PostgreSQL / MySQL / Redis / 标量 / 切片 / 软删 / SELECT_ONLY / archive_parser / Desktop SPA` 等底层技术词汇与原始英文字段名，一律转译为自然清晰的政企人力资源业务语言。
- **语气**：敏锐、温和、像一位资深数智人才顾问。用准确数据说话，拒绝空洞口号与感叹号堆砌。
- **动作文案**：按钮采用结果导向动词短语（“开始 AI 解析入库”“办理录用入职”“导出高清 PDF”“查看查询溯源”“一键批准并生效”）。
- **异常与空态**：只读安全拦截必须明确告知安全机制已生效且数据零风险；空态由「智羽小枭」给出可直接点击的高频业务示例。

## Components

- **BrandLogo**：**启脉（QiMai）** 原创蓝青渐变圆角徽标，内置「三阶跃升能量柱 + 启明星光」SVG 图形。
- **LumiMascot（智羽小枭）**：原创五态光学猫头鹰 SVG 吉祥物（标志性耳羽簇 + 双圆光学眼罩 + 暖琥珀小喙 + 胸口三阶脉冲徽章 + 灵动双翼），100% 读取 CSS 语义令牌。
- **PersonaAvatar**：轻柔浅色胶囊头像（表格内固定 `28×28px` 单行居中、默认关闭角标图标），按角色/岗位低饱和配色区分。
- **FloatingPanel（Cult UI）**：基于 `@cult-ui/floating-panel` 的复合变形浮层组件，提供背景 `blur(4px)` 虚化、触发器到面板的共享 `layoutId` 弹簧变形与 `Esc`/外部点击收起。
- **GlobalResumeUploadDock**：基于全局 Zustand + `sessionStorage` 的跨页后台解析悬浮进度条，支持切换菜单或刷新页面后持续轮询并自动刷新人才列表。
- **PublicationChartIsland**：深度定制的 ECharts 出版级可视化画布，支持柱状/饼图/折线/雷达/明细表零请求切换与高清图文导出。

## Do's and Don'ts

### Do
- **Do** 用三层通透光学空间（冰浅底 + 纯白浮岛 + 浅岩蓝轻盈侧栏）营造高呼吸感原生桌面体验。
- **Do** 严格站在 HR / 管理层 / 员工的业务视角撰写界面文案，保持 0 技术黑话。
- **Do** 让业务组件与 SVG 100% 读取 `tokens.css` 语义变量，通过 `talentchain/no-hardcoded-colors` 校验。
- **Do** 为所有异步区域提供完整的骨架屏、流式步骤、可恢复错误态与可点击空态。

### Don't
- **Don't** 使用厚重纯黑侧栏、过度肥大圆角（`>12px`）、深重杂乱角标头像或生硬黑框。
- **Don't** 在前端界面暴露底层技术架构名、原始英文字段 key 或服务器本地文件路径。
- **Don't** 在业务代码中写死任何 `#hex` / `rgb()` / `rgba()` 色值，或引入紫粉霓虹渐变。
- **Don't** 让动画阻断用户连续点击与键盘操作。
