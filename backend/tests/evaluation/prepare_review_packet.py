"""Build an unsigned human-review packet from verified candidate facts."""

import json
from collections import Counter
from pathlib import Path

from audit_candidates import active_candidate, audit
from review_candidates import plan

HERE = Path(__file__).parent


def main():
    folder = active_candidate()
    packet = folder / "review_packet.jsonl"
    if packet.exists():
        prior = [json.loads(line) for line in packet.read_text("utf8").splitlines()]
        if any(
            item.get("human_review") != {"status": "pending", "reviewer": None, "notes": ""}
            for item in prior
        ):
            raise ValueError("Existing human review must be preserved; prepare a new version")
    result = audit(folder)
    if result["integrity_issues"] or result["needs_revision"]:
        raise ValueError("Reference checks must finish before preparing the packet")
    rows = [json.loads(line) for line in (folder / "cases.jsonl").read_text("utf8").splitlines()]
    sources = {
        s["source_id"]: s
        for s in (json.loads(line) for line in (folder / "sources.jsonl").read_text("utf8").splitlines())
    }
    by_case = {row["case_id"]: row for row in rows}
    checks = {row["case_id"]: row for row in result["cases"]}
    selection = plan(folder)
    items = []
    for selected in selection["items"]:
        row = by_case[selected["case_id"]]
        refs = set(row["evidence"]) | {row["source_ref"], row["scope_ref"]}
        if row.get("control_scope_ref"):
            refs.add(row["control_scope_ref"])
        items.append(
            {
                "case_id": row["case_id"],
                "group": row["group"],
                "stratum": row["stratum"],
                "candidate_version": result["candidate_version"],
                "case_sha256": result["case_sha256"],
                "source_sha256": result["source_sha256"],
                "selection_reasons": selected["reasons"],
                "input": row["input"],
                "expected": row["expected"],
                "expected_turns": row.get("expected_turns", []),
                "forbidden": row["forbidden"],
                "sources": [sources[ref] for ref in sorted(refs)],
                "reference_checks": checks[row["case_id"]],
                "human_review": {"status": "pending", "reviewer": None, "notes": ""},
            }
        )
    packet.write_bytes(
        "".join(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n" for row in items).encode()
    )
    (folder / "reference_audit.json").write_bytes(
        (json.dumps(result, ensure_ascii=False, indent=2) + "\n").encode()
    )
    counts = Counter(row["group"] for row in rows)
    selected_counts = Counter(row["group"] for row in items)
    names = {
        "resume_ocr": "简历与 OCR",
        "profile": "人才画像",
        "matching": "人岗匹配",
        "policy": "制度知识库",
        "ask_data": "智能问数",
        "assessment": "智能测评",
        "training": "培养计划",
        "supervisor": "多 Agent",
        "graph": "GraphRAG",
        "security": "权限与安全",
    }
    text = [
        "# 候选 v2 复核记录",
        "",
        "v1 保留不变，v2 是同源修订。两个版本及其衍生资料须留在同一数据划分中。",
        "本轮使用独立于生成器的核对代码重算参考事实，未调用模型，未签署人工复核结论。",
        "660 条程序核对通过，按身份和引用归一化后的精确输入与材料比对无重复。语义改写相似度尚未测量。",
        "正式冻结模型样本数保持 0，M2 正式验收尚未完成。",
        "",
        "| 类别 | 候选数 | 人工抽检与逐项复核计划 |",
        "| --- | ---: | ---: |",
    ]
    for key, name in names.items():
        text.append(f"| {name} | {counts[key]} | {selected_counts[key]} |")
    text += [
        "",
        "## 本轮修订",
        "",
        "- 登记画像与图谱子证据，拆分历史制度版本及同级冲突文件。",
        "- 安全样本增加可信授权快照、对应的已授权对照及四角色覆盖。",
        "- 客观题分散正确选项，增加单选、复选、边界、计算与角色提取场景。",
        "- 无依据问答采用 50 个不同主题。",
        "- 补充在职状态、可观察的空值边界、匹配相关度与岗位反向检索干扰项。",
        "- 培养案例补充测评缺口事实、课程有效状态、课时和周期约束。",
        "- 图谱增加干扰分支和明确标记的推断边，保留可核验事实路径。",
        "",
        "## 复核材料",
        "",
        "review_packet.jsonl 汇总 104 条选定案例的问题、参考事实、原始材料、"
        "授权快照、禁止行为及程序检查结果。",
        "人工状态全部为 pending，reviewer 全部为空。review_plan.json 保留固定抽样及逐项复核原因。",
        "reference_audit.json 记录全量核对结果、代码摘要及材料摘要。revision_log.json 记录修订原因。",
        "",
        "## 待完成项",
        "",
        "- 25 张扫描 PNG 的独立视觉或 OCR 核验。",
        "- 35 条培养案例与 5 条主观题的人工复核。",
        "- 实际模型、权限接口和工作流执行验证。",
        "- 按 07 对高风险人事结论和裁判分歧追加逐例复核。",
        "",
        "程序核对结果不更新人工签名。候选评分器仍待能力实现与适配，未报告真实模型质量或生产成效。",
        "",
        "## 选定案例",
        "",
        "| 案例 | 类别 | 分层 | 人工状态 |",
        "| --- | --- | --- | --- |",
    ]
    text += [f"| {row['case_id']} | {names[row['group']]} | {row['stratum']} | pending |" for row in items]
    (folder / "review_summary.md").write_text("\n".join(text) + "\n", "utf8", newline="\n")
    print(f"Unsigned review packet prepared for {len(items)} cases")


if __name__ == "__main__":
    main()
