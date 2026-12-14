"""Inventory correctness and an opt-in isolated real Milvus drill."""

import os
from datetime import date
from uuid import uuid4

import pytest

from app.ai.milvus_init import COL_TALENT_RESUMES, ensure_projections, physical_collection
from app.core import standard as st
from app.core.config import get_settings
from app.core.exceptions import AppException
from app.services.quality.indexes import ProjectionInventory, inventory, namespace
from app.services.quality.rules import detect

MARKER = "demo-1:" + "a" * 40


class Pages:
    closed = False

    def __init__(self):
        self.pages = [
            [{"source_id": n, "source_version": 1} for n in range(1, 10002)],
            [{"source_id": 1, "source_version": 2}],
            [],
        ]

    def next(self):
        return self.pages.pop(0)

    def close(self):
        self.closed = True


def test_inventory_reads_all_pages_and_detects_mixed_versions():
    pages = Pages()

    class Client:
        def has_collection(self, name, **kwargs):
            assert name.startswith(namespace(MARKER) + "_")
            return COL_TALENT_RESUMES in name

        def query_iterator(self, name, **kwargs):
            assert kwargs["limit"] == -1 and kwargs["consistency_level"] == "Strong"
            return pages

    result = inventory(Client(), MARKER)
    assert len(result["talent_archives"]) == 10001
    assert result["talent_archives"][1] == [1, 2] and pages.closed
    assert all(result[t] == {} for t in ("positions", "policy_chunks", "exam_questions"))


async def test_inventory_rejects_other_space_and_preserves_failure(monkeypatch):
    provider = ProjectionInventory(MARKER)
    with pytest.raises(AppException) as denied:
        await provider("demo-2")
    assert denied.value.code == 40301

    def unavailable(*args):
        raise RuntimeError("offline")

    monkeypatch.setattr(st, "vector", unavailable)
    with pytest.raises(AppException) as error:
        await provider("demo-1")
    assert error.value.code == 50302
    with pytest.raises(ValueError):
        namespace("sim-frozen-eval")


@pytest.mark.skipif(os.getenv("TC_QUALITY_DRILL") != "1", reason="isolated real Milvus drill")
async def test_real_missing_stale_deleted_and_orphan():
    settings = get_settings()
    await st.check(settings)
    marker = "demo-1:" + uuid4().hex + uuid4().hex[:8]
    space = namespace(marker)
    client = st.vector(settings)
    names = []
    try:
        names = ensure_projections(client, space=space)
        name = physical_collection(COL_TALENT_RESUMES, 1, space)
        rows = []
        for pk, source, version in [(1, 1, 1), (2, 2, 1), (3, 3, 4), (4, 4, 1), (5, 4, 2), (6, 6, 1)]:
            rows.append(
                dict(
                    id=pk,
                    source_id=source,
                    source_version=version,
                    scope_key=marker,
                    chunk_version=1,
                    model_version="synthetic-drill",
                    dept_id=0,
                    person_status="candidate_pool",
                    highest_education="本科",
                    work_years=0.0,
                    talent_level="L1",
                    embedding=[1.0] + [0.0] * 1023,
                )
            )
        client.insert(name, rows)
        found = await ProjectionInventory(marker)("demo-1")
        data = {
            "talent_archives": [
                {"id": 1, "row_version": 1},
                {"id": 2, "row_version": 2},
                {"id": 3, "row_version": 4, "deleted_at": date(2026, 1, 1)},
                {"id": 4, "row_version": 1},
                {"id": 5, "row_version": 1},
            ]
        }
        issues = detect(data, date(2026, 12, 14), ("index",), found)
        assert {i.object_id for i in issues} == {2, 3, 4, 5, 6}
        assert {i.object_id for i in issues if i.evidence["reason"] == "deleted_or_orphan"} == {3, 6}
        client.delete(name, ids=[r["id"] for r in rows])
        assert (await ProjectionInventory(marker)("demo-1"))["talent_archives"] == {}
    finally:
        for name in names:
            assert name.startswith(space + "_")
            client.drop_collection(name)
        client.close()
