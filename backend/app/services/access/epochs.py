"""Transaction-local epoch primitives. Missing backfill never means epoch 1."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import AuthEpoch


async def require_epoch(db: AsyncSession, user_id: int, supplied_epoch: int | None) -> int:
    """Use a locking current read, including on cache hits, without fallback.

    Caller owns a short transaction; do not hold this lock across model/network
    calls or a stream. Recheck in a new transaction before protected output.
    """
    row = await db.scalar(
        select(AuthEpoch)
        .where(AuthEpoch.user_id == user_id)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    epoch = row.epoch if row is not None and row.blocked_by is None else None
    if epoch is None or type(supplied_epoch) is not int or supplied_epoch != epoch or epoch < 1:
        raise AppException(ErrorCode.FORBIDDEN, "授权已变化或尚未初始化，请重新核验权限")
    return epoch


async def advance_epoch(db: AsyncSession, user_id: int) -> int:
    """Lock existing epoch; caller commits with its authorization mutation.

    No implicit provisioning, commit, cache invalidation or cross-db claim.
    Organizational/project mutations must block affected subjects before refresh.
    """
    row = await db.scalar(
        select(AuthEpoch)
        .where(AuthEpoch.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise AppException(ErrorCode.FORBIDDEN, "授权代次尚未初始化")
    row.epoch += 1
    await db.flush()
    return row.epoch
