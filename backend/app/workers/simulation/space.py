"""Server-provisioned targets only. No DSN, filesystem or dataset selector from the API."""

import os
import re
from dataclasses import dataclass, field
from datetime import UTC, timedelta

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core import standard as st
from app.models import Department, GrowthEvent, HITLApproval, TalentArchive, TrainingCourse, User
from app.models.governance import (
    ApprovalStep,
    ApprovalTemplate,
    SimulationEvent,
    SimulationRun,
    Task,
)
from app.services.seed_service import Scale, enterprise
from app.services.storage_service import LocalStorageAdapter
from app.services.tasks import ledger
from app.workers.simulation import KIND, label
from app.workers.simulation.populate import history, organization


@dataclass(frozen=True)
class Space:
    mysql: async_sessionmaker
    pgsql: async_sessionmaker
    storage: LocalStorageAdapter
    marker: str = field(repr=False)
    password_hashes: dict[str, str] = field(default_factory=dict, repr=False)

    async def check(self, name, db, pg):
        st.require(
            os.getenv("TC_STANDARD") == "m0" and re.fullmatch(r"demo-[1-9][0-9]*", name),
            "simulation environment",
        )
        st.require(re.fullmatch(name + r":[a-f0-9]{40}", self.marker), "simulation marker")
        root = self.storage.root_dir
        marker = root / ".space"
        st.require(
            root.resolve() == root and marker.resolve() == marker and marker.read_text() == self.marker,
            "simulation storage",
        )
        scripts = ScriptDirectory.from_config(Config(str(st.ROOT / "backend/alembic.ini")))
        for session, branch in ((db, "mysql"), (pg, "pgsql")):
            marks = (await session.scalars(select(st.marks.c.key_id))).all()
            st.require(marks == [self.marker], "wrong demonstration space")
            connection = await session.connection()
            current = await connection.run_sync(
                lambda c, b=branch: MigrationContext.configure(
                    c, opts={"version_table": f"alembic_version_{b}"}
                ).get_current_revision()
            )
            st.require(current == scripts.get_revision(f"{branch}@head").revision, "migration required")


async def bootstrap(db, pg, space, run, command):
    plan = enterprise(run.seed, run.base_date, Scale.model_validate(run.scale))
    checksum = plan.fingerprint()
    local = await db.scalar(select(SimulationRun).with_for_update())
    if not local:
        for session, model in ((db, Department), (db, User), (pg, TalentArchive)):
            st.require(await session.scalar(select(model.id).limit(1)) is None, "occupied space")
        owner, samples = await organization(db, plan, space)
        local = SimulationRun(
            seed=run.seed,
            scale=run.scale,
            base_date=run.base_date,
            generator_version=run.generator_version,
            dictionary_version=run.dictionary_version,
            virtual_at=run.virtual_at,
            status="queued",
            cursor_no=0,
        )
        db.add(local)
        await db.flush()
        db.add(
            SimulationEvent(
                run_id=local.id,
                event_no=0,
                action="initialize",
                scheduled_at=local.virtual_at,
                business_key=label(run),
                result={"digest": checksum, "examples": samples, "command": command.task_key},
            )
        )
        db.add(
            ApprovalTemplate(
                code="simulation_review",
                version_no=1,
                nodes={"steps": [{"role": "hr", "self_review": False}]},
            )
        )
        # Keep generated MySQL IDs stable if the process dies after the analytics commit.
        db.add(
            Task(
                task_type=KIND,
                task_key=command.task_key,
                actor_id=owner,
                auth_epoch=1,
                status="running",
                progress=0,
                attempts=1,
                lease_no=1,
                stage="initialize",
                plan={"items": [{"digest": checksum, "space": label(run)}], "refs": []},
            )
        )
        await db.commit()
    start = await db.scalar(select(SimulationEvent).where(SimulationEvent.event_no == 0))
    st.require(
        start.business_key == label(run)
        and start.result["command"] == command.task_key
        and start.result["digest"] == checksum,
        "conflicting simulation",
    )
    task = await db.scalar(select(Task).where(Task.task_key == command.task_key).with_for_update())

    async def write(target, _task, _item, _key):
        return await history(db, target, plan)

    receipt = await ledger.effect(pg, task, 0, write)
    st.require(receipt == checksum, "simulation receipt")
    if task.status != "succeeded":
        ledger.advance(task, receipt)
        local.status = "running"
        await db.commit()
    return checksum


async def draft(db, talent, event):
    hr = await db.scalar(
        select(User).where(User.username == "hr", User.role_code == "hr", User.deleted_at.is_(None))
    )
    initiator = await db.scalar(select(User.id).where(User.username == "admin", User.role_code == "admin"))
    template = await db.scalar(
        select(ApprovalTemplate.id).where(
            ApprovalTemplate.code == "simulation_review", ApprovalTemplate.version_no == 1
        )
    )
    st.require(hr and initiator and template and hr.id != initiator, "simulation review")
    before = {"level": talent.talent_level, "version": talent.row_version}
    payload = {"talent_id": talent.id}
    if event.action == "level_change":
        title = "岗位能力晋级建议"
        payload["new_level"] = f"L{int(talent.talent_level[1:]) + 1}"
    else:
        title = "项目复盘培训建议"
        course = (
            await db.scalars(
                select(TrainingCourse.id).where(
                    TrainingCourse.course_title == "项目复盘实务", TrainingCourse.deleted_at.is_(None)
                )
            )
        ).one()
        payload.update(dispatch_kind="training_plan", recommended_course_ids=[course], due_days=21)
    approval = HITLApproval(
        approval_type=event.action,
        thread_id=event.business_key,
        title=title,
        target_talent_id=talent.id,
        ai_reason="依据岗位测评与项目经历，提请人力资源部门复核。",
        template_id=template,
        initiator_id=initiator,
        draft_payload=payload,
        before_snapshot=before,
        after_snapshot=payload,
        status="pending",
        evidence_refs={"event": event.business_key},
        created_at=event.scheduled_at,
    )
    db.add(approval)
    await db.flush()
    event.approval_id = approval.id
    db.add(
        ApprovalStep(
            approval_id=approval.id, draft_version=1, step_no=1, approver_id=hr.id, status="pending"
        )
    )


def event_action(no):
    return ("level_change", "project_review", "task_dispatch")[(no - 1) % 3]


async def step(db, pg, run, checksum):
    local = (await db.scalars(select(SimulationRun).with_for_update())).one()
    start = await db.scalar(select(SimulationEvent).where(SimulationEvent.event_no == 0))
    st.require(
        start.business_key == label(run)
        and start.result["digest"] == checksum
        and local.status == "running",
        "wrong active simulation",
    )
    no = run.cursor_no + 1
    # Stable per-event selection, independent of queue timing or database sequences.
    employee = int(ledger.digest([run.seed, no])[:12], 16) % run.scale["employees"] + 1
    code = f"E{employee:05}"
    key = f"{code}:{no}"
    action = event_action(no)
    when = run.virtual_at.replace(tzinfo=UTC) + timedelta(days=1)
    previous = await db.scalar(select(SimulationEvent).where(SimulationEvent.event_no == no))
    if previous:
        st.require(
            previous.business_key == key
            and previous.action == action
            and local.cursor_no == no
            and previous.scheduled_at.replace(tzinfo=UTC) == when,
            "conflicting event",
        )
        return previous
    st.require(local.cursor_no == run.cursor_no, "event order")
    user = await db.scalar(select(User.id).where(User.username == code, User.deleted_at.is_(None)))
    st.require(user is not None, "missing simulation user")
    talent = (
        await pg.scalars(
            select(TalentArchive)
            .where(
                TalentArchive.user_id == user,
                TalentArchive.person_status == "in_service",
                TalentArchive.deleted_at.is_(None),
            )
            .with_for_update()
        )
    ).one()
    event = SimulationEvent(
        run_id=local.id, event_no=no, scheduled_at=when, business_key=key, action=action
    )
    if action == "project_review":
        # Persist a local task ID before PG can reference it. The execution key survives
        # a new control request after a lost analytics acknowledgement.
        task_key = ledger.digest([label(run), key, action])
        item = {"event": key, "at": when.isoformat(), "talent_id": talent.id}
        task = await db.scalar(select(Task).where(Task.task_key == task_key).with_for_update())
        if not task:
            actor = await db.scalar(select(User.id).where(User.username == "admin"))
            task = Task(
                task_key=task_key,
                task_type=KIND,
                actor_id=actor,
                auth_epoch=1,
                status="running",
                progress=0,
                attempts=1,
                lease_no=1,
                stage=action,
                plan={"items": [item], "refs": []},
            )
            db.add(task)
            await db.commit()
        st.require(task.plan["items"] == [item], "conflicting review")

        async def record(target, _task, _item, _key):
            target.add(
                GrowthEvent(
                    talent_id=talent.id,
                    event_type=action,
                    event_title="项目经验复盘",
                    snapshot_json={"event": key},
                    occurred_at=when,
                )
            )
            return key

        result = await ledger.effect(pg, task, 0, record)
        st.require(result == key, "review receipt")
        ledger.advance(task, result)
        event.result = {"status": "completed"}
        db.add(event)
    else:
        await draft(db, talent, event)
        event.result = {"status": "waiting_approval"}
        db.add(event)
    local.cursor_no = no
    local.virtual_at = when
    await db.commit()
    return event
