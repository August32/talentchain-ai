"""Coordinator opt-in: actual MySQL/PG snapshot and concurrent calibration locks."""

import asyncio
import os
import time
from uuid import uuid4

import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine


@pytest.mark.skipif(os.getenv("TC_REVIEW_LIVE") != "1", reason="requires coordinator-started Core")
async def test_real_review_snapshot_and_concurrent_calibration():
    from app.core import standard as st
    from app.core.config import get_settings
    from app.core.contracts import Intent
    from app.core.exceptions import AppException, ErrorCode
    from app.core.security import CurrentUser
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import Department, Position, User
    from app.models.pgsql_models import TalentArchive
    from app.models.talent_history import (
        OrgReviewCycle,
        PerformanceRecord,
        ReviewSnapshot,
        TalentMutationReceipt,
    )
    from app.schemas.org_reviews import ReviewCalibrationRequest, ReviewCycleCreate
    from app.services.context import Context
    from app.services.reviews import cycles
    from app.services.tasks.ledger import digest

    settings = get_settings()
    await st.check(settings)
    engines = [create_async_engine(dsn) for dsn in (settings.mysql_dsn, settings.pg_dsn)]
    label, ids, receipts = "m6_review_" + uuid4().hex[:12], {}, set()
    try:
        async with AsyncSession(engines[0], expire_on_commit=False) as db:
            dept = Department(dept_code=label, dept_name=label)
            db.add(dept)
            await db.flush()
            ids["dept"] = dept.id
            actor = User(
                username=label,
                display_name="合成盘点HR",
                password_hash="disabled-synthetic",
                role_code="hr",
                dept_id=dept.id,
                data_scope="dept",
            )
            job = Position(
                dept_id=dept.id,
                job_name=label,
                target_headcount=2,
                jd_raw_text="合成岗位，仅用于本轮实库并发验证",
            )
            db.add_all([actor, job])
            await db.flush()
            ids.update(user=actor.id, job=job.id)
            db.add(AuthEpoch(user_id=actor.id, epoch=1))
            await db.commit()
        async with AsyncSession(engines[1], expire_on_commit=False) as db:
            talent = TalentArchive(
                full_name=label,
                dept_id=ids["dept"],
                dept_name=label,
                job_id=ids["job"],
                job_name=label,
                person_status="in_service",
                talent_level="L2",
            )
            db.add(talent)
            await db.flush()
            ids["talent"] = talent.id
            source = PerformanceRecord(
                talent_id=talent.id,
                period=label,
                version_no=1,
                performance=0,
                potential=80,
                evidence={"synthetic": label},
            )
            db.add(source)
            await db.flush()
            ids["source"] = source.id
            await db.commit()
        user = CurrentUser(
            user_id=ids["user"],
            username=label,
            display_name="合成盘点HR",
            role_code="hr",
            data_scope="dept",
            dept_id=ids["dept"],
            auth_epoch=1,
            jti=label,
            exp=int(time.time()) + 300,
        )
        body = ReviewCycleCreate(period=label, reason="合成实库验证")
        receipts.add(Intent("legacy", user.user_id, "POST", "/reviews/cycles", label).fingerprint({})[0])
        async with (
            AsyncSession(engines[0], expire_on_commit=False) as db,
            AsyncSession(engines[1], expire_on_commit=False) as pg,
        ):
            result = await cycles.create(Context(db, pg, user), body, label)
            ids["cycle"] = result["id"]
            assert len(result["talents"]) == 1
            assert result["talents"][0]["performance"] == 0
            assert result["departments"][0]["positions"][0]["vacant"] == 1
        async with AsyncSession(engines[0]) as db:
            (await db.get(Department, ids["dept"])).dept_name = label + "_renamed"
            (await db.get(Position, ids["job"])).job_name = label + "_renamed"
            await db.commit()
        proof = dict(
            source_type="performance", source_id=ids["source"], source_version=1, talent_id=ids["talent"]
        )
        path = f"/reviews/cycles/{ids['cycle']}/talents/{ids['talent']}/calibrations"
        for key in (label + "a", label + "b"):
            receipts.add(Intent("legacy", user.user_id, "POST", path, key).fingerprint({})[0])
        receipts.add(digest(["calibration-slot", ids["cycle"], ids["talent"], 2]))

        async def attempt(key, value):
            async with (
                AsyncSession(engines[0], expire_on_commit=False) as db,
                AsyncSession(engines[1], expire_on_commit=False) as pg,
            ):
                try:
                    return await cycles.calibrate(
                        Context(db, pg, user),
                        ids["cycle"],
                        ids["talent"],
                        ReviewCalibrationRequest(
                            performance=value, potential=85, reason="合成人工核验", evidence=proof
                        ),
                        '"1"',
                        key,
                    )
                except AppException as error:
                    return error.code

        results = await asyncio.wait_for(
            asyncio.gather(attempt(label + "a", 81), attempt(label + "b", 82)), 30
        )
        assert sum(isinstance(item, dict) for item in results) == 1
        assert ErrorCode.VERSION_CONFLICT in results
        async with (
            AsyncSession(engines[0], expire_on_commit=False) as db,
            AsyncSession(engines[1], expire_on_commit=False) as pg,
        ):
            current = await cycles.detail(Context(db, pg, user), ids["cycle"])
            assert current["departments"][0]["dept_name"] == label
            assert current["talents"][0]["job_name"] == label
            assert len(current["talents"][0]["calibrations"]) == 1
            assert (await pg.get(OrgReviewCycle, ids["cycle"])).snapshot["talents"][0]["performance"] == 0
            assert (await pg.get(TalentArchive, ids["talent"])).talent_level == "L2"
    finally:
        async with AsyncSession(engines[1]) as db:
            await db.execute(
                delete(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash.in_(receipts))
            )
            if "talent" in ids:
                for model in (ReviewSnapshot, PerformanceRecord):
                    await db.execute(delete(model).where(model.talent_id == ids["talent"]))
            if "cycle" in ids:
                await db.execute(delete(OrgReviewCycle).where(OrgReviewCycle.id == ids["cycle"]))
            if "talent" in ids:
                await db.execute(delete(TalentArchive).where(TalentArchive.id == ids["talent"]))
            await db.commit()
        async with AsyncSession(engines[0]) as db:
            if "job" in ids:
                await db.execute(delete(Position).where(Position.id == ids["job"]))
            if "user" in ids:
                await db.execute(delete(AuthEpoch).where(AuthEpoch.user_id == ids["user"]))
                await db.execute(delete(User).where(User.id == ids["user"]))
            if "dept" in ids:
                await db.execute(delete(Department).where(Department.id == ids["dept"]))
            await db.commit()
        for engine in engines:
            await engine.dispose()
