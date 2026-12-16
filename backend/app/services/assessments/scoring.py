"""Deterministic assessment score aggregation independent of model output."""

import math
import re

from app.core.exceptions import AppException, ErrorCode


def choice_score(question_type, answer, reference):
    def choices(value):
        value = value.strip().upper()
        if not re.fullmatch(r"[A-Z](?:[\s,，、;；]*[A-Z])*", value):
            return None
        return set(re.findall(r"[A-Z]", value))

    actual, expected = choices(answer), choices(reference)
    if not actual or not expected:
        return 0
    if question_type == "single" and (len(actual) != 1 or len(expected) != 1):
        return 0
    return 100 if actual == expected else 0


def aggregate(items):
    dimensions, total, weight_sum = {}, 0.0, 0.0
    for item in items:
        score, weight = float(item["score"]), float(item["score_weight"])
        if not math.isfinite(score) or not 0 <= score <= 100 or not 0 < weight <= 100:
            raise AppException(ErrorCode.INVALID_PARAMS, "分数或权重无效")
        total += score * weight
        weight_sum += weight
        values = dimensions.setdefault(item["capability_dim"], [0.0, 0.0])
        values[0] += score * weight
        values[1] += weight
    if not weight_sum:
        raise AppException(ErrorCode.INVALID_PARAMS, "缺少评分项")
    return {
        "total_score": round(total / weight_sum, 2),
        "dimension_scores": {dim: round(value / weight, 2) for dim, (value, weight) in dimensions.items()},
    }
