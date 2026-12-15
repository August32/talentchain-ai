"""SQL AST sandbox. Scope base tables BEFORE joins, CTEs and aggregation."""

from sqlglot import exp, parse
from sqlglot.optimizer.scope import traverse_scope

from app.core.exceptions import AppException, ErrorCode

TABLES = {"talent_archives", "assessment_tasks", "job_match_results", "training_plans", "growth_events"}
PROJECTIONS = {
    "talent_archives": (
        "id,user_id,person_status,dept_id,dept_name,job_id,job_name,full_name,gender,birth_year,"
        "highest_education,school_name,major,work_years,talent_level,potential_grade,radar_scores,"
        "created_at,updated_at,deleted_at"
    ),
    "assessment_tasks": (
        "id,talent_id,job_id,paper_title,time_limit_minutes,tab_switch_count,total_score,"
        "dimension_scores,suggested_level,status,assigned_at,started_at,submitted_at,created_at"
    ),
    "job_match_results": (
        "id,job_id,job_name,talent_id,vector_score,total_score,dimension_scores,created_at"
    ),
    "training_plans": (
        "id,talent_id,source_assessment_id,plan_title,progress_pct,quiz_score,quiz_passed,due_date,"
        "status,created_at,updated_at"
    ),
    "growth_events": "id,talent_id,event_type,event_title,occurred_at",
}
PRIVATE_COLUMNS = {
    "phone",
    "email",
    "resume_file_path",
    "questions_snapshot",
    "answers_json",
    "quiz_questions_json",
    "snapshot_json",
    "work_experiences",
    "project_experiences",
    "profile_tags",
    "ai_summary",
    "ai_evaluation_report",
    "explanation_json",
    "course_items_json",
    "weakness_diagnosis",
    "summary",
}
SAFE_FUNCTIONS = {
    "COUNT",
    "SUM",
    "AVG",
    "MIN",
    "MAX",
    "ROUND",
    "COALESCE",
    "NULLIF",
    "CAST",
    "EXTRACT",
    "CURRENT_DATE",
    "CURRENT_TIMESTAMP",
    "DATE_TRUNC",
    "TO_CHAR",
    "ABS",
    "FLOOR",
    "CEIL",
    "LOWER",
    "UPPER",
    "LENGTH",
    "CONCAT",
    "CONCAT_WS",
    "ROW_NUMBER",
    "DENSE_RANK",
    "RANK",
    "PERCENTILE_CONT",
    "PERCENTILE_DISC",
    "STDDEV",
    "VARIANCE",
}


def guard_sql(
    sql: str,
    dept_ids: list[int] | None = None,
    *,
    user_id: int | None = None,
    talent_ids: list[int] | None = None,
    forbidden_columns: set[str] | None = None,
    detail_ids: dict[str, list[int]] | None = None,
) -> str:
    def blocked():
        raise AppException(ErrorCode.SQL_GUARD_BLOCKED)

    try:
        if talent_ids is not None and any(type(i) is not int or i < 1 or i > 2**53 - 1 for i in talent_ids):
            blocked()
        statements = parse(sql, dialect="postgres")
        if len(statements) != 1 or not isinstance(statements[0], (exp.Select, exp.Union)):
            blocked()
        tree = statements[0]
        if tree.find(exp.DML, exp.DDL, exp.Into, exp.Lock, exp.Command):
            blocked()
        if any(c.args.get("recursive") for c in tree.find_all(exp.With)):
            blocked()
        if any(c.alias_or_name in TABLES for c in tree.find_all(exp.CTE)):
            blocked()
        hidden = PRIVATE_COLUMNS | (forbidden_columns or set())
        if any(c.name.lower() in hidden for c in tree.find_all(exp.Column)):
            blocked()
        for function in tree.find_all(exp.Func):
            if isinstance(function, (exp.And, exp.Or, exp.Not)):
                continue
            name = function.name.upper() if isinstance(function, exp.Anonymous) else function.sql_name()
            if name not in SAFE_FUNCTIONS:
                blocked()
        base_tables = []
        for scope in traverse_scope(tree):
            for _, source in scope.sources.items():
                if isinstance(source, exp.Table):
                    if source.name not in TABLES or source.db or source.catalog:
                        blocked()
                    base_tables.append(source)
        if not base_tables:
            blocked()
        limited = detail_ids is not None and any(
            set(talent_ids or ()) - set(detail_ids.get(t.name, ())) for t in base_tables
        )
        if limited:
            dimensions = {
                "dept_id",
                "dept_name",
                "job_id",
                "job_name",
                "person_status",
                "gender",
                "birth_year",
                "highest_education",
                "talent_level",
                "potential_grade",
            }
            hidden |= {"full_name", "school_name", "major", "radar_scores"}
            if any(c.name.lower() in hidden for c in tree.find_all(exp.Column)):
                blocked()
            roots = list(tree.find_all(exp.Select))
            for root in roots:
                if not any(e.find(exp.AggFunc) for e in root.expressions) and not root.args.get("distinct"):
                    blocked()
                for expression in root.expressions:
                    if isinstance(expression, exp.Star):
                        blocked()
                    for column in expression.find_all(exp.Column):
                        if not column.find_ancestor(exp.AggFunc) and column.name.lower() not in dimensions:
                            blocked()
                        if column.name.lower() in {
                            "id",
                            "user_id",
                            "talent_id",
                        } and not column.find_ancestor(exp.Count):
                            blocked()
            for clause in tree.find_all(exp.Group, exp.Having, exp.Order, exp.Window):
                if any(
                    c.name.lower() in {"id", "talent_id", "user_id", "full_name", "phone", "email"}
                    for c in clause.find_all(exp.Column)
                ):
                    blocked()
            for where in tree.find_all(exp.Where):
                if any(
                    c.name.lower() in {"id", "talent_id", "user_id"} for c in where.find_all(exp.Column)
                ):
                    blocked()
        for table in base_tables:
            name, alias = table.name, table.alias_or_name
            # Every occurrence is wrapped: OR/UNION/CTEs cannot bypass row-level permissions.
            if name == "talent_archives":
                condition = exp.column("deleted_at").is_(exp.Null())
                if talent_ids is not None:
                    condition = exp.and_(
                        condition, exp.column("id").isin(*talent_ids) if talent_ids else exp.false()
                    )
                if user_id is not None:
                    condition = exp.and_(condition, exp.column("user_id").eq(int(user_id)))
                if dept_ids is not None:
                    scope_filter = (
                        exp.column("dept_id").isin(*[int(i) for i in dept_ids]) if dept_ids else exp.false()
                    )
                    condition = exp.and_(condition, scope_filter)
            else:
                owners = exp.select("id").from_("talent_archives").where("deleted_at IS NULL")
                if talent_ids is not None:
                    owners = owners.where(exp.column("id").isin(*talent_ids) if talent_ids else exp.false())
                if user_id is not None:
                    owners = owners.where(exp.column("user_id").eq(int(user_id)))
                if dept_ids is not None:
                    owners = owners.where(
                        exp.column("dept_id").isin(*[int(i) for i in dept_ids]) if dept_ids else exp.false()
                    )
                condition = exp.In(this=exp.column("talent_id"), query=owners.subquery())
            replacement = (
                exp.select(*[c for c in PROJECTIONS[name].split(",") if c not in hidden])
                .from_(exp.to_table(name))
                .where(condition)
                .subquery(alias)
            )
            table.replace(replacement)
        limit = tree.args.get("limit")
        if not limit or not isinstance(limit.expression, exp.Literal) or not limit.expression.is_number:
            tree = tree.limit(1000)
        elif int(limit.expression.this) > 1000:
            tree = tree.limit(1000)
        return tree.sql(dialect="postgres")
    except AppException:
        raise
    except Exception:
        blocked()
