# M7 测试交接给 Antigravity

## 执行分工

用户于2026-12-16明确要求：以后测试任务由Codex整理交接文档，用户转交Antigravity执行。Codex负责实现、静态代码审查、共享契约与集成，停止自行启动新测试；后续自检也列入交接。测试完成前不得宣称验收通过。本文是可直接转交的完整测试派单。

## 当前代码与阻断

- 主仓：C:/Users/Windows/Desktop/TalentChain_AI_2026，codex/standard；S7-04前端1120d8d已合入为a93ac3a，执行前记录实际HEAD和git status。
- S7-01/02已完成项目内轻量联合检查，证据见acceptance-S7-01-02-20261216.md。原整库703通过/30跳过/1失败；该历史读取失败已修补后专项通过，最终头未重跑整库，不能改写为全绿。
- S7-03后端独立会话01a27db1-ba02-77c3-be1a-5c7d1669a987启动失败：workspace out of credits。尚未实现尾包，新steps/retests/effects端点当前不可当作已可用。Codex协调会话接续实现后，会补充实现提交与测试放行记录。**当前只可做前端受控回归；真实S7-03/E04/E06待实现提交后执行。**
- 原后端工作树和前端工作树均保留，测试不要在仍由实现者编辑的树内运行。与Codex确认稳定提交后再开进程；测试期间禁止修改被测源码。用主仓时先核对其无未提交改动，若有则只报告，不覆盖。

## 先读与红线

先读AGENTS.md、docs/00、06、相关01/03/07、DESIGN-HUB.md、DESIGN.md、tokens.css以及本目录README和首组验收记录。Standard迭代期，Models/Alembic/OpenAPI/生成TS为微观真理源。只用合成材料，零付费/外发，不使用冻结660调参，不改生产ACCESS_POLICY_ENABLED默认，不操作Lite/Dify/旧工作树/业务卷，不push或发布。

测试修补仅限测试夹具、定位器和证据脚本，仍须保留业务断言；如发现实际代码错误或共享契约缺口，报告Codex修复，不能删断言、改成skip、用Mock替代真实链或降低门禁。测试报告tasks/m7-handoff/testing-M7-results.md可由你写；不修改docs/00、04、05、Models、Schema、Tokens、锁文件、router、Context或共享配置。

## 环境与命令

PowerShell，每条命令显式工作目录。后端在主仓backend目录设置：

```powershell
$env:TC_STANDARD='m0'
$env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'
$env:PYTHONUTF8='1'
& "$HOME/.local/bin/uv.exe" run ruff check .
& "$HOME/.local/bin/uv.exe" run pytest -q --junitxml=../.standard-local/m7-antigravity-backend.xml
```

前端在主仓frontend目录：

```powershell
New-Item -ItemType Directory -Force ../.standard-local/build-temp | Out-Null
$env:TEMP=(Resolve-Path ../.standard-local/build-temp).Path
$env:TMP=$env:TEMP
pnpm lint
pnpm tsc --noEmit
pnpm test
pnpm build
pnpm exec playwright test
```

分别检查每条命令退出码，失败停止依赖步骤并保留日志；勿用分号串命令后只读取最后退出码。若需要依赖安装，先核对锁文件，仅frozen安装，不并发uv sync或改共享runtime依赖。已有esbuild临时文件删除Access denied问题：先使用上述已存在的临时目录，失败如实记录，不关闭压缩/替换依赖规避。

专项：

```powershell
# backend目录，S7-03交付并确认稳定后再执行
& "$HOME/.local/bin/uv.exe" run pytest tests/standard/S7-01 tests/standard/S7-03 tests/test_exam_training.py tests/test_standard_contracts.py tests/test_training_m7_contracts.py -q --junitxml=../.standard-local/m7-antigravity-focused.xml
& "$HOME/.local/bin/uv.exe" run python ../scripts/assessment_contracts.py --check
& "$HOME/.local/bin/uv.exe" run python ../scripts/training_contracts.py --check
# 真FastAPI/隔离SQLite/Edge，需已构建frontend/dist
$env:TC_ASSESSMENT_BROWSER='1'
& "$HOME/.local/bin/uv.exe" run pytest tests/test_assessment_browser_integration.py -q --junitxml=../.standard-local/m7-antigravity-browser.xml
```

后端整库需要Core时，先联系协调者安排资源预检/启停，不自行启停服务、迁移、读私有凭据或运行破坏性DDL。Coordinator记录服务ready后运行；没有服务的连接拒绝算环境失败，不能掩盖。新迁移必须协调者备份/校验后升级。真实竞争专项TC_ASSESSMENT_LIVE=1使用随机独立库/schema，需要协调者提供隔离运行方案；不要扩大std_app权限或回退共享业务表。此前实库竞争已有独立通过记录，可先检查实现是否改变再决定是否重跑，避免重复重型测试。

## 必验业务断言

1. E03同一task_id：L2/L4生成题型含客观/情景，题版匹配岗位/职级和知识点覆盖；重复题或覆盖不足拒绝。未审批不可答，HR经办不得自审，审批通过和业务生效分别记录。服务器锁时，刷新不重置；持久保存与CAS/幂等重放正确，断流不伪完成。超时与手交仅一报告/一成长事件，晚到客户端答案不覆盖存档。客观程序复算，主观逐题原量规和原作答引文；另一HR追加复核，旧报告不改。历史/来源撤权拒绝；旧未冻结本人开始/续答/保存/提交拒绝，但旧completed授权历史读取保留。正式等级须独立审批。
2. E06→E04使用同一候选人才：从保存的继任草稿重验来源→生成培养draft→独立HR审批→effective派发→唯一通知→员工本人学习打卡/测验→阶段完成→再次独立审批派发复测→答卷/复核→画像与成长台账及效果对照。不使用预先active/assigned夹具冒充整个审批链。
3. 真实有效报告才作基线；仅actual<target列缺口，缺失不补0。冻结课程版本、源报告版本、计划内容在审批/执行时重验，重复/撤权/版本变化不得继续旧任务。打卡与课程quiz不增加能力分，正式职级不自动改变。
4. 步骤完成须本人、已生效计划、同step/课程/人才的真实LearningRecord；expected_version/幂等键并发正确，409保留输入后重载。逾期提醒唯一。员工只能看本人计划/成绩/成长/效果，URL他人talent_id无效，切号/撤权立即清空，旧异步响应不得回填。
5. 复测草稿不直接assigned，仍走S7-01冻结和独立HR审批。effects逐维携带基线/复测测评、报告版本、卷版/量规/证据；同口径差值程序复算，跨卷/改量规/缺源/撤权必须不可比、delta=null，不从均分推断能力增长。

## UI与证据

仅桌面1920×1080、100%缩放；记录innerWidth/innerHeight/devicePixelRatio/visualViewport.scale，预期1920/1080/1/1。检查原进度卡、抽屉/雷达/成长视图与青脉小呱/Tokens，覆盖Loading、Empty、Thinking、Streaming、断流/中断、失败、冲突、恢复、撤权和成功。用真实浏览器检查，保存截图；S7-04受控响应spec不能称真实API联合通过。

报告逐条给：提交SHA、环境、命令原文、退出码、测试数/失败/跳过/未测、关键断言、日志/XML/截图绝对路径、Mock与真实传输边界、费用（实际为0才写0）、契约提案/问题。原失败保留，不用多轮统计拼成一轮全绿。新增用例没有跑、缺真实服务、供应商质量/660/生产性能未测均单列。最终结论由Codex按证据集成，不能擅自进入M8。
