# Project Operating Rules (AGENTS.md)

> 本文件是 `2026AI数字化人才平台 (TalentChain_AI_2026)` 跨 Agent 唯一运行规则源。只保留路由表、红线与门禁，不堆砌具体业务细节。

## 1. 会话启动协议（涉及本项目开发或文档时必做）
开始任何本项目需求、设计或编码工作前，**必须先读取** `docs/00-项目总控与决策日志.md`，确认：
1. 当前项目所处阶段、文档档位（Standard 迭代，Lite 保留标签）及真理源模式（设计期 vs 迭代期）；
2. 已锁定的「项目技术宪法」与「ADR 架构决策」（禁止擅自推翻或替换强制技术栈）；
3. 统一术语表与当前文档/任务待办进度。

> *轻量豁免*：若用户仅提出与本项目修改无关的日常技术问答/概念咨询（或明确说“快速问一下”），直接回答即可，无需强行加载全套文档流程。

## 2. 规范与真理源路由表（按任务类型强制加载）

| 任务类型 | 必须先读 / 遵循的规范 | 硬性约束 |
| :--- | :--- | :--- |
| 撰写或更新项目文档（00~09） | 全局 `ai-project-docs` Skill（`SKILL.md`） | 渐进式加载对应模板；遵守阶段门禁（一文档一确认）与上游依赖矩阵 |
| 前端 UI / 页面 / 组件 / 样式 | `DESIGN-HUB.md`（首次前端开发前先执行 `Init` 产出 `./DESIGN.md`）+ Design Tokens | 仅桌面 PC Web SPA；严禁硬编码魔法色值/间距；**组件美化/升级须先检索 `21st.dev` 等现成开源组件给用户选款，再按 `tokens.css` 适配（禁闭门手写）**；必须覆盖 AI 态（Streaming / Thinking / Empty / Error） |
| 数据库 / ORM / Migration | 设计期读 `docs/04-数据模型与存储设计.md`；迭代期以 SQLAlchemy Models + Alembic 为准 | 业务代码 100% 强制异步 ORM（禁手写裸 SQL）；严格遵守 MySQL/PgSQL/Milvus/Redis 四库分工 |
| API / SSE / 前端请求层 | 设计期读 `docs/05-API与通信契约设计.md`；迭代期以 FastAPI OpenAPI / 前端共享类型为准 | 响应信封、SSE 流式事件名、HITL 人工审批回调与错误码严格对齐 |
| Prompt / Agent / RAG / Vanna | `docs/03-AI能力与编排设计.md` | Prompt 独立管理禁硬编码；`Vanna` 仅持只读账号连 `PgSQL` 且仅放行 `SELECT`；3 类敏感写操作必走 HITL 审批 |
| 日常功能编码与任务推进 | `docs/06-核心逻辑与开发任务书.md` | 一次只推进单个 Task，完成后必须执行对应自检命令 |

## 3. 真理源生命周期规则（防文档与代码漂移）
- **阶段一~二（0→1 设计期）**：`docs/` 与 `DESIGN-HUB.md`（及生成的 `./DESIGN.md`）是上游唯一真理源（Spec → Code）。
- **阶段三~四（1→N 迭代期）**：一旦契约完成代码硬化，**代码中的 Schema（SQLAlchemy Models/Alembic Migration、OpenAPI/TS 类型、Design Tokens）升格为微观细节的唯一真理源**；`docs/` 仅维护高层业务意图、架构图、AI 策略与 ADR，禁止长期双写易腐烂的字段明细表。

## 4. 并行开发防冲突协议（多会话 / 多 Agent / Worktree 必读）
Standard 任务以 `docs/06` §2 和各阶段任务表为准。仅在 M1 集成提交、用户明确验收且选择并行后，从同一提交分出 S2-01 与 S2-02。只有同阶段、同前置的前后端任务可并行。路由注册、依赖锁和共享契约由主会话独占。M1 基线可在该提交用 Standard Python 运行 `scripts/m1_contracts.py --check` 复核。后续已批准的增量由主会话评审差异，保留 M1 原始快照。

1. **阶段串行，Task 并行**：仅在 `04`、`05`、`DESIGN-HUB.md`（及 `./DESIGN.md`）已锁定且 `Milestone 1`（`T-01`~`T-03` 脚手架、Tokens 与共享类型）硬化完成并提交后，才允许前后端或多模块并行开发。
2. **分叉点主动提醒门禁**：当主会话刚完成 `Milestone 1` 全部自检、即将进入 `Milestone 2/3` 时，**必须先暂停编码**，主动询问用户是否将前后端拆给不同 Agent 并行开发，并直接给出 `git worktree` 命令及前后端 Agent 的可直接复制派单指令（含独占目录与只读红线）。
3. **共享契约单写者原则（只读锁）**：并行 Worker 会话**严禁直接修改**以下共享文件：
   - `docs/00-项目总控与决策日志.md`
   - `docs/04-数据模型与存储设计.md`、`docs/05-API与通信契约设计.md`
   - `DESIGN-HUB.md`、`DESIGN.md`、全局 Design Tokens 与共享 Schema/类型定义
   若实现中必须变更契约，**停止修改共享文件**，在回复末尾输出「契约变更提案」，由主会话/协调者统一修订并合并。
4. **文件边界隔离**：每个并行会话只认领 `docs/06` 中的 1 个独立 Task 或指定 Milestone，工作在独立分支或 Git Worktree 中，严禁顺手修改任务声明目录之外的无关文件。

## 5. 完成门禁（Definition of Done）
交付任何代码前必须完成以下校验（对应 `02` 已锁定的 `backend/` 与 `frontend/` Monorepo 目录）：
- **后端硬校验（在 `backend/` 下执行）**：`uv run ruff check .` 与 `uv run pytest` 全部通过，确认业务代码零手写裸 SQL。
- **前端硬校验 + 视觉闭环（在 `frontend/` 下执行）**：
  1. `pnpm lint`、`pnpm tsc --noEmit` 与 `pnpm build` 全部通过（无硬编码色值/样式违规）；
  2. 执行 `pnpm test` 和 `pnpm exec playwright test`。仅使用 1920×1080、100% 缩放检查目标页面，记录实际视口。对照 `DESIGN-HUB.md` / `DESIGN.md` 核验布局、对比度、间距和适用的加载、空态、思考、流式、中断、失败、恢复与成功状态。
- **交付汇报**：简明列出修改文件列表、执行的验证命令及结果、以及是否存在「契约变更提案」。
