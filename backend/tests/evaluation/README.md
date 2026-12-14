# Standard 评测基线

在 backend 下运行 uv run pytest tests/evaluation。评分通过独立的 D:/TalentChain-Standard/evaluation/runtime 调用 DeepEval 4.3.7，环境依赖锁位于 scripts/evaluation/uv.lock。运行目录使用临时目录，清除模型凭据、禁止网络连接，不访问 Lite，也不初始化模型裁判。

manifest.json 冻结非模型基线、调试集和覆盖率模块清单的摘要。冻结基线有 10 个确定性案例，包含 Lite SQL 安全逻辑与 Standard 质量规则。调试集单独保存函数限制案例。两集合的案例、来源组和输入不能重叠。摘要变化、空集、漏项、未知适配器及错误输出均导致检查失败。范围清单仅冻结计算覆盖率的文件，不声明已达到覆盖率目标。

这 10 条基线不计入正式的 660 条模型验收样本。正式样本分层目标保存在 manifest.json。目前已在 candidates-v4 下修订 660 条合成候选，candidates 保存原 v1、独立来源材料及 45 份文本 PDF 和 25 张扫描 PNG，参考标签另存，不导入业务检索。候选按固定模板与参数生成，尚待各能力的适配器核验、AI 代审问题关闭与负责人批准，2026-12-14 负责人批准采用 v4 并冻结 660 条；真实模型已执行数为 0。review_plan.json 列出分层抽检及必须逐条复核的案例，未预填通过。不能用本地基线的通过率代表模型输出质量或真实企业效果。

在仓库根目录可运行 scripts/checks/daily.ps1、milestone.ps1、release.ps1。日常执行代码、单元与浏览器检查。里程碑先核验已运行的 Standard Graph 服务，然后开启真实服务演练。脚本不启动基础设施，不停止其他项目，也不触发模型费用。Playwright 使用 1920×1080、100% 缩放并构建生产预览。每次检查在 .standard-local/checks 下保存提交号、步骤退出码和日志。

发布检查还要求 .standard-local/release-evidence.json 提供与当前提交一致的 AI 代审及负责人批准记录、各门禁的证据路径与 SHA-256、660 条模型案例的实际完成数及覆盖率分子分母。缺失、失败或未测项目会阻止发布检查。该文件由后续实测、AI 代审与负责人批准形成，不预填成功状态。发布检查仍只验证证据，不执行部署或代替人工发布决定。

候选生成器为 build_candidates.py，使用 Standard Python 运行。默认目标已有候选时拒绝覆盖，可通过 --output 指定仓库内的新目录重建。重建后须重新核对来源、资产摘要和参考事实，不自动沿用旧复核结论。

当前审阅入口为 candidates-v4/review_summary.md。audit_candidates.py 使用独立于生成器的规则从来源材料重新计算参考答案，只报告程序核对结果，不执行模型推理或人工签名。v1、v2、v3 与 v4 是同源修订，禁止将祖先版本用作调参集而将后代用作验收集。

复核抽样可用 review_candidates.py --directory tests/evaluation/candidates-v4 --verify 核对，生成新计划时使用 --directory 指向新的候选目录。脚本拒绝覆盖已有计划。实际复核结果另附，不修改固定抽样计划。

对 Lite 的新增主控、GraphRAG、扩展授权和模型路由基线记为不适用，这些功能的 Standard 验收继续由各自阶段承担。

候选 v3 只修订五条主观题的业务内容，补充具体场景、0/1/2 分锚点、作答原句、总分和扣分反馈。v1、v2 均保留。评分检查仅核对结构、引文和合计，语义评分合理性按 07 §4.3.1 由 AI 代审并由负责人批准采用。

104 条材料可从 candidates-v4/review/README.md 进入，checklist.md 提供摘要，十类明细保留输入、参考结果、禁止行为、来源和授权快照。旧人工填写表作为历史材料保留；当前按 07 §4.3.1 分别保存 AI 逐条意见和负责人按批次批准记录，不编辑固定抽样计划。25 张原 PNG 已由当前 AI 助手逐张视觉转录比对，记录在 reviews/scan-visual-20261214.json，阅读表为 candidates-v4/review/scan_visual.md。只核验清晰合成图片的字段，不代表 OCR 接口、噪声或复杂版式验收，不代替人工签名。

当前复核门禁为“AI 代审＋负责人批准”，规则见 docs/07 §4.3.1，流程批准及待办状态见 reviews/review-gate-policy-20261214.json。负责人为用户本人，可按报告摘要、问题关闭情况和未测边界批准明确批次，不必逐条重审。原 manual_review 发布证据项标识保留，承载 AI 代审与负责人批准的组合证据。旧报告中的 human_review_completed=false 如实保留，不翻写为真人审阅完成。v3 发现的 37 条问题已在 v4 修订并由 AI 复审，v4 已获负责人批准并冻结 660 条。当前状态见 reviews/v4-ai-review-20261214/freeze-state.json；原待批准记录作为历史快照保留。旧材料反映生成时的规则，发生冲突时以新规则和新增批准记录为准。业务 HITL 和人工发布规则不变。

v4 仅修改已批准的37条业务内容：15条审批描述、15条字段读取描述和7条制度冲突的共同附件，其他623条内容保持一致。新审阅入口为 reviews/v4-ai-review-20261214/README.md，修订完成时的历史状态为同目录 approval-state.json，当前冻结状态为同目录 freeze-state.json；review-gate-policy-20261214.json 保留流程批准时的历史快照。本次重新审阅37条，验证另外100条的内容与来源不变后沿用其意见，共137条，覆盖原104条及额外33条受影响案例。用户“批准并解决”作为采用v3意见及修订授权记录，不自动继承为新v4批次批准。模板文案、字段动作、来源一致性与共同附件完整性已加入程序检查，仍不代表通用自然语言语义校验或真实服务验收。

v4修订入口为 repair_review_findings.py，拒绝覆盖已存在的版本；按固定计划构建阅读材料后，AI复审与负责人批准记录保存在独立目录，不预填通过。新回归已在 ./scripts/checks/milestone.ps1 全量通过（后端178项、前端17项、Edge12项）。

当前正式参考快照版本为 model-v4-20261214。model_frozen.jsonl 保存660条，model_sources.jsonl 保存1837条来源，model_freeze.json 记录负责人批准、原候选、AI报告、固定抽样、修订清单及70份附件的摘要。原候选不覆盖，冻结行只将 split 改为 frozen、review_status 改为 ai_review_owner_approved。owner-approval.json 保存用户批准的范围，未把AI代审记为逐条人工执行。

在 backend 执行 uv run python tests/evaluation/frozen_model.py，可核对快照、批准范围、AI复审覆盖、来源和附件；baseline.py 及本地三级检查也调用该校验。即使重算外层摘要，参考内容变动、漏条、错分层、批准范围不符、缺复审、修改附件或调参集混入冻结家族均会拒绝。该校验是可复现的工程约束，不是密码学身份认证，批准依据保存在对话与Git历史。

当前只有非模型 development.jsonl。模型调参与冒烟小集尚未准备，model_development.jsonl 不存在；不会将其缺失报告为已完成隔离。新增模型调参集时检查案例ID、输入和受保护的v1～v4来源家族，仍需按07另核语义近重复。本轮未建立真实模型适配器、未执行模型或裁判调用，实际效果、费用、延迟和正式评分均未测。冻结不等于通过M2或发布验收。
