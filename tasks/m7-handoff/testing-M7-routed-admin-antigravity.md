# M7 实库权限阻断解除后的重跑（交 Antigravity）

上轮1c81251因std_app没有CREATE SCHEMA权限而在建库阶段失败，生产受控执行路径尚未运行。旧testing-M7-routed-realdb-results.md和m7-routed-realdb.xml完整保留。Core当前仍由协调者保持运行。

协调者新增scripts/m7_run_routed_realdb.py：在子进程环境内注入已有Standard管理员凭据，只运行固定、SHA256审阅锁定的test_routed_execution_live_databases.py，不接受参数；不修改std_app权限，不将密码写入文档/命令行/文件。注意这是管理员凭据受控执行入口，不是新增的低权限数据库账户。该测试仅对自己的tc_m7_routed_<uuid32>随机namespace执行DDL/业务ORM，严禁业务表回退。

在仓库根目录执行（不要自己拼接/输出DSN，不要运行时加-s/--showlocals）：

```powershell
$env:TC_STANDARD="m0"
$env:UV_PROJECT_ENVIRONMENT="D:/TalentChain-Standard/runtime"
$env:PYTHONUTF8="1"
& "$HOME/.local/bin/uv.exe" run --project backend ruff check .
& "D:/TalentChain-Standard/runtime/Scripts/python.exe" scripts/m7_run_routed_realdb.py
```

Codex没有运行以上检查或测试。若提示Reviewed test changed，停止并交协调者审阅，不更新hash绕过。若仍建库权限失败保留原栈；若进入真实业务失败，给出具体阶段/锁表/事务栈，生产源码交Codex修复。不要把“配置了模型替身”当作“所有受控执行已通过”。

沿用testing-M7-routed-realdb-antigravity.md的全部业务、安全、来源批准与清理断言，只重跑这份定向实库测试；无需重复已通过Worker/前端/浏览器。证据输出.standard-local/m7-routed-realdb-admin.log及m7-routed-realdb-admin.xml，不覆盖旧文件。结果写testing-M7-routed-admin-results.md，记录SHA、Ruff退出码、实库测试退出码/断言、随机namespace创建/清理、失败/未测、模型本地MockTransport与内存Redis/向量/检查点边界及费用0。不展示任何凭据。Core不要自行停止，完成后由协调者停止留卷。M7尚未最终验收，不进入M8。
