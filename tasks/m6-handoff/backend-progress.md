# S6-01 后端进度

 状态：实现中；仅 S6-01 放行，S6-03/05 未启动。

## 共享阻塞提案（请协调者处理）
- upload 仍 BackgroundTasks + Redis TTL，缺持久任务/outbox和重开任务列表；需 Context/worker/task 路由集成，Worker不修改。
- document_service.extract_text 的扫描PDF OCR结果丢页码/顺序，mock“图像文档待核实”不能作为解析成功；建议复用 located parser，按页返回原文和证据。
- approval_service 的 archive_merge 执行需协调者核验目标版本、HR节点、唯一执行回执、源到目标映射、终审后撤权、索引outbox恢复；Worker只修改草稿产生端。
- chat_service.talent_stream 为共享文件，多档案回答应逐人来源版本、定位、逐句支持及持久读取重验；需要协调者补丁，不得以现有流结束当证据验收。
- FR-108 当前契约仅分类/标准名/别名，缺熟练度审核、图谱映射/纠错、原始表述留存契约，请硬化后通知Worker。
- 标签写入需同库持久幂等回执（现有AccessMutationReceipt在MySQL，标签在PG，不满足跨库原子性）。请提供PG标签mutation receipt或正式任务执行契约；先实现读接口与安全维护原语，写端在未具备原子回执时拒绝而非虚报幂等。

真实供应商/OCR、真实基础设施与冻结集均未执行；无服务启停。

## 第一轮实现与验证
- 独占代码已增加tags静态路由、词表读取、profile-history授权入口；写标签返回503依赖异常，无假幂等。画像评分来源读取尚未接入，暂时null，不能宣称AC-107通过。
- 上传改为复用located parser，PDF/DOCX/TXT保留定位及SHA256；图片单页OCR保留页码；Mock扫描件明确依赖失败，不生成虚构人才。定位元数据保存在profile_tags.import_source，未改共享Schema。
- semantic-search按当前关系库重验dept/person_status；查重不信任超出授权集合的向量返回。
- 第一轮专项3 passed；全库ruff通过；全量pytest执行中。补充两项提取专项待执行。
- 上述为可集成检查点，非S6-01完成。请协调者优先回复共享阻塞与标签同库回执方案。

## 全量首轮原始失败输出（控制台末段）
期间仅修复extract_text兼容入口；运行进程仍持有旧模块，因此下面两项以新进程专项复测为准。本次非固定最终提交全绿。
```text
....                                     [100%]

================================== FAILURES ===================================
_ test_upload_rebuilds_current_authority_and_never_writes_after_revocation[before] _

aw = namespace(world=namespace(request=<function uninitialized_world.<locals>.request at 0x000001D2D0E8BC40>, client=<httpx...'employee': 4, 'hr_lead': 5, 'reader': 6}, clock=[datetime.datetime(2026, 12, 15, 8, 0, tzinfo=datetime.timezone.utc)])
monkeypatch = <_pytest.monkeypatch.MonkeyPatch object at 0x000001D2CFAD9340>
when = 'before'

    @pytest.mark.parametrize("when", ["before", "during"])
    async def test_upload_rebuilds_current_authority_and_never_writes_after_revocation(aw, monkeypatch, when):
        from app.services import talent_service
        from app.services.context import Context
    
        calls = []
    
        async def revoke():
            async with aw.world.mysql() as db:
                row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
                row.epoch += 1
                await db.commit()
    
        async def extract(*args):
            calls.append("extract")
            return "private resume"
    
        async def parse(*args):
            calls.append("parse")
            await revoke()
            return {}
    
>       monkeypatch.setattr(talent_service, "extract_text", extract)
E       AttributeError: <module 'app.services.talent_service' from 'C:\\Users\\Windows\\.codex\\worktrees\\m6-backend\\TalentChain_AI_2026\\backend\\app\\services\\talent_service.py'> has no attribute 'extract_text'

tests\standard\S3-01\test_access_services.py:954: AttributeError
_ test_upload_rebuilds_current_authority_and_never_writes_after_revocation[during] _

aw = namespace(world=namespace(request=<function uninitialized_world.<locals>.request at 0x000001D2D21B5760>, client=<httpx...'employee': 4, 'hr_lead': 5, 'reader': 6}, clock=[datetime.datetime(2026, 12, 15, 8, 0, tzinfo=datetime.timezone.utc)])
monkeypatch = <_pytest.monkeypatch.MonkeyPatch object at 0x000001D2D1D2ECF0>
when = 'during'

    @pytest.mark.parametrize("when", ["before", "during"])
    async def test_upload_rebuilds_current_authority_and_never_writes_after_revocation(aw, monkeypatch, when):
        from app.services import talent_service
        from app.services.context import Context
    
        calls = []
    
        async def revoke():
            async with aw.world.mysql() as db:
                row = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
                row.epoch += 1
                await db.commit()
    
        async def extract(*args):
            calls.append("extract")
            return "private resume"
    
        async def parse(*args):
            calls.append("parse")
            await revoke()
            return {}
    
>       monkeypatch.setattr(talent_service, "extract_text", extract)
E       AttributeError: <module 'app.services.talent_service' from 'C:\\Users\\Windows\\.codex\\worktrees\\m6-backend\\TalentChain_AI_2026\\backend\\app\\services\\talent_service.py'> has no attribute 'extract_text'

tests\standard\S3-01\test_access_services.py:954: AttributeError
___________________ test_live_four_db_infrastructure_probe ____________________

    @pytest.mark.asyncio
    async def test_live_four_db_infrastructure_probe() -> None:
        test_app = _build_test_app()
        async with AsyncClient(transport=ASGITransport(app=test_app), base_url="http://test") as client:
            resp = await client.get("/api/v1/health?probe_db=true")
            assert resp.status_code == 401
            from app.core import check_infrastructure_health
            infra = await check_infrastructure_health()
>           assert infra["mysql"] == "healthy"
E           AssertionError: assert 'unreachable' == 'healthy'
E             
E             - healthy
E             + unreachable

tests\test_core.py:80: AssertionError
------------------------------ Captured log call ------------------------------
WARNING  app.core.database:database.py:119 MySQL health probe failed: (asyncmy.errors.OperationalError) (2003, "Can't connect to MySQL server on '127.0.0.1' ([WinError 1225] Զ�̼�����ܾ��������ӡ�)")
(Background on this error at: https://sqlalche.me/e/21/e3q8)
WARNING  app.core.database:database.py:128 PgSQL health probe failed: [WinError 1225] Զ�̼�����ܾ��������ӡ�
WARNING  app.core.database:database.py:136 Redis health probe failed: Error 22 connecting to 127.0.0.1:26379. Զ�̼�����ܾ��������ӡ�.
____________________________ test_lite_operations _____________________________

    def test_lite_operations():
        spec = app.openapi()
        baseline = json.loads(FIXTURE.read_text(encoding="utf8"))
        assert len(baseline) == 64
        from app.schemas.access_contract import ACCESS_ENDPOINTS
        from app.schemas.m3_contract import M3_ENDPOINTS
    
        current = signature(spec)
>       assert set(current) - set(baseline) == {f"{m} /api/v1{p}" for m, p, *_ in ACCESS_ENDPOINTS} | {
            f"{m} /api/v1{p}" for m, p in M3_ENDPOINTS
        } | {
            "GET /api/v1/capabilities",
            "GET /api/v1/graph/entities",
            "POST /api/v1/graph/paths",
            "POST /api/v1/graph/corrections",
            "GET /api/v1/graph/sync",
            "POST /api/v1/graph/rebuilds",
            "POST /api/v1/graph/stream",
            "GET /api/v1/kb/documents/{id}/versions",
            "POST /api/v1/kb/documents/{id}/versions",
            "POST /api/v1/policy-versions/{id}/retire",
            "POST /api/v1/policy/stream",
            "GET /api/v1/chat/messages/{id}/sources",
            "GET /api/v1/policy-versions/{id}/index",
            "POST /api/v1/policy-versions/{id}/index-rebuild",
            "GET /api/v1/admin/model-routes",
            "PUT /api/v1/admin/model-routes",
            "POST /api/v1/admin/model-routes/{id}/probe",
            "POST /api/v1/assistant/runs",
            "GET /api/v1/assistant/runs/{id}",
            "GET /api/v1/assistant/runs/{id}/checks",
            "POST /api/v1/assistant/runs/{id}/actions",
            "POST /api/v1/assistant/runs/{id}/stream",
            "POST /api/v1/assistant/runs/{id}/drafts",
            "GET /api/v1/assistant/memory",
            "PUT /api/v1/assistant/memory",
            "DELETE /api/v1/assistant/memory/{id}",
            "GET /api/v1/quality/issues",
            "POST /api/v1/quality/scans",
            "POST /api/v1/quality/issues/{id}/drafts",
            "POST /api/v1/simulations",
            "GET /api/v1/simulations/{id}",
            "POST /api/v1/simulations/{id}/actions",
            "GET /api/v1/tasks",
            "GET /api/v1/tasks/{id}",
            "POST /api/v1/tasks/{id}/actions",
            "GET /api/v1/backups",
            "POST /api/v1/backups",
            "PUT /api/v1/backup-schedules/{id}",
            "POST /api/v1/backups/{id}/actions",
        }
E       AssertionError: assert {'DELETE /api...ownload', ...} == {'DELETE /api...ownload', ...}
E         
E         Extra items in the left set:
E         'GET /api/v1/talents/tags'
E         'POST /api/v1/talents/tags'
E         'PUT /api/v1/talents/tags/{tag_id}'
E         'GET /api/v1/talents/{id}/profile-history'
E         Use -v to get more diff

tests\test_standard_contracts.py:51: AssertionError
============================== warnings summary ===============================
D:\TalentChain-Standard\runtime\Lib\site-packages\vanna\core\tool\models.py:28
  D:\TalentChain-Standard\runtime\Lib\site-packages\vanna\core\tool\models.py:28: PydanticDeprecatedSince20: Support for class-based `config` is deprecated, use ConfigDict instead. Deprecated in Pydantic V2.0 to be removed in V3.0. See Pydantic V2 Migration Guide at https://errors.pydantic.dev/2.14/migration/
    class ToolContext(BaseModel):

tests/standard/S2-01/test_simulations.py: 22 warnings
tests/standard/S2-03/test_quality.py: 3 warnings
  D:\TalentChain-Standard\runtime\Lib\site-packages\alembic\config.py:604: DeprecationWarning: No path_separator found in configuration; falling back to legacy splitting on spaces, commas, and colons for prepend_sys_path.  Consider adding path_separator=os to Alembic config.
    util.warn_deprecated(

tests/standard/S2-01/test_simulations.py: 22 warnings
tests/standard/S2-03/test_quality.py: 3 warnings
  D:\TalentChain-Standard\runtime\Lib\site-packages\alembic\config.py:572: DeprecationWarning: No path_separator found in configuration; falling back to legacy splitting on spaces/commas for version_locations.  Consider adding path_separator=os to Alembic config.
    util.warn_deprecated(

-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html
=========================== short test summary info ===========================
FAILED tests/standard/S3-01/test_access_services.py::test_upload_rebuilds_current_authority_and_never_writes_after_revocation[before]
FAILED tests/standard/S3-01/test_access_services.py::test_upload_rebuilds_current_authority_and_never_writes_after_revocation[during]
FAILED tests/test_core.py::test_live_four_db_infrastructure_probe - Assertion...
FAILED tests/test_standard_contracts.py::test_lite_operations - AssertionErro...
===== 4 failed, 609 passed, 24 skipped, 51 warnings in 622.27s (0:10:22) ======
```

## 最终检查点交付（待协调，不是Task完成）
- 修改：talent_service.py、talents.py、archive_parser.py、services/talents/extraction.py、services/talents/profiles.py、tests/standard/S6-01/test_talent_m6.py及本进度文件。
- `uv run --no-sync ruff check .`最终通过；`python ../scripts/talent_contracts.py --check`通过；git diff --check通过。
- 全量首轮：637项，609 passed / 24 skipped / 4 failed（622.27s）。原始末段在上；未改跳过条件。修复extract_text入口后，新进程上传撤权before/during两项通过。
- 补充提取专项首轮2失败/5通过：测试错误地写tmp目录，命中存储根403保护；已改用正式storage.save_bytes，不放松保护。最终7项专项（5项S6-01+2项旧撤权）通过。
- 剩余全量失败：基础设施探针mysql unreachable（服务停止，Worker禁止启停）；test_lite_operations缺批准的M6四端点清单。请协调者在backend/tests/test_standard_contracts.py清单增加 GET /api/v1/talents/tags、POST /api/v1/talents/tags、PUT /api/v1/talents/tags/{tag_id}、GET /api/v1/talents/{id}/profile-history；不更改Lite原快照。
- 本次未验收：完整标签治理/同库幂等写、画像评分证据版本刷新、多档案问答逐句证据、持久导入恢复、批准合并恰好一次与撤权重验。需协调者回复共享提案后继续S6-01；不得放行后续Task。
- 未触及共享资产，无裸SQL增量、无外发/付费/冻结集、无服务启停、无push发布。

## 续轮共享契约提案（feee92f合并后）
1. 持久导入无需新增Models：Task(task_type=talent_import,task_key=tsk_...)保存文件清单/defaults/explicit_fields/preference/space；每文件PG ExecutionReceipt(execution_key=talent-import:{task.id}:{index})与档案同事务；Task.plan.items为可重建摘要。ControlEvent(action=talent_import,object_type=task,object_id=task.id,payload_ref=task:{id})同MySQL事务入队。Worker逻辑签名 `await services.talents.imports.run_import(ctx, task_id: str)`；需协调者独立worker创建当前actor身份/space Context并调用，不使用过期请求JWT，重验auth_epoch/角色/当前范围；事件确认仅在task terminal后。
2. 审批跨库恢复需要共享workflow_service.create_approval新增可选 `idempotency_key: str | None`，确定thread_id且同MySQL事务查重/建审批+通知；接口 `await create_approval(..., idempotency_key=f'talent-import:{task.id}:{index}')`。或协调者提供 `await ensure_import_approval(ctx, execution_key, talent_id, payload, title, reason)` 同语义。PG回执保存approval引用；若MySQL提交后PG回执前崩溃，用确定键回查同一审批；必须保证checkpoint重复suspend安全。Worker暂不修改该共享服务。
3. FR108模型增量：TalentSkill.proficiency当前NOT NULL且无raw_label/reviewer_id/reviewed_at/graph mapping。请新增 nullable proficiency、original_label(str)、source_locator(dict)、reviewer_id/at、review_note，review_status=pending/approved/rejected，独立TagGraphMapping(tag_id,node_key,version,review_status,reviewer,reason)。保留原始表述及来源不可覆写。
4. FR108请求建议：TalentSkillWrite(tag_id, original_label, proficiency:float|null, evidence:TalentEvidence)；TalentSkillReview(status:approved|rejected,note)；TagGraphMappingWrite(node_key,reason)。路由建议GET/POST /talents/{id}/skills、POST /talents/{id}/skills/{skill_id}/review、GET/PUT /talents/tags/{tag_id}/graph-mapping，写操作Idempotency-Key，更新If-Match。HR审核不可自审（提交actor持久化），每次审核保留历史，approved前不用于规范化检索/图谱。请协调者硬化准确Schema/Models/迁移后通知。
5. 恢复任务列表可复用GET /tasks但当前过滤仅operations；建议协调者扩展talent_import到按actor且当前权限重验的列表，或批准GET /talents/tasks返回现有UploadTaskProgressData列表。Worker先不增加未批准端点。

### 持久导入当前接线细节
- 已实现 `create_import(ctx,task_key,files,defaults,preference,explicit_fields)`、`run_import(ctx,task_key)`、`import_progress(ctx,task_key)`；现有upload保存Task+ControlEvent后，BackgroundTasks仅尝试加速执行，进程丢失仍有outbox待独立worker接线。进度读取完全从MySQL恢复，不依赖Redis。
- 新档案与ExecutionReceipt、archive/profile版本及PG AnalyticsEvent(action=talent_index,event_key=talent-import:{task.id}:{index}:index)同事务提交；避免在未提交事务中向Milvus写幽灵数据。请协调者索引消费者接线talent_index：按当前源重验，调用index_talent，上游回执已存在时只补索引，禁止重做导入。
- 重复档案仅调用提案2的ensure_import_approval，未接线时明确依赖异常，保留队列任务等待恢复，不创建新主档。共享ensure必须先从执行键命中同一审批后再返回，支持审批已终审/拒绝也返回同一引用。
- 初步2项持久导入测试通过：Redis丢失仍可取进度/隔离owner；PG提交后、MySQL进度前模拟进程崩溃，换全新sessions恢复两次只新增一档案一回执。
- 当前FR108只有分类/别名词表契约，新增独立resolve_labels服务保留original_label、未知不编分、歧义拒绝；审核/熟练度/graph mapping仍等待本轮精确契约增量，不写共享文件。

## 协调增量同步与第二轮记录
- 独占持久导入检查点提交bd14261，随后已merge codex/standard的0007/治理Schema及幂等create_approval；共享资产未直接编辑。
- 已改用`create_approval(..., idempotency_key=execution_key)`，不再要求ensure_import_approval新函数。
- Graph mapping PUT版本规则：首版If-Match绑定SkillTag.row_version；已有历史时绑定最新TagGraphMapping.row_version。每次PUT追加version_no，旧版不覆盖；review绑定被审核mapping.row_version且禁自审。GET返回完整版本历史，消费侧只采用approved。
- 新发现共享唯一约束缺口：TalentSkill当前唯一(talent_id,tag_id,source_version)会让不同assessment_id但同版本号1互相冲突。建议协调者迁移改为(talent_id,tag_id,source_type,source_id,source_version)，否则正常同技能新增测评证据被409拒绝。Worker保留现有约束不修改。
- 联合首轮51通过/3失败/1 deselected（118.96s）；前两失败为幂等审批hook未接，当时已明确依赖失败，现已接create_approval待复测；第三test_failed_background_commit_counts_each_file_once注入Context.save，已不覆盖新PG原子提交点，旧期望“提交失败即档案失败”不再对应持久恢复语义。请协调者更新该共享测试为PG提交前失败可重试/PG提交后MySQL进度失败可恢复，禁止把生效档案标failed。
- 本轮增加治理实现governance.py及批准路由，仍在测试，不宣称完整FR108通过。

## 最新实作进度
- 共享治理已合并，新治理专项2项通过；S6-01合计11项通过（当时27.18s），禁自审/跨人证据拒绝/同键重放只一审核/映射历史不覆盖均有断言。
- imports创建时读取原件SHA256入Task.files，恢复前重新读取原件比对，回执input_hash含SHA；成功任务及跳过已有文件的路径也通过get_import重验所有talent_id当前可见性，已删除源不输出旧文件和结果。
- 联合首轮完整输出已在工具控制台，3失败已记录；新审批接口替换后前两待联合重跑。协调者正接独立worker和更新旧注入点测试。
- aliases检索展开只采用当前可见人才approved TalentSkill所用标签；pending不参与。effective_graph_mapping只返回最新approved映射，待审版本不覆盖既有已审映射。图投影消费者由协调者调用并重验源。

### 治理与恢复联合检查点
- S6-01最新14专项通过（31.79s）：包含同task并发重复消费后仅一主档一回执、成功后删源读取/恢复拒绝、原件替换拒绝、审批MySQL提交后PG回执前crash恢复同一审批；审批测试hook为受控替代，真实共享幂等审批专项单列。
- 前轮联合24通过/1失败（56.88s），仅旧Context.save注入点测试仍失败，由协调者更新；两个真实上传疑似重复回归在接上幂等create_approval后通过。
- 最新新增冻结解析结果/审批payload到Task.plan.prepared，防止恢复时模型输出漂移或来源快照变化造成不同幂等请求；不在进度响应中返回prepared。
- 代码改动文件：talents.py、services/talents/imports.py/tags.py/governance.py、tests/standard/S6-01；talent_service.py沿bd14261的durable派发。所有共享Schema/Models/迁移变更均来自协调者merge。
- 余接线：独立talent worker、PG talent_index消费者、图谱消费者使用approved映射/skills；均由协调者独占。任务列表GET /talents/tasks已加按本人/当前权限过滤的100条上限。

### 最后验证与协调边界
- a6cf56f为治理/恢复完整独占提交；a045f2f为合入协调者PG0008的merge。合并时同源add/add保留已验证独占实现，共享Models/迁移保留主仓版本；自动合并曾漏恢复talents.py异常类型import，已纠正并ruff通过。
- PG0008同步后S6-01专项14通过（32.44s）。上传/共享幂等审批联合12通过/1失败（39.70s），失败仍仅旧Context.save注入测试，未改成skip或弱化断言；待协调者共享测试提交后再复跑。
- Standard真实数据库/独立worker/生产向量由协调者启动验收，本轮不擅自运行实服务测试。全量pytest历史首轮609/24/4及失败修复记录保留，最新全量门禁由协调者集成后运行，不宣称全绿。

## 本轮可集成结果
- 最终S6-01专项15项全部通过（覆盖本轮导入/治理/任务列表/原件SHA/并发/删源/禁自审/审核幂等/approved别名检索）。
- 最终 `uv run --no-sync ruff check .`（backend工作目录）通过；`python ../scripts/talent_contracts.py --check`通过；git diff --check通过。
- 无手写裸SQL增量；未付费、未外发、未改冻结集、未操作基础设施。真实服务、独立worker与向量/图谱消费待主协调联合验证，S6-03/05继续未启动。
- 供协调者集成：主要独占提交a6cf56f，a045f2f仅为共享PG0008同步merge；随后小修复包含自动合并漏import纠正、当前HR/epoch复验、旧映射审核拒绝、无证据数值拒绝及任务列表测试。合并后完整任务验收由主协调记录，不能仅凭本专项宣称M6通过。

## 图谱目标与数值来源修正
- 同步协调者talent_m6.py只读Schema，不纳入Worker提交。mapping_target只接受skill:正整数，<=2**53-1且PG未删SkillTag；submit/review及幂等重放均复验，namespace由协调消费者转换。
- receipt新增method，mapping PUT按实际PUT绑定Intent。
- proficiency仅completed测评canonical_name/original_label精确同名dimension_scores，真实0保留；archive/training不生成分数。skill_view/review也复验，字段权限不reveal拒绝。测试7年经验同值不能当7分。
- training证据只允许status/PlanStep.course_version_id；TrainingPlan无可靠完成时间，未用updated_at冒充；不开放旧自由文本。
- skill/mapping审核同PG事务写talent_skill_graph事件，JSON payload仅actor_id/space/auth_epoch；legacy无access不排事件。skill键按技能id+新版本；mapping键按mapping.id+skill.id，仅给approved技能排队；重放不重复。
- 首批治理5项通过17.91s，完整专项含outbox重放测试执行中；ruff全库通过。真实worker与图投影由协调者独占实测。
- 本轮完整S6-01专项18 passed（47.97s，含目标删除回放/PUT意图/年份拒绝/0分/培训自由文本拒绝/图事件幂等），ruff全库通过；未运行真实模型或外发。全量集成回归由主协调当前流水线负责；本轮仅独占修正，不宣称M6验收。

## S6-03 开始（137720a基线）
- 主协调明确放行S6-03，05仍等待联合门禁。独占services/reviews/cycles.py及reviews路由；不改共享契约。
- 实作约定：ReviewCalibrationRequest.evidence只接{"source_type":"performance","source_id":PerformanceRecord.id,"source_version":version_no,"talent_id":id}，同周期同人才源存在且evidence非空；手工校准分数可以不同于源，但保留来源与理由，不自动修改PerformanceRecord或正式职级。
- 周期冻结snapshot保存space/组织/岗位/可见人才归属/period最新评分；snapshot不随校准修改。current+frozen scope均重验，隐藏源不计数，parent隐藏时置null。
- 分数读取沿talent_archive.read_sensitive_detail，写需HR +talent_archive.edit；组织/岗位需position_matching.read。缺项只missing_evidence/null，不用AI评级或雷达默认填充。
- 暂不调用模型；现有契约未包含AI解释字段，先完成确定性核验与证据。若必须新增建议，提案主协调增加独立org_m6.yaml及suggestions字段，仅依据本次可见核验分数。

### S6-03首轮验证
- 首轮5专项：2通过/3失败，时间戳naive/aware重放差异两项已统一UTC修复；一项测试误认为INVALID_PARAMS映射422，实际契约400，改为正确断言。
- 次轮4通过/1失败为测试假设正式等级L1，真实fixture L2；改为比较更新前后同一等级，未降低不自动调级断言。
- 随后8专项全部通过（29.33s），新增隐藏parent/岗位迁到隐藏部门及并发校准测试正在运行。
- 受限AI建议及org_m6_suggestions.yaml已按协调批准加入；只传可见且有分数者ID/分数/allowed_signals，缺项程序返回supplement_evidence不发模型，explanation与来源由程序重建。模型越界503、调用中来源失效409已测，不写正式分数或等级。
- 契约检查首轮因只同步新Schema而本树TS旧版失败；已从codex/standard同步生成orgReviews.ts（不运行生成器改写共享资产），不纳入独占提交。
- 最新S603专项10 passed（35.49s），并发同周期创建只允许200/409；并发同calibration_version恰好一200一409，数据库仅一校准。隐藏父级/岗位迁移后历史不泄露；缺源后仍待补充，后来有同周期真实来源可人工校准。
- 准确端点：GET/POST /reviews/cycles；GET /reviews/cycles/{cycle_id}；POST /reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations；POST /reviews/cycles/{cycle_id}/suggestions。全使用responses.documented，原审批路由不改；只同步主协调Schema/生成TS，未编辑共享设计。
- 全库ruff与org_review_contracts.py --check已通过。现在执行完整pytest，相关失败逐项保留；S603待协调者03/04联合验收，S605未启动。

- 完整回归运行中复核发现：若中间校准的来源删除、后一校准来源仍有效，后一条before_snapshot不应透出已失效前分数。已把中间失效标志传给后续before投影，保留有效after，新增专项验证。全量进程加载的是4b502af，此补丁单独新进程专项复测分列。
- 中间校准删源补丁后11项S603专项通过（41.27s）；完整回归已过四成暂无失败输出，仍运行。独占首交SHA4b502af，主协调已合入为8e6dbc2；本次补丁独立提交便于cherry-pick。

- 校准自由dict证据入口补充严格标识校验：source_id/source_version/talent_id须真实整数且安全范围，拒绝嵌套对象/布尔/超界后才查ORM，避免外部错误变成数据库500。全量仍按4b502af单进程跑，后续修正均分列专项复测。

## S6-05最小契约提案（只读评估，未放行未编码）
现有match_service/explain_match缺失项补0、模型可改总分、预警把合格数当在职数，不能复用为Standard事实口径。建议由主协调硬化以下最小增量：
1. Position.required_qualifications_json:list[str]（可先以规范证书名匹配现有Certificate.name/valid_from/expires_on，缺记录=待核实，不凭无记录断言不持证）。同步PositionUpdateRequest/PositionOut、JobModel允许抽取；versions.FIELDS['position']及PositionVersion.requirements必须纳入资质要求，避免职位快照漏字段。Worker仅在放行后修改JobModel/独占服务，其余协调者写。
2. matching_m6基础：MatchEvidence(source_type,source_id,source_version,talent_id可空,locator,excerpt安全片段)，HardCondition(field,required,actual:any|null,status=pass/fail/pending_verification,evidence[])；MatchFactor(key=skill_fit/experience_fit/assessment_fit/vector_score,score:float|null,reason,evidence[])；CandidateMatch(talent_id,eligibility=eligible/ineligible/pending_verification,hard_conditions,factors,total_score:float|null,rank:int|null,missing_fields[],archive_version_id,profile_version_id)。所有数值0与未知null严格区分，不对缺失维度重分配权重，正权重分项缺失则total/rank=null；硬门槛fail/pending不进入正式排名。
3. 冻结对照：Weights四项0..1且sum=1；WeightCompareRequest(job_id,talent_ids1..50,baseline_weight_version_id,candidate_weights)；WeightCompareResult(job_id,position_version_id,baseline_weight_version_id,snapshot_hash,baseline_weights,candidate_weights,items[{talent_id,eligibility,factors同一份,before_score|null,after_score|null,before_rank|null,after_rank|null,hard_conditions}],scope_note)。建议POST /matching/compare-weights；一次读取冻结候选+来源+向量，重复用同一factors复算，不重新模型评分；after只试算、不动Position.current_weight_id/WeightVersion。权重正式保存另需PUT /positions/{id}/weights +If-Match+Idempotency-Key且单独确认，复用capture(weights)。
4. Standard双向结果建议新增POST /matching/m6/job-to-talents、POST /matching/m6/talent-to-jobs返回含CandidateMatch的列表（或批准旧结果Schema total/vector/分项变nullable并增加status；旧强float契约不能表达缺证据），保留Legacy接口兼容逻辑。方向不同共享同一hard-filter和程序分项引擎，向量仅召回不能豁免门槛，模型只能解释已计算数字。
5. 缺口与继任：建议GET /positions/{id}/succession -> SuccessionPlan(run_key,job_id,position_version_id,target,in_service,candidate_pool,vacant,overstaffed,qualified_count,qualification_pending_count,candidates[])。在职口径按实际job_id+status，qualified_count独列，候选池不占编制。candidate含CandidateMatch/gaps[{dimension,current_score|null,target_score,gap|null,evidence}]/readiness=ready/development/pending_evidence/expected_months:int|null/preparation_evidence[]/uncertainties[]。预计周期无有效依据须null，不能伪造0。
6. 继任培养草稿：POST /positions/{id}/succession-drafts +Idempotency-Key，body{talent_id,run_key或snapshot_hash,reason}；返回{id或execution_key,status='draft',job_id,talent_id,gaps,expected_months|null,evidence,uncertainties,actions建议列表}，仅PG保存SuccessionCandidate.evidence.draft，不创建TrainingPlan、不派发、不任命。缺准备周期/匹配分时当前SuccessionCandidate.expected_months/total_score NOT NULL会迫使假0，建议协调者改nullable（check约束可保留）或明确只持久化两者皆有据者、待核实只返回不落该表；优先nullable以便保存缺据草稿。
7. 版本与审核：JobMatchResult已具position_version_id/profile_version_id/weight_version_id/hard_conditions/evidence，应强制填绑定；原始radar_scores、work_years默认0不能充当证据，学历'其他'也不能自动当已核实不达标。M6模型/提示词只用授权归属证据，级别/继任高风险结论须独立复核或明确待人工；scope及版本变化时409/403，别自动重排旧冻结对照。以上准确命名/端点由协调者最终锁定，Worker等待放行。

## S6-03全量结果（Worker首轮，原始失败保留）
- 命令：backend/下TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，uv run --no-sync pytest -q --junitxml=../.standard-local/m6-s603-worker-full.xml。
- 原始结果：2 failed / 649 passed / 26 skipped，677 tests，711.13s；XML无errors。文件.standard-local/m6-s603-worker-full.xml（本机忽略目录）保留初轮，不被复测覆盖。
- FAIL test_standard_contracts.py::test_lite_operations：共享增量允许列表未列 GET/POST /api/v1/reviews/cycles、GET /api/v1/reviews/cycles/{cycle_id}、POST /api/v1/reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations、POST /api/v1/reviews/cycles/{cycle_id}/suggestions。交协调者扩展清单，不改Lite64条原快照。
- FAIL test_stream_disconnect.py::test_real_http_disconnect_closes_provider_and_saves_partial：provider关闭事件2秒超时。chat_service/streaming由主协调独占且已另行修复，本Worker不改共享服务或测试；该失败仍保留，需协调者在最新集成基线复测。
- 全量进程加载独占4b502af+协调者org_reviews Schema/TS，之后b74cbf3删源before保护补丁11专项通过41.27s、b2225ac标识验证3专项通过21.25s；不将这些说成全量一次全绿。ruff全库与org_review_contracts --check通过。源文件增量零裸SQL。
- 完成S603代码与提案，等待共享03/04整合及后续05明确放行。主协调报告联合22专项/真实API E05浏览器为独立证据，不与本Worker mock+SQLite数据合计。

## S6-05恢复与实现检查点（9e068cd同步基线）
- 已检查现有engine.py/service.py实际源文件可解析（无转义引号语法问题）；已接7个批准端点，新增JobModel资质抽取字段、受限权重建议prompt。独占services/matching/{engine,service}.py。
- 首版3专项通过10.70s；补fresh事务来源复验后1失败/2通过，发现get_draft在rollback后读取expired ORM对象触发MissingGreenlet；改为冻结stored返回体/人才ID及重新读取当前人员，随后3通过11.29s。
- 当前状态仍实现中，尚非S605验收。已落实：敏感详情不足则姓名受限/学历年限资质待核实/技能不泄漏；硬筛后只有passed进向量；原摘要只在本机比对、provider只收结构岗位字段；provider之后rollback换新事务复验来源全签名与范围；持久来源hash不含重新计算向量得分；继任逐岗位维度当前/目标/差值，周期无据null；有据且完整四分项的正式匹配写JobMatchResult版本绑定；对照不写权重/正式结果；草稿同库幂等保存owner/space/来源hash/完整返回/请求体。
- Legacy双向接口已接确定性引擎，仅完整有据通过者返回；不再采用模型total作为事实。Legacy预警按实际在岗编制而非合格人数计算空缺，qualified单列；无有据候补不返回假0。
- 待完成：扩大授权/来源变化/双向/证书有效期/0分/权重可复算及真实分项落库专项、受限AI固定分项解释、检查全部旧回归；ruff全库/完整pytest仍待本轮执行。未操作真实服务、付费、冻结集或共享Schema。
- 精确共享缺口：当前JobMatchResult非nullable vector/total，暂仅全部四分项有据者落库，未知者仅新接口返回；符合本轮派单选项。标准权重建议只建议保留当前版本，未宣称模型优化质量。

### M3字段策略精确共享缺口（请协调者硬化）
- 按root要求，pair现已明确field_methods(talent_archive,page)逐字段reveal检查full_name/highest_education/work_years/profile_tags/certificates；模型场景单独检查。Position模型字段required_skills_json/required_qualifications_json/weights也逐字段reveal，不以read或sensitive动作替代字段授权。
- 现有schemas/access.py MASK_FIELDS['talent_archive']不包含上述五字段且无position_matching entity，M3管理接口无法配置reveal；在没有协调者扩展Schema/MaskRuleInput前，access=true将保守姓名受限/缺分/不发岗位模型，legacy仍可按既有角色运行。请root硬化这些准确字段及position_matching entity的page/model策略；Worker禁止自行改共享access schema。
- Weight建议provider之后已rollback新事务检查岗位版本与权重值，不能只靠epoch。AI匹配说明只选择可授权分项key，程序重建固定数字和原本证据，不让模型生成分数/事实。

### S605审查修正进度
- a63953b后新增字段page/model逐项reveal与岗位page策略查询（无配置拒绝，不靠对象allow），提供共享M3白名单精确缺口给root；受限模式测试只替代岗位策略词表，实际角色/deny/ORM仍真实SQLite。
- 硬过滤先于召回，failed/pending不送向量；fresh事务重验provider之后完整来源签名；摘要仅本地比较。反向已改col_job_models+jd_digest当前岗位核验，绑定job_vector来源；不假借正向分数。
- 继任逐维current/岗位target/gap，不再低于80泛称差距；无同口径准备计划则months=null。权重建议调用后复验岗位版本/权重。
- 受限AI说明matching_m6_explain只选已授权的已计算分项key，服务器重建数值/事实说明，不能产出/覆盖总分、排序或证据。新旧所有生产匹配入口均走新引擎，不调用旧explain_match算分。
- 持久正式匹配绑定本次随机run_key、position/profile/weights版本及hard_conditions/evidence；legacy_results仅ctx.match_result_ids查本次id，移除历史最新兜底。分项有缺只新接口返回null，不插旧NOTNULL假0。
- 旧shortages前三候补从有据且硬通过内部候选映射，不再恒空；实际编制与qualified分列。
- 6专项通过18.33s；随后字段拒绝/反向两岗位/legacy无假分合计8通过24.91s，逐字段策略补丁后8通过26.09s。反向改库后复测中。ruff全库现通过，完整pytest待最终补丁后执行。

- 最新完整S605专项10 passed（28.38s）：新增反向仅col_job_models且job_vector证据、模型伪造人才ID越界503。全库ruff通过。root报告E02真实API受控SQLite1通过/首批15联合专项为独立证据，不同运行不合并计数。
- 追加小修正qualified_pending_count不把明确failed且缺score者当待核实，避免“失败”混入pending统计。真实向量/供应商质量未测，不宣称验收。

### 最终M3词表裁决覆盖前提案
- root明确不扩MASK_FIELDS基础字段：full_name/highest_education/work_years/profile_tags和岗位结构字段为已批准基础字段，依对象read可用；真正MASK_FIELDS字段才逐page/model reveal。已删除无法配置的岗位403门禁及talent基础字段死门禁；未知字段不笼统默认reveal。Certificate仍敏感详情+当前有效期，assessment仍read+dimension_scores page/model reveal，skills证据仍原治理来源核验。测试移除虚构position field_methods替身，改真实AccessService。
- JD向量jd_digest统一完整JD SHA256，不再1300前缀（Milvus字段仍64hex兼容原VARCHAR）；旧索引无hash不降级fallback，待重建即缺分。index_job仍embedding原JD，只有投影digest写hash；root负责bootstrap/seed写路径同步。

## S6-05本轮独占交付（待主协调联合验收）
- 提交链：a63953b初版；0aec464来源/字段/反向/AI说明；0fa1bcb反向与越界专项；13e1e32按root最终M3基础字段裁决及完整JD SHA256修正。root集成时请顺序取后续提交，避免只停初版。
- 最终专项：`uv run --project backend --no-sync pytest backend/tests/standard/S6-05 -q` 11 passed，38.84s；覆盖hard失败提权仍无排名、null与0区分、同批两权重复算、正式结果有据落库而comparison不写正式结果、继任在职/候选编制口径、null周期、草稿原子幂等/GET恢复/源变409、资质缺失/过期、provider中源变化409、真实AccessService基础字段/敏感受限、反向岗位库+job_vector证据、AI越界503、完整JD后1300后缀变更拒绝旧向量。
- 最终backend/ `uv run --no-sync ruff check .`全部通过；`python scripts/matching_contracts.py --check`通过；git diff --check通过。schemas/matching_m6.py仅同步root新版validator，未纳入独占提交，工作树该共享差异不表示Worker私改。
- 初轮provider复验后1fail/2pass为rollback后expired ORM访问MissingGreenlet，已修复后各轮3/6/8/10/11专项通过；最初checkpoint长行ruff已修，不能把当时报告当最终全绿。
- 最新主协调要求由主仓负责完整pytest，避免落后共享清单，Worker本轮未新启动整库运行。S603历史整库649/26/2原始记录与此次专项分开保留；root新版集成负责复测共享失败。
- 文件范围：services/matching/{engine,service,explanations}.py、match_service.py、api/v1/jobs.py、ai/agents/job_matcher.py、ai/prompts/matching_m6_{weights,explain}.yaml、tests/standard/S6-05/test_matching.py及本进度。业务异步ORM，增量无裸SQL；模型仅受限选项解释程序分项，未付费/外发/真实供应商，未改冻结集/启停服务/push/进入M7。
- 保留边界：准备周期暂无可核验计划证据时为null；未通过门槛或缺分项仅新接口返回待核实；旧非nullableJobMatchResult仅四分项全部有据者落库。权重建议保留当前配置的受限建议，不宣称模型优化质量。真实Milvus/双库/前端S606联合验收由主协调完成，不凭Mock专项宣称M6验收。

## 草稿字段撤权回读修补
- get_draft不再仅比raw source hash：同一当前plan中找到同candidate，verify_draft_projection逐项对比姓名/硬条件/分项score与evidence/official score/rank以及逐维gaps/聚合证据/tier。旧非null分数或quote当前不可见则403，不返回旧payload。同键重放委托get_draft，受同样保护。
- save_draft在冻结返回体前再次fresh事务取当前plan、新源签名与selected投影；scope/source变化409/403，重验If-Match及岗位edit后才提交。保持源行不变但MaskRule改变也能阻断旧投影。
- 真实AccessService专项：先角色allow assessment.read+page/model dimension_scores reveal创建含85分草稿；修改两场景MaskRule hide与AuthEpoch=2，使用同user新合法JWT读及同键POST重放均403/409，响应无旧85分。未模拟权限引擎或绕过epoch。
- 本轮S605全12专项通过（30.52s），backend全库ruff通过；没有新开全量，按root指派由主仓最终全量复验。未改共享资产/真实服务/冻结集。

## 最终产品分项文案修补
- engine统一FACTOR_NAMES四项中文：核心技能契合、履历年限匹配、测评胜任度、语义经历相关度；uncertainty与受限AI选择后优势解释使用该表，不向终端输出skill_fit/vector_score等工程key，契约key/分值/证据不改。
- 定向专项2 passed / 10 deselected（11.76s），覆盖中文优势/缺据文案、不含原始key、四个契约key保留及原分值/证据断言。对应文件ruff通过，git diff --check通过。按root要求未重跑全量，主仓全量负责最终结果。

## 最终全量失败修补：动态自定义角色
- root完整697项668pass/28skip/1fail原记录保留；唯一fail为M3 employee主角色+合法custom position_matching grant访问预警被engine.authorize主角色白名单误杀。
- engine.authorize主角色白名单现在仅legacy；access路径fresh actor存在/启用/未删、epoch匹配、access.refresh(write)及admin敏感限制保留。grant按真实现存Position.dept_id逐范围effect判断，selected_depts可用，无ObjectRef空范围强行判断；无任何实际read/edit grant仍403。具体job与people继续各自read/edit和deny复验。
- 新增真实AccessService测试：employee主角色获selected_depts=1的position_matching/talent_archive.read，deny部门2；新正向返回人才{1,3}、反向仅岗位{1}、旧正向获准岗位200/deny岗位403，无grant dept_hr403。
- 首轮指定联合19pass/1fail（56.95s）：新增反向测试暴露服务遇一个deny岗位就抛403，已修为只过滤FORBIDDEN/NOT_FOUND岗位并继续，其他错误仍抛出，不改共享测试断言。
- 最终命令`pytest backend/tests/test_position_access.py backend/tests/standard/S6-05 -q`：20 passed（51.52s）；backend全库ruff通过，git diff --check通过。没有新增整库运行，root最终复验；共享test未修改/skip，M3规则未弱化。
