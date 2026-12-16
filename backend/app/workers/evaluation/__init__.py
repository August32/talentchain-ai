"""Small synchronous-await program runner. No provider/model/HTTP/MQ imports."""

from app.services.evaluation.store import baseline


def execute(rows):
    program = baseline()
    results = {}
    for row in rows:
        try:
            correct = program.canonical(program.actual(row)) == program.canonical(row["expected_output"])
            results[row["case_id"]] = (1 if correct else 0, None if correct else "程序输出与冻结参考不一致")
        except Exception as exc:
            results[row["case_id"]] = (0, "离线程序执行失败：" + type(exc).__name__)
    return results
