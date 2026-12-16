
import pytest_asyncio
from sqlalchemy import func, select

from app.models.evaluation import EvalCase, EvalResult, EvalRun
from app.services import evaluation as service
from app.services.evaluation import store


@pytest_asyncio.fixture
async def evaluation(world, tmp_path, monkeypatch):
    monkeypatch.setattr(store, "PATH", tmp_path / "isolated-evaluation.db")
    return world


async def create(world, dataset="m2-baseline-v1", key="run", **extra):
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=1, username="admin1", display_name="admin", role_code="admin", auth_epoch=1
    )[0]
    return await world.client.post(
        "/api/v1/eval/runs",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key},
        json={"dataset_version": dataset, **extra},
    )


async def action(world, run_id, verb, key="action", **extra):
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=1, username="admin1", display_name="admin", role_code="admin", auth_epoch=1
    )[0]
    return await world.client.post(
        f"/api/v1/eval/runs/{run_id}/actions",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key},
        json={"action": verb, **extra},
    )


def counts(data, total, executed):
    assert data["total"] == total and data["executed"] == executed
    assert data["total"] == data["executed"] + data["untested"]
    assert data["passed"] + data["failed"] == data["executed"]
    assert data["cost"] == "0" and data["external_calls"] == 0


async def test_offline_actual_ten_idempotence_and_redacted_attachment(evaluation):
    world = evaluation
    datasets = await world.request("GET", "/eval/datasets", role="admin")
    assert datasets.status_code == 200, datasets.text
    assert [d["case_count"] for d in datasets.json()["data"]["items"]] == [10, 660]
    created = await create(world)
    assert created.status_code == 200, created.text
    data = created.json()["data"]
    counts(data, 10, 10)
    assert data["passed"] == 10 and data["status"] == "completed"
    assert data["model_version"] == "offline-no-model" and len(data["code_version"]) == 40
    assert (await create(world)).json()["data"]["id"] == data["id"]
    assert (await create(world, dataset="model-v4-20261214")).status_code == 409
    exported = await action(world, data["id"], "export")
    assert exported.status_code == 200 and "attachment" in exported.headers["content-disposition"]
    assert exported.headers["content-type"].startswith("application/json")
    report = exported.json()
    assert "code" not in report and report["results"] == data["results"]
    assert all(set(r) == {"case_id", "status", "score", "reason", "attempt_no"} for r in report["results"])
    for forbidden in ("input_data", "reference_answer", "evidence", "rubric", "expected_output"):
        assert forbidden not in exported.text
    assert (await action(world, data["id"], "cancel", key="late-cancel")).status_code == 409


async def test_frozen_660_are_never_executed_or_copied(evaluation, monkeypatch):
    world = evaluation

    def forbidden(*args):
        raise AssertionError("Frozen model set must never reach an execution adapter")

    monkeypatch.setattr(service, "execute", forbidden)
    response = await create(world, "model-v4-20261214")
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    counts(data, 660, 0)
    assert data["status"] == "not_run" and all(r["status"] == "not_run" for r in data["results"])
    replay = await action(world, data["id"], "replay", key="no-model-replay")
    assert replay.status_code == 200, replay.text
    counts(replay.json()["data"], 660, 0)
    cancelled = await action(world, data["id"], "cancel", key="cancel")
    assert cancelled.json()["data"]["status"] == "cancelled"
    async with store.database() as db:
        cases = (await db.scalars(select(EvalCase))).all()
        assert len(cases) == 670 and all(c.input_data == {} and c.reference_answer == "" for c in cases)
        assert await db.scalar(select(func.count()).select_from(EvalResult)) == 660
        await db.commit()


async def test_failed_attempt_replay_is_append_only_and_same_denominator_compare(evaluation, monkeypatch):
    world = evaluation
    actual = service.execute

    def fail_one(rows):
        values = actual(rows)
        values[rows[0]["case_id"]] = (0, "程序输出与冻结参考不一致")
        return values

    monkeypatch.setattr(service, "execute", fail_one)
    first = (await create(world, key="failure")).json()["data"]
    assert first["failed"] == 1
    monkeypatch.setattr(service, "execute", actual)
    second = (await create(world, key="clean")).json()["data"]
    comparison = await action(world, first["id"], "compare", key="comparison", other_run_id=second["id"])
    assert comparison.status_code == 200, comparison.text
    assert len(comparison.json()["data"]["differences"]) == 1
    replay = await action(world, first["id"], "replay", key="replay")
    assert replay.status_code == 200, replay.text
    result = replay.json()["data"]
    counts(result, 10, 10)
    assert result["failed"] == 0 and max(i["attempt_no"] for i in result["results"]) == 2
    assert (await action(world, first["id"], "replay", key="replay")).status_code == 200
    assert (await action(world, first["id"], "export", key="replay")).status_code == 409
    frozen = (await create(world, "model-v4-20261214", key="frozen")).json()["data"]
    assert (
        await action(world, first["id"], "compare", key="wrong-denominator", other_run_id=frozen["id"])
    ).status_code == 409
    async with store.database() as db:
        attempts = (await db.scalars(select(EvalResult).where(EvalResult.run_id == first["id"]))).all()
        assert len(attempts) == 11 and sum(r.score == 0 for r in attempts) == 1
        assert await db.scalar(select(func.count()).select_from(EvalRun)) == 3
        await db.commit()


async def test_authorization_prompt_preferences_and_no_model_versions(evaluation):
    world = evaluation
    for role in ("hr", "employee"):
        assert (await world.request("GET", "/eval/datasets", role=role)).status_code == 403
        assert (await world.request("GET", "/admin/prompts", role=role)).status_code == 403
    prompts = await world.request("GET", "/admin/prompts", role="admin")
    assert prompts.status_code == 200, prompts.text
    original = prompts.json()["data"]["items"][0]
    assert original["status"] == "repository_readonly"
    created = await world.request(
        "POST",
        "/admin/prompts",
        role="admin",
        json={"code": original["code"], "preference": "面试版仅核对来源，不激活生产模板"},
    )
    assert created.status_code == 200, created.text
    pref = created.json()["data"]
    assert pref["status"] == "evaluation_only" and pref["template_hash"] == original["template_hash"]
    run = await create(world, key="prompt-run", prompt_version="id:" + str(pref["id"]))
    assert run.status_code == 200, run.text
    assert run.json()["data"]["prompt_version"].startswith("prompt:" + str(pref["id"]) + ":")
    assert (await create(world, key="live-model", model_version="paid-provider")).status_code == 400
    assert (await create(world, key="budget", budget_limit="1")).status_code == 400
