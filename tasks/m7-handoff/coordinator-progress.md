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
