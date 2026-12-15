"""Resolve registered policy files through live, authorized document provenance."""

import asyncio
import hashlib
import os

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import FileObject
from app.models.mysql_models import AuditLog, KBDocument
from app.services.storage_service import get_storage_provider


def policy_key(key):
    parts = key.split("/")
    if len(parts) != 2 or parts[0] != "policies" or not parts[1] or any(
        token in key for token in ("..", "\\", ":")
    ):
        raise AppException(ErrorCode.FORBIDDEN)
    return key


async def register_policy_file(ctx, key):
    """Only call with the server-produced key after an authorized upload."""
    key = policy_key(key)
    raw = await asyncio.to_thread(get_storage_provider().read_bytes, key)
    backend = os.getenv("TC_STORAGE", "local")
    row = await ctx.mysql.scalar(select(FileObject).where(
        FileObject.backend == backend, FileObject.object_key == key,
        FileObject.deleted_at.is_(None),
    ))
    if row is None:
        row = FileObject(backend=backend, object_key=key, size_bytes=len(raw),
                         checksum=hashlib.sha256(raw).hexdigest(), status="ready")
        ctx.mysql.add(row)
        await ctx.mysql.flush()
    return row


async def resolve_policy_file(ctx, file_id):
    """No free-standing file IDs: require a live accessible policy source."""
    from app.services.kb_service import authorize_policy

    levels = await authorize_policy(ctx, "edit")
    row = await ctx.mysql.get(FileObject, file_id)
    if (not row or row.deleted_at or row.status != "ready"
            or row.backend != os.getenv("TC_STORAGE", "local")):
        raise AppException(ErrorCode.FORBIDDEN)
    key = policy_key(row.object_key)
    source = await ctx.mysql.scalar(select(KBDocument).where(
        KBDocument.file_path == key, KBDocument.deleted_at.is_(None),
        KBDocument.visibility_level.in_(levels),
    ))
    if source is None:
        raise AppException(ErrorCode.FORBIDDEN)
    raw = await asyncio.to_thread(get_storage_provider().read_bytes, key)
    if len(raw) != row.size_bytes or hashlib.sha256(raw).hexdigest() != row.checksum:
        raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "制度原件校验失败")
    await authorize_policy(ctx, "edit")
    return key


async def record_policy_retirement(ctx, document_id, reason):
    """Retain a source-operation reason internally; audit API still redacts details."""
    from app.services.kb_service import authorize_policy

    levels = await authorize_policy(ctx, "edit")
    document = await ctx.mysql.get(KBDocument, document_id)
    if not document or document.deleted_at or document.visibility_level not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 1000:
        raise AppException(ErrorCode.INVALID_PARAMS)
    ctx.mysql.add(AuditLog(
        user_id=ctx.user.user_id, username=ctx.user.username, role_code=ctx.user.role_code,
        action="policy_retired", resource_type="policy_kb", resource_id=str(document_id),
        detail_json={"reason": reason.strip()}, request_id=ctx.request_id,
    ))


async def policy_document_view(ctx, document):
    from app.models.governance import PolicyVersion
    from app.schemas.modules import KBDocumentOut

    version = await ctx.mysql.get(PolicyVersion, document.current_version_id) if (
        document.current_version_id is not None
    ) else None
    return KBDocumentOut.model_validate(document).model_copy(update={
        "file_id": version.file_id if version and version.document_id == document.id else None,
    }).model_dump(mode="json")
