import json
import re
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, Query, Request, UploadFile
from sqlalchemy import func, select

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import EducationLevel, PersonStatus, TalentLevel
from app.models.pgsql_models import TalentArchive
from app.schemas import responses as r
from app.schemas import talent_m6 as m6
from app.schemas.talent import SemanticSearchRequest, TalentRAGStreamRequest, TalentUpdateRequest
from app.services.access.engine import ObjectRef, denied
from app.services.context import get_context, ok, page, roles
from app.services.document_service import save_upload
from app.services.privacy_service import redact_private
from app.services.storage_service import validate_batch_count
from app.services.talent_service import delete_talent, process_upload, snapshots, talent_out, update_talent
from app.services.talents import governance
from app.services.talents.profiles import profile_history, tag_list, write_tag

router = APIRouter()
reader, writer = roles("hr", "executive", "admin"), roles("hr", "admin")


@router.post("/talents/upload", responses=r.documented(r.talent.UploadTaskInitData))
async def upload(
    request: Request,
    background: BackgroundTasks,
    files: list[UploadFile] = File(...),
    person_status: PersonStatus = Form(PersonStatus.CANDIDATE_POOL),
    dept_id: int | None = Form(None),
    job_id: int | None = Form(None),
    ctx=Depends(writer),
):
    validate_batch_count(len(files))
    skill = await ctx.skill("skill_resume_parse", rate=True)
    defaults = await snapshots(ctx, {"person_status": person_status, "dept_id": dept_id, "job_id": job_id})
    if ctx.user.data_scope == "dept" and not defaults["dept_id"]:
        defaults = await snapshots(ctx, {**defaults, "dept_id": ctx.user.dept_id})
    saved = [(file.filename, await save_upload(file, "resumes")) for file in files]
    task_id = "tsk_" + uuid.uuid4().hex
    explicit_fields = set((await request.form()).keys())
    from app.services.talents.imports import create_import

    await create_import(ctx, task_id, saved, defaults, skill.custom_preference_rule, explicit_fields)
    background.add_task(
        process_upload, ctx, task_id, saved, defaults, skill.custom_preference_rule, explicit_fields
    )
    return ok(request, {"task_id": task_id, "file_count": len(files), "status": "pending"})


@router.get("/talents/tasks", responses=r.documented(r.Items[r.talent.UploadTaskProgressData]))
async def import_tasks(request: Request, ctx=Depends(writer)):
    from app.models.governance import Task
    from app.services.talents.imports import import_progress

    keys = (
        await ctx.mysql.scalars(
            select(Task.task_key)
            .where(
                Task.task_type == "talent_import",
                Task.actor_id == ctx.user.user_id,
            )
            .order_by(Task.id.desc())
            .limit(100)
        )
    ).all()
    items = []
    for key in keys:
        try:
            items.append(await import_progress(ctx, key))
        except AppException as error:
            if error.code not in (ErrorCode.FORBIDDEN, ErrorCode.NOT_FOUND):
                raise
    return ok(request, {"items": items})


@router.get("/talents/tasks/{task_id}", responses=r.documented(r.talent.UploadTaskProgressData))
async def progress(task_id: str, request: Request, ctx=Depends(writer)):
    from app.services.talents.imports import import_progress

    return ok(request, await import_progress(ctx, task_id))


async def archive_reader(ctx=Depends(get_context)):
    if ctx.access is None:
        return await reader(ctx)
    if ctx.access.admin:
        denied()
    return ctx


async def scope_archives(ctx, stmt):
    if ctx.access is None:
        return ctx.scope(stmt)
    resolve = await ctx.access.effect_resolver("talent_archive", "read")
    t = TalentArchive
    refs = await ctx.pg.execute(select(t.id, t.user_id, t.dept_id).where(t.deleted_at.is_(None)))
    ids = [tid for tid, uid, dept in refs if resolve(ObjectRef(uid, dept, tid))[0] == {"allow"}]
    return stmt.where(t.id.in_(ids))


async def archive_view(ctx, row, detail=False):
    if ctx.access is None:
        return talent_out(row, detail=detail, private=detail and ctx.user.role_code == "hr")
    if ctx.access.admin:
        denied()
    data = talent_out(row, detail=detail, private=True)
    projected = await ctx.access.mask_values("talent_archive", "page", ctx.access.ref(row), data)
    data.update(projected)
    data.pop("resume_file_path", None)
    return data


CORE_LEVELS = (TalentLevel.L3, TalentLevel.L4, TalentLevel.L5)


@router.get("/talents/summary", responses=r.documented(r.TalentSummary))
async def talent_summary(request: Request, ctx=Depends(archive_reader)):
    t = TalentArchive
    core = t.talent_level.in_(CORE_LEVELS)
    stmt = await scope_archives(
        ctx,
        select(
            t.dept_id,
            t.dept_name,
            func.count().filter(t.person_status == PersonStatus.IN_SERVICE).label("in_service"),
            func.count().filter(t.person_status == PersonStatus.CANDIDATE_POOL).label("candidate_pool"),
            func.count().filter(core).label("core"),
            func.count().filter(core, t.potential_grade == "A").label("core_high_potential"),
        )
        .where(t.deleted_at.is_(None))
        .group_by(t.dept_id, t.dept_name)
        .order_by(t.dept_id),
    )
    departments = [dict(row) for row in (await ctx.pg.execute(stmt)).mappings()]
    counts = {
        key: sum(row[key] for row in departments)
        for key in ("in_service", "candidate_pool", "core", "core_high_potential")
    }
    return ok(
        request,
        {
            **counts,
            "total": counts["in_service"] + counts["candidate_pool"],
            "departments": departments,
        },
    )


@router.get("/talents", responses=r.documented(r.Page[r.talent.TalentListItemOut]))
async def talents(
    request: Request,
    page_no: int = Query(1, alias="page", ge=1),
    page_size: int = Query(20, ge=1, le=100),
    dept_id: int | None = None,
    person_status: PersonStatus | None = None,
    highest_education: EducationLevel | None = None,
    talent_level: TalentLevel | None = None,
    core_only: bool = False,
    keyword: str | None = None,
    ctx=Depends(archive_reader),
):
    stmt = await scope_archives(ctx, select(TalentArchive).where(TalentArchive.deleted_at.is_(None)))
    for key, value in {
        "dept_id": dept_id,
        "person_status": person_status,
        "highest_education": highest_education,
        "talent_level": talent_level,
    }.items():
        if value is not None:
            stmt = stmt.where(getattr(TalentArchive, key) == value)
    if core_only:
        stmt = stmt.where(TalentArchive.talent_level.in_(CORE_LEVELS))
    if keyword:
        stmt = stmt.where(TalentArchive.full_name.contains(keyword, autoescape=True))
    result = await page(ctx.pg, stmt.order_by(TalentArchive.id), page_no, page_size)
    result["items"] = [await archive_view(ctx, row) for row in result["items"]]
    return ok(request, result)


@router.post("/talents/semantic-search", responses=r.documented(r.talent.SemanticSearchData))
async def semantic(request: Request, body: SemanticSearchRequest, ctx=Depends(archive_reader)):
    await ctx.skill("skill_semantic_search", rate=True)
    if body.dept_id and ctx.access is None:
        ctx.check_dept(body.dept_id)
    filter = []
    if ctx.access is not None:
        allowed = await ctx.access.authorized_talent_ids("talent_archive")
        if not allowed:
            return ok(request, {"items": []})
        filter.append("talent_id in " + json.dumps(allowed))
        dept = body.dept_id
    else:
        dept = ctx.user.dept_id if ctx.user.data_scope != "all" else body.dept_id
    if dept:
        filter.append(f"dept_id in [{dept}]")
    if body.person_status:
        filter.append("person_status in " + json.dumps([body.person_status]))
    from app.services.talents.tags import expand_approved_query

    expanded_query = await expand_approved_query(ctx, body.query)
    vector = (await ctx.gateway("skill_semantic_search", "archive_parser").embed([expanded_query]))[0]
    hits = await ctx.vectors.search(
        "col_talent_resumes", vector, filter=" and ".join(filter), limit=body.top_k
    )
    items = []
    for hit in hits:
        row = await ctx.pg.get(TalentArchive, hit["talent_id"])
        if not row or row.deleted_at:
            continue
        await ctx.talent(row.id)
        if body.dept_id is not None and row.dept_id != body.dept_id:
            continue
        if body.person_status is not None and row.person_status != body.person_status:
            continue
        raw_digest = redact_private(hit.get("resume_digest", ""))
        clean_digest = re.sub(r"[\{\}\[\]\"]+", " ", raw_digest)
        clean_digest = re.sub(r"\s+", " ", clean_digest).strip()[:160]
        items.append(
            {
                "talent": await archive_view(ctx, row),
                "similarity_score": round(max(0, hit["score"]) * 100, 2),
                "matched_highlights": [
                    row.full_name
                    if ctx.access is not None
                    else clean_digest or (row.ai_summary or row.full_name)
                ],
            }
        )
    await ctx.save()
    await ctx.recheck_access()
    return ok(request, {"items": items})


@router.post("/talents/rag/stream", response_class=r.StreamingResponse, responses=r.STREAM)
async def rag(request: Request, body: TalentRAGStreamRequest, ctx=Depends(archive_reader)):
    from app.services.chat_service import talent_stream

    return await talent_stream(ctx, request, body)


@router.get("/talents/tags", responses=r.documented(m6.SkillTagList))
async def tags(request: Request, ctx=Depends(archive_reader)):
    return ok(request, await tag_list(ctx))


@router.post("/talents/tags", responses=r.documented(m6.SkillTagOut))
async def create_tag(
    request: Request,
    body: m6.SkillTagWrite,
    key: str | None = Header(None, alias="Idempotency-Key"),
    ctx=Depends(writer),
):
    return ok(request, await write_tag(ctx, body, key))


@router.put("/talents/tags/{tag_id}", responses=r.documented(m6.SkillTagOut))
async def edit_tag(
    tag_id: int,
    request: Request,
    body: m6.SkillTagWrite,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    ctx=Depends(writer),
):
    return ok(request, await write_tag(ctx, body, key, version, tag_id))


@router.get("/talents/{id}/profile-history", responses=r.documented(m6.TalentProfileHistory))
async def history(id: int, request: Request, ctx=Depends(archive_reader)):
    return ok(request, await profile_history(ctx, id))


@router.get("/talents/{id}/skills", responses=r.documented(m6.TalentSkillList))
async def skills(id: int, request: Request, ctx=Depends(archive_reader)):
    return ok(request, await governance.list_skills(ctx, id))


@router.post("/talents/{id}/skills", responses=r.documented(m6.TalentSkillOut))
async def add_skill(
    id: int,
    request: Request,
    body: m6.TalentSkillWrite,
    key: str | None = Header(None, alias="Idempotency-Key"),
    ctx=Depends(writer),
):
    return ok(request, await governance.submit_skill(ctx, id, body, key))


@router.post("/talents/{id}/skills/{skill_id}/review", responses=r.documented(m6.TalentSkillOut))
async def approve_skill(
    id: int,
    skill_id: int,
    request: Request,
    body: m6.TalentSkillReviewRequest,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    ctx=Depends(writer),
):
    return ok(request, await governance.review_skill(ctx, id, skill_id, body, version, key))


@router.get("/talents/tags/{tag_id}/graph-mapping", responses=r.documented(m6.TagGraphMappingList))
async def mappings(tag_id: int, request: Request, ctx=Depends(writer)):
    return ok(request, await governance.list_mappings(ctx, tag_id))


@router.put("/talents/tags/{tag_id}/graph-mapping", responses=r.documented(m6.TagGraphMappingOut))
async def add_mapping(
    tag_id: int,
    request: Request,
    body: m6.TagGraphMappingWrite,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    ctx=Depends(writer),
):
    return ok(request, await governance.submit_mapping(ctx, tag_id, body, version, key))


@router.post(
    "/talents/tags/{tag_id}/graph-mapping/{mapping_id}/review",
    responses=r.documented(m6.TagGraphMappingOut),
)
async def approve_mapping(
    tag_id: int,
    mapping_id: int,
    request: Request,
    body: m6.TalentSkillReviewRequest,
    key: str | None = Header(None, alias="Idempotency-Key"),
    version: str | None = Header(None, alias="If-Match"),
    ctx=Depends(writer),
):
    return ok(request, await governance.review_mapping(ctx, tag_id, mapping_id, body, version, key))


@router.get("/talents/{id}", responses=r.documented(r.talent.TalentDetailOut))
async def detail(id: int, request: Request, ctx=Depends(get_context)):
    row = await ctx.access.talent(id) if ctx.access is not None else await ctx.talent(id)
    return ok(request, await archive_view(ctx, row, detail=True))


@router.put("/talents/{id}", responses=r.documented(r.talent.TalentDetailOut))
async def edit(id: int, request: Request, body: TalentUpdateRequest, ctx=Depends(writer)):
    if ctx.access is not None:
        target = await ctx.talent(id, lock=True)
        if ctx.access.admin:
            denied()
        fields = body.model_dump(exclude_unset=True)
        proposed = ObjectRef(
            fields.get("user_id", target.user_id), fields.get("dept_id", target.dept_id), id
        )
        for action in ("read", "edit"):
            await ctx.access.authorize("talent_archive", action, ctx.access.ref(target))
            if proposed != ctx.access.ref(target):
                await ctx.access.authorize("talent_archive", action, proposed)
    row = await update_talent(ctx, id, body)
    return ok(request, await archive_view(ctx, row, detail=True))


@router.delete("/talents/{id}", responses=r.documented(None))
async def delete(id: int, request: Request, ctx=Depends(writer)):
    row = await ctx.talent(id, lock=True)
    if ctx.access is not None:
        if ctx.access.admin:
            denied()
        for action in ("read", "edit"):
            await ctx.access.authorize("talent_archive", action, ctx.access.ref(row))
    await delete_talent(ctx, row)
    return ok(request)
