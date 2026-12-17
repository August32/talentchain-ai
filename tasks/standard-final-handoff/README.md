# Standard 面试版交付

2026-12-17。本机可用的合成演示版，M8 六任务与必要 M9 已集成。用户授权轻量验收和连续收尾；原生产门槛未验收。前端最后部分由 Codex 接替，实际执行者不是 Antigravity。

## 直接使用

1. 双击仓库根目录 `start.bat`，默认 Core；打开 http://127.0.0.1:5173 。服务若已运行可直接访问。
2. 用 `D:/TalentChain-Standard/private/interview-demo.json` 的本地账号密码登录。凭据不入 Git；不要使用旧 Lite 快捷登录。
3. 结束双击 `stop.bat`，停止本项目服务并保留卷。需要真实 Dify 流程执行时用 `start.bat Workflow`；日常演示不要启用 Full。

账号用户名：admin_demo（管理）、exec_demo（管理层）、hr_demo（HR）、emp_zhangwei（员工）；额外独立审批 HR 为 synthetic.demo.hr_reviewer。仅本地合成数据，20 位人才。页面明确标注 AI 为离线规则输出。

## 五步演示

1. **HR 首页与人才**：hr_demo 登录，展示20人才驾驶舱、人才档案和岗位；保留管理层原首页、选定快捷问数与智能分析分栏。
2. **HR 问数/报告**：智能分析查看同口径图表并导出 Word；真实成功报告 task5 可在任务中心查看。本人/角色授权变化会重验。
3. **员工测评/培养**：emp_zhangwei 查看已完成 assessment3 的66.67分报告、已批准但未开始计时的 practice4（开始后有30分钟限制），以及从报告3生成并独立批准的 plan4。旧 seed 示例并非新冻结流程，请优先这组。
4. **流程与全局助手**：HR 的 AI 技能中心→流程版本与运行，查看版本1/2/3及成功 task16/19/22。要重新实际执行先启动 Workflow；输出仅草稿，业务发布仍要权限及显式确认，敏感写入仍走独立人工审批。
5. **管理员评测**：任务中心→AI评测管理；run1 是10项离线程序检查全过，run2 是660条全部未测，费用0/外部调用0，可比较/追踪/导出。不能解释为660模型质量通过。

## 实测与改动

- 后端：报告/流程鉴权锁、培养审批互斥与流程跨库锁顺序修复；独立 workflow Worker；显式隔离合成初始化与就绪保护。
- 前端：M8流程界面、M9评测管理、核心首页渐进加载与账号隔离去重；修复流程页签/评测外壳入口；无档案权时培训页不加载受限时间轴，已授权计划正常使用。
- 启动：start/stop.bat 接真实本机应用入口；追踪本项目PID及唯一编码命令，不杀未知进程；默认Core，不默认常驻Dify。Windows PowerShell5.1 JSON数组读取曾导致旧PID未识别，已修复并重新做真实restart验证。
- 配置：仅正常治理API添加合成HR流程管理角色与本人答卷字段可见性；不改生产默认，不自审、不放宽员工对象self范围。

验证：backend Ruff通过；11后端联合专项通过；frontend lint/tsc/53单测/build通过。build首轮系统Temp Access denied，独立Temp重跑成功9.87秒，大包告警保留。真实Edge1920×1080/100%四角色核心页面与3角色追加功能抽验均无pageerror；本轮不跑全量Playwright/最终头整库。

真实MySQL0007/PG0011 ready、Redis独立analytics报告Worker与Word下载通过；三项真实来源授权→队列Worker→独立Dify代码流程成功；真实客观卷、HR2审批、员工交卷及培养审批通过。收费模型0调用/0费用。

## 限制与证据

这是面试版轻量验收，真实模型/付费660、完整12链同次贯通、生产压力/P95/8小时长稳/Linux/全面灾备未验收。图谱按需，不代表本轮已复验。旧8失败/34跳过及分轮修复证据保留；不是单次整库全绿。Dify是真实引擎的无模型代码流，不是模型生成质量证明。

完整边界见 [08](../../docs/08-测试与评测报告.md)，启动/恢复见 [09](../../docs/09-部署与运维手册.md)。M8旧证据在 [M8记录](../m8-handoff/acceptance-M8-20261216.md)。本机原始JSON/截图/日志在 `.standard-local/interview/`（不入Git、不含公开承诺）；私有账号配置不要复制到公共报告。

复验脚本：`scripts/interview_browser.mjs` 四角色核心页面；`interview_ui_checks.mjs` 三角色真实功能；`interview_evaluation.py` 会新增评测运行；`interview_api.py` / `interview_workflow_samples.py` 会新增合成任务，非普通启动步骤。所有真实演示应保持本地，不公网发送业务材料。

当前无待批准契约变更提案；没有push/公网部署/付费调用，Lite及旧Dify业务实例未改。仅保留Core与正常应用进程，独立Workflow已停且留卷。

后续5元/30次真实模型小测已授权但被Standard独立凭据/已核价端点阻断，尚未外发；离线面试版仍可用。见[独立小测记录](../real-model-smoke/README.md)，不要把新增传输Mock测试当作真实模型通过。

用户补齐配置后的本批真实测试现已停止：10次调用、保守占用0.046517元；部分文本/测评未通过，不是全绿。正常演示仍为Core离线，plan5仅新草稿，详见[真实小批结果](../real-model-smoke/RESULTS-20261217.md)。
