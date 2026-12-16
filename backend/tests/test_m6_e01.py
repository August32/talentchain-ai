from sqlalchemy import func, select

from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import GrowthEvent, TalentArchive
from app.models.talent_history import ExecutionReceipt
from app.workers.talents import run_once


async def test_e01_import_duplicate_independent_hr_merge_and_reimport(world):
    async def upload(years):
        raw = f"姓名：端到端合成人才\n手机：13999991234\n本科 Python {years}年".encode()
        response = await world.request(
            "POST",
            "/talents/upload",
            data={"dept_id": "1"},
            files=[("files", ("e01.txt", raw, "text/plain"))],
        )
        assert response.status_code == 200, response.text
        result = (
            await world.request(
                "GET",
                "/talents/tasks/" + response.json()["data"]["task_id"],
            )
        ).json()["data"]
        assert result["status"] == "completed" and result["failed"] == 0
        return result["items"][0]

    initial = await upload(5)
    assert initial["result_status"] == "completed"
    await run_once(world.mysql, world.pg)
    await run_once(world.mysql, world.pg)
    duplicate = await upload(6)
    assert duplicate["result_status"] == "awaiting_approval"
    approval_id = duplicate["approval_id"]
    assert duplicate["talent_id"] == initial["talent_id"]
    self_review = await world.request("POST", f"/approvals/{approval_id}/approve", json={})
    assert self_review.status_code == 403
    reviewed = await world.request("POST", f"/approvals/{approval_id}/approve", role="dept_hr", json={})
    assert reviewed.status_code == 200, reviewed.text
    repeated = await world.request("POST", f"/approvals/{approval_id}/approve", role="dept_hr", json={})
    assert repeated.status_code == 409
    final = await upload(7)
    assert final["talent_id"] == initial["talent_id"] and final["result_status"] == "awaiting_approval"
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TalentArchive)) == 4
        assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 3
        assert (
            await db.scalar(
                select(func.count())
                .select_from(GrowthEvent)
                .where(
                    GrowthEvent.snapshot_json["approval_id"].as_integer() == approval_id,
                )
            )
            == 1
        )
        assert float((await db.get(TalentArchive, initial["talent_id"])).work_years) == 6
    async with world.mysql() as db:
        assert (await db.get(HITLApproval, approval_id)).status == "approved"
    assert len(await world.vectors.query("col_talent_resumes", f"talent_id == {initial['talent_id']}")) == 1
