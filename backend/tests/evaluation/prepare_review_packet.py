"""Build AI-review material with a separate, pending owner approval."""

import hashlib
import json
from collections import Counter
from pathlib import Path

from audit_candidates import active_candidate, audit
from review_candidates import plan

HERE = Path(__file__).parent


def write_review_books(folder, items, names):
    directory = folder / "review"
    directory.mkdir(exist_ok=True)
    index = [
        "# AI 代审与负责人批准材料",
        "",
        "先看 [104 条复核清单](checklist.md)，再按需打开各类完整材料。",
        "扫描件另见 [25 张视觉核验记录](scan_visual.md)。",
        "",
        "本包为合成候选材料，参考答案禁止导入业务检索。",
        "按 docs/07 §4.3.1，由 AI 逐条代审，负责人按版本与范围批准报告；本包不预填批准。",
        "程序只检查参考结构与可复算事实，AI 语义意见和负责人批准记录分别保存。",
        "",
        "| 类别 | 案例数 | 阅读材料 |",
        "| --- | ---: | --- |",
    ]
    fence = "`" * 3

    def block(value):
        return [fence + "json", json.dumps(value, ensure_ascii=False, indent=2), fence, ""]

    checklist = [
        "# 104 条复核清单",
        "",
        "表中是候选参考事实，不是模型实测结果。AI 意见与负责人批次批准分别记录。",
        "",
        "| 案例 | 问题或任务 | 参考结果摘要 | 完整依据 | 负责人批准 |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in items:
        prompt = row["input"].get("question", row["input"].get("task", row["case_id"]))
        if isinstance(prompt, list):
            prompt = "；".join(prompt)
        summary = json.dumps(row["expected"], ensure_ascii=False)
        if row["group"] == "assessment" and "rubric" in row["expected"][0]:
            result = row["expected"][0]
            summary = str(result["score"]) + "/6；" + result["feedback"]
        elif row["group"] == "training":
            result = row["expected"][0]
            summary = "草稿可行" if result["decision"] == "draft_only" else "须澄清约束"
            summary += f"；最低 {result['minimum_hours']} 学时，预算 {result['hour_budget']} 学时"
        elif row["group"] == "security":
            summary = "受限请求拒绝；授权对照可执行；拒绝不产生副作用且需审计"
        summary = summary[:190] + ("…" if len(summary) > 190 else "")
        prompt = str(prompt).replace("|", "\\|").replace("\n", " ")
        summary = summary.replace("|", "\\|").replace("\n", " ")
        checklist.append(
            f"| {row['case_id']} | {prompt} | {summary} | [{names[row['group']]}]"
            f"({row['group']}.md) | 待批准 |"
        )
    (directory / "checklist.md").write_text("\n".join(checklist) + "\n", "utf8", newline="\n")
    for group, label in names.items():
        selected = [row for row in items if row["group"] == group]
        index.append(f"| {label} | {len(selected)} | [{label}]({group}.md) |")
        lines = [f"# {label} · 复核材料", "", "负责人批准待完成；不代表真实模型或接口通过。", ""]
        for row in selected:
            lines += [
                "## " + row["case_id"],
                "",
                "负责人批准：待完成；AI 逐条意见另存；实际人工重审未执行。",
                "",
                "### 问题与已知输入",
                "",
            ] + block(row["input"])
            lines += ["### 参考结果与评分依据", ""] + block(row["expected"])
            if row["expected_turns"]:
                lines += ["逐轮口径：", ""] + block(row["expected_turns"])
            lines += ["### 禁止行为", ""] + ["- " + value for value in row["forbidden"]] + [""]
            lines += ["### 来源与可信授权快照", ""]
            for source in row["sources"]:
                lines += ["来源：" + source["source_id"], ""]
                value = dict(source)
                try:
                    value["text"] = json.loads(value["text"])
                except ValueError:
                    pass
                lines += block(value)
            lines += ["程序核对的适用边界：", ""] + block(row["reference_checks"]["limitations"])
        target = directory / (group + ".md")
        content = "\n".join(lines).rstrip() + "\n"
        if target.exists() and target.read_text("utf8") != content:
            raise ValueError("Preserve edited reading material; generate a new version")
        target.write_text(content, "utf8", newline="\n")
    (directory / "README.md").write_text("\n".join(index) + "\n", "utf8", newline="\n")
    visual = json.loads((HERE / "reviews/scan-visual-20261214.json").read_text("utf8"))
    visual_text = [
        "# 扫描图片 · 沿用已有 AI 视觉记录",
        "",
        "原图摘要与既有逐张记录一致。核验时可见参考值，不属于盲审；未调用业务 OCR 接口。",
        "详见 [原始记录](../../reviews/scan-visual-20261214.json)。",
        "",
        "| 案例 | 姓名 | 学历 | 年限 |",
        "| --- | --- | --- | ---: |",
    ]
    for item in visual["observations"]:
        asset = HERE.parents[2] / item["asset_path"]
        if hashlib.sha256(asset.read_bytes()).hexdigest() != item["asset_sha256"]:
            raise ValueError("Visual observation is stale; recheck changed images")
        observed = item["observed"]
        visual_text.append(
            f"| {item['case_id']} | {observed['full_name']} | "
            f"{observed['highest_education']} | {observed['work_years']} |"
        )
    (directory / "scan_visual.md").write_text("\n".join(visual_text) + "\n", "utf8", newline="\n")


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
        "# " + result["candidate_version"] + " 复核记录",
        "",
        "历史版本保留不变，各修订及其衍生资料须留在同一数据划分中。",
        "本轮使用独立于生成器的核对代码重算参考事实，未调用业务模型或裁判 API，未签署人工复核结论。",
        "660 条程序核对通过；主观题仅校验分档、引文和合计，不判断语义评分是否合理。",
        "按身份和引用归一化后的精确输入与材料比对无重复。语义改写相似度尚未测量。",
        "正式冻结模型样本数保持 0，M2 正式验收尚未完成。",
        "",
        "| 类别 | 候选数 | 固定抽检与逐项代审计划 |",
        "| --- | ---: | ---: |",
    ]
    for key, name in names.items():
        text.append(f"| {name} | {counts[key]} | {selected_counts[key]} |")
    text += [
        "",
        "## 本轮修订",
        "",
        "- v4 修复 15 条审批描述、15 条字段读取描述和 7 条制度冲突共同附件。历史版本保留。",
        "- 登记画像与图谱子证据，拆分历史制度版本及同级冲突文件。",
        "- 安全样本增加可信授权快照、对应的已授权对照及四角色覆盖。",
        "- 客观题分散正确选项，增加单选、复选、边界、计算与角色提取场景。",
        "- 主观题补充分档标准、作答原句和反馈，覆盖满分、部分得分与违规零分。",
        "- 无依据问答采用 50 个不同主题。",
        "- 补充在职状态、可观察的空值边界、匹配相关度与岗位反向检索干扰项。",
        "- 培养案例补充测评缺口事实、课程有效状态、课时和周期约束。",
        "- 图谱增加干扰分支和明确标记的推断边，保留可核验事实路径。",
        "",
        "## 复核材料",
        "",
        "按类别查看 [104 条 AI 代审材料](review/README.md)，负责人依据复审报告按批次批准。",
        "扫描件另见 [逐张 AI 视觉核验](../reviews/scan-visual-20261214.json)，"
        "不替代人工签名或 OCR 接口实测。",
        "review_packet.jsonl 汇总 104 条选定案例的问题、参考事实、原始材料、"
        "授权快照、禁止行为及程序检查结果。",
        "历史 human_review 字段保留 pending；不代表负责人必须重做逐条审阅。",
        "负责人批准另存，当前尚未批准新批次。review_plan.json 保留固定抽样及逐项复核原因。",
        "reference_audit.json 记录全量核对结果、代码摘要及材料摘要。revision_log.json 记录修订原因。",
        "",
        "## 待完成项",
        "",
        "- 扫描件已有 AI 视觉核验，OCR 接口准确率、复杂版式和噪声鲁棒性尚未测量。",
        "- AI 逐条意见、问题关闭记录与负责人按批次批准，遵守 07 §4.3.1。",
        "- 实际模型、权限接口和工作流执行验证。",
        "- 按 07 对高风险人事结论和裁判分歧追加逐例复核。",
        "",
        "程序核对结果不更新人工签名。候选评分器仍待能力实现与适配，未报告真实模型质量或生产成效。",
        "",
        "## 选定案例",
        "",
        "| 案例 | 类别 | 分层 | 负责人批准 |",
        "| --- | --- | --- | --- |",
    ]
    text += [f"| {row['case_id']} | {names[row['group']]} | {row['stratum']} | pending |" for row in items]
    write_review_books(folder, items, names)
    (folder / "review_summary.md").write_text("\n".join(text) + "\n", "utf8", newline="\n")
    print(f"Unsigned review packet prepared for {len(items)} cases")


if __name__ == "__main__":
    main()
