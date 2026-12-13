from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from sqlalchemy import select

from app.ai.rag.policy import allowed_levels
from app.models.enums import VisibilityLevel
from app.models.mysql_models import KBDocument
from app.schemas import responses as r
from app.schemas.modules import KBChatStreamRequest, KBDocumentOut
from app.services.context import get_context, ok, out, roles
from app.services.kb_service import delete_document, policy_stream, upload_document

router = APIRouter()


@router.get("/kb/documents", responses=r.documented(r.Items[r.mod.KBDocumentOut]))
async def documents(request: Request, ctx=Depends(get_context)):
    stmt = select(KBDocument).where(KBDocument.deleted_at.is_(None))
    if ctx.user.role_code not in ("hr", "admin"):
        stmt = stmt.where(KBDocument.visibility_level.in_(allowed_levels(ctx.user.role_code)))
    return ok(
        request, {"items": [out(row, KBDocumentOut) for row in (await ctx.mysql.scalars(stmt)).all()]}
    )


@router.post("/kb/documents/upload", responses=r.documented(r.DocumentUpload))
async def upload(
    request: Request,
    file: UploadFile = File(...),
    doc_title: str = Form(...),
    visibility_level: VisibilityLevel = Form(VisibilityLevel.PUBLIC),
    ctx=Depends(roles("hr", "admin")),
):
    row = await upload_document(ctx, file, doc_title, visibility_level)
    return ok(request, {"id": row.id, "chunk_count": row.chunk_count, "index_status": row.index_status})


@router.delete("/kb/documents/{id}", responses=r.documented(None))
async def remove(id: int, request: Request, ctx=Depends(roles("hr", "admin"))):
    await delete_document(ctx, id)
    return ok(request)


@router.post("/kb/chat/stream", response_class=r.StreamingResponse, responses=r.STREAM)
async def chat(request: Request, body: KBChatStreamRequest, ctx=Depends(get_context)):
    return await policy_stream(ctx, request, body)
