from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.models.governance import Role, WeightVersion
from app.models.history import append_version, record_merge
from app.models.talent_history import ArchiveVersion


def snapshot(when):
    return dict(
        operator_id=2,
        source="fixture",
        changes={},
        snapshot={},
        content_hash="a" * 64,
        valid_from=when,
        reason="synthetic",
    )


async def test_history_is_ordered_and_immutable(world):
    async with world.pg() as db:
        now = datetime.now(UTC)
        first = ArchiveVersion(talent_id=1, **snapshot(now - timedelta(days=1)))
        pk = await append_version(db, first, expected_id=None)
        with pytest.raises(ValueError, match="Stale"):
            await append_version(db, ArchiveVersion(talent_id=1, **snapshot(now)), expected_id=None)
        with pytest.raises(ValueError, match="Overlapping"):
            await append_version(
                db, ArchiveVersion(talent_id=1, **snapshot(first.valid_from)), expected_id=pk
            )
        second = ArchiveVersion(talent_id=1, **snapshot(now))
        await append_version(db, second, expected_id=pk)
        assert second.previous_id == pk and second.version_no == 2 and first.valid_to == now
        first.reason = "overwrite"
        with pytest.raises(ValueError, match="Immutable"):
            await db.flush()


async def test_merge_cycle_rejected(world):
    async with world.pg() as db:
        await record_merge(db, 1, 2, 101)
        await record_merge(db, 2, 3, 102)
        with pytest.raises(ValueError, match="redirected"):
            await record_merge(db, 3, 1, 103)


async def test_weight_sum_and_revocation(world):
    async with world.mysql() as db:
        now = datetime.now(UTC)
        invalid = WeightVersion(position_id=1, weights={"x": -1, "y": 2}, **snapshot(now))
        with pytest.raises(ValueError, match="Invalid weights"):
            await append_version(db, invalid, expected_id=None)
        role = Role(code="removed", is_preset=False, status="disabled", deleted_at=now)
        db.add(role)
        await db.flush()
        assert await db.scalar(select(Role)) is None
        assert await db.scalar(select(Role).execution_options(include_revoked=True)) is role
