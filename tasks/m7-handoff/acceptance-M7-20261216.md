# M7 项目内轻量验收记录

日期：2026-12-16。用户授权协调者直接完成剩余验证、修复和验收，不再转交测试。M7 S7-01～S7-04及E03/E04/E06按项目内轻量验收口径收口；不是生产验收，不自动进入M8。原始失败、跳过及模拟/真实边界全部保留。

## 功能范围与凭据

| 范围 | 已实现与验证 | 主要记录 |
| --- | --- | --- |
| S7-01/02、E03 | 题库/试卷版本冻结、去重组卷、独立HR派发、服务器限时/存答/刷新续答、交卷唯一结果、追加独立复核和报告历史；正式等级不自动变化 | acceptance-S7-01-02-20261216.md；首组54通过/1 opt-in跳过，独立MySQL/PG超时/手交竞争另有1通过 |
| S7-03/04、E04 | 有效完整分项报告到冻结培养计划/课程，经独立HR批准后学习/测验/阶段完成，再独立复测派发和复核，画像及同口径效果回写；打卡不加能力分，不同卷/量规不可比 | checkpoint-S7-03-04-20261216.md；56专项通过/1条件跳过，2条真实API/Edge浏览器通过 |
| E06→E04 | 同人才保存继任草稿、来源重验、转培养、独立HR审批/生效、本人学习与复测；旧岗位需先冻结再重建来源，撤权/漂移拒绝 | testing-M7-succession-lock-results.md；浏览器实际操作继任保存/跳转/培养生成及最终效果，中间学习/审批/复测通过真实HTTP API驱动 |
| 提醒Worker | 真实tick/隔离run once、逾期幂等、受限计划隔离、本人通知与能力/正式等级不变 | testing-M7-final-offline-results.md：3通过；不是独立实库Worker进程证据 |
| 受控模型事务 | MySQL/PG独立随机空间，真实RoutedExecution预算预留/结算与调用回执，外层MySQL/PG写事务保全，HR1生成、HR2独立审批生效；未批预算零传输、并发键单发、未知结果保预留禁重发、撤权/漂移拒绝 | m7-routed-realdb-admin.xml：1通过，12.64秒；本地MockTransport，内存Redis/向量/检查点，非全Core同次贯通 |

前端lint、tsc、44单测、build、44 Playwright保留9f92bd6轮Antigravity证据，详见testing-M7-training-chain-results.md；最近没有前端生产源码变化，不重复计为本轮新结果。真实API/Edge浏览器固定1920×1080、DPR1、100%缩放，见m7-succession-lock-browser.xml及m7-e06-bridge-live.png/m7-e06-e04-live.png。

## 本次协调者直接执行

- 生产业务源码无新增修改；修订实库测试Numeric夹具为数据库声明的Decimal精度，避免int 2与落库Decimal 2.0造成伪版本漂移；修复测试局部generated_plan变量覆盖namespace创建标志导致的清理错误。Runner SHA按审阅后测试更新。
- backend Ruff及新Runner定向Ruff通过。固定Runner命令：`D:/TalentChain-Standard/runtime/Scripts/python.exe scripts/m7_run_routed_realdb.py`，退出0；真实MySQL/PG受控执行完整断言通过。
- namespace盘点发现清理标志覆盖失败轮留下的tc_m7_routed_e3cdac2fb36e44759d6efe7ade7caaa5，仅删除该轮自己的MySQL库与PG schema并核对不存在；之后盘点两库tc_m7_routed_*均为空。没有删除业务库、卷或他人空间。
- 专项回归命令及结果另附本页末尾。未重跑最终头后端整库，不声称全量全绿。

## 原始失败与未测边界

历史整库703项原轮失败保留，修补后专项通过；先前继任MissingGreenlet、技能计数锁、接力连带回滚及Ruff行长问题已由后续通过证据覆盖。实库首次权限1044、测试create_draft笔误及本轮Numeric/清理错误均保留记录，不将首次失败改成通过。

SQLite模拟MySQL文件的跨连接预算独立提交仍受单写者限制，原test_routed_execution_training.py正向场景及m7-final-offline.xml的失败保留；本轮专项显式不运行这份文件，未改skip/xfail，未将其伪装为通过。该正向事务语义在Standard实际MySQL/PG验证通过；同文件未批准预算/来源零传输的负向场景单独再跑通过（m7-final-budget-guard.xml，9.71秒）。SQLite不是Standard业务存储栈，不为其削弱M4独立预算持久边界。

真实供应商/密钥/公网调用、OCR与冻结660模型质量、生产并发/性能、最终头全后端整库、独立实库训练提醒Worker进程未验收。全部材料合成，模型传输本地替身，账面预算只是测试数据，实际外部费用0。生产ACCESS_POLICY_ENABLED默认、Lite/Dify、M1快照和依赖锁未改，没有push/部署/发布，无待批准契约提案。

## 最终专项与服务收尾

以3f2fb8c后的本轮测试修订工作区执行，最终归档提交见Git日志：

```text
backend: uv run ruff check . → 0
root: uv run --project backend ruff check backend scripts/m7_run_routed_realdb.py → 0
root: D:/TalentChain-Standard/runtime/Scripts/python.exe scripts/m7_run_routed_realdb.py → 0，1 passed，12.64s
backend: uv run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --ignore=tests/standard/S7-03/test_routed_execution_training.py --junitxml=../.standard-local/m7-final-accepted.xml
→ 0，59 passed / 2 skipped，114.28s，保留上游vanna/Pydantic弃用warning
backend: uv run pytest tests/standard/S7-03/test_routed_execution_training.py::test_routed_execution_blocks_unapproved_budget_or_scope_before_transport -q --junitxml=../.standard-local/m7-final-budget-guard.xml
→ 0，1 passed，9.71s
```

两项skip为显式opt-in的MySQL/PG测评竞争与受控执行实库测试：前者已有首组独立通过证据，后者本轮固定Runner单独通过；不把本轮skip计作新通过。与59项隔离专项、此前前端44/44和2浏览器证据分列，不累加为同一轮全栈全绿。

基础设施收尾：`scripts/standard.ps1 stop Core`退出0，随后docker ps按tcstd_m0项目筛选无运行容器。Standard停止、卷保留，临时空间已清理；未更改Lite/Dify。M7项目内轻量验收完成，不自动进入M8。
