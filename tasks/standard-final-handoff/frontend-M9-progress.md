# S9-02 前端轻量交付

实际实现者Codex。基线550076b，在原m8-frontend树独占pages/operations、services/evaluation.ts和S9-02测试。新增原OperationsPage内AI评测Tab（?view=evaluation），不新路由。冻结样本只读、离线/冻结模型类别、total/executed/passed/failed/untested五项分列，费用与外部调用明确0；模型/模板/索引/代码版本、失败理由/尝试次数、比较差异、限制分别展示。管理者可创建budget_limit=0记录、重放/比较/取消/导出；评测偏好仅版本登记，界面明确不替换生产Prompt、不调用真实模型。切号清状态并拒旧异步响应。JSON导出强制attachment+application/json，拒业务错误信封，合法JSON报告可下载。

验证：pnpm lint、pnpm tsc --noEmit两轮均0；pnpm exec playwright test tests/e2e/S9-02/evaluation.spec.mjs 1通过（55.9秒含真实Vite构建），受控响应覆盖660未测/0通过、budget0、版本比较、错误JSON不保存与合法JSON附件下载。Edge1920x1080、DPR1/100%，截图evaluation-untested660.png在本树.standard-local/browser。保留既有大包/NO_COLOR warning。没有跑整库/外部模型或真实评测质量，费用0。无共享文件改动，无新增契约提案。

下一Task按协调放行S9-03仅处理首页慢缺口阻断与本地合成演示标记，不做其它大优化。
