import math
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.models.mysql_models import Position
from app.models.talent_history import SuccessionCandidate
from app.schemas.matching_m6 import MatchCandidate, MatchFactor, MatchWeights


def test_matching_types_are_generated_and_weights_bounded():
    root = Path(__file__).resolve().parents[2]
    subprocess.run([sys.executable, str(root / "scripts/matching_contracts.py"), "--check"], check=True)
    baseline = dict(skill_fit=0.4, experience_fit=0.2, assessment_fit=0.2, vector_score=0.2)
    assert MatchWeights(**baseline).model_dump() == baseline
    for value in (-1, 2, math.nan, math.inf, 0.5):
        with pytest.raises(ValidationError):
            MatchWeights(**{**baseline, "skill_fit": value})
    assert MatchFactor(key="assessment_fit", explanation="待补充测评依据").score is None
    proof = dict(source_type="assessment", source_id=1, talent_id=1, field="dimension_scores.技能")
    assert MatchFactor(key="assessment_fit", score=0, explanation="真实零分", evidence=[proof]).score == 0
    with pytest.raises(ValidationError):
        MatchFactor(key="assessment_fit", score=0, explanation="无来源不能当作真实零分")
    with pytest.raises(ValidationError):
        MatchCandidate(
            talent_id=2,
            talent_name="合成",
            talent_version=1,
            person_status="in_service",
            hard_filter_status="passed",
            hard_conditions=[],
            factors=[MatchFactor(key="assessment_fit", score=0, explanation="跨人", evidence=[proof])],
        )


def test_job_qualification_and_unknown_succession_storage():
    assert Position.__table__.c.required_qualifications_json.nullable is False
    assert SuccessionCandidate.__table__.c.expected_months.nullable is True
    assert SuccessionCandidate.__table__.c.total_score.nullable is True
