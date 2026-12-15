# M5 启动检查记录（2026-12-15）

共同起点7f526ed，协调增量cf5afad、031b110。后端会话01a279ac-b308-7041-8e73-f6f0d32860ad已实际启动S5-01；前端完整提示词已提供给用户，未自动通知。前后端工作树已建立并关联本聊天，旧树保留。

- 后端Standard运行环境：TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，uv为$HOME/.local/bin/uv.exe。
- uv run ruff check .通过；knowledge_contracts.py --check通过；git diff --check通过。
- 初始契约与旧接口专项11通过；文件与引用增量专项16通过；废止保护与旧历史专项11通过，重叠不相加。生成器runpy搜索路径首轮失败已修复；一处测试行长错误已修复。
- uv run pytest -q：515通过、19跳过、1失败，580.56秒。唯一失败tests/test_core.py::test_live_four_db_infrastructure_probe，Standard停止导致MySQL unreachable，并记录PgSQL/Redis连接拒绝。没有将失败改跳过。此全量在首批契约时启动；其后文件/引用/废止增量由上述专项验证，不声称同一最终提交全量通过。
- 前端pnpm lint、pnpm tsc --noEmit、pnpm test（20通过）、pnpm build通过；引用增量后再次tsc通过。保留大分包警告。本轮无页面改动，未跑Playwright，不是前端功能验收。
- Graph preflight先在RAM1.9GiB时通过，后RAM1.3GiB时拒绝。未启动Standard；无本次服务需要停止；卷保留。MySQL0006/PG0004实库备份、升级及ready检查仍阻断。未动Lite/Dify、未外发或付费调用、未推送发布。

现有文件注册仅关联活跃且可访问制度来源并核验摘要，独立新版本附件上传衔接仍需集成审查；旧会话消息/模型历史需接Worker来源复验函数，尚未合并验收。S5-01/02进行中或待前端开始，S5-03/04/05未放行，E07/E10未验收，M5未完成。无待用户批准的架构变更；Worker后续提案由协调者继续审查。

## S5-01首批合并复验
主仓接入来源GET、历史列表与模型历史来源复验、严格五条新路由清单后联合55项通过；新增两入口拒绝旧无来源正文后专项10通过。审查补丁0feebe3修复failed/interrupted正文重放，最终uv run pytest tests/standard/S5-01 tests/test_m5_contracts.py tests/test_standard_contracts.py -q：38通过，37.63秒；Ruff与前端tsc通过。进度文件冲突保留双方历史后解决。未重跑长全量，原失败记录保留。持久版本索引与S5-02联调未验收，后端继续S5-01，S5-03～05锁定。


## M4迁移实库闭环（2026-12-15）
资源回升后Graph preflight RAM3.4GiB通过；由协调者启动Standard Graph。复用backup.transfer生成两库逻辑备份于D:/TalentChain-Standard/backups/pre-m5-20261215T134129Z，SHA256清单checksums.json回读核验、MySQL建表结构和PG归档目录可读。PG首次目录检查漏docker exec -i导致读入0字节失败，修正命令后通过，备份文件未改；未做隔离恢复演练，无跨库同一时点保证。随后alembic mysql@head、pgsql@head均成功，MySQL0006与PG0004 ready=true。standard.ps1 check Graph的队列/Neo4j/隔离通过；基础设施失败项与迁移结构专项合计3通过（4.77秒）。原全量失败不抹除，不冒称最终全量通过。完成后执行standard.ps1 stop Graph，保留卷；Lite/Dify未操作。此处仅闭环M4遗留升级，不代表M5索引/业务联调通过。

