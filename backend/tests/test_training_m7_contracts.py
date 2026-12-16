import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.training_m7 import TrainingEffectItem


def effect(**changes):
    return dict(dimension="技术", comparable=True, reason="同口径",
                baseline_assessment_id=1, baseline_report_version=1,
                retest_assessment_id=2, retest_report_version=1,
                baseline_paper_version_id=7, retest_paper_version_id=7,
                baseline_score=0, retest_score=20, delta=20, **changes)


def test_effect_requires_versioned_comparable_sources():
    payload = effect()
    assert TrainingEffectItem(**payload).delta == 20
    for changes in (
        {"baseline_report_version": None}, {"delta": 50}, {"comparable": False},
        {"retest_paper_version_id": 8},
    ):
        with pytest.raises(ValidationError):
            TrainingEffectItem(**{**payload, **changes})
    assert TrainingEffectItem(**{**payload, "comparable": False, "delta": None}).delta is None


def test_generated_training_types_match():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/training_contracts.py"))
    assert (root / "frontend/src/types/trainingM7.ts").read_text(encoding="utf-8") == generator["output"]()
