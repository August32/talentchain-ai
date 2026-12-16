# S8-01 后端进度

基线2924e77，codex/m8-backend；仅S8-01获准。根目录无README.md，已读tasks/m8-handoff/README.md与AGENTS入口及00/01/03/06/07相关规范、M7验收、当前模型与analytics_m8契约。

## 实查差距
- dashboard/metrics及exports创建/下载是503占位；stream拒绝scope/previous_message_id。
- Vanna已有只读PG、SQLGlot递归范围注入、一次脱敏修复与M4网关；未有程序口径复算。
- 历史问数读取缺少来源重验；同步报告保存磁盘文件但只返回字节，存在无主文件。
- 共享ledger只接受backup/verify/restore_drill/expire，授权为admin operations/manage；不能直接复用此策略替代analytics/export。

## 共享接线精确提案（待协调者接入）
1. tasks ledger/worker新增analytics_export分支，按原actor/auth_epoch重新构造Context，校验analytics read+export和消息来源；plan绑定session_id/message_id/query_id/format/title及请求hash，使用actor+Idempotency-Key唯一任务键，冲突409。禁止借用operations/manage管理员权限。
2. 调用独占services/analytics报告处理器，目标PG ExecutionReceipt按execution_key幂等；任务回执result_refs仅存授权下载URL，不公开存储路径。下载/重放重验actor、scope、source/query版本，撤权清文件/正文/图表。
3. chat_service.begin在ask_data装配history前调用独占analytics历史重验器；streaming.persist即使legacy也保存analytics_source。当前仅access非空才保存source。SSEChartDataPayload若忽略额外字段须保留analytics_result附加数据（README允许，但当前类型未显式声明）。

费用0；无外发/服务启停/迁移/push/部署；未推进03/05。当前不是完成交付。
