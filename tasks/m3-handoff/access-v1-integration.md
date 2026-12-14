# S3-01 权限契约接入说明

2026-12-15。当前工作只硬化 S3-01 的共享边界；尚未实现在线授权服务，不宣布 S3-01/S3-02 或 M3 验收。原验收报告 A01～A05 保持未关闭，A02 的主会话 Schema 已收敛，前端适配和真实接口一致性仍须复验。

## 真理源与校验入口

- 请求、响应和枚举：`backend/app/schemas/access.py`。
- 方法、路径、请求/响应类型与条件头清单：`backend/app/schemas/access_contract.py`。
- JSON Schema：`backend/tests/standard/S3-01/access-contract.json`。
- 前端类型：`frontend/src/types/access.ts`，由 `scripts/access_contracts.py` 生成，不手改。
- Standard Python 执行 `scripts/access_contracts.py --check` 检查漂移；不带参数重生成。原 M1 快照不重写。离线 Schema 在专用测试应用生成 OpenAPI 组件，不注册生产空接口。

## 对 Worker 提案的收敛

| 项目 | 已硬化的边界 |
| --- | --- |
| 资源与动作 | 枚举及 `RESOURCE_ACTIONS` 白名单；未知或不匹配组合拒绝 |
| 六类范围 | self/dept/dept_tree/selected_depts/project/all；目标只支持 department/project，须与规则范围匹配，不能重复 |
| 角色绑定 | self/dept/dept_tree/all；指定部门/项目目标留在规则上，有效范围为绑定与同一动作规则的交集，禁止跨动作拼接 |
| 角色身份 | code 创建后不改；四预设不可伪造创建，不能禁用或删除四预设的服务端保护仍须实现。现有 Role 没有 display_name 列，不接受并静默丢弃该输入；界面显示预设中文名，自定义角色使用 code。若需独立可编辑名称，由主会话另加存储迁移后扩展 |
| 字段场景 | page/model/export/approval/log；字段以现有业务列为白名单 |
| 遮盖强度 | reveal < partial < hide，多角色采用适用的最严规则；partial 只允许 phone/email；原始存储路径始终 hide |
| 遮盖结果 | 标量隐藏为 null，列表/对象隐藏为空容器；模型输入、原文附件与嵌套自由文本须在服务端单独拦截，不能只改顶层展示 |
| 脱敏维护 | `GET/PUT /admin/mask-rules?role_id=...`；PUT 完整替换该角色规则集，If-Match 对应角色 row_version，规则行版本不能代替集合版本 |
| 限时快照 | resource/object_ids/actions/scenarios/fields；首批仅人才档案 page/read，字段逐项列出，附件/导出/模型没有隐含放行 |
| 时间及用途 | 带时区 ISO 时间转 UTC；起点包含、终点不包含；批准和读取时再次按服务端当前时间检查，精确匹配规范化用途。本轮没有新增未锁定的最长授权时限 |
| 批准主体 | 管理员申请；HR 负责人或管理层须有有效批准动作和对象范围，普通 HR 不因原角色自动成为负责人；禁止自审、本人改角色提权或通过修改角色规则绕过限时门禁 |
| 明确拒绝 | 明确 deny 优先；临时批准不覆盖其他明确拒绝、对象范围或更严格字段规则。管理员缺少敏感权限是默认拒绝，不应初始化成永远无法通过临时批准的全局 deny |
| 敏感读取 | 独立 `POST /access-grants/{id}/read`，请求带 object_id/purpose，返回有界 values、期限与 server_time；不把新视图冒充旧 GET /talents/{id} 响应，不在 URL 暴露用途 |
| 对象选项 | `GET /admin/access-choices?kind=department|project|talent&q=...&page=...&page_size=...`，受服务器当前空间与权限过滤；返回 object_id/label。live 禁用固定合成常量兜底 |
| 角色绑定列表 | 独立分页 `GET /admin/users/role-bindings`，不把账户绑定夹进角色分页 |
| 条件写入 | 清单内创建/修改/决定要求 Idempotency-Key，更新和决定另须 If-Match；按空间、主体、方法、规范路径及请求摘要绑定，先复权再回放，仍需 MySQL 同事务持久回执，不能只保存在 Redis |
| 身份代次 | JWT 增可选 auth_epoch，仅解析层向后兼容；新增受限入口拒绝缺失或过时代次，不回退为 1；新登录须由服务器读出已初始化代次，不能接受客户端指定 |
| 能力发布 | 仅真实接入全部就绪后发布 access:v1 标记和对应 nav/action；没有任何 nav 权限与旧服务不支持新协议须区分，失败不回落到旧角色权限 |

表中未在 Schema 直接表达的授权语义是实现必须满足的验收条件，不能据此声称已经实现。授予字段不自动解除显式遮盖规则；审批人身份、成员有效期、对象存在性、数据空间、授权代次、幂等与自提权必须查当前权威记录。

## 后端只读复核补充

独立后端会话已复核上述草案，确认以下实现口径；这些要求仍须落成服务逻辑和测试，不能仅因写入本说明就记为完成：

- 管理员身份看当前权威用户记录与有效绑定，不能只看 JWT 主角色。即使兼有业务角色及 sensitive allow，敏感读取仍需临时许可；专用 /read 同时检查当前对象的 read 和 read_sensitive_detail deny。每条 deny 也先与其角色绑定范围相交。
- 区分缺省未许可与显式字段规则：有效临时许可可补足其列出的 page 字段缺省许可，显式 partial/hide 仍生效；无关角色的 reveal 不得扩权。管理员初始化不靠全局显式 deny/hide 表达默认敏感门禁。
- HR 负责人采用系统保留的 hr_lead 角色：由受控初始化创建，普通自定义角色接口不能创建、重命名或伪造该身份；必须同时有有效 hr 身份绑定及该负责人绑定。管理层须有有效 executive 身份绑定。两者都须匹配 access_grant/approve 及每个人才对象范围。初始化不把所有 HR 自动标为负责人，实际任命和旧权限矩阵由主会话回填流程提供。
- partial 算法：phone 仅对 11 位纯数字保留前三、后四，中间替为四个星号，其他格式返回三个星号；email 仅对含一个 @、两侧非空且无空白的字符串保留本地部分首字符及域名，中间用三个星号，其他格式返回三个星号；空值保留 null。自由文本与嵌套数据不能套电话部分遮盖算法冒充完整脱敏。
- 禁止修改本人角色绑定，以及通过修改本人已绑定角色的规则或遮盖配置给本人提权。父集合版本须显式递增，与子表变更、授权代次、审计和成功幂等回执在同一 MySQL 事务提交。已有唯一键的软删除记录应复活或采用明确替换策略，不能直接重复插入同一绑定或遮盖键。
- 后端建议的持久回执须绑定服务端空间、主体、方法、规范路径、键摘要及请求摘要，并记录原结果类型/ID/版本和保留时间；不得直接回放过时的授权有效标志、动作或 server_time，也不得缓存敏感读取正文。PostgreSQL 执行回执不能替代 MySQL 授权写事务的回执。主会话已提供 governance.AccessMutationReceipt 与 0003_mysql_access_receipts，服务可直接使用。

## 仍由主会话负责的接入

1. 主会话已增加 AccessMutationReceipt 与 0003_mysql_access_receipts，四项原子性/隔离测试和实库双路径迁移通过，Standard MySQL已升级。只在业务写入成功的同一事务记录；intent_hash 使用已有 Intent.fingerprint 绑定上下文，request_digest 还须绑定规范化条件版本，mask-rules 路径须绑定 role_id。结果仅存类型、ID、版本，重放先复权再读当前视图。未启用自动清理，expires_at默认null保留唯一性，不允许到期后把原请求当新操作。角色规则/负责人初始化和有效权限回填比对仍须主会话提供，禁止新旧权限相加。
2. 将后端独占服务接入安全上下文、既有查询/输出/模型/导出/审批入口、任务恢复及组织/项目变更。路由注册、capabilities、依赖锁仍由主会话维护；不提前开放尚未实现的 M4/M5/M8 能力。
3. 前端使用共享类型，内部视图若保留不同名字必须显式适配并有断言；A03 的到期清理/延迟响应隔离、A04 的统一路由守卫、A05 的真实选项需要分别实现。
4. 双库真服务验收前不合并 Worker 的未完成业务代码。所有角色/范围/字段/期限的拒绝分支、旧 JWT/缓存/任务及失效详情需要真实接口证据，合成浏览器响应只证明界面行为。

本说明是现有已批准需求的接入记录，不新增技术栈、付费调用授权、业务审批豁免或发布授权。
