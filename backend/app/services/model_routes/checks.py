"""Deterministic checks; judgments never authorize a business write."""

import asyncio
from decimal import Decimal, InvalidOperation

from app.schemas.model_routes import ModelCheckItem


def arithmetic(values, claimed):
    try:
        numbers = [Decimal(str(x)) for x in values]
        actual = Decimal(str(claimed))
        if not numbers or not all(x.is_finite() for x in [*numbers, actual]):
            raise ValueError
        expected = sum(numbers, Decimal(0))
    except (InvalidOperation, ValueError, TypeError):
        return ModelCheckItem(kind="arithmetic", status="failed", summary="数字输入无效")
    return ModelCheckItem(
        kind="arithmetic",
        status="passed" if expected == actual else "failed",
        summary="按来源值复算合计",
        expected=str(expected)[:512],
        actual=str(actual)[:512],
    )


def evidence(claims, allowed_ids):
    valid = bool(claims) and all(bool(refs) and set(refs) <= set(allowed_ids) for refs in claims)
    return ModelCheckItem(
        kind="evidence",
        status="passed" if valid else "failed",
        summary="仅校验引用归属；语义支持需独立复核",
    )


async def independent_review(generator_identity, reviewer_identity, review=None):
    # This identity must include provider/model version, not a configurable alias.
    if not reviewer_identity or reviewer_identity == generator_identity or review is None:
        return ModelCheckItem(
            kind="independent_review", status="needs_human_review", summary="独立复核不可用，请人工复核"
        )
    try:
        async with asyncio.timeout(90):
            agrees = await review()
    except Exception:
        agrees = False
    return ModelCheckItem(
        kind="independent_review",
        status="needs_human_review",
        summary="模型意见一致，仍须人工复核" if agrees is True else "复核有分歧或失败，请人工复核",
    )
