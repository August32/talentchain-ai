# DESIGN.md — 2026AI数字化人才平台 设计系统与前端视觉规范

> 本文档为本项目唯一权威 UI 规范（Single Source of Truth）。日常新增或修改页面时，必须严格遵守本文档与 `frontend/src/styles/tokens.css` 设计令牌，严禁硬编码魔法色值。

## 1. Project Identity & Stack Manifest
- **项目定位**：面向政企内部四类角色（员工、HR、管理层、系统管理员）的 AI 原生数字化人才管理与自然语言数据决策桌面工作台（仅桌面 PC Web，`>= 1280px`）。
- **项目原型**：`SAAS-AI`（融合 `B-END` 高密度人才表格与 `DATA-VIZ` 严谨统计驾驶舱）
- **技术栈与组件底座**：`React 19 + Vite 6 + TypeScript + Tailwind CSS 4 + shadcn/ui 风格语义原语 + TanStack Table + Apache ECharts 5 + Lucide Icons`
- **阶段 Skills 配置**：
  - Stage 1（设计决策）：`ui-ux-pro-max`（已结合 `ADR-013` 覆写剔除默认 AI 紫粉板）
  - Stage 2（日常页面生成 · 唯一主激活）：`frontend-design`
  - Stage 3（验收审计 · Audit 模式调用）：`DESIGN-HUB.md` Section 6 & 9 Audit Checklist
- **灵感溯源（1 主 + 1 辅）**：
  - 主视觉基准：**Notion & Linear Enterprise Light（`awesome-design-md`）** —— 采纳亚麻暖浅灰纸感呼吸画布、温润深炭字色与 `1px` 极细边框秩序，叠加沉稳藏青蓝政企主强调色。
  - 局部组件/动效参考：**21st.dev（AI Streaming / Citation Card / Approval Drawer）** —— 采纳分步思考状态条、可折叠原文引用卡片与人机协同前后对比审批面板。

## 2. Visual Theme & Aesthetic Direction
- **核心氛围（Atmosphere）**：**雅致暖灰深蓝风（Warm Linen & Slate Navy Precision）** —— 温润、沉稳、精密、有书卷呼吸感。以柔和护眼的亚麻暖浅灰替代刺眼纯白背景，以沉稳藏青蓝压住政企正式感，彻底杜绝廉价荧光与“紫蓝渐变 AI 模板脸”。
- **主题模式**：`Light-first`（专注政企日间高频阅读简历、制度条款、数据报表与白底 Word/PDF 导出一致性）
- **视觉原则（3 条）**：
  1. **纸感护眼画布，纯白内容聚焦**：底层画布使用暖亚麻灰（`--bg-canvas`），仅核心业务承载卡片、表格与抽屉使用纯白（`--bg-surface`），凭借自然表面色差与 `1px` 细线建立清晰层级，禁用厚重阴影。
  2. **藏青克制点睛，数据等宽对齐**：主强调色藏青蓝（`--accent-primary`）面积严格控制在 `<= 10%`（仅用于主 CTA、当前激活菜单锚点与焦点环）；所有匹配分、测评得分、统计人数、倒计时与 Token 指标强制启用 `tabular-nums`。
  3. **AI 过程透明可溯，异常皆有出路**：流式问答与问数必须完整呈现 `Thinking 步骤提示 → 引用出处/图表先行 → 流式打字 → 一键停止`；每个数据区块必须覆盖骨架加载态、可执行空态与可重试错误态。

## 3. Design Tokens（设计令牌）

### 3.1 Color Palette & Semantic Roles
| Token（CSS 变量） | 色值（Light） | 角色与使用边界 |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F6F5F1` | 页面全局亚麻暖浅灰底层画布 |
| `--bg-surface` | `#FFFFFF` | 核心卡片、侧边导航栏、数据表格、弹窗抽屉纯白表面 |
| `--bg-subtle` | `#EFECE6` | 表头底色、静默标签、Hover 弱反馈、AI Thinking 步骤条底色 |
| `--bg-elevated` | `#FAF9F6` | 嵌套子面板、制度原文引用片段底色、审批前后对比底块 |
| `--text-primary` | `#1C1B18` | 主标题、核心正文与表格主数据（对比度 `15.7:1+`，温润深炭不刺眼） |
| `--text-secondary` | `#57534E` | 次级说明、表头文字、表单标签（对比度 `6.9:1+`） |
| `--text-muted` | `#78716C` | 输入占位符、辅助时间戳、次要编号（对比度 `4.8:1` 满足 WCAG AA） |
| `--border-default` | `#E4E0D8` | 全局 `1px` 暖灰极细分割线、卡片与表格外框 |
| `--border-strong` | `#CFC9BE` | 输入框悬停边线、次级描边按钮边框 |
| `--accent-primary` | `#1E3A5F` | 主 CTA 按钮、激活导航指示条、焦点环（沉稳藏青蓝，白字对比度 `11.4:1`） |
| `--accent-hover` | `#162C49` | 主按钮 Hover / Active 态 |
| `--accent-subtle` | `#EBF0F5` | 当前激活导航底色、选中表格行、AI 来源角标底色 |
| `--status-success` / `--status-success-bg` | `#15803D` / `#ECFDF3` | 达标、审批通过、完课通过、健康在线状态 |
| `--status-warning` / `--status-warning-bg` | `#B45309` / `#FEF3C7` | HITL 待 HR 审批、编制缺口中风险、考试切屏温和警示 |
| `--status-danger` / `--status-danger-bg` | `#B91C1C` / `#FEF2F2` | 关键岗位高危断层预警、驳回、SQL 安全拦截、破坏性删除操作 |
| `--chart-1` ~ `--chart-6` | `#1E3A5F`, `#2A6F68`, `#C27828`, `#4B6B94`, `#6B7F5E`, `#8C5A4B` | ECharts 政企色盲友好六色序列（藏青、松石、暖珀、雾钢、苔绿、陶棕），由 JS 运行时读取 CSS 变量注入 |

### 3.2 Typography（排版与字阶）
- **标题与正文字体（Display / Body / UI）**：`'Inter', 'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei UI', system-ui, -apple-system, sans-serif`（零外网字体阻塞，内网离线 100% 稳定渲染）
- **等宽数据与代码字体（Code / Data / SQL）**：`'JetBrains Mono', 'Cascadia Mono', 'Consolas', ui-monospace, monospace`（所有数值列与评分徽章叠加 `font-variant-numeric: tabular-nums`）
- **字阶规范**：
  - `Page Title`：`22px / weight 600 / line-height 1.35 / tracking -0.015em`
  - `Section Heading`：`16px / weight 600 / line-height 1.4`
  - `Card Title`：`15px / weight 600 / line-height 1.45`
  - `Body`：`14px / weight 400 / line-height 1.65`（长篇简历与制度阅读区采用 `15px / line-height 1.7`）
  - `Caption / Table Header`：`12px / weight 500 / line-height 1.4`（禁用生硬的全大写英文 Eyebrow 标签）

### 3.3 Spacing, Radius & Elevation
- **基础栅格单位**：`4px` 基准（标准间距序列：`4 / 8 / 12 / 16 / 20 / 24 / 32px`）
- **内容密度**：`Balanced-Compact`（表格单元格内边距 `12px 16px`，卡片内边距 `20px`，页面主工作区内边距 `24px 32px`）
- **圆角体系**：`--radius-sm: 6px`（徽章/小标签）、`--radius-md: 8px`（按钮/输入框/下拉框统一家族）、`--radius-lg: 12px`（主业务卡片/弹窗/抽屉）
- **层级表达（Elevation）**：主导采用**「`1px solid var(--border-default)` + 表面色差」**；普通卡片阴影为 `none`，仅模态框、右侧详情抽屉与顶栏小铃铛浮层使用轻柔浮层阴影 `--shadow-overlay: 0 12px 32px -8px rgba(28, 27, 24, 0.12)`。

## 4. Component & State Rules（组件规范）
- **Buttons**：高度统一 `36px`（紧凑操作 `32px`），圆角 `8px`，字重 `500`；包含 `Primary`（藏青底白字）、`Secondary`（纯白底细边深炭字）、`Ghost`（透明底悬停暖灰）、`Destructive`（危险红）；异步提交时内置旋转指示器并禁用重复点击。
- **Inputs & Forms**：高度 `36px`，背景 `--bg-surface`，边框 `--border-default`，Focus 态显示 `2px` 藏青焦点环（`box-shadow: 0 0 0 3px rgba(30, 58, 95, 0.16)`），校验错误文案紧贴字段下方显示。
- **Cards & Tables**：卡片统一 `1px` 暖灰细边无投影，Hover 不做廉价上浮弹跳；高密度人才表头使用 `--bg-subtle`，行分割采用 `1px` 极细横线，手机号默认掩码等宽展示，右侧操作列固定。
- **AI Streaming & HITL Panels**：流式对话气泡上方展示脉冲式 `step_status` 步骤胶囊；制度出处卡片默认折叠一行标题与章节，点击平滑展开原文片段；HITL 审批弹窗采用左（变更前 `--bg-elevated`）右（变更后高亮差异）双栏对比布局，支持原位编辑后批准。
- **通用状态兜底**：所有异步数据区必须使用统一的 `<SkeletonBlock />`、带明确下一步指引按钮的 `<EmptyState />` 及带一键重试回调的 `<ErrorState />`。

## 5. Layout & Responsive Architecture
- **导航骨架（Desktop App Shell）**：左侧固定 `232px`（可折叠至 `64px`）暖白侧栏导航 + 顶部 `56px` 状态顶栏（含面包屑、当前角色身份徽章、AI 模式状态指示与站内消息小铃铛抽屉触发器）+ 右侧自适应主工作区（宽屏最大内容容器 `1440px` 居中，全屏分析与问答台占满可用高度）。
- **桌面视口适配基线**：专为桌面端 PC Web 设计（基准视口 `1440×900`，完整兼容 `1280px ~ 1920px+` 桌面显示器，确保 `1280px` 下双栏表格与图表零横向溢出）。

## 6. Motion & Micro-Interaction Spec
- **动效等级**：`Subtle`（克制、干练、零炫技）
- **标准缓动曲线与时长**：
  - 按钮/行悬停微反馈：`140ms ease-out`（仅变换 `background-color` / `border-color` / `opacity`）
  - 抽屉/模态框/引用折叠展开：`220ms cubic-bezier(0.16, 1, 0.3, 1)`
  - 页面滚动弹跳编排：**明确禁用**（B 端/政企高频工作台严禁每次切页元素乱飞）
- **强制降级**：全局样式表内置 `@media (prefers-reduced-motion: reduce)` 自动归零非必要过渡时长。

## 7. Project Do's & Don'ts（本项目反 AI 味红线）
- **DO**：
  - 在 `.ts / .tsx` 中 100% 通过语义 CSS 变量或语义 Tailwind 类名引用颜色，连 ECharts 配置也通过 `readCssToken('--chart-1')` 动态读取。
  - 使用贴合政企数智人才语境的真实中文标签与引导文案（如“待 HR 确认合并”、“L3 核心骨干”、“只读安全统计库已就绪”），搭配清晰的 `Lucide` 线性 SVG 图标。
  - 在大段简历履历、制度原文与 AI 分析报告区域保持充足行距（`1.65~1.7`）与每行不超过 `78` 个汉字的舒适阅读宽度。
- **DON'T**：
  - **严禁**出现任何紫蓝粉渐变（`#6366f1`、`#7c3aed`、`#ec4899`）、暗黑霓虹发光、毛玻璃满屏堆砌或 Emoji 充当功能图标（ESLint 硬拦截一切硬编码色值）。
  - **严禁**把所有信息切成一排三个一模一样的大圆角厚阴影空洞卡片，或滥用无意义的全大写英文小标题与 `01 / 02 / 03` 伪序号装饰。
  - **严禁**在员工未交卷、AI 检索中或大模型超时报错时出现无反馈白屏。

## 8. Core Page Blueprints（核心页面蓝图）
- **`登录与四角色体验门户 (/login)`**：左侧政企数智人才平台品牌价值简述与架构安全背书 + 右侧纯净登录卡，底部内嵌可配置开关的「员工 / HR / 管理层 / 管理员」四角色一键体验切换卡。
- **`人才档案与向量画像台 (/talents)`**：顶部自然语言语义搜人主检索坞 + 批量上传进度抽屉触发器；主体高密度人才表格（含在职/储备筛选与脱敏手机号）；点击行滑出右侧宽幅画像抽屉（六维 ECharts 雷达图 + 百级分类标签 + 一键转正 + 多候选人对比流式 RAG 问答）。
- **`人岗精准匹配与缺口预警台 (/matching)`**：上方关键岗位编制缺口红色/琥珀预警横幅卡片（直推 Top 3 补位人选）；下方左栏岗位 JD 智能解析列表 + 右栏 `0~100` 双向匹配候选人排行榜及优劣势可解释展开抽屉。
- **`在线测评与千人千面培训台 (/assessments, /training)`**：HR 端为 AI 自适应组卷与测训总览；员工端为沉浸式锁时在线答卷页（顶部固定服务器倒计时与切屏温和警示条、`localStorage` 自动保存提示）、雷达研判报告页、短板课程打卡清单与全周期成长轨迹时间轴。
- **`Vanna 自然语言问数驾驶舱 (/analytics)`**：左侧历史统计会话列表（点击秒还原历史图表）+ 右侧主工作台（口语输入框与政企高频示例词条 → 实时 SQL 守卫步骤条 → 支持柱/饼/折/雷达/明细表一键切换的 ECharts 画布 + 右侧流式异常解读建议 + 顶部“一键导出高清图文 Word/PDF”按钮）。
- **`分级制度知识库问答 (/knowledge)`**：左侧会话列表与管理员分级（全员/HR/决策层）文档上传切片管理抽屉 + 右侧多轮问答流（每条回答底部挂载可展开的真实文档章节原文引用卡，无依据时清晰展示零幻觉拒答提示）。
- **`HR 待办审批中心与 Skills/系统管理 (/approvals, /skills, /admin)`**：审批中心以左右新旧差异对比卡呈现档案合并/调级/派发草稿并支持原位微调批准；Skills 中心以网格卡片管理内置技能开关、`custom_preference_rule` 业务偏好补充槽与 `Dify` 工作流挂载；管理员后台聚合部门树与 AI Token/耗时审计看板。

## 9. Verification Checklist（供 Audit 模式验收）
- [ ] 所有色值、字体、圆角与阴影均来自 `tokens.css` 语义变量，`pnpm lint` 硬编码色值扫描 0 违规
- [ ] 主强调色藏青蓝占比 `<= 10%`，正文与次级文字均满足 WCAG AA/AAA 对比度
- [ ] 无任何紫蓝渐变、Emoji 伪图标、卡片悬停乱跳等 AI Slop 反例
- [ ] `1280px` 与 `1440px` 桌面端视口下所有表格、抽屉与图表无横向滚动溢出或文字遮挡
- [ ] 全部交互控件具备 `hover / active / focus-visible / disabled` 态，全部异步区域具备 `Skeleton / Empty / Error` 态及 AI 流式 `Thinking / Streaming / Stop` 态
