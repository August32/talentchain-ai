"""Evidence-backed profile snapshots; never manufacture missing dimensions."""

from sqlalchemy import select

from app.models.records import utc_now
from app.models.talent_history import ProfileVersion
from app.services.tasks.ledger import digest


async def capture_profile(ctx, talent, assessment=None):
    await ctx.pg.flush()
    previous = await ctx.pg.scalar(select(ProfileVersion).where(
        ProfileVersion.talent_id == talent.id,
    ).order_by(ProfileVersion.version_no.desc()).with_for_update())
    dimensions = dict((previous.evidence or {}).get("dimensions", {})) if previous else {}
    if assessment is not None:
        if assessment.talent_id != talent.id or assessment.status != "completed":
            raise ValueError("画像来源不是本人已完成测评")
        for name, score in (assessment.dimension_scores or {}).items():
            if type(score) not in (int, float) or not 0 <= score <= 100:
                continue
            dimensions[name] = {
                "score": score, "source_id": assessment.id, "source_version": assessment.row_version,
                "source_type": "assessment",
            }
    evidence = {"dimensions": dimensions}
    checksum = digest(evidence)
    if previous and previous.content_hash == checksum:
        return previous
    now = utc_now()
    if previous:
        from datetime import timedelta

        start = previous.valid_from
        if start.tzinfo is None:
            start = start.replace(tzinfo=now.tzinfo)
        now = max(now, start + timedelta(microseconds=1))
        previous.valid_to = now
    row = ProfileVersion(
        talent_id=talent.id, previous_id=previous.id if previous else None,
        version_no=previous.version_no + 1 if previous else 1,
        operator_id=ctx.user.user_id, source="assessment" if assessment else "archive",
        reason="测评证据更新" if assessment else "档案画像基线，尚无评分证据",
        changes={name: value for name, value in dimensions.items()
                 if not previous or value != previous.evidence.get("dimensions", {}).get(name)},
        snapshot={"dimensions": dimensions}, evidence=evidence, content_hash=checksum,
        valid_from=now, valid_to=None,
    )
    ctx.pg.add(row)
    await ctx.pg.flush()
    talent.current_profile_id = row.id
    return row
