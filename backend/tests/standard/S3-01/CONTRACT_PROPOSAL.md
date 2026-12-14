# S3-01 契约与接入差异提案（待主会话硬化）

基线 c1c9e33。本文只提出契约，不是线上接口说明。现有四预设标识和登录响应保持兼容；本 Worker 未注册接口、修改共享模型或开启 capabilities。

## 现有缺口与建议决策

1. `UserRoleBinding.scope_type` 与 `RoleRule.scope_type` 同时存在，但绑定没有目标表。建议有效范围为绑定范围与同一动作规则范围的交集；绑定暂只允许 self/dept/dept_tree/all，selected_depts/project 只放规则中。禁止跨动作拼接允许范围。显式 deny 优先，允许范围并集。切换到新绑定前回填并比对旧权限，禁止新旧相加。
2. `RuleTarget.object_type` 没有枚举。建议仅 department/project，分别配 selected_depts/project；其他范围 targets 必须为空。项目必须同时核验当前用户关联人才和对象的有效项目成员关系，含日期、软删除、项目状态；跨 MySQL/PgSQL 失败时拒绝。部门树断链或循环拒绝。
3. `MaskRule.method/scenario` 没有枚举、实体字段白名单或严格度。建议场景 page/model/export/approval/log，方法 reveal/partial/hide（hide 最严）。未许可字段默认 hide，多角色取最严；partial 仅白名单字符串字段，固定遮盖算法由主会话硬化。嵌套履历、原始简历、自由文本/附件可能含同一敏感值，不能只过滤顶层字段。管理员不因运维角色获得敏感详情；有业务角色的管理员是否仍强制申请，建议所有管理员敏感读取均要求限时授权。
4. `AccessGrant.scope_snapshot` 是无类型 JSON，不能安全读取。建议限时只读授权快照严格为 resource、object_ids、actions、scenarios、fields；actions 首批只 read，下载/导出/model 必须单独允许，不能隐含。purpose 精确匹配、starts_at <= now < expires_at、撤销即时失效；显式 deny 仍优先，不得绕过范围和字段限制。
5. 没有 HR 负责人标识。建议独立自定义角色 hr_lead 加访问批准动作，普通 hr 不可审批；executive 也须明确有效批准动作及申请对象的管辖范围。申请人必须是管理员，禁自审且禁止角色配置给本人提权；申请后不能变更快照再沿用旧批准。角色/授权状态枚举、最长授权期、审计持久化、幂等记录存储需主会话决定，不自行引入表。
6. `CurrentUser` 无 auth_epoch；capabilities、tasks/ledger 缺记录都退回 1。建议令牌增可选 auth_epoch 声明；新会话携当前代次，旧令牌缺声明不可访问新增受限入口（旧登录 JSON 外形兼容）。角色、字段、组织、项目、授权撤销变化与受影响主体代次递增绑定事务。到期仍每次查时间，不能只依赖代次。跨库项目变更先持久阻断旧范围，再变更并刷新；缓存 TTL 不超过最早授权到期，缓存命中、流式输出与任务恢复同样重验。

## 最小请求/响应建议

所有路径相对 /api/v1，均待注册。通用信封沿用05；新ID为安全整数；禁止 extra 字段。GET 列表采用 items/total/page/page_size。创建和决定携 Idempotency-Key，版本更新与决定携 If-Match，重放先重新授权。写响应带 row_version，详情 ETag；缺参数40001，禁止40301，版本或同键异参40902，依赖50302。幂等落库不能只用Redis。

- `POST /admin/roles`：`{"code":"dept_reader","rules":[{"resource":"talent","action":"read","effect":"allow","scope_type":"selected_depts","targets":[{"object_type":"department","object_id":12}]}]}` → `{"id":21,"code":"dept_reader","is_preset":false,"status":"active","row_version":1,"rules":[...]}`。PUT /admin/roles/{id} 同结构（code是否可变由主会话锁定），不能删除四预设标识。GET 返回同视图。
- `PUT /admin/users/{id}/roles`：`{"bindings":[{"role_id":21,"scope_type":"all"}]}` → `{"user_id":31,"auth_epoch":8,"bindings":[...]}`。目标user行版本作If-Match，完整替换；不同用户代次不能表示单一角色版本。
- `PUT /admin/mask-rules`：`{"rules":[{"role_id":21,"entity":"talent","field_name":"phone","scenario":"export","method":"hide"}]}` → `{"rules":[...],"affected_user_ids":[31]}`。缺全局规则集版本容器，建议改为按角色更新，If-Match绑定角色row_version；需主会话明确是否调整05拟议路径或增加role_id查询参数，禁止无条件覆盖全局列表。
- `POST /access-grants`：`{"purpose":"核查履历","scope_snapshot":{"resource":"talent","object_ids":[101],"actions":["read"],"scenarios":["page"],"fields":["work_experiences"]},"starts_at":"2026-12-14T08:00:00Z","expires_at":"2026-12-14T09:00:00Z"}` → `{"id":51,"applicant_id":1,"approver_id":null,"purpose":"核查履历","scope_snapshot":{...},"starts_at":"...","expires_at":"...","status":"pending","revoked_at":null,"row_version":1,"actions":["revoke"]}`。
- `POST /access-grants/{id}/actions`：`{"action":"approve"}`（reject/revoke 同路径，理由字段是否落审计由主会话锁定）→ 同详情视图。身份和批准人只从服务器取；approve/reject仅pending，revoke可pending/approved，重复请求幂等回读，竞争决定冲突。
- `GET /capabilities` 仍只有 features/actions 数组，不添加假的权限快照。主会话决定菜单/按钮动作目录和 access 功能标识，仅真实接入完成后开放。

## 主会话拥有的必要接入点

- schemas/standard.py、共享TS：硬化上述枚举、严格请求/响应、资源动作字段白名单与快照；models/迁移仅在既有列不能表达可靠幂等/版本时由主会话评审。
- core/security.py、services/context.py、api/v1/capabilities.py：当前代次、有效绑定、敏感默认拒绝，清除旧单角色授权扩大路径。auth.py允许Worker修改，但依赖共享身份硬化后才能动，当前不改。
- org_service.py、组织/账号写入口与项目成员写入口：受影响用户代次递增、防止自提权。登录/账号切换后的客户端缓存清理由前端负责。
- 既有人才列表/详情、统计总数、talent_service.py、kb_service.py、report_service.py、ask_data.py、approval快照、AI输入/调用审计、tasks/ledger.py及Worker：同一服务端策略逐入口重验，分页前过滤，输出前遮盖。不得只给新管理页面过滤。
- M4记忆/主控/模型路由、M5检索/图谱、M8导出/MCP/Dify按各自任务接入，同一对象及来源逐项复验。本轮只交接要求，不声称这些增量已覆盖。

## 必要机器校验与当前实现边界

共享硬化需OpenAPI/TS样例一致、旧64操作兼容、拒绝非法scope-target/method/场景、四角色和自定义组合、跨动作不借范围、deny优先、管理员默认拒绝、HR普通角色不能批准、禁自审及自提权、幂等竞争、字段跨五场景、过期边界、撤权旧token/缓存/流/任务、部门/项目移除、真实双库失败关闭、列表总数和所有旧入口复验。

当前仅提供内部六范围匹配、已匹配规则效果合并、授权时间窗检查和异步ORM代次校验/递增。它们不构成完整授权服务：没有解析绑定/targets/快照，没有遮盖算法、批准流程或路由。不能用原语单测替代上述集成验收。SQLAlchemy SQLite测试不证明MySQL锁或跨库并发语义。Standard基础设施未自行启停；实库门禁需主会话协调测试窗口。S3-01尚不能标记完整验收，不进入S3-03。
