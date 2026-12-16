"""Read-only dashboard projections over versioned business evidence."""

from collections import Counter
from contextlib import asynccontextmanager
from copy import copy

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
from app.models.talent_history import OrgReviewCycle, SuccessionCandidate


@asynccontextmanager
async def isolated(ctx):
    """Legacy matching verifies across rollbacks; never expire the caller's message/task."""
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as mysql:
        async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as pg:
            inner = copy(ctx)
            inner.mysql, inner.pg = mysql, pg
            if ctx.access is not None:
                from app.services.access.engine import AccessService

                inner.access = AccessService(mysql, pg, ctx.user, ctx.access.space)
                await inner.access.refresh()
            yield inner


async def population(ctx, scope, action):
    stmt = select(TalentArchive).where(TalentArchive.deleted_at.is_(None)).order_by(TalentArchive.id)
    if ctx.access is not None:
        ids, hidden = await ctx.access.analytics_projection(
            "export" if action == "export" else "page", action=action
        )
        read_ids, read_hidden = await ctx.access.analytics_projection("page")
        required = {"dept_id", "person_status"}
        if scope.metric in ("nine_grid", "training_effect"):
            required.add("dimension_scores")
        if required & (set(hidden) | set(read_hidden)):
            raise AppException(ErrorCode.FORBIDDEN)
        stmt = stmt.where(TalentArchive.id.in_(set(ids) & set(read_ids)))
    elif ctx.user.data_scope == "dept":
        stmt = (
            stmt.where(TalentArchive.dept_id == ctx.user.dept_id) if ctx.user.dept_id else stmt.where(False)
        )
    elif ctx.user.data_scope == "self":
        stmt = stmt.where(TalentArchive.user_id == ctx.user.user_id)
    if scope.department_id:
        stmt = stmt.where(TalentArchive.dept_id == scope.department_id)
    if scope.population != "all":
        stmt = stmt.where(
            TalentArchive.person_status
            == ("in_service" if scope.population == "active" else "candidate_pool")
        )
    return {t.id: t for t in (await ctx.pg.scalars(stmt)).all()}


async def snapshot_metrics(ctx, scope, action):
    from app.services.analytics import result
    from app.services.reviews import cycles

    people = await population(ctx, scope, action)
    space = ctx.access.space if ctx.access else "legacy"
    snapshots = (
        await ctx.pg.scalars(
            select(OrgReviewCycle).order_by(OrgReviewCycle.created_at.desc(), OrgReviewCycle.id.desc())
        )
    ).all()
    cycle = next((c for c in snapshots if c.snapshot.get("space") == space), None)
    if cycle is None:
        return result(scope, "unavailable", limitations=["当前空间没有冻结盘点快照"])
    # Existing view revalidates source records, calibrations and old/current object access.
    await cycles.authorize(ctx)
    data = await cycles.view(ctx, cycle)
    members = {p["talent_id"]: p for p in cycle.snapshot["talents"]}
    visible = [p for p in data["talents"] if p["talent_id"] in people]
    rows = []
    if scope.metric == "nine_grid":
        counts = Counter(p.get("position") for p in visible)
        rows = [
            {"position": key, "count": count}
            for key, count in sorted(counts.items(), key=lambda p: (p[0] is None, p[0] or 0))
        ]
        total = sum(counts.values())
        limitations = ["按最近冻结盘点快照及当前授权复算；position为空表示证据缺失，非零分"]
    else:
        if scope.population == "reserve":
            return result(
                scope,
                "clarification_required",
                clarification="岗位编制缺口按在职人口计算，请选择在职或全部",
            )
        for dept in data["departments"]:
            if scope.department_id and dept["dept_id"] != scope.department_id:
                continue
            if ctx.access is not None:
                from app.services.access.engine import ObjectRef

                effects, _ = await ctx.access.effects(
                    "analytics", action, ObjectRef(dept_id=dept["dept_id"])
                )
                if effects != {"allow"}:
                    continue
            for job in dept["positions"]:
                actual = sum(
                    p["talent_id"] in people
                    and members.get(p["talent_id"], {}).get("job_id") == job["job_id"]
                    and members[p["talent_id"]].get("person_status") == "in_service"
                    for p in visible
                )
                rows.append(
                    {
                        "job_id": job["job_id"],
                        "department_id": dept["dept_id"],
                        "target": job["target"],
                        "in_service": actual,
                        "gap": max(0, job["target"] - actual),
                        "cycle_id": cycle.id,
                        "cycle_version": cycle.version_no,
                    }
                )
        total = sum(r["gap"] for r in rows)
        limitations = ["冻结编制减当前仍授权可见的快照在职人口；受限人口下不是全单位缺口"]
    if not rows:
        return result(scope, "empty", limitations=["当前授权范围无快照数据"])
    return result(
        scope,
        "ready",
        columns=list(rows[0]),
        rows=rows,
        total=total,
        denominator_value=len(visible),
        limitations=[
            *limitations,
            f"来源org_review_cycles:{cycle.id}:v{cycle.version_no}；period={cycle.period}",
        ],
    )


async def succession_metrics(ctx, scope, action):
    from app.services.analytics import result
    from app.services.matching.service import get_draft

    people = await population(ctx, scope, action)
    sources = (
        await ctx.pg.scalars(
            select(SuccessionCandidate)
            .where(SuccessionCandidate.talent_id.in_(people))
            .order_by(SuccessionCandidate.id)
        )
    ).all()
    # Source verification may roll back its session; freeze scalar locators first.
    locators = [(item.id, item.job_id, item.tier) for item in sources]
    rows = []
    for source_id, job_id, tier in locators:
        try:
            async with isolated(ctx) as inner:
                data = await get_draft(inner, job_id, source_id, record=False)
        except AppException as exc:
            if exc.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND, ErrorCode.VERSION_CONFLICT):
                continue
            raise
        rows.append(
            {
                "source_id": source_id,
                "job_id": job_id,
                "tier": tier,
                "count": 1,
                "job_version": data["job_version"],
            }
        )
    if not rows:
        return result(scope, "unavailable", limitations=["没有当前可见且来源版本仍有效的继任草稿"])
    return result(
        scope,
        "ready",
        columns=list(rows[0]),
        rows=rows,
        total=len(rows),
        denominator_value=len(people),
        limitations=["仅本人已保存且来源仍有效的候选草稿；不是任命或全单位覆盖率"],
    )


def comparable_items(before, after, dimensions):
    def signature(items):
        return [
            (q.get("question_version_id"), q.get("rubric"), q.get("score_weight"), q.get("grading_method"))
            for q in items
        ]

    rows = []
    for dim in dimensions:
        a = before.dimension_scores.get(dim)
        b = after.dimension_scores.get(dim) if after else None
        left = [q for q in before.payload["items"] if q["capability_dim"] == dim]
        right = [q for q in after.payload["items"] if q["capability_dim"] == dim] if after else []
        comparable = bool(
            after
            and a is not None
            and b is not None
            and left
            and right
            and before.paper_version_id == after.paper_version_id
            and signature(left) == signature(right)
            and before.payload.get("template_version") == after.payload.get("template_version")
            and before.payload.get("model_config") == after.payload.get("model_config")
            and not any(q.get("review_required") for q in right)
        )
        rows.append(
            {
                "dimension": dim,
                "baseline_score": a,
                "retest_score": b,
                "delta": round(b - a, 3) if comparable else None,
                "comparable": int(comparable),
                "baseline_report_version": before.report_version,
                "retest_report_version": after.report_version if after else None,
            }
        )
    return rows


async def training_metrics(ctx, scope, action):
    from app.services.analytics import result
    from app.services.assessments.reports import history
    from app.services.training.evidence import validate

    people = await population(ctx, scope, action)
    plans = (
        await ctx.pg.scalars(
            select(TrainingPlan).where(TrainingPlan.talent_id.in_(people)).order_by(TrainingPlan.id)
        )
    ).all()
    rows = []
    for plan in plans:
        try:
            manifest = await validate(ctx, plan)
            before_task = await ctx.pg.get(AssessmentTask, plan.baseline_id)
            before = (await history(ctx, before_task))[-1]
            after_task = await ctx.pg.get(AssessmentTask, plan.retest_id) if plan.retest_id else None
            reports = (
                await history(ctx, after_task) if after_task and after_task.status == "completed" else []
            )
            after = reports[-1] if reports else None
        except AppException as exc:
            if exc.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND, ErrorCode.VERSION_CONFLICT):
                continue
            raise
        rows.extend(
            {"plan_id": plan.id, "baseline_id": plan.baseline_id, "retest_id": plan.retest_id, **row}
            for row in comparable_items(before, after, manifest["targets"])
        )
    if not rows:
        return result(scope, "unavailable", limitations=["无当前授权且来源有效的冻结培养基线"])
    comparable = [r["delta"] for r in rows if r["comparable"]]
    return result(
        scope,
        "ready",
        columns=list(rows[0]),
        rows=rows,
        total=sum(comparable) / len(comparable) if comparable else None,
        denominator_value=len(comparable),
        limitations=[
            "total为可比维度平均差值，分母为可比维度数；缺测或异卷异量规delta为空；不回写能力或等级"
        ],
    )
