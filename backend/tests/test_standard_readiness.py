"""Regression checks for S1-01. All fixtures are synthetic."""

from unittest.mock import AsyncMock

import pytest

from app.core import readiness
from app.core import standard as st


@pytest.mark.parametrize("fault", ["none", "claim", "ack", "pending"])
async def test_stream_roundtrip_handles_recovery_and_cleans_up(fault):
    cache = AsyncMock()
    cache.xadd.return_value = "1-0"
    cache.xreadgroup.return_value = [("key", [("1-0", {"probe": "ok"})])]
    cache.xautoclaim.return_value = ("0-0", [] if fault == "claim" else [("1-0", {"probe": "ok"})], [])
    cache.xack.return_value = int(fault != "ack")
    cache.xpending.return_value = {"pending": int(fault == "pending")}
    if fault == "none":
        await readiness.stream_roundtrip(cache, "key")
    else:
        with pytest.raises(RuntimeError, match="stream"):
            await readiness.stream_roundtrip(cache, "key")
    cache.delete.assert_awaited_once_with("key")
    if fault == "claim":
        cache.xack.assert_not_awaited()


async def test_graph_requires_separate_credentials(monkeypatch):
    monkeypatch.setattr(st, "secrets", lambda: {})
    with pytest.raises(RuntimeError, match="Neo4j credentials"):
        await readiness.check_graph(0)


def test_standard_workflow_never_inherits_external_service(monkeypatch):
    monkeypatch.setattr(
        st,
        "secrets",
        lambda: dict.fromkeys(("STD_MY", "STD_PG", "STD_RO", "STD_REDIS", "STD_JWT"), "fixture"),
    )
    monkeypatch.setenv("DIFY_DEFAULT_API_KEY", "unrelated")
    monkeypatch.setenv("DIFY_DEFAULT_BASE_URL", "http://127.0.0.1:8088/v1")
    from app.core.config import Settings

    settings = Settings(_env_file=None, **st.targets())
    assert settings.dify_default_base_url == "http://127.0.0.1:28088/v1"
    assert settings.dify_default_api_key == ""
