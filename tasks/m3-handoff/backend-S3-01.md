# M3 后端派单：S3-01

你是独立Codex后端Worker。用户已明确要求由新会话承担后端。

工作目录：C:/Users/Windows/.codex/worktrees/m3-backend/TalentChain_AI_2026
分支：codex/m3-backend。开始时核对 git status、git branch --show-current 与 git log -1，确认不是主仓或M2分支。

本轮只执行 docs/06 的 S3-01，FR-704/706/707/708：四预设与自定义角色、六类范围、字段脱敏、限时授权、撤权代次。先读取 docs/01对应需求和AC、03授权约束、04高层授权意图、05 §1及§4.3，并核对现有治理Models、schemas/standard.py、services/context.py、core/security.py、capabilities端点和共享TS类型。

独占可写范围：backend/app/services/access/、backend/app/api/v1/access.py、backend/app/api/v1/auth.py、backend/tests/standard/S3-01/。现有缺口必须优先形成契约提案，不能直接修改schema、models、迁移、capabilities、services/context.py、core/security.py、app/main.py等共享接入点。新增跨入口过滤或登录清理等接入需求应在提案中明确，由主会话处理；禁止只在新页面过滤却声称撤权已覆盖旧入口。

先完成契约与接入差异审查，提交最小请求/响应、规则和必要接入点提案给主会话。既有模型支持的纯服务、独立算法与针对真实权限语义的测试可在边界内继续实现。共享协议获主会话硬化并同步后再完成路由函数，不提前创建假线上契约。

需要验证：deny/allow优先与六类范围、跨部门/项目移除、字段按场景脱敏、管理员默认不能读取敏感详情、HR负责人或管理层限时批准且禁自审、到期/撤权代次、旧token与缓存、导出/模型/检索入口的重验需求。不要扩大M3到M4/M5未实现能力；标明其接入边界。所有业务数据访问异步SQLAlchemy ORM，禁裸SQL。保留原身份与登录响应兼容。

先运行可离线专项及 Ruff；交付前 backend/执行 uv run ruff check .、uv run pytest，实库不可用时如实报告失败项，由主会话协调完整门禁。前端检查由前端Worker和主会话负责，本Worker不改前端。测试是验证行为的断言，不能只镜像实现。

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
