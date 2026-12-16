import pytest
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AccessMutationReceipt
from app.models.mysql_models import HITLApproval
from app.services.context import Context
from app.services.workflow_service import create_approval


async def test_import_approval_recovers_checkpoint_and_replays_one_receipt(world):
    identity = decode_access_token(create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr", dept_id=1, data_scope="all",
    )[0])
    payload = {"primary_talent_id": 1, "duplicate_talent_id": None, "after": {"work_years": 6}}
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, identity)
        await create_approval(
            ctx, "archive_merge", 1, payload, "导入查重", "合成证据", idempotency_key="batch:1:0",
        )
        await mysql.rollback()  # Checkpoint committed, approval transaction did not.
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, identity)
        row = await create_approval(
            ctx, "archive_merge", 1, payload, "导入查重", "合成证据", idempotency_key="batch:1:0",
        )
        await mysql.commit()
        approval_id = row.id
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, identity)
        row = await create_approval(
            ctx, "archive_merge", 1, payload, "导入查重", "合成证据", idempotency_key="batch:1:0",
        )
        assert row.id == approval_id
        assert await mysql.scalar(select(func.count()).select_from(HITLApproval)) == 1
        assert await mysql.scalar(select(func.count()).select_from(AccessMutationReceipt)) == 1
        with pytest.raises(AppException) as error:
            await create_approval(
                ctx, "archive_merge", 1, {**payload, "after": {"work_years": 8}},
                "导入查重", "合成证据", idempotency_key="batch:1:0",
            )
        assert int(error.value.code) == 40902
