# DESIGN-HUB.md — 真实产品工艺与品牌灵魂驱动的 AI UI 控制面（v3.0）

> **定位**：单文件自包含、零工具耦合的 UI 设计控制面，专治大模型做前端常见的四大顽疾：**配色奇怪、布局与动效老套、像零散拼凑的廉价感、没有品牌巧思与记忆点**。
> **v3.0 核心升级（彻底告别“套官网皮肤 + 一次性重做 10 页”）**：
> 1. **锚定真实软件，而非官网营销页**：用登录后的顶级桌面产品定义空间骨架与交互工艺，严禁拿营销落地页规范硬套业务工作台。
> 2. **注入品牌灵魂（Brand Craft & Delight）**：强制设计定制 SVG 图形 Logo、多状态活体 AI 吉祥物伙伴与每页招牌巧思，拒绝干瘪防御性模板。
> 3. **金丝雀单页死磕制（1-Page Canary Loop）**：严禁一口气重写全站；先精雕 1 个核心页面（真数据、真 Logo、真吉祥物、真弹簧动效）直到用户满意，再逐页推广。
> 4. **机器硬门禁（`@google/design.md` Linter）**：项目 `./DESIGN.md` 严格对齐 `google-labs-code/design.md` 官方 Schema，写完必过 Linter（0 errors / 0 warnings），自动锁死 WCAG AA 对比度与孤立 Token。

---

## 0. 快速触发口令（Quick Start）

- **新项目启动（`Init`）**：`@DESIGN-HUB.md Init 模式：按用户审美方向制定页面角色蓝图、定制 Logo 与 AI 吉祥物方案，生成通过 @google/design.md lint 的 DESIGN.md，并先打磨 1 个金丝雀核心页`
- **旧界面彻底焕新（`Rebuild`）**：`@DESIGN-HUB.md Rebuild 模式：冻结后端 API，先用金丝雀单页死磕 1 个核心页（含浮岛布局、真 Logo、AI 吉祥物与弹簧动效），我确认高级顺手后再推广全站`
- **参考图/源码逆向（`Reverse`）**：`@DESIGN-HUB.md Reverse 模式：从我提供的参考软件截图或现有源码提取空间、光学质感与色阶，生成标准 DESIGN.md`
- **单页精修与验收（`Polish` / `Audit`）**：`@DESIGN-HUB.md Audit 模式：对照顶级原生桌面工艺做对比度、拼凑感、动效与视觉细节巡检，并在真实浏览器截图闭环修复`

---

## 1. 审美总基调：真实软件工艺坐标（Product Craft Anchors）

> **第一原则**：配色、层次、动效与巧思全部对齐以下**真实高口碑桌面软件**（用户已确认的审美基准），**严禁滑向传统臃肿 OA 后台、花哨营销落地页或粗黑框拼凑风**。

| 工艺维度 | 锁定参照产品 | 必须提取的真实工艺灵魂 |
| :--- | :--- | :--- |
| **空间结构与原生质感** | **Figma UI3 · Arc · Things 3 · macOS** | **浮岛式空间布局（Floating Island）**：柔和微灰空间底托起纯白工作画布与悬浮导航/操作岛；多层柔和环境影 + 光学半透明微细边（`rgba` hairline），彻底消除“网页拼凑感” |
| **微交互与流体动效** | **Linear · Raycast · Ashby** | **物理弹簧动效（Spring Motion）**：共享元素滑块 Tab、平滑卡片/详情展开、全局 `⌘K` 快捷命令面板、微妙内高光与无框沉浸列表，交互响应脆爽流畅 |
| **配色与数据可视化** | **Stripe Dashboard · Mercury · Hex** | **清透高级配色**：干净冰白/温润浅灰中性梯 + 深海墨色主字 + 克制高质感的单一品牌色微光点缀；图表深度定制（去噪点网格、柔光面积渐变、精致交互 Tooltip、数字 `tabular-nums` 等宽对齐） |
| **温度、插画与 AI 存在感** | **Notion · Craft · Manus · Intercom Fin** | **有灵魂的伴随式 AI**：精致非幼稚的多状态 AI 吉祥物伙伴、像 Manus 一样透明灵动的实时任务推演流、像 Hex/Notion 一样自然顺手的内联交互与空状态小巧思 |

> **若需额外参考 `VoltAgent/awesome-design-md`**：仅允许用来查阅精确字阶或单个色阶灵感，**绝对禁止**直接照搬其营销首页的布局、80px 广告大字、粗黑描边或低对比度色值。

---

## 2. 品牌灵魂与记忆点规范（Brand Craft & Delight · 必填）

> 过去 AI 做的界面之所以“像拼出来的且毫无亮点”，是因为缺少统一的品牌视觉锚点。本控制面要求任何产品必须落盘以下 **3 项招牌工艺**：

### 2.1 定制 App-Icon 级 SVG 图形 Logo
- **红线**：严禁只用纯字体或“一个彩色方框里塞一个字母”充当 Logo。
- **标准**：设计一枚原创、精简、具备几何识别度与微光层次的 SVG 图形徽标（如交织链环、星轨菱形、双层光学叠片等，贴合项目隐喻），在侧栏、登录页与加载态保持统一品牌感，支持悬浮时的微妙动态反馈。

### 2.2 专属多状态 AI 吉祥物伙伴（Living AI Mascot）
- **定位**：不是幼稚贴纸，而是类似 **Notion 线条人物 / Intercom Fin / 极简几何光灵** 的高质感原创 SVG 角色（可为极简几何小精灵、光学星环生物或现代扁平拟人小助手），兼具亲和力与专业科技感。
- **必须具备 5 个活体交互状态**（通过轻量 SVG 变形 / CSS 关键帧 / Spring 动画驱动）：
  1. **`idle`（待机）**：极其克制的呼吸起伏或偶发眨眼，常驻对话坞或悬浮角标；
  2. **`thinking`（思考/检索）**：形态轻柔律动/星环旋转/微光扫描，配透明的实时推理步骤卡片（Manus 风格）；
  3. **`streaming`（输出/建议）**：柔和声波/光晕呼应，能以自然短句主动给出下一步建议；
  4. **`celebrate`（完成/高分匹配/审批通过）**：1 秒内的轻巧微庆动效（星点绽放或点头致意），不打断操作；
  5. **`empty / error`（空态/异常）**：温和歪头/耸肩的专属插画态，配清晰原因与一键恢复按钮，消灭冰冷白板。

### 2.3 页面级差异化蓝图（Page Archetype Map）
写代码前必须先为每个核心页面指定**不同的空间范式与至少 1 处招牌巧思**，严禁全站套用同一套 CRUD 模具：
- **台账/资源库类**（如人才库）→ **现代 ATS 浮岛工作台（Ashby / Linear 风）**：顶部集成 `⌘K` 语义命令条 + 流体过滤胶囊 + 沉浸列表与平滑展开详情面板（非生硬弹框）。
- **分析/匹配/决策类**（如人岗匹配）→ **沉浸式对比决策画布**：直观可视化对比（交互式能力光谱/雷达 + 可解释 AI 推演流 + 技能覆盖高亮）。
- **审批/待办类**（如审批中心）→ **极速分栏收件箱（Linear Inbox / Things 3 风）**：键盘上下切换、视觉清晰的变更前后对照、通过瞬间的清脆反馈动效。
- **AI 问数/知识库类** → **专注对话画布（Hex / Perplexity 风）**：AI 吉祥物主引导、流式步骤可视化、图表与源码/引文无缝同屏切换。

---

## 3. 视觉与动效精工铁律（Craft & Motion Discipline）

### 3.1 告别“配色奇怪”与“廉价拼凑感”
1. **三层通透空间法（禁止生硬粗框）**：
   - **空间底色（Canvas）**：柔和低饱和中性浅底（微暖或微冷，绝不用刺眼荧光底或死白配黑框）；
   - **浮岛工作面（Surface）**：纯净表面配合**极细半透明光学边**（如 `rgba(15, 23, 42, 0.06~0.08)`）+ **双层柔和环境影**（微弱近影勾勒边界 + 宽广浅远影托起悬浮感），呈现原生桌面软件的“一体化精致度”；
   - **品牌微光点缀（Accent）**：主色克制使用（占屏 `< 8%`），允许用极细腻的同色系微光渐变提升高级感，严禁高饱和撞色或五颜六色马卡龙标签泛滥。
2. **中文字体与数据对齐**：
   - 西文选用高质感几何/人文无衬线（`Inter` / `Geist` / `Plus Jakarta Sans`）配优质中文回退（`'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', sans-serif`）；
   - 中文正文严禁低于 `400` 字重；所有指标、分数、时间、人数强制 `font-variant-numeric: tabular-nums` 或等宽字体。
3. **图表与组件工艺**：
   - 严禁使用原生默认样式的 ECharts/表格/弹窗；图表必须定制配色、去冗余边框、加柔光渐变与精细 Tooltip；
   - 图标统一采用同线宽精细矢量图标（`Lucide` `1.5px` / `1.75px`），**严禁在正式功能按钮中使用系统 Emoji**。

### 3.2 告别“动画老套”
1. **优先引入物理弹簧动效**：Web React 项目推荐安装并使用 `framer-motion`（或同等 Spring 曲线），重点打磨 4 类高感知动效：
   - **共享元素切换**（`layoutId` 导航高亮条与 Tab 丝滑滑动）；
   - **浮岛/面板弹性入场与展开**（带克制阻尼的 `opacity + scale/translateY`，绝不生硬闪现）；
   - **触感微反馈**（按钮轻压回弹、Things 3 式打卡完成微弹、AI 吉祥物状态平滑过渡）；
   - **有节奏的内容揭示**（列表与 AI 推理步骤轻量交错出现，单次过渡控制在 `160ms–320ms`，绝不拖沓）。
2. **性能与无障碍红线**：只动画化 `transform`、`opacity`（及轻量 SVG 路径），全局必须响应 `@media (prefers-reduced-motion: reduce)`。

---

## 4. 金丝雀单页死磕执行 SOP（1-Page Canary Workflow）

无论是 `Init` 还是 `Rebuild`，**绝对禁止直接一口气改完所有页面**，必须严格走完以下 4 步门禁：

### Phase 1 · 视觉锚点与蓝图对齐（停下等确认）
1. 盘点业务路由与冻结后端 API 契约（`Rebuild` 模式严禁破坏任何已有接口与权限逻辑）。
2. 输出精炼方案给用户拍板：
   - **色彩与空间基调**（精确色阶 + 为什么耐看）；
   - **原创 SVG Logo 概念** + **AI 吉祥物角色设定**（形象隐喻 + 5 态表现）；
   - **《页面角色蓝图》**（每页不同的布局与招牌巧思）；
   - **选定 1 个最核心的「金丝雀页面」**（如人才台账或人岗匹配）。

### Phase 2 · 规范落盘与官方 Linter 硬门禁
1. 严格按第 5 节 `google-labs-code/design.md` 官方 Schema 生成 `./DESIGN.md`（必须包含 `motion` 与 `Voice & Content Strategy`）。
2. 运行 `@google/design.md lint ./DESIGN.md`，必须达到 **`0 errors, 0 warnings`**（自动拦截 WCAG AA < 4.5:1 对比度缺陷、孤立 Token 与非法属性）。

### Phase 3 · 金丝雀单页死磕打磨（核心闭环）
1. 在真实前端工程中**只构建/重构这 1 个金丝雀页面 + 公共浮岛壳 + 定制 SVG Logo + 活体 AI 吉祥物 + 弹簧动效**（接入真实后端数据，不画假样板）。
2. 在真实桌面浏览器（`1440×900` & `1280×800`）渲染截图并自查 5 项：
   - 配色是否通透耐看、毫无刺眼或奇怪感？
   - 边缘、阴影、留白是否一体化，彻底消灭“拼凑感”？
   - Logo 是否高级有记忆点？AI 吉祥物 5 种状态是否灵动自然？
   - 交互动画（切换、展开、命令坞、打卡/操作反馈）是否丝滑顺手？
   - `Loading / Streaming / Empty / Error` 四态是否完整且有设计感？
3. 交付给用户审阅；**若有不满意，只聚焦迭代这一页直到用户认可，绝不提前铺开其他页面**。

### Phase 4 · 黄金母页推广与全站验收
1. 将通过验收的金丝雀页沉淀为组件母本（Tokens + Shell + Motion Primitives + Mascot + Chart Theme）。
2. 依据《页面角色蓝图》**分批（每次 2~3 页）**差异化落地其余页面，每批完成后跑通 `lint / tsc / build` 与浏览器视觉检查，杜绝回归。

---

## 5. 项目 `./DESIGN.md` 官方 Schema 模板（100% 兼容 `@google/design.md lint`）

> 落盘 `./DESIGN.md` 时**严格遵守以下 10 段顺序与合法 YAML 键**（注意：所有 `letterSpacing` 必须带单位如 `0px` / `-0.4px`；`components` 仅使用官方合法子令牌 `backgroundColor / textColor / typography / rounded / padding / size / height / width`，边框与阴影统一写在正文语义段中，确保 Linter 零告警）：

````markdown
---
version: alpha
name: "<项目名称> Design System"
description: "<2~3 句概括空间质感、配色基调、品牌巧思（Logo + AI 吉祥物）与动效性格>"
colors:
  primary: "#..."
  on-primary: "#..."
  secondary: "#..."
  on-secondary: "#..."
  surface: "#..."
  on-surface: "#..."
  on-surface-variant: "#..."
  surface-container-low: "#..."
  surface-container: "#..."
  outline: "#..."
  outline-variant: "#..."
  error: "#..."
  on-error: "#..."
  error-container: "#..."
typography:
  headline-display:
    fontFamily: "<Sans Stack>"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.5px
  headline-md:
    fontFamily: "<Sans Stack>"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: -0.2px
  body-md:
    fontFamily: "<Sans Stack>"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0px
  label-md:
    fontFamily: "<Sans Stack>"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: 0.2px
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
  lg: 24px
  xl: 32px
motion:
  state-change:
    duration: 140ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0.8, 0.2, 1)
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.4, 0, 1, 1)
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 0px 16px
  surface-island:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.xl}"
    padding: 20px
---

# <项目名称> Design System

## Overview
<真实产品参照坐标、目标用户情绪、浮岛空间感、Logo 隐喻与 AI 吉祥物角色定位>

## Colors
<按画布/浮岛/墨色/品牌微光/语义状态解释各色角色与 WCAG AA 对比度边界，用 {colors.*} 引用令牌>

## Typography
<西文+中文回退字族、字阶层次、tabular-nums 等宽数字规则>

## Layout
<浮岛工作台结构、核心页面差异化蓝图（Page Archetype Map）、留白与 4px/8px 栅格节奏>

## Elevation & Depth
<光学半透明细边 + 双层柔和环境影的层级规范，禁止粗黑框与廉价厚阴影>

## Shapes
<圆角家族层级（浮岛大圆角、控件中圆角、标签胶囊）与嵌套递减法则（内圆角 = 外圆角 - 间距）>

## Motion & Micro-interaction
<物理弹簧曲线、共享元素 Tab 滑块、AI 吉祥物 5 态动画、prefers-reduced-motion 兜底>

## Voice & Content Strategy
<产品语气、统一术语表、结果导向动词按钮文案、空/错/加载文案规范、数字与日期格式>

## Components
<App-Icon 级 SVG Logo、多状态 AI 吉祥物、⌘K 命令坞、定制图表主题与核心业务组件配方>

## Do's and Don'ts
<针对本项目的正面招牌工艺（Do）与硬性禁令（Don't）>
````
