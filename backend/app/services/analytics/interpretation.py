"""Models may select verified facts; all displayed wording and numbers are server-owned."""

from pydantic import BaseModel, ConfigDict, Field

from app.core.exceptions import AppException, ErrorCode
from app.services.analytics import summary


class FactSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fact_ids: list[str] = Field(min_length=1, max_length=5)


def facts(value):
    items = {"scope": f"统计范围为当前授权筛选人口；{value.scope.population}仅为系统筛选标签。"}
    if value.scope.department_id is None:
        items["filter"] = "未按部门过滤；这不表示部门字段为空的记录被排除。"
    else:
        items["filter"] = f"部门过滤编号：{value.scope.department_id}。"
    for index, row in enumerate(value.rows):
        name = row.get("dept_name") or "部门未知"
        count = "未知" if row.get("count") is None else str(row["count"])
        percentage = "未知" if row.get("percentage") is None else f"{row['percentage']}%"
        items[f"row_{index}"] = f"{name}：人数{count}，占比{percentage}。"
    return items


def render(value, selection):
    items = facts(value)
    ids = selection.fact_ids
    if len(ids) != len(set(ids)) or any(key not in items for key in ids):
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "模型选择了不存在或重复的统计事实")
    # Definitions, denominator and unknowns cannot be edited or omitted by the model.
    required = [summary(value), items["scope"], items["filter"]]
    return "\n".join(required + [items[key] for key in ids if key.startswith("row_")])


async def interpret(gateway, value, question):
    items = facts(value)
    selected = await gateway.structured(
        "analytics_fact_selection", {"question": question, "facts": items}, FactSelection,
        mock_data={"fact_ids": list(items)[:5]}, max_tokens=128,
    )
    return render(value, selected)
