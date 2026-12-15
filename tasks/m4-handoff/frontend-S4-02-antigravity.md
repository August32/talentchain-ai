# 复制给Antigravity的指令

请执行TalentChain_AI_2026的M4前端S4-02，仅实现模型配置、连通性探测、成本和复核差异界面。用户已授权前端Antigravity、后端Codex、主会话统一契约与验收。

**打开的唯一项目目录**：`C:/Users/Windows/.codex/worktrees/m4-frontend/TalentChain_AI_2026`，分支`codex/m4-frontend`。不要打开Desktop主仓、旧M3目录或后端树。先确认cwd、分支、git status与HEAD，按AGENTS.md读取docs/00、docs/06、本目录README、DESIGN-HUB.md、DESIGN.md和tokens。

**可写范围**：frontend/src/pages/skills/、frontend/src/services/models.ts、新建frontend/tests/e2e/S4-02/专项测试。沿用已确认技能中心的组件与布局，不做新一轮美化；1920×1080、100%缩放。若确实换新组件则先按DESIGN-HUB §3.5选款，不能闭门重画。

**只读范围**：backend全部、docs全部、DESIGN-HUB、DESIGN、全局tokens、所有frontend/src/types（包括生成的modelRoutes.ts）、apiClient/contracts/authStore/App路由和导航、旧测试、package及lock、脚本、冻结评测资料。主会话拥有共享边界；缺口提交“契约变更提案”，不自行补any、放宽类型或越界改共享文件。

API唯一输入输出类型从`@/types/modelRoutes`导入，不能复制维护另一套。具体端点、签名、参数、头与未接入边界见tasks/m4-handoff/README.md。GET/PUT /admin/model-routes维护单条路由；PUT的body.id为空表示新建，其余为按该条row_version更新，须带同意图稳定的Idempotency-Key及更新用If-Match。探测默认mode=simulated；固定探测没有业务Prompt编辑框。

页面只展示endpoint_ref、服务端标签、local/cloud、模型、能力、数据等级、优先级和停用状态。绝不增加API Key输入/保存或要求用户把密钥粘贴进网页；价格来自服务端可空元数据，未知不能显示0元，多币种不能相加。“模拟验证通过”不能写成真实供应商连通性通过。没有付费批准时不得自动发起真实云端探测。

保留现有技能能力。新区域以主会话将开放的models:v1与models:manage能力为边界，握手完成前不发业务请求；未开放显示未启用，不把404/403/5xx转成Mock成功。测试替身必须显式且只在测试中启用，真实配置、探测、成本和复核不得写死演示结果。

复核结果展示schema/数字/证据/独立复核的通过、失败、待处理；缺独立复核模型或结论分歧必须明确“待人工复核”。助手运行尚未建立时不伪造run_id；可完成独立展示组件和明确的未接入态，S4-03/04由主会话接线。

覆盖Loading、Empty、Error、恢复、停用、409冲突、重复点击/断线重试、模拟与真实标识、切换账号取消旧请求并清理结果。请求用现有apiClient，不直接绕过会话取消和错误信封；写操作同意图保持同一键，冲突刷新最新版本，不自动覆盖。

自检在本树frontend执行pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build及pnpm exec playwright test；依赖按现有锁frozen安装。测试浏览器真实Edge，1920×1080、100%；截图记录实际视口，区分合成响应与真实服务，不借用别的会话测试端口或启停基础设施。构建TEMP/TMP可以指向本树.standard-local/build-temp，不提交缓存。

完成后仅提交codex/m4-frontend，报告提交号、修改文件、验证、截图位置、未测和契约提案。停止等待主会话合入，不推送、不合并、不进入S4-04。
