# M7 受控执行事务实库验证（交 Antigravity）

## 当前事实与授权边界

工作目录C:/Users/Windows/Desktop/TalentChain_AI_2026，codex/standard，先记录实际HEAD。上一轮c044fa7：Ruff通过，Worker 3通过，联合65通过/1失败/1条件跳过；m7-final-offline.xml收集67项，与报告相符。保留SQLite原失败，禁止改skip/xfail或改写旧XML。

失败点是外层MySQL替身SQLite写事务尚未提交，RoutedExecution在另一连接持久预留预算时SQLite单写者锁冲突。当前尚不能判定Standard MySQL同样失败，也不能把它标记成已修复。不要为使SQLite测试通过改成共享预算事务、提前提交业务事务或绕过来源/预算批准。

协调者已执行资源预检并启动Standard Core：预检可用RAM约2.7GiB、Docker限额15.2GiB、磁盘39.3GiB；启动成功，内置检查确认MySQL0007/PG0011 ready、Redis及环境隔离通过。仅运行基础设施启动及其内置检查，没有运行pytest/Ruff/浏览器。Core当前留运行供本包测试，卷保留，没有升级迁移/付费调用。服务启停仍归协调者，测试完成后告知用户，由协调者停止留卷。

## 必须验证的内容

1. 新增独立实库测试文件tests/standard/S7-03/test_routed_execution_live_databases.py，以TC_TRAINING_ROUTED_LIVE=1显式启用。复用S7-01/test_live_databases.py的Standard校验及随机隔离namespace规则，使用真实MySQL和PG双工厂；不以业务库表作为测试数据库。
2. 创建严格校验的tc_m7_routed_<uuid32>临时MySQL数据库和PG schema，当前主机端口必须与Standard一致。只允许对本次登记创建的随机namespace create_all/drop；先核对namespace不同于std_core/std_analytics/Lite和其他会话空间。DDL使用SQLAlchemy schema构造器，业务操作100%异步ORM。创建无权限时明确失败，不能回退业务表，不输出DSN密码/私密配置；参考既有测试所支持的受限管理员DSN注入，不修改账号权限或默认配置。
3. 将test_routed_execution_training.py的失败场景迁移为**额外实库运行**，保留原SQLite失败证据。数据用有效报告/冻结岗位课程/继任草稿；RoutedExecution、BudgetBatch/ModelDispatch/审批、源权限和版本重验均使用真实生产服务。仅传输层本地httpx.MockTransport，零外部套接字。Redis/向量替身明确单列，不能声称全Core同次贯通。
4. 两条路径：HR1外层MySQL技能计数和PG业务行flush未提交时draft_plan；HR2外层MySQL审批/审计及PG写入flush未提交时validate/独立审批。设置合理测试总超时和锁等待超时，不能无限挂起。保留外层写入，最终计划/回执提交，审批通过和业务生效分别核对；断言预算reserved/spent、dispatch状态、调用次数与实际模型调用一致。
5. 注意matching.freeze还会调用explanations.explain的structured模型入口。现有测试factory只按skill_code区分embedding批准与training批准可能不足：应按实际scene/capability/payload分别预先批准合成调用，保持精确digest/来源/预算，不得把审批校验mock掉。发现新的真实权限/载荷/事务失败保留栈交Codex，不把所有错误归因SQLite。
6. 未批准预算/来源、撤权、版本漂移仍拒绝；传输端调用记录证明拦截位置。并发重复执行键只发一次，未知结果不自动重发、不得释放未知费用预留。
7. 如果实库仍失败，报告具体锁表/行、SQLAlchemy栈、事务及调用顺序，生产源码交Codex修复；若实库通过，明确SQLite限制与实库证据分列，不宣称SQLite失败已经消失。

## 命令与交付

backend下TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime、PYTHONUTF8=1；uv=$HOME/.local/bin/uv.exe。

```powershell
& "$HOME/.local/bin/uv.exe" run ruff check .
$env:TC_TRAINING_ROUTED_LIVE="1"
& "$HOME/.local/bin/uv.exe" run pytest tests/standard/S7-03/test_routed_execution_live_databases.py -q --junitxml=../.standard-local/m7-routed-realdb.xml
```

无需重复已通过56专项、2浏览器/44前端；Worker 3项已通过，不重复凑数。结果写tasks/m7-handoff/testing-M7-routed-realdb-results.md：SHA/实际命令/退出码、namespace创建清理清单（不带密码）、模型/Redis/向量真实与替身边界、失败/跳过/未测、费用0。不得私改生产源码/契约/锁文件、启停服务/修改业务库/改Lite或生产默认值；报告结束明确Core仍运行，由协调者收尾。M7仍待收口，不进入M8。
