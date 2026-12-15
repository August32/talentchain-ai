"""Caller commits reservation before dispatch; uncertain calls retain their reservation."""

from decimal import ROUND_CEILING, Decimal

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.governance import BudgetBatch
from app.models.model_execution import ModelBudgetReservation


def conflict():
    raise AppException(ErrorCode.VERSION_CONFLICT)


def money(value):
    value = Decimal(value)
    if not value.is_finite() or value < 0:
        raise AppException(ErrorCode.INVALID_PARAMS)
    return value.quantize(Decimal("0.000001"), rounding=ROUND_CEILING)


async def reserve(db, *, batch_id, call_key, scope_digest, currency, amount):
    amount = money(amount)
    if not call_key or len(call_key) > 128 or len(scope_digest) != 64:
        raise AppException(ErrorCode.INVALID_PARAMS)
    batch = await db.scalar(
        select(BudgetBatch)
        .where(BudgetBatch.id == batch_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if batch is None or batch.status != "approved" or batch.currency != currency:
        raise AppException(ErrorCode.FORBIDDEN, "预算批次未批准或币种不匹配")
    old = await db.scalar(
        select(ModelBudgetReservation).where(ModelBudgetReservation.call_key == call_key).with_for_update()
    )
    if old:
        if (old.batch_id, old.scope_digest, old.currency, old.amount) != (
            batch_id,
            scope_digest,
            currency,
            amount,
        ):
            conflict()
        return old
    if batch.reserved + batch.spent + amount > batch.budget:
        raise AppException(ErrorCode.FORBIDDEN, "预算余额不足")
    row = ModelBudgetReservation(
        call_key=call_key,
        batch_id=batch_id,
        scope_digest=scope_digest,
        currency=currency,
        amount=amount,
        actual=Decimal(0),
        status="reserved",
    )
    db.add(row)
    batch.reserved += amount
    await db.flush()
    return row


async def settle(db, *, batch_id, call_key, actual, release=False):
    actual = money(actual)
    # Same lock order as reserve, including replay; no process-local locks.
    batch = await db.scalar(
        select(BudgetBatch)
        .where(BudgetBatch.id == batch_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    row = await db.scalar(
        select(ModelBudgetReservation)
        .where(ModelBudgetReservation.call_key == call_key)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if batch is None or row is None or row.batch_id != batch_id:
        raise AppException(ErrorCode.NOT_FOUND)
    status = "released" if release else "settled"
    if actual > row.amount or (release and actual != 0):
        conflict()
    if row.status != "reserved":
        if (row.status, row.actual) != (status, actual):
            conflict()
        return row
    batch.reserved -= row.amount
    batch.spent += actual
    row.actual, row.status = actual, status
    await db.flush()
    return row
