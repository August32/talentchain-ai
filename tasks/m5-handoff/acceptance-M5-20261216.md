# M5 项目内轻量验收（2026-12-16）

代码基线：`5ecbf4c`；最终回归修复：`10a6c8f`。本记录沿用用户授权的合成数据、专项及关键真实浏览器联调范围。M1快照、Lite标签、历史失败报告和冻结660条保持保留，不进入M6、不推送发布。共享字段以Models/Alembic/OpenAPI/生成TS/Tokens为准。

结论：S5-01～S5-05及E07/E10按项目内轻量范围完成验收。失败修复与复测、条件跳过、模拟及真实服务边界如下；完整生产门禁另行验收。

## 任务与链路

| 项目 | 实现与实际证据 | 结论与边界 |
| --- | --- | --- |
| S5-01 | 制度有效期/历史版本、原件授权与摘要核验、四格式定位解析、父子块、dense+BM25混合召回、独立0.35重排门槛；持久Milvus投影、manifest、发布复核与重建；S5-01专项、真实Milvus适配器及制度API浏览器链 | 轻量通过。OCR无可定位结果明确依赖异常；未做真实OCR供应商和容量验收 |
| S5-02 | 版本维护、原文定位、索引准备/失败重试、无据与故障区分、撤权后清受限正文和引用；前端S5-02与真实Edge/API删除回查 | 轻量通过；真实API浏览器使用隔离SQLite和受控合成模型/向量传输 |
| S5-03 | 最多一次补检、明确同期数值/义务冲突、逐句证据复核、各阶段原因及无据trace持久化；真实流→消息→来源GET回查 | 轻量通过。确定性改写与抽取式回答；冲突不是通用语义模型质量验收 |
| S5-04 | 受控Neo4j适配器、逐节点/边/源版本鉴权、1～3跳、隐藏整路径与计数、删源即时回查；独立队列Worker、增量/补偿重建、分页超过200、失败重试、停止writer证明恢复 | 轻量通过。真实Neo4j和独立Worker端到端分别实测；所有规定源类型有授权解析专项，未覆盖任意非结构化关系抽取质量 |
| S5-05 | 局部图、事实/推断区分、逐边来源、待审纠错、同步/重建、离线限制、冲突出处；真实Edge→API探索/问答/删源清旧内容 | 轻量通过。浏览器图传输替代与真实Neo4j/Worker测试分列，不宣称同一次全Standard浏览器贯通 |
| E07 制度追问 | 单轮/补检同题开发样例、历史来源复验、版本/指定日期/失效/撤权、逐句与淘汰原因 | 有据2题：single误拒1/2、bounded0/2；无据1题两者误答0/1。权限拒绝/故障另列。仅开发小样，非冻结集质量评估 |
| E10 图谱探索 | 1～3跳对照、事实/推断、原始边证据、隐藏中间点、源删除、离线、纠错、增量/补偿与独立消费进程 | 合成数据轻量链路通过；纠错只登记pending，不直接改正式事实 |

## 执行的校验

- 后端 `uv run ruff check .`、`scripts/knowledge_contracts.py --check`、`git diff --check`通过；业务增量为异步ORM，Neo4j仅受控适配器，未发现新增业务裸SQL。
- 冻结`5ecbf4c`的单进程完整pytest约七成被Windows native `0x80000001`中断，exit1、无最终统计，不计通过。随后同一冻结代码分两进程完整运行：`pytest tests/standard -q --junitxml=...`为275通过/5跳过/1失败；`pytest tests --ignore=tests/standard -q --junitxml=...`为335通过/12跳过/1失败。
- `pytest --collect-only -q`收集629项；两份XML共629唯一记录，分组互斥、文件集合匹配。初轮合计610通过/17跳过/2失败。助手取消与流清理间的版本竞争改为最多三次重新读取并带版本停止，不放松后端CAS；Worker实服务测试改用本测试拥有的Redis连接，避免复用其他事件循环单例。`10a6c8f`修复后两失败各专项1通过（助手16.02秒、Worker14.09秒）。这是全覆盖初轮加失败项复测，不冒称一次完整全绿。
- 前端 `pnpm lint`、`pnpm tsc --noEmit`、`pnpm test`20项通过；`pnpm build`通过。Windows默认TEMP删除权限失败后使用既有项目`.standard-local/build-temp`成功；先于构建完成的助手复测曾因dist不存在失败，构建后复测通过。保留大分包及上游弃用提示。
- 最终`10a6c8f`前端`pnpm exec playwright test`34项通过（2.3分钟）；此前冻结`5ecbf4c`全量34项也通过。实际桌面视口1920×1080、DPR1、scale1，适用加载/空/思考/流式/中断/失败/恢复/成功与失权态有断言，截图已目检。

本机原始证据：`.standard-local/m5-final-standard.xml`、`m5-final-root.xml`、`m5-final-collected.txt`、`m5-coverage-reconciliation.txt`、`m5-native-interruption-summary.txt`、`m5-worker-retest.xml`、`m5-assistant-retest2.xml`、`browser/`。XML保留初轮失败，不用复测覆盖。原生中断完整控制台在协调聊天记录，摘要不伪作原始日志。

17项条件跳过：隔离迁移/双库/备份恢复/模拟/质量演练等显式opt-in，含旧Standard stream和投影专项；未改其条件或把失败改skip。真实M5图谱/Worker/制度向量/浏览器，以及M4模型与助手浏览器本轮已开启相应`TC_*`开关，不属于跳过。其他恢复演练及生产级门禁未测。

## 真实服务与模拟边界

| 实测 | 真实部分 | 替代/未测部分 |
| --- | --- | --- |
| 制度Milvus专项1通过 | 实际独立Standard collection发布/核验/召回/删除、保留源回查规则 | 合成向量，无真实Embedding供应商 |
| Neo4j专项1通过 | 实际认证Bolt、幂等发布、1～3跳、删边及精确清理 | 合成关系，不是语义抽取质量 |
| 独立Worker专项1通过 | MySQL/PG/Redis/Neo4j、实际`python -m app.workers.graph`进程、任务认领消费/发布/完成及清理 | 单合成任务，未验收生产吞吐和多机故障 |
| 制度Edge/API专项1通过 | 真角色、FastAPI、索引请求/正文/来源/删除回查、实际页面 | 隔离SQLite、合成向量与模型传输 |
| 图谱Edge/API专项1通过 | 真角色/源授权/岗位引用、六API、stateless SSE meta→delta→done、删源后清旧QA与证据 | Neo4j传输替代、隔离SQLite |

管理员未提供图谱临时敏感姓名授权适配时保守隐藏人才节点；普通角色姓名走既有安全基础投影。经历超过安全结构边界整源拒绝，证书仅安全日期，测评/培训仅状态，等级变化限结构化等级。隐藏来源不输出标题、路径、计数或内部cleanup计划。没有将这些限制包装为完整生产能力。

## M4遗留迁移与收尾

M4的MySQL0006及PG0004已在双库逻辑备份校验后于保留业务卷升级；M5的PG0005也完成备份后实库升级，实际消息JSONB结构已核验。最终`standard.ps1 check Graph`：MySQL=`0006_mysql_model_scope`、PG=`0005_pgsql_policy_result`且两库ready，Redis Streams交付/认领/确认、Neo4j认证与Standard隔离通过。

备份目录：`D:/TalentChain-Standard/backups/pre-m5-20261215T134129Z`、`pre-s503-20261215T141426Z`、`pre-graph-acceptance-20261216T012928Z`；已核对校验清单和导出结构/PG目录，不宣称做过恢复演练或跨库一致快照。资源不足时曾由预检阻断，资源恢复后正常启动，未绕过预检或关闭用户应用。

结束执行`./scripts/standard.ps1 stop Graph`成功，本项目运行容器为0、独立graph worker进程为0，卷保留，未操作Lite/Dify。未付费模型、未真实外发、未改冻结660、未推送或发布。生产性能/并发、真实供应商与OCR、完整冻结集、全Standard同一次浏览器流水线未验收。

完整代码变更清单见[modified-files.txt](modified-files.txt)；主要范围为后端RAG/图谱/worker/共享契约、PG0005、前端knowledge/graph及全局SSE适配与助手停止修补、对应测试。既有检查点报告和Worker进度保留历史状态，以本报告最终结论为准。无待批准契约变更提案。
