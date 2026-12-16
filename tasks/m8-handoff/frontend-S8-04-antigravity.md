# S8-04 续派：现在放行

继续在C:/Users/Windows/.codex/worktrees/m8-frontend/TalentChain_AI_2026、codex/m8-frontend工作。先确认git status，保护未提交内容；干净时git merge codex/standard拉取协调共享基线。不要回写主仓或其他旧树。先读AGENTS、docs/00与06、tasks/m8-handoff/acceptance-S8-01-02-20261216.md和原frontend-M8-antigravity.md。

首组已按用户要求项目内轻量验收，现明确放行S8-04。仍由你完整负责前端包，此次只做04，不进入06。独占components/assistant/、components/layout/、frontend/tests/e2e/S8-04/及当前专项和frontend-progress.md。如需新增services/assistant.ts也授权为本Task专用服务；共享api.ts/Context/Tokens/router/types/锁/docs不可修改，变更提案给协调者。

复用M4助手接口及frontend/src/types/assistant.ts，新增GET /api/v1/assistant/briefings?page=dashboard（也可用当前已登记业务页面名；禁止传包含私人数据的整段URL）→ApiResponse[AssistantBriefings]。后端正在实现，503要显示不可用，不回退mock。摘要展示标题/依据/数据时间/获授权action_path；点击操作只导航/预览，不自动写业务。新提醒按key去重，不跨账号缓存；切页旧请求取消，晚到响应不得回填；切号清摘要/会话/正文/图表/对象标签。对象可移除，停止/恢复复用既有助手运行/记忆取消栅栏。全局助手可收起，保留现有快捷问数，不遮挡主业务控件。

MCP四只读工具后台接口POST /api/v1/mcp/call，ReadToolCall/ReadToolResult已生成；前端一般通过助手使用，勿额外设计开发者工具控制台。没有写工具，敏感业务依然HITL审批。

沿用已选组件和青脉小呱、Tokens与布局，不做新一轮全站美化。1920×1080/100%，适用空态/加载/思考/流式/中断/错误/恢复/成功。用户明确轻量快推：跑lint、tsc、当前专项单测/构建及必要S8-04浏览器，不重复全量Playwright。真实API与受控响应分列，失败如实记录，核心权限/取消隔离不可省。完成提交独占文件并更新进度，等待03/04联合门禁；不要提前做06。
