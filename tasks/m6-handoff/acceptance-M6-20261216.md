# M6 集成与项目内轻量验收记录

2026-12-16，主协调独占共享契约、合并与基础设施；后端独立Codex线程01a27ca0-0c08-7650-9df6-e90a905a8ce7、前端Antigravity按01/02→03/04→05/06门禁完成交付。**S6-01～S6-06及E01/E02/E05完成项目内轻量验收。** 后端整库原轮有失败，修复后联合专项通过；不声称最终提交单次全量全绿，也不代表生产验收。不进入M7，不推送或发布。

## 六项范围与集成

| Task | 交付与关键控制 | 集成证据 |
| --- | --- | --- |
| S6-01 | 解析查重、独立HR审核后幂等合并、持久导入恢复、画像版本、标签审核/映射、多档案逐人证据问答 | 首组验收记录；919d3b3至588bcbe，9d97dcf补E01 |
| S6-02 | 上传恢复、标签二级治理入口、画像抽屉、2～3人证据对比、局部图 | cd7eeab、3e86b11与主协调修补；首组验收记录 |
| S6-03 | 不可变周期快照、编制与在职口径、缺依据不入格、校准追加历史及来源撤权 | 8e6dbc2、4613f21、f4fd9b7、0c395ec、374579b |
| S6-04 | 历史组织树、编制下钻、九宫格校准、受限AI建议入口与冲突恢复 | c463940、0c395ec；第二组验收记录 |
| S6-05 | 结构化资质、双向硬过滤/向量库、固定分项、两版权重试算、编制预警、继任草稿 | 80098a2、8be1d59、4cf8f4c、e85bb09、ad6f41d；共享5ec08d1/bb63227，完整JD投影b7bdb2d |
| S6-06 | 保留旧圆环排名，待核实/失败分列、权重对照、继任差距/准备周期依据、局部图与草稿 | 6e3cd4d、ad110bd；主协调补刷新找回及异步旧响应防护，最终40浏览器及三条真实API浏览器通过 |

正式匹配程序计算四分项，模型仅选择已授权事实的解释重点，不能覆盖分数、排名或证据。向量先硬筛、正向人才库/反向岗位库分别召回；完整JD SHA256校验旧投影，不用截断前缀。缺正权重分项则总分/名次为空，真实0与未知分开。试算重用同批冻结分项，不写正式权重/正式报告；正式有据报告绑定本次run_key，不拿历史最新报告兜底。

继任仅初筛与培养草稿：编制按实际在职归属，候选池不占编制，达标人数独列。逐维显示岗位目标与当前证据差值。没有获准同口径准备计划时周期为null。草稿保存/回读/同键重放均复验当前范围、源版本与字段可见投影；不创建TrainingPlan、审批派发、任命或正式职级调整。

## 已完成的连续链路与专项

- **E01**：真实FastAPI/隔离SQLite/受控模型，导入→重复→经办自审403→另一HR审批合并→重复审批409→再导入仍唯一主档、逐文件回执、唯一合并事件与向量。13项40.75秒，m6-e01.xml。并发/中断恢复、来源撤权、真实Core/Milvus/Redis独立Worker另列首组记录。
- **E05**：真实FastAPI/隔离SQLite/Edge，创建周期→查看缺依据→AI建议→校准→刷新历史；唯一历史、原快照65不变、校准82且正式L2不变。1项16.99秒，m6-e05-live.xml/png。实际MySQL/PG两独立sessions同版本竞争只有一个生效、另一个409，组织改名不改历史，真实0保留，1项4.97秒，m6-review-live.xml。
- **E02→M6 E06草稿段**：真实FastAPI/隔离SQLite，正式与模拟权重排名可复算且顺序变化，未达硬门槛者不排名；双向查询→继任→保存→同键重放唯一→GET恢复→源改409，正式权重/职级未变且无培训计划/审批。1项11.34秒，m6-e02-first.xml。完整到M7培养审批/派发/复测不在本轮。
- S6-05、E02、契约与旧回归联合35项79.70秒通过，m6-matching-final-focused.xml。草稿字段撤权补丁后S6-05+E02共13项38秒通过，m6-draft-access-retest.xml；真实AccessService/MaskRule/新JWT，未替换权限引擎。
- bootstrap全JD哈希与幂等专项1项10.78秒通过，m6-full-jd-bootstrap.xml。共享类型由matching_contracts.py生成并受漂移测试保护，Lite64条原快照保持；仅显式允许已批准的新增可选资质字段。
- 最终构建三条真API/Edge/隔离SQLite浏览器联合：`TC_MATCH_BROWSER=1 TC_REVIEW_BROWSER=1 TC_TALENT_BROWSER=1 uv run pytest tests/test_matching_browser_integration.py tests/test_review_browser_integration.py tests/test_talent_browser_integration.py -q`，3通过50.55秒，m6-final-real-browsers.xml。没有业务API路由替身；模型/向量等传输按隔离fixture受控替代，不混为真实供应商。实测1920×1080、DPR1、visualViewport.scale1，截图m6-e02-live-{ranking,weights}.png、m6-e02-live.png、m6-e05-live.png、m6-talent-live.png已检查。草稿刷新仅保存用户/岗位隔离的编号，内容必须GET重新鉴权；数据库唯一、无培训计划、正式权重/职级不变。
- 前端最后 `pnpm lint`、`pnpm tsc --noEmit`、`pnpm test`（32通过）、`pnpm exec playwright test '--reporter=list,json'`（构建在webServer中执行）通过。最终40通过/0失败/0跳过/0重试，171.34秒（约2.9分钟），m6-final-playwright-complete.log。`pnpm exec tsc -b`同样通过。真实API浏览器与此受控替身套件分别记录。

## 必须保留的失败与修复

首组全量666项639通过/26跳过/1失败，m6-first-full.xml；另一Worker全量677项649通过/26跳过/2失败，m6-s603-worker-full.xml（后端工作树）。真实HTTP断开后LangGraph提供方未关闭、共享增量端点清单漏项已由0c395ec修复并专项验证，原始全量不改写为全绿。

旧匹配首次回归3失败/9通过，m6-matching-legacy-first.xml：旧fixture只有裸画像无来源，M6拒绝假报告。已为三项补完成测评、当前索引和岗位向量哈希，保留原候选集合、top_k唯一报告、反向岗位库分数断言，随后联合35项通过。初版服务长行Ruff、expired ORM访问、字段授权过度拦截等修复见backend-progress.md，不隐去失败。

前端首次整套命令报告器参数解析失败；修正参数后又因主协调新增ErrorState错误属性构建失败，未执行测试（expected=0）。误读结果时曾短暂口头声称40项通过，已明确纠正；以末次实际日志为准。首次E02浏览器因此读取旧dist失败，m6-e02-browser-first.xml保留；不计为新UI联调通过。

构建修复后首套39通过/1失败，150.86秒（m6-final-playwright-fixed.log），以及两轮S6-06专项失败（m6-s606-selector-retest.log、m6-s606-precise-selectors.xml.log）均为模糊文本同时匹配提示与数值：`0 分`、`局部关系图谱`、`未派发`。改精确文本定位后，完整40项重跑通过，未移除业务断言。主协调修复草稿恢复ErrorState属性、异步旧响应防回填，并将侧栏空缺改为真实shortage_gap，不用target-qualified把未达标在岗误算空缺，提交ad110bd。

主仓末次全量697项：**668通过、28条件跳过、1失败**，842.62秒，m6-final-full.log/xml（进程起于ad6f41d）。失败test_position_access.py::test_denied_department_is_excluded_from_list_alerts_and_matching：新引擎硬编码HR/executive误拒M3自定义角色。后续修复/专项结果另列，原XML保留。本次进程加载之后才增加的浏览器测试、中文文案及授权修补不冒充该次全量覆盖；三真实浏览器及专项为独立证据。28跳过主要为opt-in临时Docker/双库、Graph、Edge及真实服务演练；本轮另已执行的Core/Worker/三浏览器按各自报告列示，不将全量跳过数改零。

最终修复提交**3d084fd**：角色白名单仅legacy模式；Access模式按具体岗位范围的当前grant/deny，保留账号启用、epoch、管理员限制。反向查询过滤被deny/已删除岗位，不让一个不可见岗位拒绝整次获准结果；直接访问deny岗位仍403。Worker先19通过/1新增反向失败，修复后20专项通过51.52秒，保留过程。主仓最终 `uv run --project backend pytest backend/tests/test_position_access.py backend/tests/standard/S6-05 backend/tests/test_matching_acceptance.py backend/tests/test_standard_contracts.py -q`：**30通过，63.85秒**，m6-final-access-integrated.xml；未修改旧岗位权限测试断言或改为skip。全backend Ruff通过，三份M6生成类型漂移检查通过，增量业务异步ORM、无手写业务SQL。无待批准契约提案。

## 基础设施与未测边界

MySQL0007、PG0010已在双库逻辑备份pre-m6-matching-20261216T043027Z后升级，Core双ready、Redis Streams交付/认领/确认及隔离检查通过。此前PG0006～0009各自备份升级记录见README。检查导出SHA、MySQL建表文本和PG归档目录，无恢复演练，不保证跨库同一时刻快照。首条尾包迁移命令漏Standard运行环境，被存储预检拒绝后修正；未放宽权限。用户批准停止龙族项目释放资源，未删项目文件或数据。

仅合成材料；外部付费供应商、真实OCR识别质量、660冻结集模型质量、生产性能/并发与完整生产门禁未验收。真实Core/Milvus/Redis、真实MySQL/PG并发和真API隔离SQLite浏览器是分开的证据，不称一次全Standard贯通；新图源本轮主要为受控传输，M5真实Neo4j结论保留。ACCESS_POLICY_ENABLED生产默认未变，Lite/Dify/旧标签/冻结集未改。结束需停止本轮服务、保留卷。

## 收尾结果

- 后端整库原轮697项668通过/28跳过/1失败；该失败修复后最终30项联合专项通过。最终头未再次整库重跑，不能合并多轮统计冒充全绿。
- 前端lint/tsc/tsc-b、32单测、构建及完整40项Playwright通过。
- E02真API浏览器和刷新草稿找回：最终三浏览器联合通过。
- 结束前Core双库ready及Redis/隔离检查通过；`scripts/standard.ps1 stop Core`成功，docker ps项目过滤无运行容器，卷保留。测试创建的随机合成fixture均按精确ID清理；未删业务卷、库或备份。
- 代码收口ad110bd、3d084fd；最终归档提交以Git日志为准。主仓提交后工作区应干净，后端/前端Worker独占交付已合入。未上线/推送/发布，不自动进入M7。
