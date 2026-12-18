from datetime import UTC, datetime

from sqlalchemy import select

from app.ai.agents.assessment_analyst import Paper, grade
from app.ai.agents.training_coach import coach
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import TrainingCourse
from app.models.pgsql_models import AssessmentTask, GrowthEvent, TrainingPlan
from app.schemas.modules import TrainingPlanOut
from app.services.assessment_service import without_answers
from app.services.context import out
from app.services.workflow_service import create_approval


async def diagnosis(ctx, talent, job):
    from app.services.training.evidence import baseline
    from app.services.training.gaps import capability_gaps

    _, report = await baseline(ctx, talent.id, job.id)
    weaknesses, _ = capability_gaps(report.dimension_scores, job.standard_radar_json)
    return {
        "talent_id": talent.id,
        "full_name": talent.full_name,
        "job_name": talent.job_name,
        "weaknesses": weaknesses,
    }


async def draft_plan(ctx, talent, job, source_assessment_id=None, *, baseline_id=None, succession_id=None):
    if ctx.access is not None:
        await ctx.access.authorize("training", "read", ctx.access.ref(talent))
        if source_assessment_id is None:
            await ctx.access.authorize("training", "edit", ctx.access.ref(talent))
        else:
            # The existing personal assessment relay creates an approval draft,
            # never an active plan. Its source cannot be supplied by the skills API.
            source = await ctx.pg.get(AssessmentTask, source_assessment_id)
            if (
                source is None
                or source.status != "completed"
                or source.talent_id != talent.id
                or talent.user_id != ctx.user.user_id
            ):
                raise AppException(ErrorCode.FORBIDDEN)
            await ctx.access.authorize("assessment", "read", ctx.access.ref(talent))
    skill = await ctx.skill("skill_training_plan")
    from app.services.training.evidence import freeze_courses, prepare

    proxy, job, manifest = await prepare(
        ctx, talent, job, baseline_id or source_assessment_id, succession_id,
    )
    if ctx.access is not None:
        fields = await ctx.access.field_methods("assessment", "model", ctx.access.ref(talent))
        if fields.get("dimension_scores") != "reveal":
            raise AppException(ErrorCode.FORBIDDEN, "模型无测评分项使用许可")
    state = await coach(ctx, proxy, job, skill.custom_preference_rule)
    if not state["course_items"]:
        if source_assessment_id is not None:
            # Preserve the assessment and any level recommendation without an empty dispatch.
            return None
        message = (
            "未匹配到对应短板的课程，请先补充课程资源。"
            if state["weaknesses"]
            else "该员工已达到岗位标准，当前没有匹配的更高职级课程。"
        )
        raise AppException(ErrorCode.INVALID_PARAMS, message)
    row = TrainingPlan(
        talent_id=talent.id,
        source_assessment_id=manifest["baseline_id"],
        baseline_id=manifest["baseline_id"],
        comparable_dimensions={"schema": "training_m7:1", **manifest},
        plan_title=state["plan_title"],
        weakness_diagnosis=state["weaknesses"],
        course_items_json=await freeze_courses(ctx, state["course_items"]),
    )
    ctx.pg.add(row)
    await ctx.pg.flush()
    approval = await create_plan_approval(ctx, talent, row)
    return {"approval_id": approval.id, "plan": out(row, TrainingPlanOut)}


async def create_plan_approval(ctx, talent, row):
    from app.services.training.evidence import manifest_hash, validate

    await validate(ctx, row)
    manifest = row.comparable_dimensions
    return await create_approval(
        ctx,
        "task_dispatch",
        talent.id,
        {
            "dispatch_kind": "training_plan",
            "plan_id": row.id,
            "talent_id": talent.id,
            "plan_title": row.plan_title,
            "recommended_course_ids": [c["course_id"] for c in row.course_items_json],
            "due_days": 21,
            "source_assessment_id": manifest["baseline_id"],
            "source_report_version": manifest["report_version"],
            "training_manifest_hash": manifest_hash(row),
        },
        talent.full_name + "个性化培训计划下发确认",
        "依据岗位能力差距配课，待 HR 确认后下发"
        if row.weakness_diagnosis
        else "岗位能力已达标，推荐进阶课程，待 HR 确认后下发",
        idempotency_key=f"training-plan:{row.id}",
    )


async def plan(ctx, id):
    row = await ctx.pg.scalar(
        select(TrainingPlan)
        .where(TrainingPlan.id == id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    talent = await ctx.talent(row.talent_id, lock=True, resource="training")
    # Learning actions are personal participation, even with wider read grants.
    if talent.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "只能操作本人的培训计划")
    if ctx.user.role_code == "employee" and row.status == "draft":
        raise AppException(ErrorCode.NOT_FOUND)
    from app.services.training.evidence import validate

    await validate(ctx, row)
    return row


def _normalize_course_items(raw_items):
    normalized = []
    for raw in raw_items or []:
        c = dict(raw)
        done = bool(c.get("checked_in") or c.get("is_completed"))
        done_at = c.get("checked_in_at") or c.get("completed_at")
        c.update(
            checked_in=done,
            checked_in_at=done_at,
            is_completed=done,
            completed_at=done_at,
        )
        normalized.append(c)
    return normalized


def plan_out(row, user):
    data = out(row, TrainingPlanOut)
    items = _normalize_course_items(data.get("course_items_json"))
    data["course_items_json"] = items
    if items:
        data["progress_pct"] = int(sum(1 for c in items if c["checked_in"]) * 100 / len(items))
    if not row.quiz_passed:
        data["quiz_questions_json"] = without_answers(data["quiz_questions_json"])
    data["legacy_unfrozen"] = (row.comparable_dimensions or {}).get("schema") != "training_m7:1"
    return data


async def checkin(ctx, row, course_id):
    if row.status not in ("active", "overdue"):
        raise AppException(ErrorCode.INVALID_PARAMS, "计划未激活或已完成")
    if course_id not in {c["course_id"] for c in row.course_items_json}:
        raise AppException(ErrorCode.INVALID_PARAMS, "课程不属于本培训计划")
    items = _normalize_course_items(row.course_items_json)
    now_iso = datetime.now(UTC).isoformat()
    for c in items:
        if c["course_id"] == course_id and not c.get("checked_in"):
            c.update(
                checked_in=True,
                checked_in_at=now_iso,
                is_completed=True,
                completed_at=now_iso,
            )
    row.course_items_json = items
    row.progress_pct = int(sum(1 for c in items if c["checked_in"]) * 100 / max(1, len(items)))
    from app.services.training.learning import record

    await record(ctx, row, course_id, "checkin")
    await ctx.save()
    return plan_out(row, ctx.user)


async def quiz_generate(ctx, row):
    items = _normalize_course_items(row.course_items_json)
    computed_pct = int(sum(1 for c in items if c["checked_in"]) * 100 / max(1, len(items)))
    if items != row.course_items_json or row.progress_pct != computed_pct:
        row.course_items_json = items
        row.progress_pct = computed_pct
    if row.status not in ("active", "overdue") or row.progress_pct != 100:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先完成计划中的全部课程")
    skill = await ctx.skill("skill_training_plan")
    if not row.quiz_questions_json:
        ids = [c["course_id"] for c in row.course_items_json]
        courses = (
            await ctx.mysql.scalars(
                select(TrainingCourse).where(
                    TrainingCourse.id.in_(ids), TrainingCourse.deleted_at.is_(None)
                )
            )
        ).all()
        mock = [
            {
                "question_idx": i,
                "question_type": "single",
                "capability_dim": c.target_dimension,
                "stem": c.course_title + "学习后，如何在岗位实践中落实？",
                "options_json": [
                    "A. 结合课件方法制定行动清单并闭环验证效果",
                    "B. 脱离实际业务场景照搬口号",
                    "C. 跳过复盘与结果度量环节",
                    "D. 忽视跨团队协同与合规边界",
                ],
                "reference_answer": "A",
                "score_weight": 10,
            }
            for i, c in enumerate(courses[:3])
        ]
        gateway = ctx.gateway("skill_training_plan", "training_coach")
        if not gateway.mock and gateway.execution is None:
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "课程测验需要受控模型执行器")
        result = await gateway.structured(
            "training_m7_quiz",
            {
                "scene": (
                    "依据必修课件生成3道单选题随堂测验"
                    "（question_type必须全部为single，每题options_json必须包含A./B./C./D.四个选项，"
                    "reference_answer仅填单个正确字母如A或B或C或D）"
                ),
                "question_count": 3,
                "courses": [
                    {"course_id": c.id, "capability_dim": c.target_dimension, "summary": c.course_summary}
                    for c in courses
                ],
            },
            Paper,
            mock_data={"questions": mock},
            preference=skill.custom_preference_rule,
            max_tokens=2048,
        )
        if any(not q.reference_answer for q in result.questions):
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR)
        normalized_qs = []
        allowed_dimensions = {course.target_dimension for course in courses}
        for i, q in enumerate(result.questions):
            qd = q.model_dump()
            if qd.get("question_type") != "single" or not qd.get("options_json"):
                raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "课程测验题型不符合冻结约定")
            if qd["reference_answer"].strip().upper() not in {"A", "B", "C", "D"}:
                raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "课程测验答案必须为单个选项")
            if qd["capability_dim"] not in allowed_dimensions:
                raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "课程测验维度不属于冻结课程")
            qd["question_idx"] = i
            qd["reference_answer"] = qd["reference_answer"].strip().upper()
            normalized_qs.append(qd)
        from app.services.training.evidence import validate

        await validate(ctx, row)
        row.quiz_questions_json = normalized_qs
        await ctx.save()
    out_plan = plan_out(row, ctx.user)
    return {**out_plan, "questions": without_answers(row.quiz_questions_json)}


async def quiz_submit(ctx, row, answers):
    if row.quiz_passed:
        return plan_out(row, ctx.user)
    if row.status not in ("active", "overdue") or row.progress_pct != 100 or not row.quiz_questions_json:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先完成学习并生成测验")
    await ctx.skill("skill_training_plan")
    result = await grade(ctx, row.quiz_questions_json, [a.model_dump() for a in answers])
    from app.services.training.evidence import validate

    await validate(ctx, row)
    row.quiz_score, row.quiz_passed = result["total_score"], result["total_score"] >= 60
    from app.services.training.learning import record

    if row.quiz_passed:
        await record(ctx, row, None, "quiz_passed", row.quiz_score)
    if row.quiz_passed:
        talent = await ctx.talent(row.talent_id, resource="training")
        ctx.pg.add(
            GrowthEvent(
                talent_id=row.talent_id,
                event_type="training_passed",
                event_title="个性化培训通过",
                summary=row.plan_title,
                snapshot_json={
                    "plan_id": row.id,
                    "quiz_score": row.quiz_score,
                    "radar_scores": talent.radar_scores,
                },
            )
        )
    await ctx.save()
    return plan_out(row, ctx.user)
