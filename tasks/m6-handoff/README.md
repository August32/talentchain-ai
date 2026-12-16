# M6 协调记录

基线：976b462；M6六项现已完成项目内轻量验收，见[最终验收记录](acceptance-M6-20261216.md)。主协调独占共享契约、主仓与基础设施。下文保留历史记录，原失败不改写。

| 任务 | 状态 | 放行条件 |
| --- | --- | --- |
| S6-01 / S6-02 | 项目内轻量检查点通过 | 见acceptance-S6-01-02-20261216.md；全量原始失败保留 |
| S6-03 / S6-04 | 项目内轻量联合检查点通过 | 见acceptance-S6-03-04-20261216.md |
| S6-05 / S6-06 | 项目内轻量联合验收通过 | 见acceptance-M6-20261216.md；未进入M7 |

差距：已有上传轮询、查重审批、档案版本、语义搜人、RAG与匹配基础；已有ProfileVersion、SkillTag/TagAlias/TalentSkill、ExecutionReceipt等模型。画像历史、证据维度与标签治理前端契约缺失，先添加talent_m6.py及生成类型；模型不重复建表。现有上传进度只可按task_id取回，任务发现/授权恢复与持久化需专项核验。审批执行已有回执与outbox，复用并补历史合并回归。九宫格与模拟尚未验收。

首批契约见下文。新增端点尚待实现，不能当作完成。

首批现有接口：POST /api/v1/talents/upload（multipart files/person_status/dept_id/job_id）；GET /api/v1/talents/tasks/{task_id}；GET /api/v1/talents、/talents/{id}；POST /api/v1/talents/semantic-search；POST /api/v1/talents/rag/stream。既有请求/响应以schemas/talent.py及types为准，统一响应信封与SSE事件。
首批新增约定（契约已准备，端点由后端实现，不能宣称已可用）：GET /api/v1/talents/{id}/profile-history -> TalentProfileHistory；GET /api/v1/talents/tags -> SkillTagList；POST /api/v1/talents/tags（SkillTagWrite，Idempotency-Key） -> SkillTagOut；PUT /api/v1/talents/tags/{tag_id}（SkillTagWrite，If-Match + Idempotency-Key） -> SkillTagOut。静态tags路由须在/{id}之前。Python契约schemas/talent_m6.py，生成TS types/talentM6.ts，scripts/talent_contracts.py --check。没有分数返回null；数值必须携带同一人才的来源、版本、定位证据，历史读取重验授权。标签审核/熟练度/图谱映射等剩余契约由Worker早报提案，主协调硬化后继续。新增任务恢复列表若需要同样先提案，不猜接口。
复用 /versions、/versions/diff（object_type=archive）和既有审批/任务状态，不以approved冒充effective。九宫格和权重模拟增量待依赖门禁前硬化。

## 派单

- [后端完整包](backend-M6-codex.md)
- [前端完整包](frontend-M6-antigravity.md)

## 验证记录

2026-12-16：backend ruff check .通过；pytest tests/test_m6_contracts.py -q 5通过；生成/漂移检查通过。首次生成误在backend工作目录以scripts路径执行导致文件不存在，改根目录后成功。这里只验证首批契约，不是M6全量验收。全后端pytest及前端lint/types/test/build/Playwright待各Task交付；M5原有失败/跳过/真实服务边界保持。E01/E02/E05最终需逐项留证。

## 会话与基线

共同基线5c99083；两树已git worktree add并attach。后端独立Codex线程01a27ca0-0c08-7650-9df6-e90a905a8ce7已启动，默认模型，命令须显式后端树workdir。前端Antigravity尚需用户复制完整提示词，未声称已通知。前端tsc --noEmit通过。

共享审批检查发现merge_archives当前仅转移AssessmentTask/JobMatchResult/TrainingPlan/GrowthEvent，尚需核验ArchiveMerge溯源及新增履历/证书/画像等历史的保留访问方案；不能直接重写版本人才ID造成唯一键冲突。此项为协调者共享修补范围，Worker只提供提案。

2026-12-16协调者共享修补：document_service保持混合PDF原始页序并为OCR结果附页码；空结果和mock占位识别结果拒绝解析成功。新增2项受控测试，与5项契约测试合计7通过。首次Ruff有两条测试行长问题，修正后全backend Ruff通过。真实OCR未测。全后端pytest另在运行，XML目标.standard-local/m6-baseline.xml，不能将未结束运行记为通过；运行开始后增加的OCR测试已单独执行，不能计入该次初始收集。

## 2026-12-16 首批集成复核

用户通知两边交付后核实：后端cec4982为待协调检查点，前端2730627/2a7b36e为S6-02实现及未测边界。合入主仓919d3b3/cd7eeab/f39e198。S6-03～06均未放行，不能报告整个M6完成。

主仓初始全量634项：609 passed / 24 skipped / 1 failed（629.55秒，.standard-local/m6-baseline.xml）。失败为停止服务下test_live_four_db_infrastructure_probe的MySQL unreachable；未改测试为skip。后端原分支首轮637项609/24/4失败及专项修复记录仍保留backend-progress.md。

集成契约/撤权/源定位等56项通过（86.33秒，.standard-local/m6-integrated-first.xml）；与下述新增回执补丁分列，不声称最终全量单次通过。批准四个M6端点加入Standard增量清单，Lite快照不动。

协调者补丁：PG同库TalentMutationReceipt与PG0006迁移；标签create/update重验权限、Idempotency-Key绑定payload及If-Match、重放读取当前词表、别名与版本冲突回滚；别名变化也推进标签版本。5项S6-01专项通过，迁移/ORM结构专项3通过，Ruff通过。FR-108熟练度审核、纠错留痕与图谱映射契约仍未闭环，未宣称标签治理完整。

前端按依赖拆分charts及graph-3d后build通过，保留>500kB提示。lint、tsc、24单测通过。全量Playwright首轮34通过/2失败：新增用例暴露完成任务引用过早删除导致刷新丢进度，现保留引用直至用户关闭横幅并在重开时重新鉴权；其余为非唯一选择器，改为精确按钮/差异单元格/标签定位。专项继续复测，历史失败保留聊天工具输出，浏览器证据可能被后续同目录测试更新，不能冒称不可变原始文件。

实服务门禁：standard.ps1 up Core预检可用RAM1.4GiB，低于1.5GiB而拒绝；未启动容器，未绕过或关闭应用。PG0006尚未备份/实库升级，未做ready；不能将其等同M5已完成的MySQL0006/PG0004/PG0005。当前Standard运行容器0，业务卷保留。

剩余首批阻塞：持久导入outbox与重开恢复、画像评分证据刷新/历史重验、多档案问答逐句支持与回读、合并历史映射和故障重放/索引恢复、完整标签审核与映射，以及真实API浏览器联调。E01/E02/E05未完成M6验收，不进入M7。

最终前端S6-02专项2项通过（40.2秒），含实际视口1920×1080、DPR1、scale1、scrollWidth1920断言；前序全量34通过/2失败加本次失败项复测，不冒称一次36项全绿。后续精确修复还包括版本差异单元格、AI推断标签及候选人切换按钮的重复定位。未真实API联调；合成路由拦截结果单列。

已目检最终标签治理及多人对比截图：标签冲突提示与列表版本可读；缺失一人创新维度时保留未评分、不绘制伪完整叠加雷达。未将此受控截图作为真实画像评分或完整视觉验收。

## S6-01共享补齐续推：合并与画像证据

本轮实现仍属于S6-01，未放行S6-03～06：
- approval_service.py写入ArchiveMerge（来源/保留/审批引用），来源已失效则在业务执行前拒绝，冲突映射拒绝复用；来源与保留档案各捕获版本，原来源的证书、履历及画像版本保留原ID，不改写成目标版本号。GrowthEvent保留合并来源引用。旧四类业务台账继续迁移到保留档案。
- reviews Worker在已有PG回执的中断恢复分支重验被软删除来源的当前授权；回执不能绕过来源撤权。新增受控故障测试覆盖PG提交后中断、来源撤权阻断确认、恢复授权后恰好一次回执/映射。
- 新增services/talents/profile_versions.py；新档案形成未评分基线，测评完成时按本次实际维度及测评行版本追加画像。重复捕获不增版，变更闭合上一版区间，更新current_profile_id。测评记录不再混入其他测评的既有维度作为本次来源。
- profile-history读取逐维回查来源所属人才、完成状态、当前行版本、实际分值、assessment读权限及dimension_scores字段权限；失效或不可见者隐藏分数/来源文字。保留真实0分；本轮未生成虚构评分，也没有把培训打卡当能力提升。

验证：合并/审批原回归26通过；加入画像捕获后的测评/合并/审批/首批专项41通过（97.17秒，.standard-local/m6-profile-merge.xml）；画像0分、来源版本失效及字段撤权专项1通过；合并中断/来源撤权专项1通过（11.95秒）。末次组合验证另记，不能把多轮结果相加冒充单次全量。第一次命令误用不存在的test_assessment.py，收集0项，已改test_exam_training.py并执行；初次Ruff测试行长问题已修正。

Standard再次预检RAM1.0GiB，未达到门槛，启动前被拒；未升级PG0006、未启动容器、未关闭其他应用或改Lite。以上均为SQLite/受控传输测试，真实供应商、OCR、真实跨库故障及生产并发未验收。

未闭环：导入持久任务/outbox恢复、多档案问答逐句支持/回读、完整标签审核和图谱映射、合并索引outbox恢复、合并原历史的授权下钻呈现，以及真API浏览器联调。历史原ID保留和内部映射通过测试，不冒称前端已提供完整合并历史浏览。

末次版本/画像/审批/合并组合35项通过（93.91秒，.standard-local/m6-evidence-recovery.xml）；随后补强来源撤权分支的合并故障专项1项通过，分列记录。全后端Ruff通过。未复跑最终全量pytest，实库探针仍受未启动服务限制；前端本轮无文件修改，未重复浏览器套件。

本轮首批最终检查点见[验收记录](acceptance-S6-01-02-20261216.md)，历史待验收/阻塞保留当时状态。PG现为0008且ready。


## S6-03/04 放行与S6-01补充证据

共同共享契约137720a（org_reviews.py、orgReviews.ts、OrgReviewCycle、PG0009），受限AI建议信号契约4c069f9。后端已明确收到S6-03放行，前端续派见frontend-S6-04-release.md；S6-05/06仍等待联合通过。首版周期阈值可配置，默认40/70，存入周期快照；横绩效纵潜力，缺分不入格。不是更改锁定绩效阈值（上游未锁定具体数值），界面必须显示实际配置。

E01串行真实API/SQLite受控链路及上传回归13通过（40.75秒，m6-e01.xml）：导入→重复→禁经办自审→另一HR核对合并→重复审批409→再次导入仍唯一主档/3个逐文件回执/唯一合并GrowthEvent/唯一人才向量。已补legacy导入审批经办复核分离，生产ACCESS_POLICY_ENABLED默认仍不动。

PG0009已在逻辑备份pre-m6-review-20261216T040733Z（双库、清单校验与PG目录读取）后实库升级，Core检查两库ready、Redis/隔离通过。Standard暂保持本轮运行以供M6后续联调，结束时停止留卷。所有备份未做恢复演练，不宣称跨库同一时点快照。

## 尾包共同基线与实库记录

共享5ec08d1，前端树合入为8f8c98b，三项同源add/add冲突保留主仓已验证的真实证据/AI建议/角色修复；未覆盖前端其他改动。后端树自行合入后继续S6-05，原线程因usage limit中断一次，协调者已恢复投递，不称已完成。

MySQL0007必备资质JSON、岗位版本requirements同步；PG0010继任周期与总分可空，避免无据草稿伪造0。备份D:/TalentChain-Standard/backups/pre-m6-matching-20261216T043027Z双库逻辑导出，checksums.json回读、MySQL建表文本、PG归档目录校验通过，无恢复演练/跨库同刻保证。初次alembic命令漏UV_PROJECT_ENVIRONMENT而存储探针拒绝，未执行DDL；修正环境后两库upgrade成功，standard.ps1 check Core显示双ready及Redis Streams/隔离通过。契约/版本回归10通过26.20秒(m6-matching-versions.xml)，最初误用不存在test_versions.py收集0项，后使用test_versions_audit.py，原记录保留。

## M6最终归档

代码收口ad110bd/3d084fd。后端697原轮668通过/28跳过/1失败，修复后主仓最终30联合通过63.85秒；前端32单测、lint/types/build/40 Playwright通过；三真实API浏览器3通过50.55秒。详细命令、提交、失败修复与边界见acceptance-M6-20261216.md。Standard已全部停止保留卷，无运行tcstd_m0容器，未push/发布/进入M7；真实供应商/OCR/冻结集质量/生产性能未验收。
