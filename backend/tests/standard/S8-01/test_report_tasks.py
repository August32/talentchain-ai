import json

import pytest
from sqlalchemy import func, select

from app.core.security import CurrentUser, create_access_token
from app.models.governance import AuthEpoch, Task
from app.models.talent_history import ExecutionReceipt
from app.services.analytics_tasks import execute, file_path
from app.services.context import Context


@pytest.mark.asyncio
async def test_real_api_report_task_replay_download_and_revocation(world):
    identity = dict(user_id=2, username="hr2", display_name="hr", role_code="hr",
                    data_scope="all", dept_id=1, auth_epoch=1)
    token = create_access_token(**identity)[0]
    headers = {"Authorization": "Bearer " + token, "Idempotency-Key": "report-first"}
    response = await world.client.post("/api/v1/ask-data/stream", headers=headers, json={
        "question": "当前部门人才结构", "scope": {"metric": "structure"},
    })
    assert response.status_code == 200, response.text
    events = {}
    for frame in response.text.split("\n\n"):
        if frame.startswith("event: "):
            name, payload = frame.split("\ndata: ", 1)
            events[name[7:]] = json.loads(payload)
    assert "done" in events, response.text
    body = dict(session_id=events["meta"]["session_id"], message_id=events["meta"]["message_id"],
                query_id=events["chart_data"]["analytics_result"]["query_id"], export_format="docx")
    submitted = await world.client.post("/api/v1/ask-data/exports", headers=headers, json=body)
    assert submitted.status_code == 200, submitted.text
    tid = submitted.json()["data"]["task_id"]
    replay = await world.client.post("/api/v1/ask-data/exports", headers=headers, json=body)
    assert replay.json()["data"]["task_id"] == tid
    conflict = await world.client.post("/api/v1/ask-data/exports", headers=headers,
                                       json={**body, "report_title": "不同内容"})
    assert conflict.status_code == 409
    async with world.mysql() as mysql, world.pg() as pg:
        ctx = Context(mysql, pg, CurrentUser(**identity, jti="test-worker", exp=9999999999))
        await execute(ctx, tid)
        await execute(ctx, tid)
        assert await pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
        path = file_path(await mysql.get(Task, tid))
        assert path.exists()
    url = f"/api/v1/ask-data/exports/{tid}/download"
    downloaded = await world.client.get(url, headers=headers)
    assert downloaded.status_code == 200, downloaded.text[:300]
    assert downloaded.content.startswith(b"PK")
    foreign = await world.request("GET", url.removeprefix("/api/v1"), role="executive")
    assert foreign.status_code == 403
    assert path.exists()
    async with world.mysql() as db:
        epoch = await db.get(AuthEpoch, 2)
        epoch.epoch = 2
        await db.commit()
    # A refreshed login still cannot retrieve an old-epoch report; file is removed.
    new_headers = {"Authorization": "Bearer " + create_access_token(**{**identity, "auth_epoch": 2})[0]}
    revoked = await world.client.get(url, headers=new_headers)
    assert revoked.status_code == 403, revoked.text
    assert not path.exists()
