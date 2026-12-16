# S8-06 续派：最后一组现在放行

继续使用C:/Users/Windows/.codex/worktrees/m8-frontend/TalentChain_AI_2026，codex/m8-frontend。先检查git status保护未提交内容；干净时git merge codex/standard同步协调最新基线。读AGENTS、docs/00/06、acceptance-S8-03-04-20261216.md及原完整frontend-M8-antigravity.md。S8-03/04已轻量联合通过，现只做S8-06，不进入M9。

独占frontend/src/pages/skills/、services/skills.ts、tests/e2e/S8-06/、当前专项及frontend-progress.md。保留既有技能开关配置UI；新增流程版本列表/注册、测试/发布/停用/回退确认、运行进度/失败与对账、旧运行原版本详情。沿用既定Tokens/组件/青脉小呱，不重做美化。不能改全局Types/Context/router/Tokens/锁/docs，不写后端或主仓；共享变更提案交协调。

精确协议以frontend/src/types/workflowsM8.ts为准：GET /api/v1/workflows → ApiResponse[WorkflowList]；POST同地址WorkflowCreate → WorkflowView；POST /workflows/{id}/actions，WorkflowAction + Idempotency-Key → WorkflowActionResult；GET /workflows/runs/{task_id} → WorkflowRunView。动作test/publish/disable/rollback/run/reconcile，expected_version必填；发布/停用/回退需要显式confirmed和平台授权，回退target_version_id，reconcile绑定task_id。状态明确区分未测试/成功/失败/运行/未知需对账；不自动重复发run，不通过刷新重发创建。后端目前503边界正在实现，接口错误不回退mock。

三流程code为talent_monthly、department_training、policy_impact。创建版本只选择已注册Dify技能skill_code及workflow_ref，不让用户输入/回显密钥。运行只发送类型化scope/talent_ids/policy_version_ids，服务端再验权；不从前端传审批角色/SQL/任意敏感正文。输出必须展示原版本/外部运行ID/限制条件；培养输出为待审批草稿，不直接派发，制度影响不直接改制度，月报不伪造数字。Dify离线仍可用核心功能，生产发布未授权。

按用户最新轻量快推：lint/tsc、当前单测和build，以及必要S8-06两三条浏览器流程即可，不重复整库。Edge1920×1080/100%，覆盖适用空态/加载/进行中/失败/未知对账/恢复/成功/回退确认，切号隔离。受控响应与真实Dify三流程证据分列，真实接口联调由协调负责。提交独占文件并记SHA、文件、命令/结果/失败跳过、截图、费用、提案；无需要时不再发明新界面。完成等05/06联合验收，不宣布整个M8验收。
