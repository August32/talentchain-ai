# 下一轮测试交接：S7-03 能力缺口计算修补

当前为S7-03实现中的小增量，不表示步骤/复测/效果接口已经实现。前轮报告testing-M7-results.md测试96b92a2；本轮新增源码不在其覆盖内。请先记录实际提交，测试期间不修改源码。

## 本轮改动

services/training/gaps.py提供诊断/配课共用的确定性计算：仅有效0～100有限数字且actual<target才列缺口；缺失、布尔、NaN/Infinity、越界值作为待补测维度，不补0。training_service.diagnosis与training_coach共享此逻辑。没有已知缺口但还有未知维度时，配课拒绝假设全部达标后推荐高职级课程。

## 请执行

沿用testing-M7-antigravity.md环境/安全/证据规则，后端工作目录backend，TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime。Codex按用户要求不自行运行这些命令。

1. uv run ruff check .；运行tests/test_exam_training.py及tests/test_training_m7_contracts.py，保留原断言与全部失败。Core未启动时不要自行启动；这两组通常是隔离SQLite fixture，整库和真实服务等待协调者安排。
2. 在backend/tests/standard/S7-03/test_gaps.py增加实际函数与隔离API断言（只改测试，源码错误交Codex）：
   - target=80，actual分别0/60/80/90：缺口80/20/不列/不列；真实0保持可用。
   - 缺失键、None、bool、字符串、NaN、正负Infinity、-1、101均不生成分数或差值，列为待补测。
   - 目标分无效同样不可生成有效缺口。
   - 真实API GET /training/diagnosis/{talent_id}不会把缺失分项列作0分；本人/HR范围授权继续有效。
   - 仅有未知分项且没有已知短板时，POST plans/generate必须明确拒绝补测前的假进阶，不产生计划或审批。
   - 同时存在已知短板与未知维度时，只为有据短板筛课程，不能把未知当作满分或0分；待完整基线协议实现后还需证明没有绕过报告/量规来源冻结。
3. 交付日志/XML、SHA、退出码、断言、失败/跳过/未测，记录零外部调用。结果写testing-M7-gap-results.md。

## 仍未交付，不能提前测成通过

S7-03完整有效报告基线、课程/计划冻结审批、持久步骤与LearningRecord、复测二次派发、同口径effects、E06→E04同人才完整真API链仍待实现。S7-04受控回归通过不代替这些功能验收。该小增量不改变M7状态，也不放行M8。
