# DESIGN-HUB.md — 真实产品工艺与品牌灵魂驱动的 AI UI 控制面（v3.2）

> **定位**：单文件自包含、零工具耦合、可跨项目复用的 AI UI 设计控制面，专治大模型做前端的四大顽疾：**配色奇怪发飘、布局与动效老套/看不见、拼凑廉价感、缺少品牌灵魂与人因巧思**。
> **适用范围**：开箱即用于 **PC Web 桌面工作台 / AI Agent 平台 / SaaS / 数据看板 / B 端效率工具**；若用于移动端或品牌营销站，仅需替换第 1 节参照坐标，其余流程、灵魂规范与门禁全通用。
> **v3.2 核心支柱**
> 1. **锚定真实软件 + 明暗分量对撞**：用顶级桌面软件定义骨架，以「深色锚点 × 瓷白浮岛」建立建筑级视觉重量，严禁漂浮发轻的白纸感与营销落地页套壳。
> 2. **注入品牌灵魂（Brand Craft & Delight）**：强制落盘原创 App-Icon SVG Logo、5 态活体 AI 吉祥物、差异化角色/岗位头像与每页专属巧思。
> 3. **金丝雀单页死磕制（1-Page Canary Loop）**：严禁一口气重写全站；先用真实数据精雕 1 个核心页到用户满意，再分批（2~3 页）差异化推广。
> 4. **肉眼可见动效 + 工程硬门禁**：动效必须可感知且不被重渲染打断；`./DESIGN.md` 必过 `@google/design.md lint`（0 errors / 0 warnings），代码层配 `no-hardcoded-colors` Lint 防色值漂移。
> 5. **跨站选款**。按业务场景比较多家组件库，用可操作的预览说明差异，记录用户逐项选择的结果，详见 §3.5。

---

## 0. 快速触发口令（Quick Start）

- **新项目启动（`Init`）**：`@DESIGN-HUB.md Init 模式：按用户审美方向制定页面角色蓝图、定制 Logo 与 AI 吉祥物方案，生成通过 @google/design.md lint 的 DESIGN.md，并先打磨 1 个金丝雀核心页`
- **旧界面彻底焕新（`Rebuild`）**：`@DESIGN-HUB.md Rebuild 模式：冻结后端 API，先用金丝雀单页死磕 1 个核心页（含深色锚点浮岛、真 Logo、AI 吉祥物与弹簧动效），我确认高级顺手后再分批推广全站`
- **参考图/源码逆向（`Reverse`）**：`@DESIGN-HUB.md Reverse 模式：从我提供的参考软件截图或现有源码提取空间、光学质感与色阶，生成标准 DESIGN.md`
- **单页精修与验收（`Polish` / `Audit`）**：`@DESIGN-HUB.md Audit 模式：对照顶级原生桌面工艺做对比度、分量感、动效可见性与人因细节巡检，并在真实浏览器双视口闭环修复`
- **组件选款（`Select`）**　`@DESIGN-HUB.md Select 模式，按 §3.5 跨站筛选 3～5 款，附现状、可操作预览、取舍和推荐理由，允许逐项保留旧版。`

---

## 1. 审美总基调：真实软件工艺坐标（Product Craft Anchors）

> **第一原则**：配色、层次、动效与巧思全部对齐以下**真实高口碑桌面软件**，**严禁滑向传统臃肿后台、花哨营销落地页或粗黑框拼凑风**。（若做非桌面工作台项目，可在 Phase 1 先替换下表参照软件再开工。）

| 工艺维度 | 锁定参照产品 | 必须提取的真实工艺灵魂 |
| :--- | :--- | :--- |
| **空间结构与材质分量** | **Figma UI3 · Arc · Things 3 · macOS** | **深色锚点 × 浮岛工作面**：深色结构锚点（深曜石侧栏 / 关键摘要锚点卡 / 深色代码终端）压住视觉重心；柔和低饱和空间底托起纯白浮岛，浮岛配顶部 `1px` 白色内高光（`inset 0 1px 0`）+ 光学半透明微细边 + 双层扎实环境影 |
| **微交互与流体动效** | **Linear · Raycast · Ashby** | **可感知物理弹簧动效**：高对比共享元素滑块 Tab、平滑面板展开、滚动常驻的底部深色悬浮批量命令坞、KPI 卡片微浮联动、全局 `⌘K` 快捷命令面板 |
| **配色与数据可视化** | **Stripe Dashboard · Mercury · Hex** | **克制饱满配色 + 出版级图表**：冰灰/暖灰空间底 + 深海墨色字阶 + 沉稳单一品牌主色（占屏 `< 8%`）；图表去噪点网格、加柔光渐变与均值/中心汇总细节、支持切换图型时的真实数据生长动画、`tabular-nums` 等宽对齐 |
| **温度、插画与 AI 存在感** | **Notion · Craft · Manus · Intercom Fin** | **有灵魂的伴随式 AI**：精致非幼稚的多状态 AI 吉祥物、透明的实时推理步骤卡片、内联确认交互与有温度的空态引导 |

> **关于 `VoltAgent/awesome-design-md`**：仅允许查阅精确字阶或单个色阶灵感，**严禁**照搬其营销首页布局、80px 广告大字、粗黑描边或低对比度色值。

---

## 2. 品牌灵魂与记忆点规范（Brand Craft & Delight · 必填）

### 2.1 定制 App-Icon 级 SVG 图形 Logo
- **红线**：严禁纯字体或“彩色方框塞一个字母”充当 Logo。
- **标准**：设计一枚原创、精简、具几何识别度与高光层次的 SVG 图形徽标（贴合产品隐喻），在侧栏、登录页与加载态保持统一品牌感，支持悬停轻反馈。

### 2.2 专属多状态 AI 吉祥物伙伴（Living AI Mascot）
- **定位**：类似 **Notion 线条人物 / Intercom Fin / 光学几何小精灵** 的高质感原创 SVG 角色（非幼稚贴纸），须具备 **5 个活体交互状态**（SVG / CSS 关键帧 / Spring 驱动）：
  1. **`idle`（待机）**：克制呼吸起伏或偶发眨眼，常驻命令坞或品牌角标；
  2. **`thinking`（思考/检索）**：星环旋转/微光扫描，配 Manus 风格实时推演步骤条；
  3. **`streaming`（流式输出）**：声波/光晕呼应，与流式输出节奏同步；
  4. **`celebrate`（完成/高分/通过）**：1~2 秒轻巧微庆动效（星点绽放或点头致意），不打断操作；
  5. **`empty / error`（空态/异常）**：温和歪头/提示态，配清晰原因与一键恢复入口。

### 2.3 差异化身份头像与页面角色蓝图
- **身份视觉区分**：多角色/多岗位列表**严禁所有人共用同一种浅色圆圈头像**，应建立统一 `PersonaAvatar` 组件，按系统角色或岗位序列自动匹配色阶渐变与右下角语义微图标角标（如管理员-深曜石盾牌、高管-琥珀金皇冠、运营/HR-钴蓝人群、研发/数据-翡翠青代码/库）。
- **页面级差异化蓝图（Page Archetype Map）**：写代码前为每个核心页面指定**不同的空间范式与至少 1 处招牌巧思**，严禁全站套同一套 CRUD 模具：
  - **台账/资源库类** → **Ashby × Linear 浮岛工作台**：交互式 KPI 联动带 + AI 命令坞 + 弹簧分段筛选 + 勾选后从视口底部弹出的深色悬浮批量操作坞 + 滑出式详情抽屉。
  - **分析/匹配/决策类** → **沉浸式对比决策画布**：左侧深色目标锚点卡（席位/门槛一目了然）+ 右侧光学得分圆环（`ScoreRing`）排行榜 + 可解释雷达叠加抽屉。
  - **审批/待办类** → **Linear 极速分栏收件箱**：左队列弹簧高亮轨 + 右深色研判锚点头 + 变更前后中文化字段对比 + 原位边改边批底栏（告别反复开关弹窗）。
  - **学习/打卡/任务类** → **Things 3 质感打卡工作台**：左深色诊断锚点 + 右触感打卡清单与动态进度条 + 数学居中双列轨道里程碑时间轴。
  - **AI 问数/知识库类** → **Hex / Perplexity 对话画布**：AI 吉祥物主引导 + 图表/明细表/深色 SQL 或原文引用同屏无缝切换。

---

## 3. 视觉、动效与人因精工铁律（Craft, Motion & Ergonomics）

### 3.1 视觉分量感与零廉价拼凑
1. **深浅对撞 + 三层通透空间**：
   - **视觉锚点（Dark Anchor）**：用深色高质感材质（如深曜石侧栏、目标锚点卡、代码终端、悬浮批量操作坞）压住重心，防止全屏纯白显得轻飘；
   - **空间底色（Canvas）** 与 **浮岛面（Surface）** 保持清晰明度阶差（如 `#EAEFF6` 托起 `#FFFFFF`），浮岛统一配 `inset 0 1px 0` 顶边内高光 + 极细光学边（`rgba(15,23,42,0.08~0.11)`）+ 双层环境影；
   - **品牌主色克制使用（`< 8%`）**：允许用细腻同色系深浅渐变增强立体感，严禁高饱和撞色或五颜六色标签泛滥。
2. **数据可视化与明细表饱满度**：
   - 严禁原生默认 ECharts 样式；图表必定制调色盘、圆角轨道、均值参考线/圆环中心汇总与精致暗色 Tooltip；
   - **明细表视觉规范**：禁止只放一根小细条加下方大片空白——须自动映射人性化中文表头，顶部配**结构占比总览堆叠条**，数值列用**全宽渐变数据条**，底部补**汇总/合计行（`tfoot`）**，并去掉多余固定最小高度留白。
3. **字体与精密几何对齐**：
   - 西文几何无衬线（`Inter` / `Geist`）配优质中文回退（`'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', sans-serif`）；正文不低于 `400` 字重；所有指标/时间/分值强制 `tabular-nums`；
   - **精密轨道对齐**：时间轴、步骤条严禁使用 `border-l` + 负像素偏移（极易肉眼错位或首尾出头），强制使用 `grid-cols-[40px_1fr]` 双列居中轨道 + 语义图标徽章；
   - 图标统一使用同线宽矢量图标（`Lucide` `1.5px` / `1.75px`），**严禁在正式 UI 控件中使用系统 Emoji**。

### 3.2 可感知动效与防干扰铁律
1. **动效必须“肉眼清晰可见”**：
   - Web React 优先使用官方新包 `motion`（`motion/react`），严禁只做过硬阻尼导致像瞬间闪切；
   - **弹簧滑块 Tab**：使用**高对比强调色滑动胶囊** + 适度回弹弹簧（`stiffness: 300–340, damping: 22–25`）+ `<LayoutGroup>` 隔离 + 滑块必加 `pointer-events-none`；**切换筛选时采用静默局部过渡，严禁重刷整页骨架屏打断滑块动画**；
   - **图表数据生成动画**：封装图表组件时，`ResizeObserver` 必须记录初始宽高，**仅在尺寸真实变化时调用 `resize()`**（避免首帧初始回调瞬间打断 ECharts 入场生长动画）；切换图型时用动态 `key` 重新挂载并取消外层 `opacity: 0` 遮挡；
   - **有语义的克制微交互**：优先打磨高频功能点的触感反馈（KPI 卡片悬停微浮 + 顶边微光 + 点击联动筛选、双色摇摆铃铛、渐变流动在线态胶囊、物理拨动开关、滚动常驻的视口底部深色悬浮批量操作坞）；**严禁添加华而不实的全局噱头特效**（如全屏鼠标跟随光源）。
2. **性能与无障碍红线**：只动画化 `transform`、`opacity` 与轻量 SVG 路径，全局必响应 `@media (prefers-reduced-motion: reduce)`。

### 3.3 人因防呆与零裸露数据铁律
1. **零生硬浏览器弹窗**：严禁 `window.confirm` / `window.alert`；删除与危险操作一律用**内联弹簧确认条**（卡片内展开确认与取消，确认后平滑收起退场）。
2. **零静默高价值操作**：触发 AI 生成、批量派发或写入草稿的按钮，严禁点完静默发请求无明显反馈——必须提供**「生成前预览确认 + 生成后明确结果单号与下一步直达 CTA + 实时同步全站未读/待办角标」**。
3. **零原始 ID/字段裸露**：严禁把 `ID 1`、`highest_education`、`cnt` 等数据库原始值直接展示给业务用户，必须关联映射真实姓名/部门/中文列名。
4. **角色权限防误触**：对当前角色无权执行的操作（如管理员查看他人待考卷/待打卡课），展示清晰的只读状态徽章，而非可点击却报 `403` 的按钮。

### 3.4 工程硬门禁配方（防代码漂移）
- **零硬编码色值 ESLint 规则**：所有色值、渐变、阴影收口到 `tokens.css` / `index.css`，推荐在 `eslint.config.js` 增加自定义规则拦截 `.ts/.tsx` 中的 `#hex` / `rgb()` / `hsl()` 字面量。
- **1280px 桌面防溢出**：所有 CSS Grid 子列（`aside` / `section` / `col-span-*`）必须带 `min-w-0`，防止图表与宽表在 `1280×800` 视口撑出横向滚动条。

### 3.5 开源组件先选款后适配铁律（Source-First Component Sourcing）

**Standard 沿用的已选组件（Q78）**　四角色工作台、分栏登录、人才画像抽屉、多人叠加雷达、智能分析分栏、制度引用、测评进度卡和青脉小呱采用已确认新版。快捷问数和人岗匹配圆环排名沿用旧版。以 Lite 标签中的实际页面为对照。新增组件仍按本节选款。

新增或美化组件、改变交互方案时，先检索现成开源组件，给用户选款后再实施。禁止跳过选款从零手写。已确认的款式直接沿用。修复滚动、遮挡、溢出或键盘焦点等问题时，只要保留已选交互，就无需重复选款。

#### 3.5.1 按场景检索

| 来源 | 适用场景 | 如何使用 |
| --- | --- | --- |
| [21st.dev](https://21st.dev/) | 任务卡、状态反馈、搜索 | 从[测评进度卡](https://21st.dev/@emiralbayrak038/components/task-progress-card)等具体作品进入，逐项核对作者、源码和许可 |
| [Kokonut UI](https://kokonutui.com/docs) | AI 对话、引用、抽屉、工作台 | 在[行内引用](https://kokonutui.com/docs/ai/ai-citations)等示例中实测展开、关闭和键盘操作 |
| [SuperOPC](https://www.superopc.app/design) | 工作台构图、卡片层级、进度反馈 | 对照界面案例确定首屏重点 |
| [Collect UI](https://collectui.com/) | 登录、个人档案、表单、空状态 | 比较信息顺序与主操作位置 |
| [StyleKit](https://www.stylekit.top/zh/styles) | SaaS、后台、数据看板的整体风格 | 比较密度、明暗和分区，最终使用项目令牌 |
| [Mantine UI](https://ui.mantine.dev/category/tables/) · [Tremor](https://www.tremor.so/docs/visualizations/bar-list) | 对比表、固定表头、排序横条 | 用长姓名、并列值、缺失数据检验可读性 |
| [Aceternity UI](https://ui.aceternity.com/components/timeline) · [shadcn/ui](https://ui.shadcn.com/charts/radar) | 成长时间线、多人雷达 | 参考交互结构，优先复用项目现有图表和基础组件 |

SuperOPC、Collect UI 和 StyleKit 用于寻找视觉参考。图库截图、站点首页、付费专属示例和授权不明的作品均不计入开源候选。还可按场景检索 Prompt Kit、Vercel AI Elements、Cult UI、Magic UI。表中链接是检索起点，不能替代当次核验。

#### 3.5.2 比较、确认和验收

1. **先说明要解决的问题。** 写明角色、当前截图或操作路径、最重要的任务，以及需保留的行为。例如阅读长解读时，图表和提问框应持续可见。
2. **跨站比较。** 每个需要选款的组件检索至少两个来源，优先从不同站点提供 **3～5 个可在线预览的开源候选**。若合格款式集中在同一站，说明其他来源不适用的原因。不要用同一组件换色凑数，也不要因项目使用 shadcn/ui 就只查该站。
3. **先核验再推荐。** 打开具体示例，检查核心交互、源码、许可证及新增依赖。每款给出名称、直达预览、来源与许可、交互差异、适配成本和取舍。标出推荐款并解释它如何改善当前任务。无法操作的链接换掉，未经许可不复制代码或素材。
4. **停下等待用户选款。** 多页面时按模块列出 A/B/C 等候选，另列「保留现状」。支持整套采用推荐或逐项混选。用户明确选择后记录所选链接和保留行为，同一范围不重复询问。整体风格确认不等同于逐项选款。
5. **适配并对照验收。** 复核选中组件的结构与动效，保留许可要求，沿用 React、Tailwind、项目基础组件和 ECharts。用 `tokens.css` 和中文业务文案适配，检查键盘焦点、对比度、`prefers-reduced-motion`、长内容及 AI 各状态。按 §4 双视口验收，同角色、同数据对照新旧截图，注明差异和回退点。

---

## 4. 金丝雀单页死磕执行 SOP（1-Page Canary Workflow）

无论是 `Init` 还是 `Rebuild`，**绝对禁止直接一口气改完所有页面**，严格走完以下 4 步门禁：

### Phase 1 · 视觉锚点与蓝图对齐（停下等确认）
1. 盘点业务路由并冻结后端 API 与权限契约（`Rebuild` 模式零后端回归）。
2. 输出精炼方案给用户拍板：色彩与明暗分量基调、原创 SVG Logo 概念、5 态 AI 吉祥物设定、《页面角色蓝图》，以及选定 **1 个核心金丝雀页面**。

### Phase 2 · 规范落盘与官方 Linter 硬门禁
1. 按第 5 节 `google-labs-code/design.md` 官方 Schema 生成 `./DESIGN.md`（含 `motion` 与 `Voice & Content Strategy`）。
2. 运行 `@google/design.md lint ./DESIGN.md`，必须达到 **`0 errors, 0 warnings`**（自动拦截 WCAG AA < 4.5:1 对比度缺陷、孤立 Token 与非法属性）。

### Phase 3 · 金丝雀单页死磕打磨（核心闭环）
1. 在真实工程中**只重构这 1 个金丝雀页 + 公共深色浮岛壳 + 定制 Logo + 活体 AI 吉祥物 + 弹簧动效**（接真实后端数据，不做假样板）。
2. 在真实桌面浏览器（仅 `1920×1080` 分辨率、`100%` 浏览器缩放）实测核验：配色分量感、边缘阴影一体化、Logo 与吉祥物 5 态、滑块/图表/删除等动效肉眼可见性、零 Console 报错与零横向溢出、`Loading / Streaming / Empty / Error` 四态完整。
3. 交付用户审阅；**有不满意只聚焦迭代该页直到用户认可，绝不提前铺开其他页面**。

### Phase 4 · 黄金母页分批推广与全站验收
1. 沉淀黄金母页组件库（Tokens + Obsidian/Porcelain Primitives + Logo + Mascot + ScoreRing + PersonaAvatar + EChartBox）。
2. 按《页面角色蓝图》**分批（每次 2~3 页）**差异化落地其余页面，每批必过 `lint / tsc / build` 与双视口浏览器实测。

---

## 5. 项目 `./DESIGN.md` 官方 Schema 模板（100% 兼容 `@google/design.md lint`）

> 落盘 `./DESIGN.md` 时**严格遵守以下 10 段顺序与合法 YAML 键**（注意：所有 `letterSpacing` 必须带单位如 `0px` / `-0.4px`；`components` 仅用官方合法子令牌 `backgroundColor / textColor / typography / rounded / padding / size / height / width`，边框与阴影写在正文语义段中，确保 Linter 零告警）：

````markdown
---
version: alpha
name: "<项目名称> Design System"
description: "<2~3 句概括深浅分量质感、配色基调、品牌巧思（Logo + AI 吉祥物）与动效性格>"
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
<真实产品参照坐标、深色锚点×瓷白浮岛分量感、Logo 隐喻与 AI 吉祥物角色定位>

## Colors
<画布/浮岛/深色锚点/墨色/品牌主色/语义状态与 WCAG AA 对比度边界，用 {colors.*} 引用令牌>

## Typography
<西文+中文回退字族、字阶层次、tabular-nums 等宽数字规则>

## Layout
<浮岛工作台结构、Page Archetype Map 页面差异化蓝图、1280px 防溢出与 4px/8px 栅格节奏>

## Elevation & Depth
<深色锚点重量感 + 浮岛顶边内高光 + 光学半透明细边 + 双层环境影规范>

## Shapes
<圆角家族层级与嵌套递减法则（内圆角 = 外圆角 - 间距）>

## Motion & Micro-interaction
<motion 弹簧参数、高对比共享元素滑块、图表数据生长动画、底部悬浮操作坞、prefers-reduced-motion 兜底>

## Voice & Content Strategy
<产品语气、统一术语表、中文表头与真实人名映射、零静默操作与内联确认文案规范>

## Components
<App-Icon SVG Logo、5 态 AI 吉祥物、PersonaAvatar 差异化头像、ScoreRing、定制图表与精密时间轴配方>

## Do's and Don'ts
<针对本项目的招牌工艺（Do）与硬性禁令（Don't）>
````
