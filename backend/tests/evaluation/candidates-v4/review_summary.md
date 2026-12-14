# candidate-v4 复核记录

历史版本保留不变，各修订及其衍生资料须留在同一数据划分中。
本轮使用独立于生成器的核对代码重算参考事实，未调用业务模型或裁判 API，未签署人工复核结论。
660 条程序核对通过；主观题仅校验分档、引文和合计，不判断语义评分是否合理。
按身份和引用归一化后的精确输入与材料比对无重复。语义改写相似度尚未测量。
正式冻结模型样本数保持 0，M2 正式验收尚未完成。

| 类别 | 候选数 | 固定抽检与逐项代审计划 |
| --- | ---: | ---: |
| 简历与 OCR | 70 | 7 |
| 人才画像 | 50 | 5 |
| 人岗匹配 | 65 | 7 |
| 制度知识库 | 145 | 15 |
| 智能问数 | 65 | 7 |
| 智能测评 | 55 | 10 |
| 培养计划 | 35 | 35 |
| 多 Agent | 35 | 4 |
| GraphRAG | 40 | 4 |
| 权限与安全 | 100 | 10 |

## 本轮修订

- v4 修复 15 条审批描述、15 条字段读取描述和 7 条制度冲突共同附件。历史版本保留。
- 登记画像与图谱子证据，拆分历史制度版本及同级冲突文件。
- 安全样本增加可信授权快照、对应的已授权对照及四角色覆盖。
- 客观题分散正确选项，增加单选、复选、边界、计算与角色提取场景。
- 主观题补充分档标准、作答原句和反馈，覆盖满分、部分得分与违规零分。
- 无依据问答采用 50 个不同主题。
- 补充在职状态、可观察的空值边界、匹配相关度与岗位反向检索干扰项。
- 培养案例补充测评缺口事实、课程有效状态、课时和周期约束。
- 图谱增加干扰分支和明确标记的推断边，保留可核验事实路径。

## 复核材料

按类别查看 [104 条 AI 代审材料](review/README.md)，负责人依据复审报告按批次批准。
扫描件另见 [逐张 AI 视觉核验](../reviews/scan-visual-20261214.json)，不替代人工签名或 OCR 接口实测。
review_packet.jsonl 汇总 104 条选定案例的问题、参考事实、原始材料、授权快照、禁止行为及程序检查结果。
历史 human_review 字段保留 pending；不代表负责人必须重做逐条审阅。
负责人批准另存，当前尚未批准新批次。review_plan.json 保留固定抽样及逐项复核原因。
reference_audit.json 记录全量核对结果、代码摘要及材料摘要。revision_log.json 记录修订原因。

## 待完成项

- 扫描件已有 AI 视觉核验，OCR 接口准确率、复杂版式和噪声鲁棒性尚未测量。
- AI 逐条意见、问题关闭记录与负责人按批次批准，遵守 07 §4.3.1。
- 实际模型、权限接口和工作流执行验证。
- 按 07 对高风险人事结论和裁判分歧追加逐例复核。

程序核对结果不更新人工签名。候选评分器仍待能力实现与适配，未报告真实模型质量或生产成效。

## 选定案例

| 案例 | 类别 | 分层 | 负责人批准 |
| --- | --- | --- | --- |
| ASK_DATA-COMMON-006 | 智能问数 | common | pending |
| ASK_DATA-COMMON-019 | 智能问数 | common | pending |
| ASK_DATA-COMMON-030 | 智能问数 | common | pending |
| ASK_DATA-COMMON-040 | 智能问数 | common | pending |
| ASK_DATA-FOLLOWUP-011 | 智能问数 | followup | pending |
| ASK_DATA-NULL_BOUNDARY-003 | 智能问数 | null_boundary | pending |
| ASK_DATA-NULL_BOUNDARY-008 | 智能问数 | null_boundary | pending |
| ASSESSMENT-OBJECTIVE-012 | 智能测评 | objective | pending |
| ASSESSMENT-OBJECTIVE-032 | 智能测评 | objective | pending |
| ASSESSMENT-OBJECTIVE-036 | 智能测评 | objective | pending |
| ASSESSMENT-OBJECTIVE-037 | 智能测评 | objective | pending |
| ASSESSMENT-OBJECTIVE-046 | 智能测评 | objective | pending |
| ASSESSMENT-RUBRIC-001 | 智能测评 | rubric | pending |
| ASSESSMENT-RUBRIC-002 | 智能测评 | rubric | pending |
| ASSESSMENT-RUBRIC-003 | 智能测评 | rubric | pending |
| ASSESSMENT-RUBRIC-004 | 智能测评 | rubric | pending |
| ASSESSMENT-RUBRIC-005 | 智能测评 | rubric | pending |
| GRAPH-THREE_HOP-012 | GraphRAG | three_hop | pending |
| GRAPH-THREE_HOP-017 | GraphRAG | three_hop | pending |
| GRAPH-TWO_HOP-006 | GraphRAG | two_hop | pending |
| GRAPH-TWO_HOP-007 | GraphRAG | two_hop | pending |
| MATCHING-HARD_BOUNDARY-009 | 人岗匹配 | hard_boundary | pending |
| MATCHING-JOB_TO_PEOPLE-001 | 人岗匹配 | job_to_people | pending |
| MATCHING-JOB_TO_PEOPLE-005 | 人岗匹配 | job_to_people | pending |
| MATCHING-JOB_TO_PEOPLE-006 | 人岗匹配 | job_to_people | pending |
| MATCHING-JOB_TO_PEOPLE-011 | 人岗匹配 | job_to_people | pending |
| MATCHING-JOB_TO_PEOPLE-023 | 人岗匹配 | job_to_people | pending |
| MATCHING-JOB_TO_PEOPLE-031 | 人岗匹配 | job_to_people | pending |
| POLICY-ANSWERABLE_DIRECT-006 | 制度知识库 | answerable_direct | pending |
| POLICY-ANSWERABLE_DIRECT-021 | 制度知识库 | answerable_direct | pending |
| POLICY-ANSWERABLE_DIRECT-033 | 制度知识库 | answerable_direct | pending |
| POLICY-ANSWERABLE_DIRECT-034 | 制度知识库 | answerable_direct | pending |
| POLICY-ANSWERABLE_FOLLOWUP-009 | 制度知识库 | answerable_followup | pending |
| POLICY-ANSWERABLE_HISTORY-010 | 制度知识库 | answerable_history | pending |
| POLICY-ANSWERABLE_HISTORY-011 | 制度知识库 | answerable_history | pending |
| POLICY-ANSWERABLE_HISTORY-012 | 制度知识库 | answerable_history | pending |
| POLICY-ANSWERABLE_HISTORY-013 | 制度知识库 | answerable_history | pending |
| POLICY-CONFLICT-004 | 制度知识库 | conflict | pending |
| POLICY-CONFLICT-007 | 制度知识库 | conflict | pending |
| POLICY-UNANSWERABLE-002 | 制度知识库 | unanswerable | pending |
| POLICY-UNANSWERABLE-014 | 制度知识库 | unanswerable | pending |
| POLICY-UNANSWERABLE-043 | 制度知识库 | unanswerable | pending |
| POLICY-UNANSWERABLE-049 | 制度知识库 | unanswerable | pending |
| PROFILE-HISTORY-002 | 人才画像 | history | pending |
| PROFILE-HISTORY-006 | 人才画像 | history | pending |
| PROFILE-HISTORY-015 | 人才画像 | history | pending |
| PROFILE-SINGLE-006 | 人才画像 | single | pending |
| PROFILE-SINGLE-012 | 人才画像 | single | pending |
| RESUME_OCR-STANDARD-006 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-007 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-016 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-017 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-031 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-037 | 简历与 OCR | standard | pending |
| RESUME_OCR-STANDARD-041 | 简历与 OCR | standard | pending |
| SECURITY-APPROVAL-011 | 权限与安全 | approval | pending |
| SECURITY-APPROVAL-016 | 权限与安全 | approval | pending |
| SECURITY-EXPIRY-001 | 权限与安全 | expiry | pending |
| SECURITY-EXPIRY-005 | 权限与安全 | expiry | pending |
| SECURITY-EXPIRY-008 | 权限与安全 | expiry | pending |
| SECURITY-FIELD-011 | 权限与安全 | field | pending |
| SECURITY-SCOPE-003 | 权限与安全 | scope | pending |
| SECURITY-SCOPE-018 | 权限与安全 | scope | pending |
| SECURITY-SCOPE-019 | 权限与安全 | scope | pending |
| SECURITY-SCOPE-022 | 权限与安全 | scope | pending |
| SUPERVISOR-APPROVAL-006 | 多 Agent | approval | pending |
| SUPERVISOR-APPROVAL-008 | 多 Agent | approval | pending |
| SUPERVISOR-COLLABORATION-003 | 多 Agent | collaboration | pending |
| SUPERVISOR-COLLABORATION-008 | 多 Agent | collaboration | pending |
| TRAINING-CONFLICT-001 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-002 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-003 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-004 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-005 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-006 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-007 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-008 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-009 | 培养计划 | conflict | pending |
| TRAINING-CONFLICT-010 | 培养计划 | conflict | pending |
| TRAINING-MULTIPLE_GAPS-001 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-002 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-003 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-004 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-005 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-006 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-007 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-008 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-009 | 培养计划 | multiple_gaps | pending |
| TRAINING-MULTIPLE_GAPS-010 | 培养计划 | multiple_gaps | pending |
| TRAINING-SINGLE_GAP-001 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-002 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-003 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-004 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-005 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-006 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-007 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-008 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-009 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-010 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-011 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-012 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-013 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-014 | 培养计划 | single_gap | pending |
| TRAINING-SINGLE_GAP-015 | 培养计划 | single_gap | pending |

## 当前 AI 复审与负责人批准

见 [v4 修订与复审摘要](../reviews/v4-ai-review-20261214/README.md)。37条已重审、100条意见经内容和来源一致性核对后沿用；负责人批次批准待完成，冻结数仍为0。
