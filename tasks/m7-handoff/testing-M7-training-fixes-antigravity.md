# M7 完整链路缺陷修复复测（交 Antigravity）

本批修复原9f92bd6测试发现的问题，未由Codex运行任何测试/检查。沿用testing-M7-training-chain-antigravity.md环境、安全与证据规则。记录实际提交和工作区状态后执行，结果写testing-M7-training-fixes-results.md。保留testing-M7-training-chain-results.md及原失败XML，不改写旧结果。

## 修复内容与复测重点

1. evidence.py的继任来源重验使用独立AsyncSession/Context，并保留当前身份、AccessService范围、向量/Redis适配和模型执行工厂。matching.freeze内部rollback只能作用于隔离会话，不得回滚外层尚未提交的TrainingPlan、CourseVersion、审批等。同步提取candidate_job_id/saved_snapshot_hash标量。不能仅通过“缓存标量、不报MissingGreenlet”判断通过，必须证明外层新对象仍持久存在。
2. assessment_service把level建议、training草稿、索引接力分别提交与处理异常。培养基线不足时不得撤销已经形成的level_change建议/旧建议superseded状态，也不得丢失已完成报告/画像；索引仍独立尝试。接力失败audit携带stage，返回仍须当前授权。level只是待审建议，正式等级不能自动改。
3. 两处E501源码行已拆行，需重跑全backend Ruff确认。

## 执行命令（backend目录）

环境：TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime，PYTHONUTF8=1。uv=$HOME/.local/bin/uv.exe；不启停Core、不迁移、不付费外发。

- uv run ruff check .
- uv run pytest tests/standard/S7-03/test_training_chain.py -q --junitxml=../.standard-local/m7-chain-fixes.xml
- 增加隔离会话事务回归：在调用来源重验前创建未提交的PG业务行/修改并flush，重验后可显式回读、随后正常提交；原业务不被rollback。覆盖prepare和validate的继任分支、不同HR审批人、撤权/来源版本变化仍拒绝。不要mock掉matching.freeze的真实rollback来使测试通过。
- 增加接力故障回归：让draft_plan抛预期基线错误，验证completed报告仍唯一、level建议保留pending且旧建议superseded、训练计划不残留；索引接力仍独立被尝试。重复交卷不能重复报告/成长事件。无真实模型/向量外发。
- uv run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-chain-fixes-integrated.xml
- 修复后的E06→E04通过后，TC_TRAINING_BROWSER=1 uv run pytest tests/test_training_browser_integration.py -q --junitxml=../.standard-local/m7-chain-fixes-browser.xml。已有前端44浏览器通过证据保留；本批没有前端改动，不为凑数重复整套。

## 旧夹具升级的明确口径

严格采用有效AssessmentReport完整基线、原量规、冻结课程/计划和独立审批。**不放宽生产源码以兼容裸radar/直接active夹具。**

- test_gaps.py前三项纯函数边界原样保留。API权限/真实0及有据缺口用例补有效报告，覆盖当前岗位所需维度；缺维度时明确409提示补测，而非把缺失当0或生成不完整培养计划。原“已知短板+未知维度只配已知课程”的小增量行为已被完整报告基线门禁收紧：保留capability_gaps对已知/未知分离的函数断言，新增API拒绝不完整报告并无计划/审批副作用。不要把失败skip。
- test_training_checkin_quiz_and_growth_are_owned_and_idempotent：通过真实出卷/评分/必要复核建立报告，HR生成培养draft并由另一HR批准，然后学习测验/阶段完成；保持原本人隔离、幂等、成长和课程断言，补正式等级/能力分不因学习增加。
- test_qualified_talent_needs_advanced_course_before_creating_draft：用有效已达标报告而非直接写radar；更高课程前拒绝、添加后draft/pending和课程ID断言保持。
- test_submit_relays_two_approval_drafts_and_supersedes_old：正常双接力场景把试卷夹具补齐岗位两个维度，维持两个pending和旧superseded断言；另增“单维测评培养不足”失败隔离用例，只有level建议保留、培训不得假生成，正式等级不变。

所有测试夹具改动保留真实业务断言并在报告逐项解释，不删除安全校验、不改skip、不用预设active代替审批链。源码异常交Codex修复，不修改共享模型/契约/锁文件。报告命令退出码、SHA、日志/XML、失败/跳过/未测、Mock/真实边界与费用。M7仍未验收，不进入M8。
