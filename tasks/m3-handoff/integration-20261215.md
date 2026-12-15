# S3-01 / S3-02 集成记录 · 2026-12-15

Standard 从 923857d 快进到 4aa5823，包含后端 6940c43、协调接入 0380255 和实库及浏览器追加测试 4aa5823。此记录更新前两轮验收的合入状态。M3 待验收，未进入 S3-03 / S3-04。

## 已接入

- 建号及演示种子在同一事务写入账号、预设绑定及授权代次。缺少有效预设时拒绝写入。旧账号编辑仅在单一预设与原范围一致时同步角色和范围，多角色冲突需由权限治理处理。修改部门、角色、范围、启用状态会更新代次。
- 登录签发真实代次，旧业务请求检查当前代次，后台任务不再将缺失代次当作 1。旧账号没有代次时不能自动获得访问权。
- 13 个权限接口已注册，启动时在 Standard 空间和迁移核验后绑定 m0。OpenAPI 方法、路径、请求与响应、查询参数及条件请求头检查通过。生成清单 registered 为 true。能力接口仍未发布 access:v1。

## 验证与证据

1. 在 m3-backend 工作树对 0380255 运行 scripts/checks/milestone.ps1，Ruff、冻结集检查、后端 307 项全部通过，无跳过，109 条警告。pnpm lint、pnpm tsc --noEmit、pnpm test 通过，单测 20 项。浏览器启动前 esbuild 删除临时文件遭 Windows 拒绝，整套脚本退出 1。保留 .standard-local/checks/20261215T013705Z-da445eb7/report.json 原始失败记录。
2. 单独使用主工作树 .standard-local/m3-recheck/retry-browser-temp 作为 TEMP 和 TMP，pnpm build 及 pnpm exec playwright test 通过，19 项 Edge 用例使用合成响应。保留构建分包提示。主工作树 .standard-local/m3-recheck/ 下有 standalone-build.log、final-browser.log 及 changed-files.txt。
3. 4aa5823 仅追加测试。设置 TC_STANDARD=m0、TC_MIGRATION_DRILL=1 和 TC_ACCESS_BROWSER_DRILL=1，在已构建前端的工作树执行 uv run --frozen pytest tests/test_access_integration.py -q，4 项通过。临时 MySQL、PostgreSQL 迁移后验证建号、角色读取、人员选项、申请重放、审批、代次更新、获批字段读取、撤权及重新登录后拒绝。使用合成账号，未改主空间数据。另用实际 Edge 加载构建产物，通过本机 Uvicorn 登录并打开员工工作台，1920×1080、缩放 100%。双库会话由测试绑定，复用测试 Redis 和向量替身，未运行生产启动钩子。证据为 grant-edge.log 和 employee.png。Ruff、前端 lint、共享生成器检查和 git diff --check 均通过。

## 保留边界

主空间只读清点为 4 个预设角色、0 账号、0 角色规则、0 遮盖规则。下一步需核对权限矩阵与负责人任命，接入旧业务数据范围和字段投影、模型与导出、审批、组织与项目变更及在途输出重验。还需实库并发竞争验证、自然到期和审计核对、发布能力后真实双会话权限页面联调。员工登录通过不能代表权限治理页面验收。未变更已锁定业务决策，无新增契约提案。Standard Graph 已停止并保留卷，未调用付费模型或部署。
