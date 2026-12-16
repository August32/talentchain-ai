# S9-02 前端轻量交付

实际实现者Codex。基线550076b，在原m8-frontend树独占pages/operations、services/evaluation.ts和S9-02测试。新增原OperationsPage内AI评测Tab（?view=evaluation），不新路由。冻结样本只读、离线/冻结模型类别、total/executed/passed/failed/untested五项分列，费用与外部调用明确0；模型/模板/索引/代码版本、失败理由/尝试次数、比较差异、限制分别展示。管理者可创建budget_limit=0记录、重放/比较/取消/导出；评测偏好仅版本登记，界面明确不替换生产Prompt、不调用真实模型。切号清状态并拒旧异步响应。JSON导出强制attachment+application/json，拒业务错误信封，合法JSON报告可下载。

验证：pnpm lint、pnpm tsc --noEmit两轮均0；pnpm exec playwright test tests/e2e/S9-02/evaluation.spec.mjs 1通过（55.9秒含真实Vite构建），受控响应覆盖660未测/0通过、budget0、版本比较、错误JSON不保存与合法JSON附件下载。Edge1920x1080、DPR1/100%，截图evaluation-untested660.png在本树.standard-local/browser。保留既有大包/NO_COLOR warning。没有跑整库/外部模型或真实评测质量，费用0。无共享文件改动，无新增契约提案。

下一Task按协调放行S9-03仅处理首页慢缺口阻断与本地合成演示标记，不做其它大优化。

# S9-03 可见阻断修复（2026-12-17）
协调真实应用观察：首页loadOverview把summary、approvals、shortage匹配放同一个Promise.all，慢缺口3～26秒可阻塞整个首页。只对该阻断改为分阶段：先读取真实summary/approvals展示核心指标和审批，岗位缺口显示“核算中”；后台原shortage请求完成后补真实缺口与待办，失败标“未知”，未取得数据前不宣称0。相同token/sessionNonce的在途请求去重，完成结果不缓存，切号清理；Dashboard同角色切号也重置视图和数据，晚到旧请求不能回填。顶栏复用Badge显式“本地合成演示·AI为离线规则输出”，原实时在线仍只表示API在线。

修改范围：pages/dashboard/overview.ts、DashboardPage.tsx、新inFlight.ts、components/layout/AppShell.tsx、当前1单测/1浏览器。无App全局分包/匹配后端/共享api.ts或Tokens变动，不做微小数字优化。

轻量验证：pnpm lint、pnpm tsc --noEmit均0；node --test tests/dashboard-inflight.test.mjs 1通过（同号去重/换号隔离/完成不缓存）；Playwright S9-03 1通过（47.6秒含真实构建）。受控响应故意不返回shortage：核心首页20/15/5已可见，缺口为核算中，shortage只1请求；之后放行结果正确更新为缺口3。该断言证明呈现依赖已解耦，不是后端匹配耗时优化。核心可见耗时由用例core-render-timing附件记录（受控响应范围）；真实应用前后耗时由主协调最终抽验，不外推全系统性能。Edge1920×1080、DPR1/100%，已人工查看dashboard-progressive.png：原首页结构保留、Badge清晰无覆盖、指标与待办数值一致。保留既有大包和NO_COLOR警告，无失败/skip。所有服务由协调管理，费用0。
