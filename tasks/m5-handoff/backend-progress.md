# M5 后端进度

- 工作树：C:/Users/Windows/.codex/worktrees/m5-backend/TalentChain_AI_2026；分支 codex/m5-backend；初始基线7f526ed。
- 仅S5-01实施中；S5-03/04未开始，等待协调者合并联调放行。
- 协调桥接cf5afad已cherry-pick为a746901；共享文件未自行修改。
- 已实现可定位多格式解析、父子片段、单轮原问/追问改写、受控gateway dense+BM25/RRF、0.35重排、权威源过滤、版本注册与来源回查服务、新版本路由。
- 抽取式正文回答；请求内ORM全语料embedding仅作小样路径，不宣称生产性能或持久向量索引验收。
- 扫描PDF缺定位OCR适配器时明确不可用，不编造原文；待完善。
- validate_policy_message/read_sources供协调者接历史列表、历史重建、来源GET；旧无版本引用fail closed。
- Ruff已通过一次；7项初始专项通过，扩展10项正在复验；全量pytest执行中。Standard未启动，未迁移，无付费调用/外发/推送。
- 当前提案：PolicyVersion不可变钩子阻止废止字段，协调者正在处理；废止理由通过ctx.audit记录，未绕过ORM。
- 尚未提交实现；本文件将持续更新实际验证结果及未测边界。

## 2026-12-15 检查点（提交前）

- 已同步协调桥接cf5afad→a746901、快照保护031b110→a35d292、审计入口f2af573→47030fb。
- 最新 `uv run pytest tests/standard/S5-01 -q`：16 passed（合成材料/隔离SQLite/本地文件/模拟网关，无真实供应商）。包含TXT/DOCX/XLSX/PDF定位、父段独立重排、0.35/NaN边界、故障独立分类、历史/当前版本、替代与废止、撤权删源、注册原件校验和审计落库及读取脱敏。
- `uv run ruff check .`：通过。`git diff --check`：通过。
- 本树完整 `uv run pytest -q`：526 passed / 19 skipped / 2 failed，552.41s。采集启动较早，后续修订另跑上述专项。失败1：test_core::test_live_four_db_infrastructure_probe，Standard停止，MySQL unreachable；失败2：test_standard_contracts::test_lite_operations，M5四个新增路由尚未进入协调者共享允许清单。未放宽或跳过断言。
- 最新旧KB回归：5 failed / 32 passed；失败均来自旧test_kb_access夹具mock文件保存与文本解析但未mock新增可定位parse_policy，虚构绝对路径被存储安全层403阻断。已请求协调者修订共享fixture；没有在业务代码按mock状态或虚构路径绕过原件校验。
- 扫描PDF已接逐页受控OCR并保留页码；模拟模式无可信OCR时明确不可用。尚未验证真实OCR。
- PolicyResult.outcome=service_unavailable流内走既有error，失败消息来源读取仍返回service_unavailable，不能混为no_evidence。
- 单session固定适用日期，日期变化拒绝并要求新会话；来源独立短事务回查，不复用模型等待前的MySQL重复读快照。
- 待协调集成：共享旧夹具、M5路由允许清单、GET来源注册及历史读取/重建调用validate_policy_message；前后端真实接口联调。未宣称S5-01/02联合验收。
- 实际服务未测：Standard实库/迁移、Milvus持久版本索引重建/容量、真实OCR及供应商质量、生产性能。当前单轮请求内授权ORM语料dense+BM25融合与抽取式原文回答，不冒称生产索引验收。
- S5-03/04仍未开始；禁止推送、服务启停、付费调用和真实外发均遵守。

## 收尾修订

- 协调者已在本树提交共享旧KB解析夹具修订433c1e7，未放宽原安全断言。
- 上传改为Standard单次可定位解析；避免重复抽取/OCR。上一重复解析运行2失败/35通过为修订前历史，已在新一轮37 passed关闭。
- 最新一轮37项（S5-01 16 + 旧KB/员工21）通过，64.41s，Ruff通过。
- 收尾增加旧/kb/chat/stream版本保护：后续版本不再用未带版本的旧向量回答，需使用/policy/stream；旧首版按当前有效期过滤，最终引用与输出再次回查源。该修订正在复验。
- 尚无S5-01/02合并联调放行记录；保持S5-03/04未开始。

## 最终实现说明

旧问答入口检测到后续版本时已透明委托versioned_policy_stream，保留原question/session_id并采用single模式；不会因旧向量缺新版而误拒。补充委托专项1 passed。原首版链的逐段源复验37项回归通过；透明委托后的最后37项回归执行中。共享M5响应允许清单由协调者合并时更新，未擅改共享契约。

## 提交检查点

最后一轮 `uv run pytest tests/standard/S5-01 tests/test_kb_access.py tests/test_employee_policy.py -q`：37 passed，65.74s；随后新增旧入口透明委托专项1 passed。合计覆盖17个S5-01专项及21个旧KB/员工用例（非单次38项运行）。最终Ruff和diff --check通过。

已具备可供协调合并评审的S5-01实现；不将早先全量两项失败改记为通过。共享路由清单、来源GET/历史调用挂接、前后端真实接口联调及实际Standard服务仍待协调验收。S5-03/04保持未启动。

实现提交：`d535569 feat(m5): implement versioned policy sources and single-round retrieval`。提交后工作树干净；等待协调者合并检查点放行，不进入S5-03。

## S5-01 审查补丁：未完成正文历史门禁

协调者发现read_sources对非completed消息返回service_unavailable，validate_policy_message此前误把正常返回当授权通过。现增加独立门禁：assistant消息只要含正文且generation_status不是completed，直接403拒绝进入历史，不依赖来源端点的可用性结果。失败/中断正文即使带旧引用也不能用于历史列表或模型重放。

回归真实read_sources的提前返回分支，并用撤权后的空权威来源集合验证其不会被当作历史授权；failed/interrupted两种状态均拒绝。最新S5-01专项19 passed（18.21s），Ruff全树及diff --check通过。未重新运行长全量，先前全量基础设施及共享清单两项失败记录保持。未开始S5-03。

## S5-01 持久索引增量（待协调实服务验收）

- 共享同步：c9e9165→f3337d8，3fdf042→33978e5，0a7c8d1→e0d101f。无共享文件自行改写。
- 新增rag/index.py：现有Standard物理projection、PolicyChunk.id主键、版本/来源/规则/模型/空间元数据；无正文标题进入投影。复用共享PolicyIndexManifest.watermark与SyncState（target policy_vectors/generation1/object_type policy_version）。
- building→外部向量写入/Strong核验→重新授权与锁源复核→ready；失败净化projection_failed并计数，取消持久化由shield保护。并发building拒绝，row_version精确发布，源锁统一doc→version；失败保存也先doc后state。外部verify不持DB事务。
- 检索只嵌入查询并使用持久向量ID候选，ORM授权正文负责BM25/重排/最终证据。缺清单、清单不匹配、向量缺失/模型不符一律不可用；不再请求内全量嵌入正文兜底。
- 新路由GET /policy-versions/{id}/index、POST /policy-versions/{id}/index-rebuild（expected_version必填）。新源indexing、当前版本核验发布才ready、失败failed，可显式重建。
- 管理函数recover_stopped_build：不对普通API暴露，必须协调者证明worker_stopped=True且expected_state_version及watermark精确匹配才building→failed。无TTL抢占。硬退出后的恢复由协调者先证明旧进程停止再执行。
- 模型mock固定synthetic标识；非mock缺policy_embedding_pin不可用；namespace只认Context服务器注入standard_m0，其余空间未授权映射不可用。
- kb列表/上传已接policy_document_view，返回row_version/current_version_id/file_id；维持原必要字段及共享response Schema。
- 验证：早一轮56项通过（5索引+19既有S5-01+21旧KB/员工+11契约）；状态/恢复增量后的46项通过（6索引+19既有S5-01+21旧KB/员工），86.12s。锁顺序/版本可见性修订后索引与版本12项通过20.20s；新增旧投影元数据下撤权/有效期权威回查测试执行中。Ruff全树通过，完整pytest正在运行（未完成不记通过）。
- 协调者已报告Standard备份/两库升级ready及基础设施3项通过、随后停止留卷；本Worker未启停迁移。本索引尚未在真实Milvus验收，不能将隔离向量适配测试当实服务/容量通过。S5-03/04仍未开始。

## 索引收尾专项与提交

持久索引实现提交6a6e0d8。其后补充UTC epoch转换、嵌入前后固定模型身份校验、外部发布后文档/版本最新可见性复核。最新索引10项全过（28.26s），含模型中途漂移和发布中撤权不能ready、停止构建恢复需要服务器证明及精确状态匹配。Ruff与diff --check通过。全量pytest仍在运行（约50%），不记为已通过；完成后另报。S5-03/04不启动。

## 持久索引增量完整回归结果

`uv run pytest -q` 完成：548 passed / 19 skipped / 2 failed / 51 warnings，554.14s。本次基础设施探针恰逢协调者授权服务窗口并通过，不能将原先停止服务的失败抹除。两项当前失败均在共享tests/test_standard_contracts.py：test_lite_operations尚缺GET index/POST index-rebuild两个M5路由；test_capabilities_and_health尚未期望新增policy:manage。未修改共享断言、未subset或skip。

该全量启动时采集早于最后UTC/模型pin/发布中可见性收尾；收尾另经最新索引10项通过28.26s、全树Ruff与diff --check通过。收尾提交5b867cb，协调者已合并为0d07adc，主索引6a6e0d8已合并为daeb9a9。尚无S5-01/02联合验收放行；真实Edge撤权正文残留由协调者修复中；S5-03/04未开始。

## S5-03 实施检查点（已获3508ac2门禁）

- 已按协调者要求merge codex/standard，合并提交f3f4e82；三冲突由协调者解决，业务共享未自行覆盖。读取acceptance-S5-01-02-20261215.md及README，仅进入S5-03，S5-04/05仍锁。
- 同步共享72a866d→d501a3c及7c0cfb0→350fd82：PolicySentenceSupport/PolicyRetrievalTrace、ChatMessage.policy_result与PG0005均由协调者写。Worker未迁移或启停服务。
- 新bounded.py：首轮保持single流程，最多一次补检（追问解析或缺证/显式多条件），保留原问否定与例外条件；0.35不变，父段独立重排；两轮保留selected及淘汰阶段轨迹。同期明确同对象条款数值/义务矛盾列出处并转HR；适用对象不同不直接判冲突。
- 每句精确核验出处，缺引/错引/原文不支持即淘汰，部分有据仅输出获支持的句子并重新编号。服务故障及权限拒绝单列，不当no_evidence。
- policy_result完整持久化（包括无sources的no_evidence/clarification及trace）。read_sources优先读取后逐源逐句实时复验，重新构造正文与编号，实际message.content须一致；未知旧正文/不一致正文拒绝。无据/澄清仅返回已知非事实文案，不用旧持久正文冒充已核验事实。
- 全部外部模型步骤前复验原候选与父段；引用yield到正文yield之间再次查源。任何原候选变化保守403，不能统计为正确拒答。补检故障保留实际第2轮阶段。
- 开发对照见tests/standard/S5-03/DEVELOPMENT-COMPARISON.md：有据分母2，single误拒1/2、bounded0/2；无据分母1，两模式误答0/1。权限/故障另列，不纳入该三题分母。全部固定合成替身，不读取/调优冻结660条，不外推模型质量。
- 最新S5-03专项17 passed（14.66s），含FastAPI stream→SQLite policy_result→来源GET无据轨迹持久化；早批S5-01/03联合42通过，其后新安全检查另经专项。综合S5-01/03+M5契约+旧KB/员工正在收集；完整pytest已启动，未完成不计通过。全树Ruff通过。
- 保留边界：确定性改写与抽取式回答，非通用语义冲突识别；真实模型/OCR/生产性能未测。PG0005实库升级因协调者资源门禁仍阻断，隔离SQLite代替不了实库升级。未外发、未付费、未启停迁移、未推送，S5-04/05未开始。

S5-03综合命令 `uv run pytest tests/standard/S5-03 tests/standard/S5-01 tests/test_m5_contracts.py tests/test_kb_access.py tests/test_employee_policy.py -q`：80 passed，94.36s。最终17项S5-03专项包含来源复验补丁，14.66s通过；两轮测试有重叠不相加。全量仍运行，先提交供协调者合并评审。

开发对照用例收尾：明确direct问外派培训审批、absent问携带宠物（语料只有培训审批），避免仅凭低重排分给同一培训问题贴“无据”标签。计数与分母不变，单题对照专项1 passed，Ruff通过；不是新增质量评估。

## S5-04 当前实现与交付（2026-12-16）

- 已获94163ea检查点，merge协调基线85ecbd6；同步4a899e8/5650d67/20a0d10为b9fd41b/1f207a5/40605fb。无共享业务自行修改。S5-03长全量571通过/21跳过/2失败（577.24s）：停止基础设施probe；运行中切基线导致生成器进程旧Schema与新TS漂移。固定新进程生成器check与专项1通过已关闭后者，不改写原结果。
- graph adapter固定操作/参数化Cypher，校验Standard marker，无请求路径建schema或启停服务。ORM重建每节点/每边/每原始source权限与版本；1～3跳整路径隐藏，不回隐藏标题/计数。关系版relation_version与原始source_version分开。
- source覆盖talent/position/department/project/skill/course/policy_version/policy_chunk，以及experience/certificate/assessment/training/level_history。experience键为talent档案ID及其row_version；使用既有字段投影，隐藏则拒绝。证书只日期、测评/培训只状态，标题/姓名不作安全假设。职级历史仅level_change事件结构化L数字前后值，Record版1；不输出opaque快照。所有附属源复验父档案。管理员无安全人才标签投影时整源拒绝，临时敏感授予未接，保留限制。
- GET entities支持q/query兼容与kind allowlist；新附属类型只用安全标签筛选。POST paths/corrections、GET sync、POST rebuilds、POST stream已按共享Schema接入，协调者注册路由。stream仅确定性已核验路径摘要，不冒称问题语义理解/通用图问答；内部关系码不进正文。
- 纠错只保存pending建议，当前relation版锁定，已有pending仅同主体同payload幂等，不更改正式事实；evidence IDs必须当前可见且关联该边。
- 独立graph Task/ControlEvent、queue:graph、worker消费与python -m app.workers.graph入口；固定actor/epoch复验、任务lease、重放幂等、失败净化与补偿。拒绝TTL抢活跃writer，恢复需server stopped证明及精确lease。mode rebuild先删本关系再重建。空范围服务端逐页枚举200并冻结全部计划，清理项优先；无源/过期/旧版关系可派生删除，TaskReceipt不回源信息，进度不按隐藏关系逐条增长。
- 同步水位ops read（all范围）且逐源过滤；重建ops manage（all范围），scoped deny拒绝，不混用备份stream/handler。
- 已完成23项S5-04专项通过（38.93s）：1～3跳及中间节点隐藏/逐源删除/关系替代、离线、纠错关系版2/源版7、失败补偿重试幂等、管理员安全投影、scoped deny、六API契约、q/kind接线、>200分页清理，以及新增五源父授权/删除/版本/安全字段。最新加M5共享契约联合执行中。Ruff全树通过，diff检查通过。
- 本轮按协调指令不另启长全量。Neo4j真实适配/Worker进程实际队列/真实API浏览器尚待协调者联合验收；当前为隔离SQLite及受控传输专项，不能冒称实服务或生产性能通过。未启停迁移、未付费外发、未推送，不进入M6。

252c3aa已提交S5-04可审查实现，最新 `uv run pytest tests/standard/S5-04 tests/test_m5_contracts.py -q`：37 passed，38.48s；工作树提交后干净。联合验收及真实Neo4j/队列进程/API浏览器仍待协调者，未冒称M5完成，不进入M6。

## S5-04 审查修复：worker入口与姓名安全投影

协调者指出独立resolve漏CurrentUser.exp，现补exp=0内部身份并仍由真实AccessService.refresh重查epoch；任务不存在/类型错误及用户缺失、停用、删除均净化拒绝。启动入口改为st.check（含双库/Redis marker）且require迁移状态all ready才进入消费循环，不启动/迁移基础设施。

人才姓名包括非admin都必须通过mask_values(page)投影，full_name未返回则整源拒绝，不直接getattr输出；当前共享MASK_FIELDS不含full_name，真实投影将保守隐藏人才节点，已给协调者最小共享投影提案，Worker不改共享白名单。经历投影JSON超过8000字符整源拒绝，不截断事实。

新增真正调用resolve的隔离ORM专项（成功内部身份、缺失任务、撤销epoch）、启动未ready拒绝、非admin姓名隐藏与超长经历拒绝。S5-04 26专项通过45.37s；将启动失败断言从泛Exception收紧RuntimeError后该专项1通过2.91s；最终全树Ruff及diff --check通过。未启动服务/迁移、未跑新长全量，真实队列进程和Neo4j仍待协调联合验证。

## 姓名投影规则纠正与接线

协调者核对owning source确认full_name为既有TalentListItemOut基础字段，不在敏感MASK_FIELDS；generic mask_values不返回full_name不能推断姓名应隐藏。已同步共享c200ab9→2313fde的talent_label，authority人才分支改调用此helper，不直接读取原始姓名、不扩M3敏感字段目录。明确source read、非admin沿用talent_out基本视图并叠加page字段投影，admin及显式None仍整节点隐藏。前段“白名单缺姓名故真实节点全部隐藏”的限制记录是修正前状态，不是最终行为。

`uv run pytest tests/standard/S5-04 tests/test_graph_identity_projection.py -q`：27 passed，44.31s，包含既有显式None隐藏专项；全树Ruff通过。未另启长全量、未启停/迁移基础设施。此接线单独提交供协调者合并。

## 真实岗位授权引用修复

协调浏览器实际发现Position不能传AccessService.ref（人才专用，会读取user_id）。authority岗位分支现明确ObjectRef(dept_id=position.dept_id)，仅人才用access.ref，不将岗位ID当talent_id。

新增真实Position ORM+实际AccessService/角色规则/epoch专项，不使用FakeAuthority；验证无user_id的岗位可正常解析，原始源类型/ID与row_version匹配，过期版本拒绝。专项1 passed（6.76s）；全树Ruff、diff --check通过。不以本修复声称真实浏览器链已通过，交协调者复验。

## Graph SSE stateless meta协议修复

真实联调发现streamGuard要求meta先于delta。已同步共享880f15e→d73c94d，在graph produce首条发mode=stateless、session_id/message_id=None、真实request.state.request_id；不伪造会话整数、不持久化制度会话、不新增迁移。新增真实ASGI流协议专项检查meta→delta→done及完整meta载荷。与M5契约联合16 passed（14.62s），Ruff修复import后通过、diff --check通过。真实浏览器链交协调者复验，未额外跑长全量。
