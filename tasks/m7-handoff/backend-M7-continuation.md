# M7 后端尾包 S7-03（已放行）

S7-01/02主仓联合54通过/1 opt-in跳过（包含真实API浏览器）、独立MySQL/PG竞争1通过，原整库703/30/1保留，其唯一历史兼容失败已关闭。见acceptance-S7-01-02-20261216.md。现在明确放行S7-03，不再等待用户派单，不进入M8。

你的干净工作树已由协调者同步到de6bdc0，原S7-01完整交付保留在codex/m7-backend-s701-delivered。先fast-forward主仓最新派单提交，再开始独占服务/测试。每条命令显式workdir后端树或backend，原完整包backend-M7-codex.md及AGENTS/00/06/03/01/07红线持续适用。

独占：backend/app/services/training_service.py、backend/app/api/v1/training.py、backend/app/ai/agents/training_coach.py、backend/app/services/training/、backend/tests/standard/S7-03/、backend/app/ai/prompts/training_m7*.yaml、tasks/m7-handoff/backend-progress.md。Shared Models/Alembic/Schema/OpenAPI/生成TS/总router/Context/capabilities/Tokens/锁文件/docs、approval/workflow/workers/其他业务模块只读；精确提案协调者处理，继续可独立部分，不绕过。

协议schemas/training_m7.py、生成types/trainingM7.ts、scripts/training_contracts.py --check及README第二组。优先复用TrainingPlan.baseline_id/retest_id/comparable_dimensions/differences、PlanStep、LearningRecord、CourseVersion、既有审批outbox/业务回执和版本CAS。必要的课程冻结/计划版本/审批payload变更尽早提案，不把跨库事务说成原子。

先从真实有效且当前授权的AssessmentReport分项确定缺口，仅actual<target列入；缺基线/缺维度不填0，提示待补测。旧completed可读不等于可作训练基线。基线绑定测评/报告/冻结卷/量规及评分口径；M6保存SuccessionCandidate草稿只作为有据来源，须重新验证人才/岗位/画像/源报告版本，禁止自报source ID绕权限。

生成个人计划保持draft，独立HR审批和effective后才派发课程/步骤/通知；经办不能自审，业务回执重放不重复激活或通知。课程版本、计划内容、源报告版本在审批/生效时重新核对。旧兼容API同样执行。

打卡及课程quiz只记录学习，客观程序复算，主观仍走M4受控网关/预算/来源批准及原量规；不直接给能力加分。步骤完成核对同人才/同课程/同step真实LearningRecord，CAS+幂等键；到期提醒唯一。成长时间轴只聚合真实事件，员工仅本人，source/history/export/graph/memory重新授权。

复测POST只创建S7-01冻结测评待审批草稿，独立HR再次审批派发，未派发不能答。effects按原冻结分项/量规/评分口径比较，同卷版本才可比，跨卷/量规/缺源/撤权明确不可比且delta=null，不平均补0；差值和原报告版本可追溯。复测回写画像/成长，不自动改变正式职级。复核后旧计划/调级建议需重算，沿用source_report_version执行守卫。

完成E04和E06同一人才链：M6继任建议保存草稿→有据个人培养草稿→独立HR审批→正式派发→学习打卡/测验→独立审批复测→画像成长/可比对照，正式职级不自动变化。不要只做steps接口而漏主链。

backend下uv run ruff check .、uv run pytest及S7-03专项。TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime、uv=$HOME/.local/bin/uv.exe。基础设施/迁移/备份由主协调，当前Core停止留卷；不要并发uv sync。测试运行期间停止编辑，失败/跳过/未测和Mock/真实边界分别报告。仅合成材料、无付费外发，不碰冻结660、生产ACCESS_POLICY_ENABLED默认、Lite/Dify/M1快照，不push。最终提交独占文件、测试证据/费用/契约提案/SHA并等待M7联合验收。先写最小共享契约缺口清单，立即实际推进。
