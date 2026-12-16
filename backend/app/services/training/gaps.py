"""Deterministic gap calculation: unobserved capability is not a zero score."""

import math


def finite_score(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) and 0 <= number <= 100 else None


def capability_gaps(actual, targets):
    weaknesses, missing = [], []
    for dimension, target in targets.items():
        standard = finite_score(target)
        score = finite_score(actual.get(dimension))
        if standard is None or score is None:
            missing.append(dimension)
            continue
        if score < standard:
            weaknesses.append({
                "dimension": dimension,
                "standard_score": standard,
                "actual_score": score,
                "gap": round(standard - score, 2),
            })
    return weaknesses, missing
