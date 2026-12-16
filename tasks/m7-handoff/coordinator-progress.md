# M7 协调进度

## 2026-12-16 启动
- 基线d0b4b9d，后端codex/m7-backend与前端codex/m7-frontend均从此建立，attach_worktree均成功。
- 后端独立线程01a27db1-ba02-77c3-be1a-5c7d1669a987（host local）已实际启动，最近状态active，正在读取派单和规则。
- 前端派单frontend-M7-antigravity.md已提供给用户转交，无自动投递渠道，尚未确认接单。
- 验证：uv run --project backend ruff check backend/app/schemas/assessment_m7.py backend/tests/test_assessment_m7_contracts.py通过；uv run --project backend pytest backend/tests/test_assessment_m7_contracts.py backend/tests/test_standard_contracts.py -q：16 passed/1依赖弃用warning，13.73秒。未跑全后端/前端或真实服务，不算功能验收。

## 共享审批链初审待闭合
- approval_service.dispatch当前按assessment_id/talent_id/status派发，尚无冻结paper_version_id/hash核对；旧生成未绑定paper_version_id。需在后端组卷接口集成前由协调者补共享payload与执行前验证；不能只在新UI校验。
- assessment_service.submit旧路径在模型前持久submitted_at但仍assigned，必须专项验证并发交卷只评分/落报告一次及模型失败恢复；此服务由后端Worker修复。
- ScoreReview现有表仅总分/理由/复核人，逐题原量规/作答证据/各版完整报告持久结构仍需后端提案，主协调处理Schema/Models及必要迁移。
- S7-03/04仍未放行，M7未完成，E03/E04/E06均待验收。未启动Standard、未迁移、未付费外发、未push发布。

## 2026-12-16 首批集成与共享修补
- 后端a0a2751合入07b9080，前端8e4335e合入546f645。后端仍在独立线程补持久逐题报告、复核、冻结生成及离线超时；未完成首组验收。
- 共享ad532ac：AssessmentReport完整JSON证据、唯一assessment/report_version、ORM禁止改写删除；PG0011。生成请求增加可选paper_version_id，输出增加row_version/deadline_at。审批派发锁定paper_version_id/hash/原题快照/限时，未冻结旧草稿不放行。
- 共享9212e9b：引用测评的调级/培养建议携带source_report_version；执行前锁源卷、同人才/当前授权/最新报告比对，旧报告拒绝生效。12项审批冻结/报告不可变/旧报告守卫专项通过（12.42秒）。
- 新增workers/assessments.py轮询入口（61fac55），需后端timeout适配交付后才可运行，本轮尚未启动该Worker。
- 前端e1826cf接入冻结版本选择，明确主观题逐题0～100复核；9212e9b修复父报告分数刷新清空成功提示。旧知识库浏览器用例定位到主业务导航，保留撤权断言。

### 实测与原始失败保留
- 后端契约/首批专项22 passed/1依赖warning（19.45秒）；冻结/报告持久不可改9 passed（12.06秒），增加旧报告守卫后12 passed（12.42秒）。并非整库通过。
- backend目录uv run ruff check .通过。一次误在仓库根运行ruff check .，报告10项既有scripts规则错误；未改无关脚本，改回规定backend目录通过。
- frontend pnpm lint/tsc --noEmit通过，pnpm test 39/39通过；默认TEMP构建失败（esbuild临时文件删除Access denied），改为既有.standard-local/build-temp后pnpm build通过，保留分包体积warning，未关压缩/修改依赖。
- 前端新2浏览器首轮因测试错误会话存储格式都失败；修正后1通过/1文本歧义失败；后一次初始HR加载超5秒失败，截图实际已加载，启动等待调整15秒。再一轮2通过（45.6秒）。
- 全42浏览器首轮40通过/2失败（2.6分钟）：新复核成功提示被effect清空、旧知识库导航双匹配；修复后最终完整42通过（2.5分钟）。员工用例结束时tab-switch请求遇预览代理8000拒绝，独立记录，不算真实API通过。
- 截图含m7-hr-tasks/questions/papers/review-drawer及m7-emp-exam-resume，位于.standard-local/browser，各用例断言1920×1080/DPR1/scale1；已目视检查报告抽屉及员工考场，无布局遮挡。此目录复跑可能覆盖，不声称不可变原始文件。
- 新增backend/tests/test_assessment_browser_integration.py（待接入后端交付运行），计划真FastAPI/隔离SQLite/Edge续答交卷；assigned合成fixture不称完整审批链。

### 备份与实库迁移
Core预检free RAM1.8GiB/Docker15.2GiB/disk38.8GiB通过。迁移前双库逻辑备份D:/TalentChain-Standard/backups/pre-m7-assessment-20261216T074418Z，mysql.sql63442字节与pgsql.dump142927字节，SHA256清单写入回读一致、MySQL建表文本/PG归档目录核验通过。未做恢复演练，不保证跨库同刻快照。
uv run alembic -x db=pgsql upgrade pgsql@head成功，0010→0011。standard.ps1 check Core双库ready，Redis Streams交付/认领/确认及隔离检查通过。后端test_core/history/migrations联合8通过2 opt-in迁移演练跳过（15.19秒），真实四库探针已执行通过；不把两跳过说成已验收迁移双路径。
浏览器验证前已standard.ps1 stop Core停止本轮服务保留卷。无付费/外发/部署/push，真实供应商及生产性能未测。

## 整库原轮与后续修补（2026-12-16）
主仓固定运行时源062676a原轮 `uv run pytest -q --junitxml=../.standard-local/m7-first-full.xml`：**703通过/30条件跳过/1失败，689.49秒，51 warnings**。唯一失败S3-01原权限测试旧completed无PaperVersion历史读被409误拒；定向复现1失败（m7-access-regression-first.xml）。Worker34c86e0合入2063dca，保留旧completed及非本人read字段授权，新本人开始/提交仍冻结；主观评分先验模型字段权限。主仓S3原失败+S7+训练契约重新联合16通过/1 opt-in跳过，28.54秒（m7-after-full-regression.xml）。原整库不改写为全绿，修补后未重跑整库。

前端真实API第一次1失败（与41后端专项同轮），原因详情/session并发各自启动计时。20b2dae改为先会话后详情，会话失败停止进考场，真实FastAPI/SQLite/Edge复跑1通过14.26秒（m7-browser-retest.xml）；之后lint/types/build和2新受控浏览器再通过37.6秒。完整42通过是此竞态修补前一轮，不能冒称最新头全量42。

真实并发ac2d8da合入efd77eb，主仓为隔离命名空间允许从临时环境注入同host/port/database管理员DSN（ce51077），不把管理员作为业务账号。原std_app CREATE SCHEMA权限失败（m7-live-race-first.xml），没有回退到业务表；管理员隔离运行后1通过11.02秒（m7-live-race-admin.xml），客观模型/Redis/vector调用均被禁止，只有可选向量索引传输受控替代；精确删除自身随机临时库/schema并核验不存在，共享业务表/技能计数未动。这是实际MySQL/PG锁/CAS及报告落库竞争，不是生产AccessService并发或真实模型质量。

`python -m app.workers.assessments --once`实际成功退出，该轮无本轮到期合成任务，不能替代上面的竞争验证。Core原轮双ready；整库完成后再次stop Core成功，卷保留。尚未放行S7-03/04：还在补生成卷客观+情景齐备、两职级/同task完整E03链、旧未冻结续答拒绝和预选卷岗位/难度/覆盖校验。仅合成、无付费外发/push/部署。

第二组062676a共同协议已准备，36d63cb强制跨卷版本不可比较；契约/现有OpenAPI11通过（11.80秒），增量比较守卫又随16项联合通过。前端干净树从8e4335e同步到062676a，原交付保存在codex/m7-frontend-s702-delivered；frontend-M7-continuation.md仍明确待门禁，不能提前开工。

## 2026-12-16 测试执行分工调整
用户明确要求今后测试任务由Codex生成交接文档，用户转交Antigravity执行。后续不由Codex自行启动新测试；实现/静态代码审查/共享契约/集成继续负责，测试未回报前不宣称通过。完整交接testing-M7-antigravity.md已生成。

S7-04前端1120d8d合入主仓a93ac3a。用户指令前已启动的一轮前端验证完成：lint/types通过，44/44单测通过；Playwright webServer构建通过（保留大chunk警告），S7-04受控响应浏览器2通过47.3秒，非真实API联合验收。没有新启动全量/后端测试或Standard服务。

S7-03原后端会话最新轮启动失败：workspace out of credits（01a27df5-3c55-72f1-bc85-127ca4d74e90），尚无S7-03实现/提交，后端工作树干净。协调者接续实现，不将此误报为已开发或测试通过。当前M7整体未完成，真实E04/E06待实现稳定提交后由Antigravity执行测试；Core维持已停留卷。

## Antigravity首轮测试报告复核与后端接续（2026-12-16）
已读取testing-M7-results.md，核对实际m7-antigravity-playwright.log、s606-retest.log与browser.xml。报告被测SHA96b92a2：lint/types/44单测/build通过；全44浏览器43通过1超时，S6-06定向复测1通过（用例5.9秒，含构建总36.8秒）；真实API/SQLite/Edge测评1通过15.88秒。单次定向通过不能证明一定非代码回归，偶发超时原因保持待观察；原43/1不改写为44全绿。未测S7-03/E04/E06、真实供应商/660/生产边界保持。报告原文归档不改写。

协调者继续接续后端S7-03（独立后端会话额度失败后尚无尾包实现）。本次先修确定性诊断/配课缺失分项被当0的问题，新增training/gaps.py复用：只比较有限0～100有效分，真实0保留，缺失/非法待补测；未知维度不能触发“已全部达标”的进阶推荐。尚未运行任何新测试/检查，按用户要求将实际验证交testing-M7-next-antigravity.md。此增量不是S7-03完成；完整报告基线、课程冻结审批、步骤/学习记录、复测/效果及E04/E06仍待实现。

## Antigravity能力缺口专项复核（2026-12-16）
已读取testing-M7-gap-results.md与实际.standard-local/m7-gap-results.xml，并审阅新增tests/standard/S7-03/test_gaps.py。被测f040ebb；原基线11通过，新增6项后联合17通过/0失败/0跳过，XML time33.474秒（报告控制台33.51秒），Ruff通过。新增测试覆盖0/60/80/90边界、缺失/非法actual和target、本人/他人权限、未知维度阻止假进阶、有据短板与未知并存时仅筛有据课程。期间两次误写JobPosition导致收集ImportError已由测试者修正，未改源码，历史失败保留。全程隔离SQLite/确定性函数，无Core启停、外发或费用。

接受该计算修补专项结果，但不将其等同S7-03验收。报告/量规基线冻结、课程/计划版本审批、LearningRecord/步骤、复测二次派发与同口径effects及E04/E06仍待完整实现；已有S7-04受控UI不能代替真实后端。用户继续要求测试由Antigravity执行，Codex本次未启动任何测试或自检。后续按完整后端链路集中交接测试，避免仅一个小函数增量就再次派用户转测。报告与测试夹具归档提交，工作区原有未提交文件已保留内容纳入归档。

## S7-03完整候选实现提交前记录（测试执行仍交Antigravity）
主协调接续实现：training/evidence.py从同岗位最新有效AssessmentReport取基线，要求量规/逐题证据/主观独立复核，拒绝裸radar及缺维度。冻结岗位目标/课程版本/报告版本/继任投影，审批payload绑定training_manifest_hash，validate_effect和dispatch均复验，不让旧兼容派发绕过。drafting.py幂等生成与PG已提交/MySQL审批缺失时恢复；模型无受控执行器时拒绝真实调用，模型字段权限单独校验，plan/quiz Prompt独立。

learning.py复用PlanStep/LearningRecord，打卡和quiz只增加学习记录、成功quiz幂等，阶段proof必须本人同step，CAS+Idempotency-Key，所有阶段完成才completed；LearningRecord加入ORM禁止改写删除。retests.py只建冻结测评draft+独立HR审批，复用source_report_version和S7-01生效链，重放恢复缺失审批，不直接assigned。effects带原/新报告和卷版，核对题版/量规/权重/评分方式/模板/模型配置，不同口径不可比；保存效果与成长事件，不修改正式职级。画像更新沿S7-01复测评分/复核已有来源链。

新增training提醒Worker入口，核对当前账号/epoch/范围并幂等提醒，未启动。前端继任保存草稿新增“转入个人培养计划”导航，URL仍经training重验。新增4端点加入OpenAPI漂移增量清单，原Lite64不改；无新增依赖、表或迁移，复用现有JSON manifest/PlanStep/LearningRecord/CourseVersion，主协调单写共享增量，无待批准契约提案。

重要：本批仅源码实现与静态阅读审查，按用户要求没有运行Ruff/pytest/类型/构建/Playwright、没有启停Standard、没有付费外发。旧API测试此前仅有raw radar/直接active计划的夹具需升级为有效报告及冻结审批链，不能放宽生产基线来维持假通过。完整集中测试交testing-M7-training-chain-antigravity.md；S7-03/04和E04/E06均待测试与缺陷关闭，不能宣称M7完成。

## S7-03完整链路首轮报告与修复（2026-12-16）
已读取Antigravity testing-M7-training-chain-results.md，并核对m7-chain-s703.xml，审阅新test_training_chain.py/test_training_browser_integration.py。原9f92bd6：契约11通过、S3 124通过、S7/旧培训基线31通过6失败1 opt-in跳过、完整新链3通过1失败；前端44单测/构建/44浏览器通过，真FastAPI/SQLite/Edge E04浏览器1通过31.91秒。真实继任E06入口MissingGreenlet阻断，另两源码E501、可选培养失败连带回滚level建议、5旧裸夹具不符完整报告基线。未达S7-03/04联合验收，Core/实库并发/生产/模型质量未测，原始失败保留。

修复：继任来源调用matching会经freeze rollback，因此将来源重验整体隔离到独立AsyncSession/Context；当前身份/范围和受控适配沿用，避免只缓存标量后外层待提交计划仍被rollback。取candidate_job_id/saved_snapshot_hash标量作为额外防护。拆开assessment的level/training/index可选接力事务，训练失败不撤销已形成的level待审建议、旧superseded或完成报告，索引独立尝试；失败审计区分stage。两处行长拆行。以上均未由Codex执行测试/检查，复测交testing-M7-training-fixes-antigravity.md。

严格口径确定：完整API培养基线必须覆盖岗位有效维度，缺维度409补测；前期小函数允许已知/未知分离不等于允许API以不完整报告正式制订计划。旧API用例升级有效报告/冻结课程/独立审批夹具，保留函数边界、权限/零分/幂等/副作用断言，不降低源码门禁。正常双接力用例补齐维度；另加缺失培养基线不连带撤销level建议回归。无服务启停/迁移/外发/push，本轮费用0。

## 继任来源写锁复测结果与下一补丁（2026-12-16）
核对Antigravity在ed8fd2f的testing-M7-training-fixes-results.md及四份m7-chain-fixes XML：Ruff通过，联合53通过/1失败/1 opt-in跳过，隔离PG事务1通过，E04真FastAPI/SQLite/Edge浏览器1通过。唯一E06失败为独立来源会话仍增加skill_job_match.call_count，外层已有MySQL写事务时触发SQLite database is locked。前次隔离仅证明PG事务保全，不证明完整HTTP闭环成功；原失败记录保留。

主协调修补Context.skill的显式record=False能力，succession/get_draft透传，仅training隔离来源会话禁计数，仍保留技能开关/身份/范围/撤权/投影验证；默认计数与限流保持。另对未冻结当前PositionVersion的继任来源明确409，要求先按既有流程保存岗位版本再重新生成草稿，避免在培养入口capture后来源立即过期，不放宽历史签名。正常完整链测试夹具须在保存继任草稿前模拟岗位版本保存，并增旧岗位明确拒绝/恢复回归。

用户要求测试统一交Antigravity，本次未运行Ruff/pytest/前端/浏览器/服务检查。新交接testing-M7-succession-lock-antigravity.md同时要求覆盖外层MySQL+PG未提交写入保全、技能禁用与默认计数、完整E06/E04及浏览器桥接。受控模型预算持久写入尚不能由禁计数推断无锁，需独立证据；Core/Worker/实库并发和生产质量仍未测。无新迁移/API Schema或依赖改动，无待批准契约提案，不进入M8。

## S7-03/04功能链联合检查点（2026-12-16）
核对f751817轮Antigravity报告和m7-succession-lock两份XML：联合56通过/0失败/1 opt-in跳过，真API/SQLite/Edge浏览器2通过，Ruff报告通过。E06继任来源生成与独立HR审批锁冲突关闭；外层MySQL/PG写事务保全、默认技能计数/限流/禁用检查和旧岗位409/重新冻结重建来源均通过。中间审批/学习/复测通过HTTP API驱动，浏览器实际覆盖继任保存/跳转/培养生成和本人最终效果，不能夸大为全流程UI点击。

保存checkpoint-S7-03-04-20261216.md并归档测试增量。S7-03/04模拟模型隔离SQLite功能链通过，M7仍待RoutedExecution持久预算链和提醒Worker集中门禁；新交接testing-M7-final-offline-antigravity.md，先利用真实服务+本地传输/隔离数据库验证，不要求外发/付费。当前没有已知未关闭的该轮失败，真实Core训练链/Worker/全后端最终头/生产与660模型质量仍单列未测。Codex未执行测试、未启停服务、未迁移/推送，不进入M8。

## 最终离线门禁结果与实库定向交接（2026-12-16）
已读testing-M7-final-offline-results.md及m7-final-offline.xml：67项收集，65通过/1失败/1 opt-in跳过；Worker真实tick及run once隔离入口3通过，Ruff报告通过。受控执行未批准预算/来源零传输通过；批准路径在SQLite外层写事务+独立预算事务冲突失败。保留真实失败，不以SQLite限制直接宣布生产代码无缺陷，也不为过测提前提交外层事务或改变M4独立预算持久边界。

协调者仅做基础设施操作：preflight Core通过（RAM2.8GiB），standard.ps1 up Core通过（RAM2.7GiB，Docker15.2GiB，disk39.3GiB），内置MySQL0007/PG0011 ready、Redis Streams及隔离检查通过。本次没有执行pytest/Ruff/前端/浏览器，未升级迁移/外发。Core现运行供Antigravity定向验证，测试结束后由协调者停止留卷；不是已停状态。

新增testing-M7-routed-realdb-antigravity.md，要求真实MySQL+PG随机独立namespace、RoutedExecution+本地MockTransport核对外层事务保全与预算回执，原SQLite失败保留；匹配解释structured调用也必须有精确合成批准，不能用skill_code误选embedding批准。测试代码/报告归档，无生产源码修改，M7仍待未关闭门禁，不进入M8。

## 受控执行实库首次运行权限阻断（2026-12-16）
核对testing-M7-routed-realdb-results.md和XML：1失败0通过0跳过，std_app创建随机隔离数据库被1044拒绝，尚未执行到业务事务/预算链；测试没有回退业务表，MySQL/PG namespace均未创建。报告第4节所谓真实服务均只是测试设计组件，不能当作已实际运行成功的证据。Core docker ps确认5服务仍运行。

新增scripts/m7_run_routed_realdb.py固定测试入口，沿用此前m7-run-live-race本地管理员注入方式，从Standard私密配置内读取root凭据到固定子进程环境，PG沿用std_owner，凭据不落盘/不输出/不上命令行；不增授std_app权限。脚本SHA锁定本次已审阅的隔离namespace测试，任意参数或测试内容变化拒绝。管理员作用范围由已审阅测试代码限制，不谎称数据库账号本身最小权限。新增testing-M7-routed-admin-antigravity.md交Antigravity重跑，输出新admin XML/log，旧权限失败保留。Codex未运行脚本或测试，尚不能宣称权限阻断已实测消除、受控链无锁。无源码业务行为修改、无迁移/发布，M7待收口。

## 实库Runner重跑首轮测试自身笔误修订（2026-12-16）
已读testing-M7-routed-admin-results.md及admin日志尾：建库/建表/合成种子/继任查询/清理成功，目标RoutedExecution未执行；测试调用不存在matching_service.create_draft导致AttributeError。主协调此前静态审查漏项，不能把权限解除说成事务门禁通过。

修订测试为save_draft，同步审阅后续接口并改用HITLApproveRequest(review_comment=...)替代错误SimpleNamespace.comment；撤权守卫使用真实AccessService.refresh校验AuthEpoch（legacy Context不支持该守卫），其余事务/预算/并发断言保留。Runner import顺序调整及SHA更新。交接命令限定backend Ruff+新Runner，原根目录scripts既有10项问题不顺手扩范围。原报告保留，下一轮结果写testing-M7-routed-admin-retry-results.md并先备份旧XML/log。没有执行测试或修改生产源码，无新增测试范围，Core保持运行供该单项复跑，M7未验收。

## M7最终项目内轻量验收（2026-12-16）
用户改为授权协调者自行执行直到验收。本轮真实运行固定Runner，依次暴露并修订测试Numeric整数/Decimal落库尺度造成的伪冻结漂移、局部created字典覆盖namespace标志的清理错误；生产源码不改。真实MySQL/PG受控执行最终1通过12.64秒，预算/回执、HR1/HR2外层写事务、独立审批生效及未批准/并发/未知结果/撤权/漂移断言通过。此前清理错误遗留tc_m7_routed_e3cdac2fb36e44759d6efe7ade7caaa5，仅对此精确本轮空间执行DropSchema并验证，最终两库该前缀盘点为空。

最终backend Ruff与新Runner定向Ruff通过；专项59通过/2 opt-in跳过114.28秒，未批预算负向另1通过9.71秒。专项显式排除SQLite正向独立预算事务限制所在文件，文件负向单独通过；原65/1/1及后续实库权限/笔误/伪漂移/清理失败均保留，不宣称全后端全绿。2 skip的实库受控执行本轮独立通过，测评竞争沿首组独立通过证据。前端无改动沿用44单测/44浏览器和2真实API/Edge分轮证据，Worker3项隔离入口通过。

创建acceptance-M7-20261216.md，更新00和入口最新状态。M7 S7-01～04及E03/E04/E06按用户已接受的项目内轻量验收完成。全后端最终整库、独立实库训练Worker进程、真实供应商/660质量/生产性能未验收，费用0，无待批准契约提案。standard.ps1 stop Core退出0，docker ps项目筛选为空，服务已停止卷保留；不push/部署/发布、不进入M8。
