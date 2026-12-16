import pytest
from pydantic import ValidationError

from app.schemas.talent_m6 import ProfileDimension, SkillTagWrite, TalentProfileSnapshot


def test_scores_require_evidence_and_missing_scores_stay_missing():
    assert ProfileDimension(dimension="技能").score is None
    with pytest.raises(ValidationError):
        ProfileDimension(dimension="技能", score=70)


def test_profile_rejects_another_person_evidence():
    with pytest.raises(ValidationError):
        TalentProfileSnapshot.model_validate({
            "id": 1, "talent_id": 1, "version_no": 1,
            "valid_from": "2026-12-16T00:00:00Z", "reason": "合成",
            "dimensions": [{"dimension": "技能", "score": 70, "evidence": [{
                "talent_id": 2, "source_type": "archive", "source_id": 1,
                "source_version": 1, "label": "履历", "excerpt": "合成",
            }]}],
        })


@pytest.mark.parametrize("aliases", [["Python", "Python"], [" "], ["技能"]])
def test_tags_reject_ambiguous_aliases(aliases):
    with pytest.raises(ValidationError):
        SkillTagWrite(category="技术", canonical_name="技能", aliases=aliases)
