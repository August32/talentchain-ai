"""Materialize one previously empty, marked demonstration space."""

import asyncio
import hashlib
from datetime import UTC, date, datetime, time, timedelta

from sqlalchemy import select

from app.ai.vanna_engine.engine import seed_samples
from app.ai.vanna_engine.guard import guard_sql
from app.core.standard import require
from app.models import (
    AssessmentTask,
    Department,
    KBDocument,
    Position,
    TalentArchive,
    TrainingCourse,
    TrainingPlan,
    User,
    UserRole,
)
from app.models.governance import (
    AuthEpoch,
    FileObject,
    PolicyChunk,
    PolicyVersion,
    Role,
    UserRoleBinding,
)
from app.models.talent_history import (
    ArchiveVersion,
    CareerEvent,
    Certificate,
    PerformanceRecord,
    Project,
    ProjectMember,
)
from app.services.seed_service import COMPANY, SIX_DIMS, Enterprise
from app.services.tasks.ledger import digest


def at(plan: Enterprise, days=0):
    return datetime.combine(date.fromisoformat(plan.base), time(), UTC) + timedelta(days=days)


def snapshot(owner, start, data, version=1):
    return dict(
        operator_id=owner,
        version_no=version,
        source="synthetic",
        reason="历史资料导入",
        changes={},
        snapshot=data,
        content_hash=digest(data),
        valid_from=start,
    )


def save_file(storage, name, content):
    key = storage.save_bytes("policies", name, content)
    require(storage.read_bytes(key) == content, "policy readback")
    return FileObject(
        backend="local",
        object_key=key,
        size_bytes=len(content),
        checksum=hashlib.sha256(content).hexdigest(),
        status="ready",
    )


async def policies(db, plan, owner, storage):
    for i, (title, visibility, days) in enumerate(plan.policies):
        prior = None
        doc = KBDocument(
            doc_title=title,
            file_ext="txt",
            visibility_level=visibility,
            uploaded_by=owner,
            chunk_count=1,
            index_status="pending",
        )
        for n, old in enumerate(([True, False] if i % 5 == 0 else [False]), start=1):
            start = at(plan, -700 if old else -180)
            end = at(plan, -180) if old else None
            clause = (
                f"第一条 申请人应在{days + 5 if old else days}个工作日内"
                f"向所属部门提交{title[:-4]}申请和佐证材料，由部门负责人复核。"
            )
            body = f"{COMPANY}\n{title}（第{n}版）\n{start.date()}起施行\n{clause}"
            file = await asyncio.to_thread(save_file, storage, f"P{i + 1:03}-v{n}.txt", body.encode())
            doc.file_path = file.object_key
            db.add_all([file, doc])
            await db.flush()
            row = PolicyVersion(
                document_id=doc.id,
                previous_id=prior,
                replaces_id=prior,
                file_id=file.id,
                visibility=visibility,
                scope={"visibility": visibility},
                status="repealed" if old else "active",
                repealed_at=end,
                valid_to=end,
                **snapshot(owner, start, {"title": title, "body": body, "visibility": visibility}, n),
            )
            db.add(row)
            await db.flush()
            db.add(
                PolicyChunk(
                    policy_version_id=row.id,
                    depth=0,
                    ordinal=1,
                    title_path=title,
                    clause="第一条",
                    locator={"line": 4},
                    body=clause,
                    content_hash=hashlib.sha256(clause.encode()).hexdigest(),
                    rule_version=1,
                )
            )
            prior = row.id
        doc.current_version_id = prior


async def organization(db, plan, space):
    departments = [
        Department(dept_code=f"D{i + 1:03}", dept_name=name, sort_order=i)
        for i, name in enumerate(plan.departments)
    ]
    db.add_all(departments)
    await db.flush()
    positions = [
        Position(
            dept_id=departments[d].id,
            job_name=name,
            jd_raw_text=f"负责{name}相关交付、复盘和协作。",
            target_headcount=max(1, sum(p.job == j for p in plan.people)),
            min_work_years=2,
            required_skills_json=[plan.departments[d], "项目协同"],
            standard_radar_json=dict.fromkeys(SIX_DIMS, 80),
        )
        for j, (d, name) in enumerate(plan.jobs)
    ]
    db.add_all(positions)
    roles = {
        r.code: r.id
        for r in await db.scalars(
            select(Role).where(Role.is_preset.is_(True), Role.deleted_at.is_(None), Role.status == "active")
        )
    }
    require(set(UserRole) <= roles.keys(), "preset roles missing")
    users = []
    for p in plan.people:
        if p.job is not None:
            users.append((p.key, p.name, "employee", positions[p.job].dept_id))
    users.extend(
        [
            (role, name, role, None)
            for role, name in (("admin", "环境管理员"), ("hr", "人事专员"), ("executive", "经营负责人"))
        ]
    )
    accounts = {}
    for key, name, role, dept_id in users:
        password = space.password_hashes.get(key)
        accounts[key] = User(
            username=key,
            display_name=name,
            dept_id=dept_id,
            role_code=role,
            data_scope="self" if role == "employee" else "all",
            is_active=int(bool(password)),
            password_hash=password or "!",
        )
    db.add_all(accounts.values())
    await db.flush()
    for user in accounts.values():
        db.add(UserRoleBinding(user_id=user.id, role_id=roles[user.role_code], scope_type=user.data_scope))
        db.add(AuthEpoch(user_id=user.id, epoch=1))
    owner = accounts["admin"].id
    await policies(db, plan, owner, space.storage)
    resource = await asyncio.to_thread(
        save_file, space.storage, "review.txt", "项目复盘课程：核对目标，记录差异，确定改进责任。".encode()
    )
    db.add(resource)
    db.add(
        TrainingCourse(
            course_title="项目复盘实务",
            target_dimension="项目协同",
            resource_url=resource.object_key,
            course_summary="从目标差异到改进措施",
        )
    )
    # Use the same approved examples as the query service. Never embed into a shared collection.
    samples = seed_samples()
    require(len(samples) == 20 and all(guard_sql(s["sql"]) for s in samples), "query examples")
    return owner, digest(samples)


async def history(db, pg, plan):
    require(await pg.scalar(select(TalentArchive.id).limit(1)) is None, "occupied analytics")
    users = dict((await db.execute(select(User.username, User.id))).all())
    jobs = {j.job_name: j for j in await db.scalars(select(Position))}
    course = (await db.scalars(select(TrainingCourse))).one()
    projects = [
        Project(code=f"PJ{i + 1:03}", name=f"{name}协同平台升级") for i, name in enumerate(plan.departments)
    ]
    pg.add_all(projects)
    archives = []
    for p in plan.people:
        job = jobs[plan.jobs[p.job][1]] if p.job is not None else None
        prior = plan.jobs[p.previous][1]
        experience = [
            {
                "company": COMPANY if job else "景合科技",
                "title": prior,
                "highlights": "完成协同平台升级与验收。",
                "period": f"{at(plan, -365 * p.years).date()} 至今",
                "start_date": at(plan, -365 * p.years).date().isoformat(),
            }
        ]
        if job and prior != job.job_name:
            experience[0]["end_date"] = at(plan, -120).date().isoformat()
            experience[0]["period"] = f"{experience[0]['start_date']} 至 {experience[0]['end_date']}"
            experience.append(
                {
                    "company": COMPANY,
                    "title": job.job_name,
                    "highlights": "推进跨部门交付。",
                    "period": f"{at(plan, -120).date()} 至今",
                    "start_date": at(plan, -120).date().isoformat(),
                }
            )
        archives.append(
            TalentArchive(
                user_id=users[p.key] if job else None,
                person_status="in_service" if job else "candidate_pool",
                dept_id=job.dept_id if job else None,
                dept_name=plan.departments[plan.jobs[p.job][0]] if job else None,
                job_id=job.id if job else None,
                job_name=job.job_name if job else None,
                full_name=p.name,
                email=p.key + "@example.invalid",
                highest_education=p.education,
                work_years=p.years,
                birth_year=at(plan).year - p.years - 26,
                talent_level=f"L{p.level}",
                potential_grade="A" if p.scores["管理潜质"] >= 85 else "B",
                work_experiences=experience,
                project_experiences=[
                    {
                        "name": projects[p.project].name,
                        "role": prior,
                        "tech_stack": [plan.departments[p.project]],
                        "summary": "完成流程梳理、联调和验收。",
                        "start_date": at(plan, -600).date().isoformat(),
                        "end_date": at(plan, -300).date().isoformat(),
                    }
                ],
                profile_tags={"skills": [plan.departments[p.project], "项目协同"]},
                radar_scores=p.scores,
                created_at=at(plan, -730),
                updated_at=at(plan, -120),
            )
        )
    pg.add_all(archives)
    await pg.flush()
    versions, exams = [], []
    for p, row in zip(plan.people, archives, strict=True):
        project = projects[p.project]
        pg.add(
            ProjectMember(
                project_id=project.id,
                talent_id=row.id,
                responsibility=plan.jobs[p.previous][1],
                start_date=at(plan, -600).date(),
                end_date=at(plan, -300).date(),
            )
        )
        pg.add(
            Certificate(
                talent_id=row.id,
                name=f"{plan.departments[p.project]}专业能力证书",
                valid_from=at(plan, -280).date(),
                expires_on=at(plan, 900).date(),
            )
        )
        info = dict(
            key=p.key,
            name=p.name,
            project=project.code,
            level=row.talent_level,
            job=row.job_name,
            department=row.dept_name,
            status=row.person_status,
        )
        version = ArchiveVersion(talent_id=row.id, **snapshot(users["admin"], at(plan, -120), info))
        versions.append(version)
        pg.add(version)
        if p.job is None:
            continue
        pg.add(
            PerformanceRecord(
                talent_id=row.id,
                period=at(plan, -240).strftime("%Y-%m"),
                version_no=1,
                performance=p.scores["专业技术"],
                potential=p.scores["管理潜质"],
                evidence={"project": project.code},
                created_at=at(plan, -240),
            )
        )
        pg.add(
            CareerEvent(
                talent_id=row.id,
                event_type="promotion",
                occurred_at=at(plan, -180),
                before_snapshot={"level": f"L{p.level - 1}"},
                after_snapshot={"level": row.talent_level},
            )
        )
        if p.previous != p.job:
            pg.add(
                CareerEvent(
                    talent_id=row.id,
                    event_type="transfer",
                    occurred_at=at(plan, -120),
                    before_snapshot={
                        "job": plan.jobs[p.previous][1],
                        "department": plan.departments[p.project],
                    },
                    after_snapshot={"job": row.job_name, "department": row.dept_name},
                )
            )
        exam = AssessmentTask(
            talent_id=row.id,
            job_id=row.job_id,
            dispatch_key="baseline-" + p.key,
            paper_title=f"{row.job_name}岗位能力测评",
            status="completed",
            created_at=at(plan, -90),
            assigned_at=at(plan, -90),
            started_at=at(plan, -89),
            submitted_at=at(plan, -89) + timedelta(minutes=25),
            total_score=round(sum(p.scores.values()) / len(p.scores), 2),
            dimension_scores=p.scores,
        )
        pg.add(exam)
        exams.append(exam)
    await pg.flush()
    for row, version in zip(archives, versions, strict=True):
        row.current_archive_id = version.id
        row.updated_at = at(plan)
    for exam in exams:
        pg.add(
            TrainingPlan(
                talent_id=exam.talent_id,
                source_assessment_id=exam.id,
                baseline_id=exam.id,
                plan_title="提炼项目经验",
                progress_pct=100,
                status="completed",
                quiz_score=90,
                quiz_passed=True,
                course_items_json=[
                    {
                        "course_id": course.id,
                        "course_title": course.course_title,
                        "is_completed": True,
                        "checked_in": True,
                        "completed_at": at(plan, -30).isoformat(),
                        "checked_in_at": at(plan, -35).isoformat(),
                    }
                ],
                created_at=at(plan, -70),
                updated_at=at(plan, -30),
                due_date=at(plan, -20),
            )
        )
    return plan.fingerprint()
