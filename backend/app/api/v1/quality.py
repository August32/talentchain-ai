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
from app.services.context import get_context, ok, page
from app.services.quality.rules import RULES

router = APIRouter()


class ScanInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    as_of: date
    rules: list[str] = Field(default_factory=lambda: list(RULES), min_length=1, max_length=6)


class DraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


async def binding(request: Request, ctx=Depends(get_context)):
    # Integration owns session routing and the binding. Never trust a client space selector.
    config = getattr(request.app.state, "quality_binding", None)
    if not config:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "质量空间尚未配置")
    if ctx.user.role_code not in ("hr", "admin") or ctx.user.data_scope != "all":
        raise AppException(ErrorCode.FORBIDDEN)
    st.require(config["space"] and config["marker"], "quality binding")
    import os

    st.require(os.getenv("TC_STANDARD") == "m0", "quality environment")
    for db in (ctx.mysql, ctx.pg):
        marks = (await db.scalars(select(st.marks.c.key_id))).all()
        st.require(marks == [config["marker"]], "quality space")
    return ctx, config


def view(row):
    return dict(
        id=row.id,
        rule_code=row.rule_code,
        object_type=row.object_type,
        object_id=row.object_id,
        source_version=row.source_version,
        row_version=row.row_version,
        status=row.status,
        evidence=json.loads(row.issue),
        repair_draft=row.repair_draft,
    )


async def replay(ctx, config, request, key, body):
    token, stamp = Intent(config["space"], ctx.user.user_id, "POST", request.url.path, key).fingerprint(
        body
    )
    # Lock the live actor to serialize initial requests with absent idempotency records.
    actor = await ctx.mysql.get(User, ctx.user.user_id, with_for_update=True, populate_existing=True)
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
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    bound=Depends(binding),
):
    ctx, config = bound
    stmt = select(QualityIssue)
    if rule:
        if rule not in RULES:
            raise AppException(ErrorCode.INVALID_PARAMS)
        stmt = stmt.where(QualityIssue.rule_code == rule)
    return ok(request, await page(ctx.mysql, stmt.order_by(QualityIssue.id), page_no, page_size, view))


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
        actor_id=ctx.user.user_id,
        auth_epoch=1,
        status="succeeded",
        progress=100,
        stage="quality_scan",
        attempts=1,
        lease_no=0,
        plan={"result": result, "items": [], "refs": []},
    )
    ctx.mysql.add(task)
    await ctx.mysql.flush()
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
    result = await quality.draft(ctx.mysql, ctx.pg, row, config["space"], config.get("index_provider"))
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
    return ok(request, result)
