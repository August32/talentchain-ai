# S9-01 后端进度

已干净fast-forward到550076b并读取M8面试版验收。仅S9-01，独占evaluation服务/API/轻量worker/专项，无共享资产变动、无660执行/费用。

存储无需改模型：独立EvaluationBase SQLite默认D:/TalentChain-Standard/evaluation/interview.db，create_all仅此引擎。DatasetVersion/EvalCase只登记案例ID/分层/源hash，不复制660输入或参考。EvalRun保存真实离线模型/模板hash/索引/代码HEAD，EvalResult追加attempt_no且不覆盖原结果。使用基线DatasetVersion.strata内私有requests元数据映射请求hash→run/attempt，在SQLite写锁事务中与run/results原子提交（ORM UPDATE获得写锁，无裸SQL），避免跨库半提交或新共享字段。MySQL仅已有PromptVersion保存evaluation_only偏好，不激活/覆盖生产模板。

接口沿用operations/read/manage全局授权；普通HR/employee拒绝。导出application/json附件+Content-Disposition，白名单仅案例ID/状态/分数/通用原因/版本/计数/费用，绝不导出冻结输入/参考/证据。冻结660全not_run、executed=0、cost=0、external_calls=0；明确非模型效果评测。先执行当前专项与必要FastAPI，不整库。

## S9-01 最终交付
实现文件：api/v1/evaluation.py、services/evaluation/{__init__,store}.py、workers/evaluation/__init__.py、tests/standard/S9-01/test_evaluation.py。无共享模型/Schema/路由/锁/冻结资产改动，不需要新字段或迁移。

功能：datasets/runs列表与详情、幂等创建、失败案例追加attempt重放、同数据集/分母比较、cancel未执行运行、脱敏JSON附件、仓库YAML模板SHA256列表、evaluation_only偏好版本持久化。10题使用既有baseline.validate/canonical/actual真实执行SQL守卫与质量规则；不调用DeepEval模型或外部传输。model-v4-20261214 660仅not_run，输入/参考/证据不复制到独立库且不通过任何接口导出。计数严格total=executed+untested、passed+failed=executed，费用和external_calls均0。

接口对接：export动作返回application/json及Content-Disposition: attachment; filename=evaluation-{id}.json，无业务错误信封混入。prompt_version默认repository（绑定所有源模板hash），持久化新偏好可传id:<真实PromptVersion id>；源YAML列表高位稳定ID仅展示，不是可激活的生产Prompt ID。新偏好status=evaluation_only，源列表status=repository_readonly，未覆盖/激活生产模板。model_version只允许offline-no-model，index_version只允许offline；code_version由实际Git HEAD记录（请求可默认working-tree），重放实际HEAD也保存于私有请求元数据/后续详情limitations，不冒充真实模型质量。

隔离：独立EvaluationBase四表默认D:/TalentChain-Standard/evaluation/interview.db，测试注入随机tmp目录，未将评测表创建在MySQL/PG业务库。SQLite ORM UPDATE获得写锁后，DatasetVersion.strata私有requests与Run/Result同事务提交；同键异内容409，原结果行保留。全局operations/read/manage，普通HR/employee无权读取；无真实660输入/参考、业务敏感数据或原异常消息输出。

验证（backend目录，TC_STANDARD=m0，UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime）：
- uv run ruff check . -> exit0，All checks passed。
- uv run pytest tests/standard/S9-01 -q --tb=short -> exit0，4 passed,1 warning in26.81s；vanna/Pydantic弃用warning及pytest_asyncio loop scope提示保留。
- git diff --check -> exit0。
专项为真实FastAPI HTTP/临时SQLite异步ORM及真实10题程序执行；失败重放用受控单题失败注入验证旧尝试不覆盖，660测试将执行适配器替换为一旦调用即报错，仍成功登记660未测。没有实栈Evaluation UI浏览器/真实模型/生产性能声明。未重复整库，原整库失败保留。

恢复说明：上轮采样结束后会话中断，本轮尝试回收旧进程82633返回Unknown process id，无法取得旧测试结果；可见工具记录没有明确quota错误回执，因此不推断额度错误原因或把旧轮计为通过。本轮一次完整专项结果如上、进程已退出，无遗留后台。费用0，无服务启停/依赖安装/push/部署。待协调合并与前端S9-02联合检查。
