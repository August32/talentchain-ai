import pytest
from sqlalchemy import select

from app.models.mysql_models import Position
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import SuccessionCandidate
from app.services.matching.engine import total


def test_missing_factor_and_failed_hard_gate_never_rank():
    candidate = {
        "hard_filter_status": "passed",
        "factors": [
            {"key": "skill_fit", "score": 0},
            {"key": "experience_fit", "score": 80},
            {"key": "assessment_fit", "score": None},
            {"key": "vector_score", "score": None},
        ],
    }
    weights = {"skill_fit": 1, "experience_fit": 0, "assessment_fit": 0, "vector_score": 0}
    assert total(candidate, weights) == 0
    assert total(candidate, {**weights, "skill_fit": 0.5, "assessment_fit": 0.5}) is None
    candidate["hard_filter_status"] = "failed"
    assert total(candidate, weights) is None


@pytest.mark.asyncio
async def test_new_api_pending_and_simulation_reuses_factors(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.required_skills_json = []
        await db.commit()
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert result.status_code == 200, result.text
    candidates = [p["candidate"] for p in result.json()["data"]["items"]]
    assert candidates and all(c["official_score"] is None for c in candidates)
    assert any("语义经历相关度缺少当前有效证据" in c["uncertainty"] for c in candidates)
    assert all("vector_score" not in " ".join(c["uncertainty"]) for c in candidates)

    request = {
        "job_id": 1,
        "weights": {"skill_fit": 1, "experience_fit": 0, "assessment_fit": 0, "vector_score": 0},
    }
    compared = await world.request("POST", "/matching/weight-simulations", json=request)
    assert compared.status_code == 200, compared.text
    data = compared.json()["data"]
    assert next(c for c in data["candidates"] if c["talent_id"] == 1)["simulated_score"] == 100
    assert next(c for c in data["candidates"] if c["talent_id"] == 3)["simulated_score"] is None
    async with world.mysql() as db:
        assert (await db.get(Position, 1)).current_weight_id is None


@pytest.mark.asyncio
async def test_succession_draft_null_months_replay_and_stale_hash(world):
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="hr",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    plan = await world.request("POST", "/positions/1/succession", json={"top_k": 3})
    assert plan.status_code == 200, plan.text
    data = plan.json()["data"]
    assert data["in_service"] == 1 and data["candidate_pool"] == 2 and data["vacant"] == 2
    assert all(c["candidate"]["person_status"] == "in_service" for c in data["candidates"])
    assert all(c["expected_months"] is None for c in data["candidates"])
    headers = {"Authorization": "Bearer " + token, "If-Match": '"1"', "Idempotency-Key": "draft1"}
    body = {"talent_id": 1, "reason": "人工查看培养差距", "snapshot_hash": data["snapshot_hash"]}
    response = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert response.status_code == 200, response.text
    saved = response.json()["data"]
    assert saved["status"] == "draft" and saved["dispatched"] is False
    replay = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert replay.json()["data"] == saved
    async with world.pg() as db:
        assert len((await db.scalars(select(SuccessionCandidate))).all()) == 1
        row = await db.get(TalentArchive, 1)
        row.work_years = 9
        await db.commit()
    assert (await world.request("GET", f"/positions/1/succession-drafts/{saved['id']}")).status_code == 409


@pytest.mark.asyncio
async def test_hard_filter_before_vector_and_qualification_expiry(world, monkeypatch):
    from datetime import date

    from app.models.talent_history import Certificate

    filters = []

    async def search(*args, **kwargs):
        filters.append(kwargs["filter"])
        return []

    monkeypatch.setattr(world.vectors, "search", search)
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.required_qualifications_json = ["Synthetic License"]
        await db.commit()
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert result.status_code == 200
    assert filters == []
    assert all(p["candidate"]["hard_filter_status"] != "passed" for p in result.json()["data"]["items"])
    async with world.pg() as db:
        db.add(
            Certificate(
                talent_id=1,
                name="Synthetic License",
                valid_from=date(2020, 1, 1),
                expires_on=date(2021, 1, 1),
            )
        )
        await db.commit()
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    first = next(p["candidate"] for p in result.json()["data"]["items"] if p["candidate"]["talent_id"] == 1)
    assert first["hard_filter_status"] == "failed" and first["official_score"] is None
    assert filters == []


@pytest.mark.asyncio
async def test_source_change_inside_embedding_returns_conflict(world, monkeypatch):
    from app.ai.llm_gateway import LLMGateway

    original = LLMGateway.embed

    async def changed(self, texts, **kwargs):
        async with world.pg() as db:
            row = await db.get(TalentArchive, 1)
            row.work_years = 8
            await db.commit()
        return await original(self, texts, **kwargs)

    monkeypatch.setattr(LLMGateway, "embed", changed)
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert result.status_code == 409, result.text


@pytest.mark.asyncio
async def test_all_supported_factors_persist_and_compare_is_readonly(world, monkeypatch):
    from app.models.pgsql_models import AssessmentTask, JobMatchResult
    from app.models.talent_history import SkillTag, TalentSkill
    from app.services.talent_service import digest
    from app.services.versions import capture

    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        await capture(db, "archive", talent, 2)
        tag = SkillTag(category="tech", canonical_name="Python")
        db.add(tag)
        await db.flush()
        db.add(
            TalentSkill(
                talent_id=1,
                tag_id=tag.id,
                proficiency=None,
                original_label="Python",
                review_status="approved",
                submitted_by=2,
                source_type="archive",
                source_id=1,
                source_version=1,
                source_locator={
                    "talent_id": 1,
                    "source_type": "archive",
                    "source_id": 1,
                    "source_version": 1,
                    "label": "履历",
                    "excerpt": "Python",
                    "page": None,
                },
            )
        )
        db.add(
            AssessmentTask(
                talent_id=1,
                job_id=1,
                paper_title="Synthetic",
                status="completed",
                dimension_scores={"专业技术": 0, "业务理解": 80},
            )
        )
        checksum = digest(talent)
        await db.commit()

    async def search(*args, **kwargs):
        assert "3" not in kwargs["filter"]
        return [{"talent_id": 1, "score": 0.9, "resume_digest": checksum}]

    monkeypatch.setattr(world.vectors, "search", search)
    response = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert response.status_code == 200, response.text
    candidate = next(
        p["candidate"] for p in response.json()["data"]["items"] if p["candidate"]["talent_id"] == 1
    )
    assert candidate["official_score"] == 40 + 20 + 8 + 18
    assert candidate["official_rank"] == 1
    from app.services.matching.engine import FACTOR_NAMES

    prose = " ".join(candidate["advantages"] + candidate["shortcomings"] + candidate["uncertainty"])
    assert "核心技能契合=100分" in prose
    assert all(key not in prose for key in FACTOR_NAMES)
    assert {f["key"] for f in candidate["factors"]} == set(FACTOR_NAMES)
    assert all(f["evidence"] for f in candidate["factors"])

    async with world.pg() as db:
        rows = (await db.scalars(select(JobMatchResult))).all()
        assert len(rows) == 1 and rows[0].evidence and rows[0].hard_conditions
    comparison = await world.request(
        "POST",
        "/matching/weight-simulations",
        json={
            "job_id": 1,
            "weights": {"skill_fit": 0, "experience_fit": 0, "assessment_fit": 1, "vector_score": 0},
        },
    )
    assert comparison.status_code == 200, comparison.text
    candidate = next(c for c in comparison.json()["data"]["candidates"] if c["talent_id"] == 1)
    assert candidate["simulated_score"] == 40
    async with world.pg() as db:
        assert len((await db.scalars(select(JobMatchResult))).all()) == 1


@pytest.mark.asyncio
async def test_access_sensitive_deny_hides_identity_and_raw_fields(world, monkeypatch):
    from app.models.governance import Role, RoleRule, UserRoleBinding

    async with world.mysql() as db:
        role = Role(code="s605_restricted", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        for resource in ("talent_archive", "position_matching"):
            db.add(
                RoleRule(
                    role_id=role.id, resource=resource, action="read", effect="allow", scope_type="all"
                )
            )
        db.add(
            RoleRule(
                role_id=role.id,
                resource="talent_archive",
                action="read_sensitive_detail",
                effect="deny",
                scope_type="all",
            )
        )
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "s605"
    response = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert response.status_code == 200, response.text
    for pair in response.json()["data"]["items"]:
        candidate = pair["candidate"]
        assert candidate["talent_name"] in {"人才1", "人才2", "人才3"}
        assert candidate["official_score"] is None
        assert all(f["score"] is None for f in candidate["factors"] if f["key"] == "assessment_fit")


@pytest.mark.asyncio
async def test_reverse_two_jobs_and_legacy_has_no_fabricated_score(world):
    async with world.mysql() as db:
        db.add(Position(id=2, dept_id=1, job_name="第二岗位", jd_raw_text="Synthetic JD"))
        await db.commit()
    result = await world.request("POST", "/matching/m6/talent-to-jobs", json={"talent_id": 1})
    assert result.status_code == 200, result.text
    assert len(result.json()["data"]["items"]) == 2
    legacy = await world.request("POST", "/matching/job-to-talents", json={"job_id": 1})
    assert legacy.status_code == 200 and legacy.json()["data"]["items"] == []


@pytest.mark.asyncio
async def test_reverse_uses_job_vector_corpus_and_source_binding(world, monkeypatch):
    calls = []
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        import hashlib

        raw = hashlib.sha256(job.jd_raw_text.encode()).hexdigest()

    async def search(collection, vector, **kwargs):
        calls.append(collection)
        if collection == "col_job_models":
            return [{"job_id": 1, "score": 1.0, "jd_digest": raw}]
        raise AssertionError("反向不能召回人才库")

    monkeypatch.setattr(world.vectors, "search", search)
    result = await world.request("POST", "/matching/m6/talent-to-jobs", json={"talent_id": 1})
    assert result.status_code == 200, result.text
    factor = next(
        f for f in result.json()["data"]["items"][0]["candidate"]["factors"] if f["key"] == "vector_score"
    )
    assert calls == ["col_job_models"] and factor["score"] == 100
    assert factor["evidence"][0]["source_type"] == "job_vector"


@pytest.mark.asyncio
async def test_model_cannot_change_fixed_matching_numbers(world, monkeypatch):
    from app.ai.llm_gateway import LLMGateway
    from app.services.matching.explanations import MatchFocus

    async def invalid(self, scene, data, schema, **kwargs):
        if scene == "matching_m6_explain":
            return MatchFocus(items=[{"talent_id": 99999, "factor": "skill_fit"}])
        return schema.model_validate(kwargs["mock_data"])

    monkeypatch.setattr(LLMGateway, "structured", invalid)
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert result.status_code == 503, result.text


@pytest.mark.asyncio
async def test_reverse_rejects_old_full_jd_digest_after_suffix_change(world, monkeypatch):
    import hashlib

    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.jd_raw_text = "X" * 1400 + "old qualification"
        old_hash = hashlib.sha256(job.jd_raw_text.encode()).hexdigest()
        job.jd_raw_text = "X" * 1400 + "new qualification"
        await db.commit()

    async def search(*args, **kwargs):
        return [{"job_id": 1, "score": 1, "jd_digest": old_hash}]

    monkeypatch.setattr(world.vectors, "search", search)
    result = await world.request("POST", "/matching/m6/talent-to-jobs", json={"talent_id": 1})
    assert result.status_code == 200, result.text
    vector = next(
        f for f in result.json()["data"]["items"][0]["candidate"]["factors"] if f["key"] == "vector_score"
    )
    assert vector["score"] is None and not vector["evidence"]


@pytest.mark.asyncio
async def test_draft_read_and_replay_after_mask_change_with_new_jwt(world):
    from app.core.security import create_access_token
    from app.models.governance import AuthEpoch, MaskRule, Role, RoleRule, UserRoleBinding
    from app.models.pgsql_models import AssessmentTask

    async with world.mysql() as db:
        role = Role(code="draft_mask_hr", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        rid = role.id
        db.add(UserRoleBinding(user_id=2, role_id=rid, scope_type="all"))
        for resource, actions in (
            ("talent_archive", ("read", "read_sensitive_detail", "edit")),
            ("position_matching", ("read", "edit")),
            ("assessment", ("read",)),
        ):
            for action in actions:
                db.add(
                    RoleRule(
                        role_id=rid, resource=resource, action=action, effect="allow", scope_type="all"
                    )
                )
        for scenario in ("page", "model"):
            db.add(
                MaskRule(
                    role_id=rid,
                    entity="assessment",
                    field_name="dimension_scores",
                    scenario=scenario,
                    method="reveal",
                )
            )
        await db.commit()
    async with world.pg() as db:
        db.add(
            AssessmentTask(
                talent_id=1,
                job_id=1,
                paper_title="Synthetic assessment",
                status="completed",
                dimension_scores={"专业技术": 90, "业务理解": 80},
            )
        )
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "draft-mask"

    def headers(epoch):
        token = create_access_token(
            user_id=2,
            username="hr2",
            display_name="hr",
            role_code="hr",
            dept_id=1,
            data_scope="all",
            auth_epoch=epoch,
        )[0]
        return {"Authorization": "Bearer " + token, "If-Match": '"1"', "Idempotency-Key": "mask-draft"}

    plan = await world.client.post("/api/v1/positions/1/succession", headers=headers(1), json={"top_k": 3})
    assert plan.status_code == 200, plan.text
    body = {
        "talent_id": 1,
        "reason": "记录当前可见测评差距",
        "snapshot_hash": plan.json()["data"]["snapshot_hash"],
    }
    response = await world.client.post(
        "/api/v1/positions/1/succession-drafts", headers=headers(1), json=body
    )
    assert response.status_code == 200, response.text
    draft_id = response.json()["data"]["id"]
    assert any(f["score"] == 85 for f in response.json()["data"]["candidate"]["candidate"]["factors"])
    async with world.mysql() as db:
        for row in (await db.scalars(select(MaskRule).where(MaskRule.role_id == rid))).all():
            row.method = "hide"
        (await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))).epoch = 2
        await db.commit()
    read = await world.client.get(f"/api/v1/positions/1/succession-drafts/{draft_id}", headers=headers(2))
    assert read.status_code in (403, 409), read.text
    replay = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers(2), json=body)
    assert replay.status_code in (403, 409), replay.text
    assert '"score":85' not in read.text and '"score":85' not in replay.text


@pytest.mark.asyncio
async def test_custom_employee_matching_grants_selected_department_and_deny(world):
    from app.models.governance import Role, RoleRule, RuleTarget, UserRoleBinding

    async with world.mysql() as db:
        role = Role(code="s605_custom_employee", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=3, role_id=role.id, scope_type="all"))
        for resource in ("position_matching", "talent_archive"):
            rule = RoleRule(
                role_id=role.id,
                resource=resource,
                action="read",
                effect="allow",
                scope_type="selected_depts",
            )
            db.add(rule)
            await db.flush()
            db.add(RuleTarget(rule_id=rule.id, object_type="department", object_id=1))
        deny = RoleRule(
            role_id=role.id,
            resource="position_matching",
            action="read",
            effect="deny",
            scope_type="selected_depts",
        )
        db.add(deny)
        await db.flush()
        db.add(RuleTarget(rule_id=deny.id, object_type="department", object_id=2))
        db.add(Position(id=2, dept_id=2, job_name="隐藏岗位", jd_raw_text="synthetic other job"))
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "custom-matching"
    forward = await world.request(
        "POST", "/matching/m6/job-to-talents", role="employee", json={"job_id": 1}
    )
    assert forward.status_code == 200, forward.text
    assert {p["candidate"]["talent_id"] for p in forward.json()["data"]["items"]} == {1, 3}
    reverse = await world.request(
        "POST", "/matching/m6/talent-to-jobs", role="employee", json={"talent_id": 1}
    )
    assert reverse.status_code == 200, reverse.text
    assert {p["job_id"] for p in reverse.json()["data"]["items"]} == {1}
    assert (
        await world.request("POST", "/matching/job-to-talents", role="employee", json={"job_id": 1})
    ).status_code == 200
    assert (
        await world.request("POST", "/matching/job-to-talents", role="employee", json={"job_id": 2})
    ).status_code == 403
    assert (
        await world.request("POST", "/matching/m6/job-to-talents", role="dept_hr", json={"job_id": 1})
    ).status_code == 403
