# M3 前端派单：S3-02（Antigravity）

你是Antigravity前端Worker。用户已验收M2并明确将M3前端交给你。

请只打开：C:/Users/Windows/.codex/worktrees/m3-frontend/TalentChain_AI_2026
分支：codex/m3-frontend。先用 git status、git branch --show-current、git log -1 确认位置。不能在主目录或旧m2-frontend目录开发。

本轮只执行 docs/06 的 S3-02：按有效能力裁剪导航/二级菜单，维护角色、字段、六类范围及临时授权；切换账号清除旧业务状态。必读DESIGN-HUB.md、DESIGN.md、tokens.css、05 §1/§4.3、现有共享类型与capabilities接口。

独占可写范围：frontend/src/pages/admin/、frontend/src/pages/login/、frontend/src/components/layout/、frontend/src/stores/、frontend/tests/e2e/S3-02/。仅在这些范围创建任务组件和受控测试。新增公共请求适配、src/types、src/App.tsx路由、菜单公共配置、依赖锁等接入点若超出范围，先提案由主会话修改。不要改后端或擅自扩展身份字段/响应结构；共享权限接口类型尚未全量硬化，先与主会话核对并列缺口。

新增或美化组件必须按DESIGN-HUB §3.5跨至少两站筛选3～5款，核实源码和许可，给用户可预览链接及取舍，选定后再实现；用户已选款式直接沿用，整体风格保持项目现状。选择等待期间继续契约审查和非视觉独立准备。禁止默认只提供shadcn同站选款。仅PC桌面1920×1080，100%缩放，所有样式使用现有Tokens。

后端未汇合前以已确认的共享契约和显式合成接口响应做页面与浏览器验证，明确记录Mock。不能静默伪造线上成功/角色/授权。请求失败、空态、加载、授权到期、撤权后清空旧详情、切换账号、直接深链受限都要覆盖。该页无流式AI生成时标明Thinking/Streaming不适用，不伪造这些状态。

前端全部校验在frontend/执行 pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test。1920×1080、100%缩放，记录实际视口及四角色/自定义角色、默认管理员敏感详情不可见、字段/范围与临时授权边界。实际后端联调由主会话汇合后执行。必须保留对比度、间距、键盘、长内容及错误恢复证据。

完成后提交 codex/m3-frontend 并返回提交号，停止等待主会话集成，不能继续S3-04。

共同约束：
- 会话开始先读 AGENTS.md、docs/00、docs/06，按任务路由加载其余规范。用户已验收M2并授权M3并行，不能将此授权扩大为整个M3可跳依赖执行。
- 只执行当前分派任务，完成后提交自己的分支并报告主会话，不推送、不合并、不启动下一任务。
- 只读 docs/、DESIGN-HUB.md、DESIGN.md、全局Design Tokens、backend/app/models/、backend/alembic/、backend/app/schemas/、frontend/src/types/、路由注册、依赖及锁文件、scripts/、评测冻结与批准记录。
- 共享契约缺口先输出“契约变更提案”，列具体文件、端点、输入输出示例、兼容性及所需机器校验，由主会话统一修订。停止依赖该缺口的实现，可继续不依赖缺口的独占工作。不用any、私造字段或假接口绕过。
- 采用迭代期真理源：Models/Alembic、FastAPI OpenAPI/共享TS类型、Tokens。05仅表达未实现增量的上游意图，不能以文档中的拟议路径声称接口已实现。保留M1原始快照。
- 所有数据为合成数据，不读取Lite私有文件、桌面简历或其他项目凭据。660条冻结集及祖先版本不得用于调参或改写，不得修改其摘要以让检查通过。
- 不触发模型/裁判付费调用、不发版。实际业务HITL、禁自审及敏感外发约束不变。评测的“AI代审＋负责人批准”不能替代业务审批。
- Standard运行参数为 TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime。uv在 $HOME/.local/bin。当前Graph已停止、Dify已恢复。不得自行停止其他项目或并行运行同名资源演练；向主会话报告实库测试需求。服务未运行导致失败应如实记录，不能跳过后宣称全量通过。
- 不提交 .standard-local、node_modules、.env、凭据、生成缓存。依赖安装保持frozen lock。不要在主目录、旧M2工作树或另一个Worker目录改文件。
- 交付必须列提交号、实际修改文件、命令及结果、失败/跳过/未测边界、实测/Mock区别、契约变更提案。可附上确切补丁提案，禁止越界代改。
