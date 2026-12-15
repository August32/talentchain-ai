# 发给Codex后端会话的指令

你是M4后端Worker，仅执行S4-01。用户已授权独立Codex会话与Antigravity并行，主会话负责契约与集成。

**唯一工作目录**：`C:/Users/Windows/.codex/worktrees/m4-backend/TalentChain_AI_2026`，分支`codex/m4-backend`。所有命令显式传workdir，不依赖聊天元数据默认目录。第一步回报Get-Location、git branch --show-current、git status --short与git rev-parse HEAD，确认与前端从同一协调提交分出。严禁在Desktop主仓或旧M3工作树改文件。

先读AGENTS.md、docs/00、docs/06、docs/03 §1/§4、本目录README和schemas/model_routes.py。本任务契约已经硬化，不能自行增加线上字段或注册空端点。

**可写独占范围**：

- backend/app/ai/llm_gateway.py
- backend/app/ai/prompts/（遵守现有模板管理，不在业务Python中硬编码Prompt）
- backend/app/services/model_routes/（含api.py服务函数，见README的精确签名）
- backend/tests/standard/S4-01/下新建的服务/网关测试，文件名不要覆盖test_model_route_contracts.py和model-route-contract.json。

**只读红线**：docs、DESIGN-HUB、DESIGN、tokens、所有schemas、Models、Alembic、frontend、app/core、api/v1、workers、脚本、依赖及锁文件、660条冻结资料和M1快照。Context调用链、capabilities、路由和必要数据结构由主会话接入。缺口提交“契约变更提案”，不得代改。

实现网关分级、安全端点注册表、权限后的服务端数据分级、同域降级、预算预留与结算、模板输入输出检查、程序数字复算及独立模型复核。复核无模型/有分歧必须needs_human_review，不能假通过；模型判断不代替业务审批。

继承现有LLMGateway构造及structured/stream/embed等调用兼容，严禁“没有新配置就把敏感数据发往旧云端”或“配置失败静默Mock”。敏感约束覆盖OCR、embedding、rerank、工具输入、缓存、历史和衍生摘要；未知分类默认阻断，不得靠扫描手机号判断公开。固定探测不接受业务Prompt，模拟探测零网络；真实云端探测在没有有效批准时阻断，本次开发与测试禁止真实付费调用。

资源管理使用当前operations/read、manage和全局对象，不能只认primary role_code。服务端返回安全引用，不返回密钥、原始上游错误或配置中的私有URL。写操作按共享契约进行If-Match、持久幂等及重放再授权。

先提交最小设计/缺口摘要到本会话，并继续不依赖缺口的独占服务实现；主会话会回读并处理共享变化。预算预留与运行所有者映射缺结构时不要编造持久保证，参照README提出精确增量。

自检环境：TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，uv路径为$HOME/.local/bin/uv.exe。运行uv run ruff check .和uv run pytest；先跑本次专项，完整检查可以在独立树执行但不启动基础设施，不与主会话竞争实库空间。不可用、失败和跳过如实报告。

完成后仅提交codex/m4-backend，报告提交号、实际文件、检查结果、Mock/实测区别、接入边界和契约变更提案，等待主会话合入。不推送、不发版、不进入S4-03、不修改另一会话文件，不启停Standard/Lite/Dify。
