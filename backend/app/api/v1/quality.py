"""FR-711 endpoints. A server-installed binding selects one isolated database pair."""

import json
from datetime import date

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.v1.tasks import request_key
from app.core import standard as st
from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models import User
from app.models.governance import ControlEvent, QualityIssue, Task
from app.schemas.standard import MAX_ID
from app.services import quality
from app.services.context import get_context, ok
from app.services.quality.rules import ACTIONS, RULES

CATEGORIES = {
    "missing": "completeness",
    "duplicate": "duplicate",
    "time_conflict": "time_conflict",
    "expired": "expired_certificate",
    "orphan": "orphan_record",
    "index": "index_drift",
}
router = APIRouter()


class ScanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    space: str | None = None
    as_of: date
    rules: list[str] = Field(default_factory=lambda: list(RULES), min_length=1, max_length=6)


class DraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    space: str | None = None


async def binding(request: Request, ctx=Depends(get_context)):
    import os

    from app.core.config import get_settings
    from app.models.governance import SimulationRun
    from app.services.context import Context
    from app.services.quality.indexes import ProjectionInventory
    from app.workers.simulation import label, pointer
    from app.workers.simulation.provision import open_space

    if ctx.user.role_code not in ("hr", "admin") or ctx.user.data_scope != "all":
        raise AppException(ErrorCode.FORBIDDEN)
    st.require(os.getenv("TC_STANDARD") == "m0", "quality environment")
    lock_mode = True if request.method == "POST" else {"read": True}
    actor = await ctx.mysql.get(User, ctx.user.user_id, with_for_update=lock_mode, populate_existing=True)
    if (
        not actor
        or not actor.is_active
        or actor.deleted_at
        or actor.role_code not in ("hr", "admin")
        or actor.data_scope != "all"
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    head = await pointer(ctx.mysql)
    requested = request.query_params.get("space")
    if not head or not head.object_id or head.payload_ref:
        if request.method == "GET" and not requested:
            yield (ctx, {"space": "", "initialized": False})
            return
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "请先创建并完成初始化模拟运行")
    run = await ctx.mysql.get(SimulationRun, head.object_id)
    if not run or run.status not in ("running", "paused"):
        if request.method == "GET" and not requested:
            yield (ctx, {"space": "", "initialized": False})
            return
        raise AppException(ErrorCode.VERSION_CONFLICT, "请等待模拟任务结束后扫描")
    name = label(run)
    if requested and requested != name:
        raise AppException(ErrorCode.FORBIDDEN)
    if request.method == "POST":
        body = await request.json()
        if body.get("space") != name:
            raise AppException(ErrorCode.FORBIDDEN)
    root = st.STORE / "simulations" / name
    if not (root / ".space").is_file():
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "模拟空间尚未就绪")
    target = await open_space(root, name, get_settings())
    async with target.mysql() as my, target.pgsql() as pg:
        await target.check(name, my, pg)
        local = Context(my, pg, ctx.user)
        yield (
            local,
            {
                "space": name,
                "marker": target.marker,
                "control": ctx.mysql,
                "index_provider": ProjectionInventory(target.marker),
            },
        )


def view(row):
    evidence = json.loads(row.issue)
    return dict(
        space=evidence["space"],
        category=CATEGORIES[row.rule_code],
        severity="high" if row.rule_code in ("duplicate", "orphan", "index") else "medium",
        issue=ACTIONS[row.rule_code],
        id=row.id,
        rule_code=row.rule_code,
        object_type=row.object_type,
        object_id=row.object_id,
        source_version=row.source_version,
        row_version=row.row_version,
        status="draft_created" if row.repair_draft else row.status,
        evidence=[
            {
                "source_type": row.object_type,
                "source_ref": evidence["locator"],
                "detail": json.dumps(evidence, ensure_ascii=False),
            }
        ],
        repair_draft={
            "summary": row.repair_draft["action"],
            "strategy": "draft_only",
            "before_snapshot": evidence,
            "after_snapshot": {},
            "diff_fields": [],
            "source_modified": False,
        }
        if row.repair_draft
        else None,
    )


async def replay(ctx, config, request, key, body):
    token, stamp = Intent(config["space"], ctx.user.user_id, "POST", request.url.path, key).fingerprint(
        body
    )
    # Lock the live actor to serialize initial requests with absent idempotency records.
    actor = await config.get("control", ctx.mysql).get(
        User, ctx.user.user_id, with_for_update=True, populate_existing=True
    )
    if (
        not actor
        or not actor.is_active
        or actor.deleted_at
        or actor.role_code not in ("hr", "admin")
        or actor.data_scope != "all"
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    record = await ctx.mysql.scalar(
        select(ControlEvent).where(ControlEvent.event_key == token).with_for_update()
    )
    if record and record.payload_ref != stamp:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    return token, stamp, record


async def save(ctx):
    try:
        await ctx.mysql.commit()
    except IntegrityError as exc:
        await ctx.mysql.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc


@router.get("/quality/issues")
async def issues(
    request: Request,
    rule: str | None = None,
    category: str | None = None,
    status: str | None = None,
    keyword: str | None = None,
    severity: str | None = None,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    bound=Depends(binding),
):
    ctx, config = bound
    if config.get("initialized") is False:
        return ok(
            request,
            {
                "items": [],
                "total": 0,
                "page": page_no,
                "page_size": page_size,
                "summary": {
                    "space": "",
                    "initialized": False,
                    "total": 0,
                    "open_count": 0,
                    "draft_count": 0,
                    "high_severity_count": 0,
                    "by_category": {c: 0 for c in CATEGORIES.values()},
                    "last_scan_at": None,
                    "active_scan_task": None,
                },
            },
        )
    if category:
        rule = next((r for r, c in CATEGORIES.items() if c == category), "")
    stmt = select(QualityIssue)
    if rule:
        if rule not in RULES:
            raise AppException(ErrorCode.INVALID_PARAMS)
        stmt = stmt.where(QualityIssue.rule_code == rule)
    rows = (await ctx.mysql.scalars(stmt.order_by(QualityIssue.id))).all()
    all_rows = (await ctx.mysql.scalars(select(QualityIssue))).all()
    items = [view(r) for r in rows]
    if severity:
        items = [v for v in items if v["severity"] == severity]
    if status:
        items = [v for v in items if v["status"] == status]
    if keyword:
        items = [v for v in items if keyword.casefold() in json.dumps(v, ensure_ascii=False).casefold()]
    return ok(
        request,
        {
            "items": items[(page_no - 1) * page_size : page_no * page_size],
            "total": len(items),
            "page": page_no,
            "page_size": page_size,
            "summary": {
                "space": config["space"],
                "total": len(all_rows),
                "open_count": sum(not r.repair_draft for r in all_rows),
                "draft_count": sum(bool(r.repair_draft) for r in all_rows),
                "high_severity_count": sum(
                    r.rule_code in ("duplicate", "orphan", "index") and not r.repair_draft for r in all_rows
                ),
                "by_category": {
                    c: sum(r.rule_code == code for r in all_rows) for code, c in CATEGORIES.items()
                },
                "last_scan_at": None,
                "active_scan_task": None,
            },
        },
    )


@router.post("/quality/scans")
async def scan(body: ScanInput, request: Request, key=Depends(request_key), bound=Depends(binding)):
    ctx, config = bound
    if set(body.rules) - set(RULES) or len(set(body.rules)) != len(body.rules):
        raise AppException(ErrorCode.INVALID_PARAMS)
    token, stamp, previous = await replay(ctx, config, request, key, body.model_dump(mode="json"))
    if previous:
        # The response is durable in a dedicated quality issue control record.
        task = await ctx.mysql.get(Task, previous.object_id)
        return ok(request, task.plan["result"])
    result = await quality.scan(
        ctx.mysql, ctx.pg, config["space"], body.as_of, body.rules, config.get("index_provider")
    )
    task = Task(
        task_key=token,
        task_type="quality_scan",
        actor_id=await ctx.mysql.scalar(
            select(User.id).where(User.role_code == "admin").order_by(User.id).limit(1)
        ),
        auth_epoch=1,
        status="succeeded",
        progress=100,
        stage="quality_scan",
        attempts=1,
        lease_no=0,
        plan={"result": result, "items": [], "refs": [], "requested_by": ctx.user.user_id},
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
    result = {
        **result,
        "space": config["space"],
        "task": {
            "task_id": task.id,
            "status": "succeeded",
            "progress": 100,
            "row_version": task.row_version,
            "stage": "quality_scan",
            "actions": [],
            "succeeded": len(body.rules) - int(bool(result["unavailable"])),
            "failed": 0,
            "unexecuted": int(bool(result["unavailable"])),
            "result_refs": [],
            "error_code": None,
        },
    }
    task.plan = {**task.plan, "result": result}
    record = ControlEvent(
        event_key=token,
        action="quality_scan",
        object_type="quality_scan",
        object_id=task.id,
        source_version=1,
        payload_ref=stamp,
        status="recorded",
    )
    ctx.mysql.add(record)
    ctx.audit("quality_scan", "quality", detail={"space": config["space"], "result": result})
    await save(ctx)
    return ok(request, result)


@router.post("/quality/issues/{id}/drafts")
async def drafts(
    id: int,
    body: DraftInput,
    request: Request,
    if_match: str = Header(),
    key=Depends(request_key),
    bound=Depends(binding),
):
    if not 0 < id <= MAX_ID:
        raise AppException(ErrorCode.INVALID_PARAMS)
    ctx, config = bound
    token, stamp, previous = await replay(ctx, config, request, key, body.model_dump())
    row = await ctx.mysql.get(QualityIssue, id, with_for_update=True, populate_existing=True)
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    if not previous:
        check_version(if_match, row.row_version)
    await quality.draft(ctx.mysql, ctx.pg, row, config["space"], config.get("index_provider"))
    if not previous:
        ctx.mysql.add(
            ControlEvent(
                event_key=token,
                action="quality_draft",
                object_type="quality_issue",
                object_id=id,
                source_version=row.row_version,
                payload_ref=stamp,
                status="recorded",
            )
        )
        ctx.audit("quality_draft", "quality_issue", id)
    await save(ctx)
    return ok(
        request,
        {
            **row.repair_draft,
            "issue": view(row),
            "draft_id": row.id,
            "approval_id": None,
            "source_modified": False,
        },
    )
