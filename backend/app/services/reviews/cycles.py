"""Immutable organizational cycles with current authorization and append-only calibration."""

import copy
import math
from datetime import UTC

from fastapi.encoders import jsonable_encoder
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch
from app.models.mysql_models import Department, Position, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import (
    OrgReviewCycle,
    PerformanceRecord,
    ReviewSnapshot,
    TalentMutationReceipt,
)
from app.services.access.engine import ObjectRef

SCOPE_NOTE = "按当前授权仍可见的历史组织、岗位与人才复算；储备人才不占在职编制，缺失评分待补充。"


def fail(message="盘点版本已变化，请刷新重试", code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code, message)


def position(performance, potential, low=40, high=70):
    if any(
        v is None or not math.isfinite(float(v)) or not 0 <= float(v) <= 100
        for v in (performance, potential)
    ):
        return None

    def band(value):
        return 3 if value >= high else 2 if value >= low else 1

    return (band(potential) - 1) * 3 + band(performance)


async def authorize(ctx, write=False):
    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == ctx.user.user_id))
    allowed = ("hr",) if write else ("hr", "executive")
    if (
        not actor
        or actor.deleted_at
        or not actor.is_active
        or actor.role_code not in allowed
        or epoch != ctx.user.auth_epoch
        or ctx.user.role_code not in allowed
    ):
        fail("当前无盘点权限", ErrorCode.FORBIDDEN)
    if ctx.access is not None:
        await ctx.access.refresh(write=write)
        if ctx.access.admin:
            fail("运维身份不可读取盘点", ErrorCode.FORBIDDEN)
    await ctx.recheck_access()


async def visible(ctx, resource, obj, action="read"):
    if ctx.access is None:
        return ctx.user.data_scope == "all" or (
            ctx.user.data_scope == "dept" and obj.dept_id == ctx.user.dept_id
        )
    effects, _ = await ctx.access.effects(resource, action, obj)
    return effects == {"allow"}


async def visible_talent(ctx, snapshot, write=False):
    row = await ctx.pg.get(TalentArchive, snapshot["talent_id"], populate_existing=True)
    if not row or row.deleted_at:
        return None
    if row.dept_id and not await visible(ctx, "position_matching", ObjectRef(dept_id=row.dept_id)):
        return None
    if row.job_id:
        current_job = await ctx.mysql.get(Position, row.job_id, populate_existing=True)
        if (
            not current_job
            or current_job.deleted_at
            or not await visible(ctx, "position_matching", ObjectRef(dept_id=current_job.dept_id))
        ):
            return None
    old = ObjectRef(snapshot.get("user_id"), snapshot.get("dept_id"), row.id)
    current = ObjectRef(row.user_id, row.dept_id, row.id)
    for action in ("read", "edit") if write else ("read",):
        if not await visible(ctx, "talent_archive", old, action) or not await visible(
            ctx, "talent_archive", current, action
        ):
            return None
    if snapshot.get("dept_id"):
        dept = await ctx.mysql.get(Department, snapshot["dept_id"], populate_existing=True)
        if (
            not dept
            or dept.deleted_at
            or not await visible(ctx, "position_matching", ObjectRef(dept_id=dept.id))
        ):
            return None
    if snapshot.get("job_id"):
        job = await ctx.mysql.get(Position, snapshot["job_id"], populate_existing=True)
        if (
            not job
            or job.deleted_at
            or not await visible(ctx, "position_matching", ObjectRef(dept_id=job.dept_id))
        ):
            return None
    return row


async def receipt(ctx, path, key, payload):
    token, stamp = Intent(
        ctx.access.space if ctx.access else "legacy", ctx.user.user_id, "POST", path, key or ""
    ).fingerprint(payload)
    row = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token).with_for_update()
    )
    if row and row.request_digest != stamp:
        fail()
    return token, stamp, row


async def persist(ctx, token, stamp, row, version):
    ctx.pg.add(
        TalentMutationReceipt(
            intent_hash=token, request_digest=stamp, result_id=row.id, result_version=version
        )
    )
    try:
        await ctx.recheck_access()
        await ctx.pg.commit()
        await ctx.mysql.commit()
    except IntegrityError as error:
        await ctx.pg.rollback()
        fail(str(type(error).__name__))


async def freeze(ctx, body):
    departments = (
        await ctx.mysql.scalars(
            select(Department).where(Department.deleted_at.is_(None)).order_by(Department.id)
        )
    ).all()
    jobs = (
        await ctx.mysql.scalars(select(Position).where(Position.deleted_at.is_(None)).order_by(Position.id))
    ).all()
    people = (
        await ctx.pg.scalars(
            select(TalentArchive).where(TalentArchive.deleted_at.is_(None)).order_by(TalentArchive.id)
        )
    ).all()
    depts = []
    for dept in departments:
        if await visible(ctx, "position_matching", ObjectRef(dept_id=dept.id)):
            depts.append(
                {
                    "dept_id": dept.id,
                    "dept_name": dept.dept_name,
                    "parent_id": dept.parent_id,
                    "positions": [],
                }
            )
    by_dept = {d["dept_id"]: d for d in depts}
    for job in jobs:
        if job.dept_id in by_dept and await visible(
            ctx, "position_matching", ObjectRef(dept_id=job.dept_id)
        ):
            by_dept[job.dept_id]["positions"].append(
                {
                    "job_id": job.id,
                    "job_name": job.job_name,
                    "dept_id": job.dept_id,
                    "dept_name": by_dept[job.dept_id]["dept_name"],
                    "target": max(0, job.target_headcount),
                }
            )
    talents = []
    for row in people:
        item = {
            "talent_id": row.id,
            "full_name": row.full_name,
            "dept_id": row.dept_id,
            "dept_name": by_dept.get(row.dept_id, {}).get("dept_name"),
            "job_id": row.job_id,
            "job_name": row.job_name,
            "user_id": row.user_id,
            "person_status": row.person_status,
            "performance": None,
            "potential": None,
            "position": None,
            "status": "missing_evidence",
            "source_version": None,
            "evidence": {},
            "calibration_version": 1,
            "calibrations": [],
        }
        if not await visible_talent(ctx, item, write=True):
            continue
        source = await ctx.pg.scalar(
            select(PerformanceRecord)
            .where(PerformanceRecord.talent_id == row.id, PerformanceRecord.period == body.period)
            .order_by(PerformanceRecord.version_no.desc())
            .limit(1)
        )
        if (
            source
            and source.evidence
            and position(source.performance, source.potential, body.low_threshold, body.high_threshold)
            is not None
        ):
            item.update(
                performance=float(source.performance),
                potential=float(source.potential),
                position=position(
                    source.performance, source.potential, body.low_threshold, body.high_threshold
                ),
                status="scored",
                source_version=source.version_no,
                evidence={
                    "source_type": "performance",
                    "source_id": source.id,
                    "source_version": source.version_no,
                    "talent_id": row.id,
                },
            )
        talents.append(item)
    for item in talents:
        for job in by_dept.get(item["dept_id"], {}).get("positions", []):
            if job["job_id"] == item["job_id"]:
                item["job_name"] = job["job_name"]
    return {
        "departments": depts,
        "talents": talents,
        "low_threshold": body.low_threshold,
        "high_threshold": body.high_threshold,
        "space": ctx.access.space if ctx.access else "legacy",
    }


async def load(ctx, cycle_id, write=False):
    await authorize(ctx, write)
    cycle = await ctx.pg.get(OrgReviewCycle, cycle_id, with_for_update=write, populate_existing=True)
    if not cycle:
        fail("盘点周期不存在", ErrorCode.NOT_FOUND)
    if cycle.snapshot.get("space") != (ctx.access.space if ctx.access else "legacy"):
        fail("盘点不在当前空间", ErrorCode.NOT_FOUND)
    return cycle


async def source_valid(ctx, cycle, item):
    source = item.get("evidence", {})
    if not source:
        return False
    record = await ctx.pg.get(PerformanceRecord, source.get("source_id"), populate_existing=True)
    return bool(
        record
        and record.period == cycle.period
        and record.talent_id == item["talent_id"]
        and record.version_no == item["source_version"]
        and record.evidence
        and record.performance is not None
        and record.potential is not None
        and float(record.performance) == item["performance"]
        and float(record.potential) == item["potential"]
    )


async def score_visible(ctx, row):
    return ctx.access is None or await visible(
        ctx, "talent_archive", ctx.access.ref(row), "read_sensitive_detail"
    )


async def history(ctx, cycle, item):
    rows = (
        await ctx.pg.scalars(
            select(ReviewSnapshot)
            .where(ReviewSnapshot.talent_id == item["talent_id"], ReviewSnapshot.period == cycle.period)
            .order_by(ReviewSnapshot.id)
        )
    ).all()
    return [r for r in rows if r.evidence.get("cycle_id") == cycle.id]


async def view(ctx, cycle):
    snapshot = copy.deepcopy(cycle.snapshot)
    departments = []
    for dept in snapshot["departments"]:
        current = await ctx.mysql.get(Department, dept["dept_id"], populate_existing=True)
        if (
            not current
            or current.deleted_at
            or not await visible(ctx, "position_matching", ObjectRef(dept_id=current.id))
        ):
            continue
        jobs = []
        for job in dept["positions"]:
            now = await ctx.mysql.get(Position, job["job_id"], populate_existing=True)
            if (
                now
                and not now.deleted_at
                and await visible(ctx, "position_matching", ObjectRef(dept_id=now.dept_id))
            ):
                jobs.append(job)
        dept["positions"] = jobs
        departments.append(dept)
    dept_ids = {d["dept_id"] for d in departments}
    talents, members = [], []
    for item in snapshot["talents"]:
        row = await visible_talent(ctx, item)
        if row is None:
            continue
        members.append(item.copy())
        valid = await source_valid(ctx, cycle, item)
        readable = await score_visible(ctx, row)
        if not valid or not readable:
            item.update(
                performance=None,
                potential=None,
                position=None,
                status="missing_evidence",
                evidence={},
                source_version=None,
            )
        calibrations = await history(ctx, cycle, item)
        if readable:
            for calibration in calibrations:
                proof = calibration.evidence.get("source", {})
                source = await ctx.pg.get(PerformanceRecord, proof.get("source_id"), populate_existing=True)
                if not (
                    source
                    and source.evidence
                    and source.period == cycle.period
                    and source.talent_id == item["talent_id"]
                    and source.version_no == proof.get("source_version")
                ):
                    valid = False
                    continue
                item.update(calibration.after_snapshot)
                item["calibrations"].append(
                    {
                        "id": calibration.id,
                        "actor_id": calibration.evidence["actor_id"],
                        "reason": calibration.evidence["reason"],
                        "created_at": calibration.created_at.replace(tzinfo=UTC)
                        if calibration.created_at.tzinfo is None
                        else calibration.created_at,
                        "before": calibration.before_snapshot
                        if valid
                        else {
                            "performance": None,
                            "potential": None,
                            "position": None,
                            "status": "missing_evidence",
                        },
                        "after": calibration.after_snapshot,
                    }
                )
        item["calibration_version"] = len(calibrations) + 1 if readable else 1
        item.pop("user_id", None)
        item.pop("person_status", None)
        talents.append(item)
    known_jobs = set()
    for dept in departments:
        if dept["parent_id"] not in dept_ids:
            dept["parent_id"] = None
        for job in dept["positions"]:
            known_jobs.add(job["job_id"])
            assigned = [p for p in members if p["job_id"] == job["job_id"]]
            actual = sum(p["person_status"] == "in_service" for p in assigned)
            job.update(
                in_service=actual,
                candidate_pool=sum(p["person_status"] == "candidate_pool" for p in assigned),
                vacant=max(job["target"] - actual, 0),
                overstaffed=max(actual - job["target"], 0),
            )
    if not departments and not talents:
        fail("当前无可见盘点内容", ErrorCode.FORBIDDEN)
    result = {
        "id": cycle.id,
        "period": cycle.period,
        "version_no": cycle.version_no,
        "created_at": cycle.created_at.replace(tzinfo=UTC)
        if cycle.created_at.tzinfo is None
        else cycle.created_at,
        "created_by": cycle.created_by,
        "reason": cycle.reason,
        "departments": departments,
        "talents": talents,
        "unassigned_in_service": sum(
            p["person_status"] == "in_service" and p["job_id"] not in known_jobs for p in members
        ),
        "scope_note": SCOPE_NOTE,
        "low_threshold": snapshot["low_threshold"],
        "high_threshold": snapshot["high_threshold"],
    }
    await ctx.recheck_access()
    return jsonable_encoder(result)


async def detail(ctx, cycle_id):
    return await view(ctx, await load(ctx, cycle_id))


async def listing(ctx):
    await authorize(ctx)
    cycles = (await ctx.pg.scalars(select(OrgReviewCycle).order_by(OrgReviewCycle.id.desc()))).all()
    items = []
    for cycle in cycles:
        try:
            data = await detail(ctx, cycle.id)
        except AppException as error:
            if error.code in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND):
                continue
            raise
        items.append(
            {key: data[key] for key in ("id", "period", "version_no", "created_at", "created_by", "reason")}
        )
    return {"items": items}


async def create(ctx, body, key):
    await authorize(ctx, True)
    await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True)
    token, stamp, old = await receipt(ctx, "/reviews/cycles", key, body.model_dump())
    if old:
        return await detail(ctx, old.result_id)
    previous = await ctx.pg.scalar(
        select(OrgReviewCycle)
        .where(OrgReviewCycle.period == body.period)
        .order_by(OrgReviewCycle.version_no.desc())
        .limit(1)
        .with_for_update()
    )
    cycle = OrgReviewCycle(
        period=body.period,
        version_no=previous.version_no + 1 if previous else 1,
        created_by=ctx.user.user_id,
        reason=body.reason,
        snapshot=await freeze(ctx, body),
    )
    ctx.pg.add(cycle)
    try:
        await ctx.pg.flush()
    except IntegrityError:
        await ctx.pg.rollback()
        fail()
    result = await view(ctx, cycle)
    await persist(ctx, token, stamp, cycle, cycle.version_no)
    return result


async def calibrate(ctx, cycle_id, talent_id, body, version, key):
    cycle = await load(ctx, cycle_id, True)
    item = next((t for t in cycle.snapshot["talents"] if t["talent_id"] == talent_id), None)
    row = await visible_talent(ctx, item, True) if item else None
    if row is None or not await score_visible(ctx, row):
        fail("当前不可校准该人才", ErrorCode.FORBIDDEN)
    if item["dept_id"] is None:
        fail("校准需有组织归属", ErrorCode.INVALID_PARAMS)
    token, stamp, old = await receipt(
        ctx,
        f"/reviews/cycles/{cycle_id}/talents/{talent_id}/calibrations",
        key,
        {"body": body.model_dump(), "if_match": version},
    )
    if old:
        return await view(ctx, cycle)
    records = await history(ctx, cycle, item)
    check_version(version, len(records) + 1)
    proof = body.evidence
    if (
        proof.get("source_type") != "performance"
        or type(proof.get("talent_id")) is not int
        or proof["talent_id"] != talent_id
        or any(
            type(proof.get(field)) is not int or not 1 <= proof[field] <= 2**53 - 1
            for field in ("source_id", "source_version")
        )
    ):
        fail("校准证据标识无效", ErrorCode.INVALID_PARAMS)
    source = await ctx.pg.get(PerformanceRecord, proof.get("source_id"))
    if not (
        source
        and proof.get("source_type") == "performance"
        and proof.get("talent_id") == talent_id
        and source.talent_id == talent_id
        and source.period == cycle.period
        and proof.get("source_version") == source.version_no
        and source.evidence
    ):
        fail("校准必须引用同周期同人才有效绩效证据", ErrorCode.INVALID_PARAMS)
    rendered = await view(ctx, cycle)
    prior = next(t for t in rendered["talents"] if t["talent_id"] == talent_id)
    before = {key: prior[key] for key in ("performance", "potential", "position", "status")}
    after = {
        "performance": body.performance,
        "potential": body.potential,
        "position": position(
            body.performance,
            body.potential,
            cycle.snapshot["low_threshold"],
            cycle.snapshot["high_threshold"],
        ),
        "status": "calibrated",
        "source_version": source.version_no,
        "evidence": {
            "source_type": "performance",
            "source_id": source.id,
            "source_version": source.version_no,
            "talent_id": talent_id,
        },
    }
    record = ReviewSnapshot(
        talent_id=talent_id,
        period=cycle.period,
        department_id=item["dept_id"],
        position=after["position"],
        before_snapshot=before,
        after_snapshot=after,
        evidence={
            "cycle_id": cycle.id,
            "talent_id": talent_id,
            "version": len(records) + 2,
            "actor_id": ctx.user.user_id,
            "reason": body.reason,
            "source": proof,
        },
    )
    from app.services.tasks.ledger import digest

    ctx.pg.add(
        TalentMutationReceipt(
            intent_hash=digest(["calibration-slot", cycle.id, talent_id, len(records) + 2]),
            request_digest=stamp,
            result_id=cycle.id,
            result_version=len(records) + 2,
        )
    )
    ctx.pg.add(record)
    try:
        await ctx.pg.flush()
    except IntegrityError:
        await ctx.pg.rollback()
        fail()
    result = await view(ctx, cycle)
    await persist(ctx, token, stamp, record, len(records) + 2)
    return result
