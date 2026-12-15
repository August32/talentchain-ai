# M5 routes stay within the existing KB router; registration belongs to coordinator.
from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy import select

from app.ai.rag.index import policy_index_status, rebuild_policy_index
from app.models.enums import VisibilityLevel
from app.models.mysql_models import KBDocument
from app.schemas import responses as r
from app.schemas.knowledge import (
    PolicyIndexRebuild,
    PolicyIndexStatus,
    PolicyQuestion,
    PolicyRetire,
    PolicyVersionCreate,
    PolicyVersionView,
)
from app.schemas.modules import KBChatStreamRequest
from app.services.context import get_context, ok
from app.services.kb_service import (
    authorize_policy,
    create_policy_version,
    delete_document,
    policy_stream,
    policy_versions,
    retire_policy_version,
    upload_document,
    versioned_policy_stream,
)
from app.services.policy_files import policy_document_view

router = APIRouter()


@router.get("/kb/documents", responses=r.documented(r.Items[r.mod.KBDocumentOut]))
async def documents(request: Request, ctx=Depends(get_context)):
    levels = await authorize_policy(ctx, "read")
    stmt = select(KBDocument).where(KBDocument.deleted_at.is_(None))
    if ctx.access is not None or ctx.user.role_code not in ("hr", "admin"):
        stmt = stmt.where(KBDocument.visibility_level.in_(levels))
    return ok(
        request,
        {"items": [await policy_document_view(ctx, row) for row in (await ctx.mysql.scalars(stmt)).all()]},
    )


@router.post("/kb/documents/upload", responses=r.documented(r.DocumentUpload))
async def upload(
    request: Request,
    file: UploadFile = File(...),
    doc_title: str = Form(...),
    visibility_level: VisibilityLevel = Form(VisibilityLevel.PUBLIC),
    ctx=Depends(get_context),
):
    row = await upload_document(ctx, file, doc_title, visibility_level)
    return ok(request, await policy_document_view(ctx, row))


@router.delete("/kb/documents/{id}", responses=r.documented(None))
async def remove(id: int, request: Request, ctx=Depends(get_context)):
    await delete_document(ctx, id)
    return ok(request)


@router.post("/kb/chat/stream", response_class=r.StreamingResponse, responses=r.STREAM)
async def chat(request: Request, body: KBChatStreamRequest, ctx=Depends(get_context)):
    return await policy_stream(ctx, request, body)


@router.get("/kb/documents/{id}/versions", responses=r.documented(r.Items[PolicyVersionView]))
async def versions(id: int, request: Request, ctx=Depends(get_context)):
    rows = await policy_versions(ctx, id)
    return ok(
        request, {"items": [PolicyVersionView.model_validate(row, from_attributes=True) for row in rows]}
    )


@router.post("/kb/documents/{id}/versions", responses=r.documented(PolicyVersionView))
async def add_version(id: int, body: PolicyVersionCreate, request: Request, ctx=Depends(get_context)):
    row = await create_policy_version(ctx, id, body)
    return ok(request, PolicyVersionView.model_validate(row, from_attributes=True))


@router.post("/policy-versions/{id}/retire", responses=r.documented(None))
async def retire(id: int, body: PolicyRetire, request: Request, ctx=Depends(get_context)):
    await retire_policy_version(ctx, id, body)
    return ok(request)


@router.post("/policy/stream", response_class=r.StreamingResponse, responses=r.STREAM)
async def versioned_chat(request: Request, body: PolicyQuestion, ctx=Depends(get_context)):
    return await versioned_policy_stream(ctx, request, body)


@router.post("/policy-versions/{id}/index-rebuild", responses=r.documented(PolicyIndexStatus))
async def rebuild_index(id: int, body: PolicyIndexRebuild, request: Request, ctx=Depends(get_context)):
    return ok(request, await rebuild_policy_index(ctx, id, expected_version=body.expected_version))


@router.get("/policy-versions/{id}/index", responses=r.documented(PolicyIndexStatus))
async def index_status(id: int, request: Request, ctx=Depends(get_context)):
    return ok(request, await policy_index_status(ctx, id))
