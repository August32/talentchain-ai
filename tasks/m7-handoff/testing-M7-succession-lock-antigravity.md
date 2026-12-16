# M7 继任来源重验写锁复测（交 Antigravity）

工作目录：C:/Users/Windows/Desktop/TalentChain_AI_2026，分支codex/standard。先记录实际HEAD及工作区，保留全部旧报告/XML。本批Codex仅修改源码、阅读报告/XML，未运行任何检查或测试。结果写入tasks/m7-handoff/testing-M7-succession-lock-results.md。

## 实现与边界

- Context.skill新增record参数，默认True，原调用计数与限流行为保持；record=False仍检查技能存在及启用，仅不增加call_count，也不登记skills_seen。
- succession/get_draft传递record参数；training.evidence的独立来源会话显式record=False。保留真实匹配freeze/rollback、身份/范围/撤权/来源投影核对。不能通过提交外层事务、关闭autoflush或删掉来源重验来消除锁。
- 未版本化或当前内容与PositionVersion不符的继任岗位，培养入口明确409，要求先保存岗位版本再重新生成继任草稿。不会在培养入口隐式捕获新岗位版本后返回必然失效的计划，也不会修改历史snapshot_hash或删掉row_version/updated_at漂移守卫。正常岗位编辑已按既有接口捕获版本。
- 仅消除技能计数这一已证实写锁来源。受控模型执行工厂/预算本身可能持久写入，不能据此声称整个重验调用绝对只读；非Mock执行链若仍有锁或事务问题，记录真实失败交回Codex，禁止绕过M4网关。

## 夹具与必要回归

1. test_training_chain.py的_prepare_courses_and_job应在保存继任草稿**之前**通过现有capture冻结修改后的岗位并提交，模拟正常岗位保存。隔离测试已有该步骤。不得篡改保存草稿后的snapshot_hash，不得用mock替代succession/freeze。
2. 保留单独旧岗位用例：保存未版本化岗位的继任草稿后转培养，必须409（提示保存岗位版本/重新生成继任草稿），无TrainingPlan/审批副作用；通过正常岗位版本保存再重建继任草稿后可生成。不要将旧来源悄悄替换为新来源。
3. 完整HTTP E06→E04：同人才真实继任草稿→培养draft→独立HR审批/生效→本人学习测验/阶段完成→复测独立派发/作答/复核→同口径effects。须通过原先被锁阻断的生成和审批两条路径。
4. 在外层MySQL事务写入并flush（例如技能调用计数或审批）和PG事务写入并flush后调用prepare/validate：真实内部rollback保留；确认来源独立会话不修改skill_job_match.call_count、外层写入未被回滚且最终可提交。保留撤权/漂移拒绝。禁用skill_job_match后record=False仍须SKILL_DISABLED。另确认默认record=True仍计数，rate=True仍限流。
5. 如已有本地受控模型执行适配可不外发，覆盖该适配的来源重验；不能只通过mock模型声称M4持久预算链已验证。没有条件时明确未测。
6. 补E06真实浏览器桥接：保存继任草稿、点击转入培养、展示对应人才与来源、独立审批后本人学习/复测；复用test_training_browser_integration.py，不mock业务API。PC1920×1080、100%缩放，记录视口/截图。已有E04浏览器通过证据保留。

## 执行与报告

backend下设置TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime、PYTHONUTF8=1。uv=$HOME/.local/bin/uv.exe。

```powershell
& "$HOME/.local/bin/uv.exe" run ruff check .
& "$HOME/.local/bin/uv.exe" run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-succession-lock-integrated.xml
$env:TC_TRAINING_BROWSER="1"
& "$HOME/.local/bin/uv.exe" run pytest tests/test_training_browser_integration.py -q --junitxml=../.standard-local/m7-succession-lock-browser.xml
```

源码异常交回Codex；可在测试目录升级夹具/增加断言，保持原业务与安全断言。无前端源码变化时无需重复44项全前端。不得启停Core、迁移、外发或付费；Core实库/Worker仍单列待协调，不把SQLite通过当作实库锁验证。报告SHA、命令/退出码/XML、所有失败/跳过/未测、Mock/真实边界、费用及测试文件修改说明。M7仍待联合验收，不进入M8。
