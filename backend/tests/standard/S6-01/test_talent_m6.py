import pytest

from app.core.security import create_access_token
from app.models.talent_history import SkillTag, TagAlias


@pytest.mark.asyncio
async def test_tag_vocabulary_and_static_route(world):
    async with world.pg() as db:
        tag = SkillTag(category="技术", canonical_name="Python")
        db.add(tag)
        await db.flush()
        db.add(TagAlias(category="技术", alias="派森", tag_id=tag.id))
        await db.commit()
    response = await world.request("GET", "/talents/tags")
    assert response.status_code == 200
    assert response.json()["data"]["items"][0]["aliases"] == ["派森"]
    assert (await world.request("GET", "/talents/tags", role="employee")).status_code == 403


@pytest.mark.asyncio
async def test_tag_write_and_replay_commit_one_atomic_receipt(world):
    headers = {
            "Authorization": "Bearer "
            + create_access_token(
                user_id=2,
                username="hr2",
                display_name="hr",
                role_code="hr",
                dept_id=1,
                data_scope="all",
                auth_epoch=1,
            )[0],
            "Idempotency-Key": "tag-1",
        }
    body = {"category": "技术", "canonical_name": "Python", "aliases": ["派森"]}
    response = await world.client.post("/api/v1/talents/tags", headers=headers, json=body)
    assert response.status_code == 200, response.text
    replay = await world.client.post("/api/v1/talents/tags", headers=headers, json=body)
    assert replay.status_code == 200 and replay.json()["data"] == response.json()["data"]
    conflict = await world.client.post(
        "/api/v1/talents/tags", headers=headers, json={**body, "canonical_name": "Java"},
    )
    assert conflict.status_code == 409
    tag = response.json()["data"]
    update_headers = {**headers, "If-Match": f'"{tag["row_version"]}"', "Idempotency-Key": "update-tag"}
    updated = await world.client.put(
        f'/api/v1/talents/tags/{tag["id"]}', headers=update_headers,
        json={**body, "aliases": ["Python语言"]},
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["data"]["aliases"] == ["Python语言"]
    again = await world.client.put(
        f'/api/v1/talents/tags/{tag["id"]}', headers=update_headers,
        json={**body, "aliases": ["Python语言"]},
    )
    assert again.status_code == 200
    stale = await world.client.put(
        f'/api/v1/talents/tags/{tag["id"]}',
        headers={**update_headers, "Idempotency-Key": "stale-tag"}, json=body,
    )
    assert stale.status_code == 409
    async with world.pg() as db:
        from sqlalchemy import func, select

        from app.models.talent_history import TalentMutationReceipt

        assert await db.scalar(select(func.count()).select_from(SkillTag)) == 1
        assert await db.scalar(select(func.count()).select_from(TalentMutationReceipt)) == 2


@pytest.mark.asyncio
async def test_stale_vector_cannot_override_structured_filters(world, monkeypatch):
    async def search(*args, **kwargs):
        return [{"talent_id": 2, "score": 0.99, "resume_digest": "过时的跨部门索引"}]

    monkeypatch.setattr(world.vectors, "search", search)
    response = await world.request(
        "POST", "/talents/semantic-search", json={"query": "Python", "dept_id": 1, "top_k": 5}
    )
    assert response.status_code == 200
    assert response.json()["data"]["items"] == []


@pytest.mark.asyncio
async def test_resume_source_locations_and_checksum(world, tmp_path):
    import hashlib
    from types import SimpleNamespace

    from app.services.talents.extraction import extract_resume

    raw = "姓名：合成人才\nPython项目经历".encode()
    from app.services.storage_service import get_storage_provider

    source = get_storage_provider().save_bytes("resumes", "resume.txt", raw)
    text, provenance = await extract_resume(str(source), SimpleNamespace(mock=True))
    assert "合成人才" in text
    assert provenance == {
        "sha256": hashlib.sha256(raw).hexdigest(),
        "locations": [{"format": "txt", "line": 1}],
    }


@pytest.mark.asyncio
async def test_scan_mock_cannot_create_fabricated_resume(world, tmp_path):
    from types import SimpleNamespace

    from app.core.exceptions import AppException, ErrorCode
    from app.services.storage_service import get_storage_provider
    from app.services.talents.extraction import extract_resume

    source = get_storage_provider().save_bytes("resumes", "scan.png", b"synthetic image")
    with pytest.raises(AppException) as caught:
        await extract_resume(str(source), SimpleNamespace(mock=True))
    assert caught.value.code == ErrorCode.DEPENDENCY_UNAVAILABLE
