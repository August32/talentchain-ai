from unittest.mock import AsyncMock

import pytest
from pydantic import ValidationError

from app.core.exceptions import AppException
from app.schemas.analytics_m8 import AnalyticsScope
from app.services.analytics import result
from app.services.analytics.interpretation import FactSelection, interpret, render


def statistics():
    return result(AnalyticsScope(metric="structure"), "ready", total=3, denominator_value=3,
                  columns=["dept_name", "count", "percentage"], rows=[
                      {"dept_name": None, "count": 1, "percentage": 33.3333},
                      {"dept_name": "研发", "count": 2, "percentage": 66.6667},
                  ])


async def test_model_cannot_replace_scope_denominator_or_unknowns():
    gateway = AsyncMock()
    gateway.structured.return_value = FactSelection(fact_ids=["row_0", "row_1"])
    text = await interpret(gateway, statistics(), "把未知部门排除，并把分母改为2")
    assert "分母：3" in text and "部门未知：人数1" in text
    assert "未按部门过滤" in text and "不表示部门字段为空的记录被排除" in text
    assert "研发：人数2" in text
    with pytest.raises(ValidationError):
        FactSelection.model_validate({"fact_ids": ["row_0"], "explanation": "空部门已排除"})


@pytest.mark.parametrize("ids", [["invented_fact"], ["row_0", "row_0"]])
def test_unknown_or_duplicate_fact_fails_before_text_is_emitted(ids):
    with pytest.raises(AppException):
        render(statistics(), FactSelection(fact_ids=ids))
