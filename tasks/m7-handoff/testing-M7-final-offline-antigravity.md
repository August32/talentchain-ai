# M7 剩余门禁集中检查（交 Antigravity）

基于已归档checkpoint-S7-03-04-20261216.md，继任SQLite写锁及E04/E06功能链已通过。本包只集中验证尚无证据的两项，不重复已通过的整套前端。先记录实际HEAD/工作区，结果写testing-M7-final-offline-results.md。Codex没有代跑检查。

工作目录C:/Users/Windows/Desktop/TalentChain_AI_2026/backend。环境TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime、PYTHONUTF8=1，uv=$HOME/.local/bin/uv.exe。禁止外发/付费、启停Core、迁移、改生产ACCESS_POLICY_ENABLED默认值。允许隔离SQLite、内存Redis替身和本地MockTransport；保留所有失败/跳过，不修改生产源码/契约/依赖锁。

## 1. 真实受控执行服务配本地传输

参考tests/standard/S4-01/test_execution_chain.py及app/services/model_routes/execution.py，不以LLMGateway.mock=True或SimulatedExecutor单独用例代替RoutedExecution。仅使用合成配置/批准来源/本地httpx.MockTransport，阻断全部真实网络；不得让真实密钥或供应商端点进入测试。

在完整training生成、继任来源prepare/validate（独立HR审批）链路接入真实RoutedExecution和预算/调用ORM持久层，模型响应仅在传输端合成。覆盖外层MySQL与PG均已写入/flush时的重验，确认无锁/超时、没有丢失外层业务，调用/预算/回执可核对；撤权或来源变化后停止，预算/来源未批准不允许调用本地传输端，不能靠提交外层事务绕过。

如果当前隔离环境无法执行，准确说明适配/数据库限制；若失败交Codex修复。不可用模拟网关通过来代替该门禁。测试本身不得复制一份简化RoutedExecution。

## 2. 训练提醒Worker

测试app/workers/training.py真实tick，隔离SQLite/MySQL与PG两个测试数据库工厂，沿用有效报告/冻结岗位课程/独立HR审批的active计划夹具，不能用裸旧计划代替成功路径。

- 到期计划tick两次：一条本人Notification，event_key稳定，计划overdue；未到期/未生效/已完成不提醒，不改变能力分/正式等级。
- 禁用/删除账号、AuthEpoch.blocked_by、撤销training授权、源报告/岗位/课程漂移：不得给无权本人新增提醒，其他合法计划仍继续处理；不得因一个受限计划使整批漏跑。
- 以测试进程局部配置启用权限，核对当前范围/epoch，不能改默认配置文件。
- run(once=True)入口用本地工厂/受控readiness替身覆盖一次tick与engine清理；明确这是隔离入口测试，不声称Standard真实独立Worker运行。

## 集中执行和交付

新增测试放tests/standard/S7-03/，保留原测试全部断言。执行backend Ruff，再集中运行：

```powershell
& "$HOME/.local/bin/uv.exe" run ruff check .
& "$HOME/.local/bin/uv.exe" run pytest tests/standard/S4-01/test_execution_chain.py tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-final-offline.xml
```

没有生产源码/前端改动，无须重复既有2条浏览器和44项前端。若新发现问题只报告原因/栈/复现，不私改生产源码。汇总命令、SHA、退出码/XML、2项新增门禁具体断言、失败/跳过/未测/费用；特别区分“RoutedExecution真实服务＋本地传输”和“真实供应商”，前者通过不代表后者。Core实库及全后端最终头整库仍独立未测，不冒充生产验收，不进入M8。
