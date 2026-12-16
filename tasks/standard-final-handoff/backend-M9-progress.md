# S9-01 后端进度

已干净fast-forward到550076b并读取M8面试版验收。仅S9-01，独占evaluation服务/API/轻量worker/专项，无共享资产变动、无660执行/费用。

存储无需改模型：独立EvaluationBase SQLite默认D:/TalentChain-Standard/evaluation/interview.db，create_all仅此引擎。DatasetVersion/EvalCase只登记案例ID/分层/源hash，不复制660输入或参考。EvalRun保存真实离线模型/模板hash/索引/代码HEAD，EvalResult追加attempt_no且不覆盖原结果。使用基线DatasetVersion.strata内私有requests元数据映射请求hash→run/attempt，在SQLite写锁事务中与run/results原子提交（ORM UPDATE获得写锁，无裸SQL），避免跨库半提交或新共享字段。MySQL仅已有PromptVersion保存evaluation_only偏好，不激活/覆盖生产模板。

接口沿用operations/read/manage全局授权；普通HR/employee拒绝。导出application/json附件+Content-Disposition，白名单仅案例ID/状态/分数/通用原因/版本/计数/费用，绝不导出冻结输入/参考/证据。冻结660全not_run、executed=0、cost=0、external_calls=0；明确非模型效果评测。先执行当前专项与必要FastAPI，不整库。
