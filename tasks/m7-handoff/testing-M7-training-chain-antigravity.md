# M7 S7-03/04 完整链路测试交接（实现已提交，未验证）

请直接执行本派单。Codex按用户要求不运行测试/检查；本批没有Ruff、pytest、构建或浏览器通过结论。记录实际HEAD和干净状态后开始，报告写tasks/m7-handoff/testing-M7-training-chain-results.md，所有原始日志保留。前置规范、环境、安全边界沿用testing-M7-antigravity.md；S7-03额度失败后由主协调接续实现。

## 本批实现与共享增量

- services/training/{evidence,drafting,learning,retests}.py；training_service/coach及training API。
- 有效同岗位AssessmentReport作为基线，必须带原量规和逐题证据、主观项已独立复核；岗位目标/课程版本/报告版本冻结进TrainingPlan.comparable_dimensions（schema=training_m7:1）。旧裸radar和无证据旧计划不能继续新派发/学习。
- DispatchPayload新增training_manifest_hash，审批与业务生效两处核对源报告/课程/岗位/计划内容。课程微调不得沿用旧冻结hash，须重生成计划。
- PlanStep与LearningRecord持久阶段/打卡/课程测验/阶段完成；LearningRecord纳入禁止ORM改写/删除。未新增依赖、Models表或迁移。
- 复测草稿复用S7-01派发审批，带原报告版本；effects核对卷版、题版、量规、权重、评分方式、模板和模型配置，差异不可比，delta=null。复测测评沿现有评分/复核回写画像，effects持久对照和成长事件，正式职级不自动改变。
- 课程quiz通过后计划仍active/overdue，员工完成各阶段后才completed；前端阶段完成入口仅active/overdue，和此状态顺序对齐。打卡与quiz不增加能力分。相同成功quiz、阶段完成、复测键重试不重复业务结果。
- workers/training.py持久逾期提醒入口（尚未实际运行），周期核对当前账号/epoch/范围/源版本；仅主协调管理服务，不自行启动。
- matching/SuccessionPanel新增“转入个人培养计划”导航到/training?succession_candidate_id=...&talent_id=...&job_id=...；继任URL仍要服务端重验，不直接派发。
- 新4个端点登记test_standard_contracts增量allowlist，Lite64原快照未改。Schemas/生成TS沿现有trainingM7，不需新增生成字段。

## 执行顺序

1. 在backend运行uv run ruff check .，核对导入/格式/异步规范。仅无行为变更的格式修订可提出补丁，源码缺陷交Codex修复；不要自行改共享契约或放宽检查。
2. 运行scripts/assessment_contracts.py --check、scripts/training_contracts.py --check、tests/test_standard_contracts.py与tests/test_training_m7_contracts.py。
3. 在tests/standard/S7-03增加完整API及故障/并发测试，运行S7-01、S7-03、原S3权限、原test_exam_training回归。旧用例仅有TalentArchive.radar_scores/直接active培训夹具时，升级为真实报告/冻结课程/独立审批夹具，不删原断言、不假造通过；原缺口函数6项边界断言保持。若新严格基线导致原接口用例语义冲突，先报告具体用例/触发/预期，不擅自改成skip。
4. frontend依次pnpm lint、pnpm tsc --noEmit、pnpm test、pnpm build、pnpm exec playwright test。TEMP/TMP设本仓.standard-local/build-temp；原受控M7用例只作UI回归。
5. 同一人才E06→E04真FastAPI/隔离SQLite/Edge联合链；可参考tests/test_assessment_browser_integration.py的真实API浏览器方式。业务API不mock，只有模型/向量受控传输且单列；与真MySQL/PG/Redis服务证据分开。最后由主协调安排Core后整库/必要实库并发及Worker --once，勿自行启停/读私有凭据/迁移。

## 必须用同一人才和来源ID贯穿的主链

1. 有效测评基线：从S7-01出卷→独立HR批准→员工作答→评分→独立主观复核，取得完整报告。只有裸radar、旧未冻结卷、空items、未复核主观报告、错岗位/错人才/撤权均拒绝生成培养。已知实际0保留；不足维度提示补测，不能填0。
2. 用该人才在M6匹配/继任接口得到候选并保存SuccessionCandidate草稿（不能预填TrainingPlan代替），经matching页入口进入培养页；URL换人才或草稿来源/岗位版本过时应拒绝。新计划生成key重放返回同计划/审批，换payload同key冲突。
3. 计划保持draft，本人无法学习；HR发起人不得自审，另一HR完成审批后才active且步骤已冻结。比较审批前后manifest/hash/源报告、课程版本、岗位版本；批准不等于effective。Worker故障/回执重放不得重复激活或通知。审批时改课程/标题/期限、源报告复核或课程/岗位内容变化必须拒绝旧输入，不能被旧兼容API绕过。
4. 员工本人打卡，产生真实LearningRecord，不修改radar或talent_level。重复checkin不重复记录；课程quiz答案不提前泄露；quiz只接收答案并程序判分，未知题号/重复题号/错答案/非法模型输出正确失败，断流不伪完成；重复成功quiz不重复成长事件。
5. quiz通过→用该step的真实checkin learning_record_id+expected_version+Idempotency-Key完成阶段；HR代打卡、他人proof、其他step proof、旧版本拒绝。409保留输入后重载；所有阶段完成才completed。证明未增加能力分、正式等级不变。逾期任务重复周期提醒仅一次。
6. HR以已完成step发起POST retests：只产生draft测评/approval_id，重复key同ID；key复用换payload、阶段版本冲突、已有复测、学习未完成、错岗位/缺覆盖卷拒绝。未派发员工不能答；另一HR再次批准后才可作答。
7. 完成复测和主观独立复核，读取effects：同卷同量规/模板/模型口径的真实分项差值可复算；不同卷、缺项、未复核或模型/模板变化必须明确不可比、delta=null。各项带前后测/报告/卷版。重复effects不重复成长事件，原报告永久保留；画像更新来自复测，正式职级不自动改。基线再复核后旧建议/计划停止并提示重算。

## 安全与恢复专项

- 模型字段权限：培养建议使用assessment/model dimension_scores reveal；历史读取复用报告字段授权；没有M4受控执行器的非Mock网关必须零网络拒绝。禁真实供应商、付费或冻结660调参。
- 每次列表、步骤、效果、重放与来源都重验当前权限；员工只本人，切号/撤权/版本变化停止旧响应。历史裸计划可按旧授权查看，不可作为新学习或派发依据。
- 生成/复测的PG提交成功、MySQL审批提交失败：同key重试能恢复缺失审批，不新建第二计划/测评；已有审批不可重复。冻结课程的跨库准备若失败应明确错误，不把两库提交称原子。
- 同时quiz/阶段完成/手交/超时的竞争：真实业务唯一，保留CAS/唯一约束及失败路径；不要用单连接串行调用当作并发证据。真实服务需协调者安排临时隔离测试，禁止清理业务卷或扩大应用账号权限。

## 交付

逐条记录SHA、环境、命令/退出码、通过/失败/跳过/未测、Mock/真实边界、XML/日志/截图绝对路径、费用、契约提案。桌面1920×1080/DPR1/scale1，目视检查继任入口、阶段、原量规/报告、效果和成长台账及AI各态。不拼多轮结果冒称全绿。本批通过后才能由Codex判定S7-03/04与M7最终验收；不自动M8。
