"""Short-lived authoritative ORM resolution with fixed source-specific safe views."""

import json
import re
from contextlib import AsyncExitStack
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.graph import entity_key
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import PolicyChunk, PolicyVersion, RoleRule
from app.models.mysql_models import Department, KBDocument, Position, TrainingCourse
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import Project, SkillTag
from app.schemas.knowledge import GraphEvidence
from app.services.access.engine import AccessService, ObjectRef


def aware(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def active(row, at):
    return aware(row.valid_from) <= at and (row.valid_to is None or at < aware(row.valid_to))


class GraphAuthority:
    def __init__(self, ctx):
        self.ctx = ctx

    async def resolve(self, kind, object_id, version=None, as_of=None, *, sessions=None):
        ctx = self.ctx
        if ctx.access is None:
            raise AppException(ErrorCode.FORBIDDEN)
        at = aware(as_of or datetime.now(UTC))
        async with AsyncExitStack() as stack:
            if sessions is not None:
                my, pg, access = sessions
            else:
                my = await stack.enter_async_context(
                    AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False)
                )
                pg = await stack.enter_async_context(
                    AsyncSession(bind=ctx.pg.bind, expire_on_commit=False)
                )
                access = await AccessService(my, pg, ctx.user, ctx.access.space).refresh()
            models = {
                "talent": (TalentArchive, pg, "talent_archive", "full_name"),
                "position": (Position, my, "position_matching", "job_name"),
                "department": (Department, my, "position_matching", "dept_name"),
                "project": (Project, pg, "talent_archive", "name"),
                "skill": (SkillTag, pg, "skills", "canonical_name"),
                "course": (TrainingCourse, my, "training", "course_title"),
            }
            if kind == "talent_skill":
                from types import SimpleNamespace

                from app.models.talent_history import TagGraphMapping, TalentSkill
                from app.schemas.talent_m6 import TalentEvidence
                from app.services.talents.governance import evidence as validate_evidence

                item = await pg.get(TalentSkill, object_id)
                if item is None or item.review_status != "approved" or access.admin:
                    return None
                owner = await pg.get(TalentArchive, item.talent_id)
                tag = await pg.get(SkillTag, item.tag_id)
                mapping = await pg.scalar(select(TagGraphMapping).where(
                    TagGraphMapping.tag_id == item.tag_id, TagGraphMapping.review_status == "approved",
                ).order_by(TagGraphMapping.version_no.desc()).limit(1))
                if not owner or owner.deleted_at or not tag or tag.deleted_at or mapping is None:
                    return None
                target_id = int(mapping.node_key.removeprefix("skill:"))
                target = await pg.get(SkillTag, target_id)
                if target is None or target.deleted_at:
                    return None
                await access.authorize("talent_archive", "read", access.ref(owner))
                await access.authorize("skills", "read", ObjectRef())
                source_ctx = SimpleNamespace(pg=pg, mysql=my, access=access)
                await validate_evidence(
                    source_ctx, owner, TalentEvidence.model_validate(item.source_locator),
                )
                current_version = item.row_version
                label = "已复核技能"
                snippet = f"{tag.canonical_name}；映射版本{mapping.version_no}"
                locator = {
                    "table": "talent_skills", "id": item.id, "talent_id": owner.id,
                    "target_tag_id": target_id, "mapping_id": mapping.id,
                }
            elif kind in ("experience", "certificate", "assessment", "training", "level_history"):
                from app.models.pgsql_models import AssessmentTask, TrainingPlan
                from app.models.talent_history import CareerEvent, Certificate

                model = {
                    "experience": TalentArchive,
                    "certificate": Certificate,
                    "assessment": AssessmentTask,
                    "training": TrainingPlan,
                    "level_history": CareerEvent,
                }[kind]
                item = await pg.get(model, object_id)
                if item is None or getattr(item, "deleted_at", None):
                    return None
                owner = item if kind == "experience" else await pg.get(TalentArchive, item.talent_id)
                if owner is None or owner.deleted_at or access.admin:
                    return None
                ref = access.ref(owner)
                is_self_owned = (
                    kind in ("assessment", "training")
                    and owner.user_id is not None
                    and owner.user_id == getattr(access.user, "id", None)
                )
                if not is_self_owned:
                    await access.authorize("talent_archive", "read", ref)
                current_version = getattr(item, "row_version", 1)
                locator = {"table": model.__tablename__, "id": object_id}
                if kind == "experience":
                    projected = await access.mask_values(
                        "talent_archive", "page", ref, {"work_experiences": owner.work_experiences}
                    )
                    if not projected.get("work_experiences"):
                        return None
                    label = "任职经历"
                    snippet = json.dumps(projected["work_experiences"], ensure_ascii=False)
                    if len(snippet) > 8000:
                        return None  # No silent truncation of experience facts.
                    locator["field"] = "work_experiences"
                elif kind == "certificate":
                    if item.valid_from > at.date() or (item.expires_on and at.date() >= item.expires_on):
                        return None
                    label = "证书记录"
                    snippet = item.valid_from.isoformat() + (
                        " / " + item.expires_on.isoformat() if item.expires_on else ""
                    )
                    locator["field"] = "valid_from,expires_on"
                elif kind in ("assessment", "training"):
                    await access.authorize(kind, "read", ref)
                    label = f"测评记录 #{object_id}" if kind == "assessment" else f"培训记录 #{object_id}"
                    snippet = str(item.status)
                    locator["field"] = "status"
                else:
                    if item.event_type != "level_change" or aware(item.occurred_at) > at:
                        return None
                    before = item.before_snapshot.get("talent_level")
                    after = item.after_snapshot.get("talent_level")
                    if not all(
                        isinstance(v, str) and re.fullmatch(r"L[1-9][0-9]*", v) for v in (before, after)
                    ):
                        return None
                    label = "职级变更"
                    snippet = before + " → " + after
                    locator["field"] = "talent_level"
            elif kind in ("policy_version", "policy_chunk"):
                from app.services.kb_service import allowed_levels

                chunk = await my.get(PolicyChunk, object_id) if kind == "policy_chunk" else None
                item = await my.get(PolicyVersion, chunk.policy_version_id if chunk else object_id)
                if kind == "policy_chunk" and chunk is None:
                    return None
                if not item or not active(item, at) or item.scope != {"type": "all"}:
                    return None
                if item.repealed_at and (as_of is None or at >= aware(item.repealed_at)):
                    return None
                doc = await my.get(KBDocument, item.document_id)
                if doc is None or doc.deleted_at:
                    return None
                levels = allowed_levels(access.user.role_code)
                if doc.visibility_level not in levels or item.visibility not in levels:
                    return None
                # Reuse the global policy authorization ceiling, including scoped denies.
                from app.services.kb_service import authorize_policy

                await authorize_policy(ctx, "read")
                from app.services.kb_service import versioned_chunks

                eligible = await versioned_chunks(ctx, as_of)
                if not any(c["source"].policy_version_id == item.id for c in eligible):
                    return None
                if chunk and not any(
                    item["source"].chunk_id == chunk.id
                    for c in eligible
                    for item in ([c, c["parent"]] if c.get("parent") else [c])
                ):
                    return None
                current_version = chunk.rule_version if chunk else item.version_no
                raw_label = str(item.snapshot.get("doc_title", doc.doc_title) or "")
                cleaned_label = re.sub(r"\.(txt|md|pdf|docx)$", "", raw_label, flags=re.IGNORECASE).strip()
                label = cleaned_label or raw_label
                snippet = chunk.body if chunk else label
                locator = chunk.locator if chunk else {"policy_version_id": item.id}
            elif kind in models:
                model, db, resource, label_field = models[kind]
                item = await db.get(model, object_id)
                if item is None or getattr(item, "deleted_at", None):
                    return None
                # Unsupported project/org scopes are deliberately global-only here.
                ref = (
                    access.ref(item)
                    if kind == "talent"
                    else ObjectRef(dept_id=item.dept_id)
                    if kind == "position"
                    else ObjectRef()
                )
                if kind not in ("talent", "position"):
                    rules = (
                        await my.scalars(
                            select(RoleRule).where(
                                RoleRule.role_id.in_(access.roles),
                                RoleRule.resource == resource,
                                RoleRule.action == "read",
                                RoleRule.deleted_at.is_(None),
                            )
                        )
                    ).all()
                    if any(
                        r.scope_type != "all" or access.bindings[r.role_id].scope_type != "all"
                        for r in rules
                    ):
                        raise AppException(ErrorCode.FORBIDDEN)
                await access.authorize(resource, "read", ref)
                if kind == "talent" and access.admin:
                    # No safe name projection/temporary sensitive grant adapter yet.
                    return None
                current_version = item.row_version
                if kind == "talent":
                    from app.services.access.graph_projection import talent_label

                    label = await talent_label(access, item)
                    if not isinstance(label, str) or not label.strip():
                        return None
                else:
                    label = getattr(item, label_field)
                snippet, locator = (
                    label,
                    {"table": model.__tablename__, "id": object_id, "field": label_field},
                )
            else:
                return None
            if version is not None and version != current_version:
                return None
            return GraphEvidence(
                evidence_id=f"{kind}:{object_id}:{current_version}",
                source_type=kind,
                source_id=object_id,
                source_version=current_version,
                label=label,
                locator=locator,
                snippet=snippet,
            )

    async def node(self, kind, object_id, as_of=None, *, sessions=None):
        evidence = await self.resolve(kind, object_id, as_of=as_of, sessions=sessions)
        if evidence is None:
            return None
        return dict(
            key=entity_key(kind, object_id),
            kind=kind,
            label=evidence.label,
            version=evidence.source_version,
        )
