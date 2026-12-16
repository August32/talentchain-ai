from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import TalentArchive
from app.services.access.graph_projection import talent_label


async def test_graph_identity_matches_list_without_exposing_sensitive_fields(world):
    async with world.pg() as db:
        row = await db.get(TalentArchive, 1)
        access = SimpleNamespace(admin=False, refresh=AsyncMock(), ref=lambda r: r.id,
                                 authorize=AsyncMock(), mask_values=AsyncMock(return_value={"phone": None}))
        assert await talent_label(access, row) == row.full_name
        access.authorize.assert_awaited_with("talent_archive", "read", row.id)
        access.mask_values.return_value = {"full_name": None}
        assert await talent_label(access, row) is None
        access.admin = True
        access.mask_values.reset_mock()
        assert await talent_label(access, row) is None
        access.mask_values.assert_not_awaited()
        access.authorize.side_effect = AppException(ErrorCode.FORBIDDEN)
        with pytest.raises(AppException):
            await talent_label(access, row)
