# M3 项目内轻量功能验收

验收状态：通过本轮项目内轻量功能验收。代码基线 `1e066ec`；未批准或执行生产上线。

## 授权和范围

用户明确授权“继续，验收完再停下来，验收的时候可以轻量验收”。按已锁定的 M3 S3-01～S3-06 顺序完成开发，采用相关专项、一次普通全量回归、关键临时双库链路和真实 Edge 检查。不重复执行上一基线已通过的全部备份/投影/质量演练，不将跳过项补记通过。

本验收面向单机 Standard、合成数据、项目内功能，不是生产上线批准，也不替代真实模型评测、目标并发、生产部署、外部存储切换和后续 M4～M9。Lite 标签、已有 Dify 环境、M1 原始快照、锁定决策和660条冻结资料不改，未调用付费模型。

## 交付与结果对应

| Task | 已实现的用户行为 | 关键证据 |
| --- | --- | --- |
| S3-01 | 当前角色/范围/场景授权，限时申请与撤权；旧账号、技能、培训和知识库替代入口复权；员工公共制度与本人业务规则分别约束 | 既有完整门禁424项；后续439项普通回归；员工31项专项与临时双库4项 |
| S3-02 | 能力握手后加载业务、自定义角色导航、账号切换清理、授权自然到期与撤权清理 | 既有19项Edge及access-live记录 |
| S3-03 | 不可变模板版本、顺序节点、全员/任一会签、禁止自审、HR节点、退回/撤回、微调新版本、超时只提醒、幂等决定、终审任务与事件同事务；独立Worker以PG执行回执去重 | reviews专项；reviews-real-final.log；旧HITL/测训回归 |
| S3-04 | 分栏审批、受控差异、节点进度、只读与可编辑字段、培训课程选择、旧单步兼容、收件箱跳转、执行失败重新核验；批准与核验生效分开显示 | reviews.spec.mjs，1920×1080、100%缩放，真实Edge、合成接口响应 |
| S3-05 | 档案/岗位/权重/课程/制度快照、差异与受控恢复；档案恢复走独立审批，普通恢复须再次确认；恢复追加新版本，制度重建索引，匹配使用当前权重；请求追踪、元数据异常提示和脱敏DOCX报告，下载再验权限 | versions_audit专项、真实双库中断恢复；所有新增业务持久化使用异步ORM |
| S3-06 | 按当前能力显示版本比较/审计入口，选择历史与对照版、创建恢复草稿、核对审批/任务、审计请求检索及报告下载 | versions.spec.mjs；下载403不保存错误文件；截图已检查 |

## 验证记录

- `a6a01f6` 的完整阶段门禁通过，后端424项无跳过，前端20项单测、19项Edge及构建、lint、类型通过。目录 `.standard-local/checks/20261215T072434Z-4cbeabd5/`。
- `90b596a` 集中入口修补普通回归439项通过、15项条件跳过，日志 `.standard-local/m3-policy/entry-full.log`。
- 员工公共制度与旧入口31项通过；临时MySQL/PostgreSQL权限联调4项通过，日志 `.standard-local/m3-policy/employee-live.log`。
- 新审批与旧业务回归32项通过，后续任一会签、重试和提醒去重纳入专项；最终审批专项10项通过，日志 `.standard-local/m3-policy/reviews-final.log`。这些测试集有交集，不累计为独立总数。
- 版本、审计、审批、知识库、人才、测训集中回归54项通过；后续档案恢复生效、制度索引重建与启用校验纳入7项版本审计专项通过。
- 临时双库审批执行与PG提交后中断恢复首轮1项通过，日志 `.standard-local/m3-policy/reviews-real.log`。LangGraph检查点使用测试替身；这证明真实关系库持久化/恢复，不声称全部外部设施实机链路通过。
- Edge关键链路3项通过：审批批准与生效区分、历史比较与恢复先审批、审计下载403处理。浏览器为真实Edge，接口为合成响应，实际视口1920×1080、缩放100%。截图在 `.standard-local/browser/` 的 reviews、versions 目录。
- 最终普通统一回归目录 `.standard-local/checks/20261215T091341Z-6e4b8392/`，运行基线 `f9afa41`；后续 `3f28ea1` 微调范围保护及 `c481d33` 测试增量单独专项验证，不把两者冒称为同一次全量提交。
- `c481d33` 双库抽验复测日志 `.standard-local/m3-policy/reviews-real-final.log`。
- 最终普通全量首轮为455项通过、16项条件跳过、1项失败。失败是新增15个M3端点尚未纳入契约检查清单；原64个Lite接口快照未修改。主会话新增 `schemas/m3_contract.py` 精确登记端点后，9项契约专项通过，日志 `.standard-local/m3-policy/m3-contract-final.log`。首轮失败的report.json保持原样，不改写为passed。
- 后续恢复确认持久幂等与微调范围保护的17项增量回归通过，日志 `.standard-local/m3-policy/m3-final-incremental.log`；同意图重放先核对回执再检查版本，避免响应丢失后重复恢复。
- 最终前端独立执行lint、tsc、20项单测及全部22项Edge回归均通过。Playwright启动阶段执行生产构建并成功。日志为 `.standard-local/m3-policy/final-frontend-{lint,types,unit,browser}.log`。保留上游弃用、颜色环境变量和大分包提示。
- 新审批链路在最终增量上的临时双库抽验1项通过，复现PG已提交后中断、重试和重复执行，执行回执只有一份；源版本未重复生成。日志 `.standard-local/m3-policy/reviews-real-final.log`。该抽验未验证负载并发或真实LangGraph检查点存储。
- 所有新增业务持久化均使用异步SQLAlchemy ORM，Ruff和git diff检查通过。验收后Standard Graph已停止并保留卷，日志 `.standard-local/m3-policy/final-standard-stop.log`；未操作Lite或Dify服务。

## 使用与运行边界

1. 权限策略是显式配置。`ACCESS_POLICY_ENABLED=true` 时，应用启动核实规则、有效账号绑定和代次；不完整时拒绝启动，不自动修复旧账号或覆盖旧策略。默认关闭，验收没有替用户打开生产环境。
2. 仅新建且空的Standard空间可在设置 `TC_STANDARD=m0`、`UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime` 后，用 `D:/TalentChain-Standard/runtime/Scripts/python.exe scripts/access_policy.py --initialize --bootstrap-admin <账号>` 初始化。密码在本机终端私密输入，不在命令、日志或仓库中填写。已有空间只运行无参数检查；不要重复初始化。
3. 多级审批需要管理员保存真实审批人模板，之后新申请绑定该模板版本。未配置模板的既有单步申请保留兼容入口，不凭空指定审批人或跳过HR节点。
4. 审批执行Worker单独运行：在 `backend/` 的Standard环境执行 `uv run python -m app.workers.reviews`。Worker未运行时显示“已批准、待执行”，不会假装完成。该Worker也负责超时提醒。
5. 历史版本只来自实际记录的业务快照，不补造旧版本。归属不同的历史恢复要求先核实组织归属；当前无权核对的敏感字段不允许恢复；业务对象变化时旧恢复草稿拒绝应用。
6. 原始敏感正文、源文件路径、任意历史叙述和上游原始错误不通过版本/审计报告重新公开。审计报告目前为含时区、最长90天且不超过1000条业务记录的有界DOCX；超过范围要求缩小时间范围，不静默截断。
7. 审批/恢复属于串行一致性及故障恢复功能测试；未声明所有并发竞争、真实组织权限配置、外部存储、真实模型与大规模负载已经验证。

## 文件与契约

本次S3-03～S3-06及收尾改动文件清单（`32bd7fd`→`1e066ec`）见同目录 `m3-implementation-files.txt`；前序权限修补见该目录历史验收记录。核心文件包括 `services/review_service.py`、`workers/reviews.py`、`services/versions.py`、`services/audit_reports.py`、`api/v1/reviews.py`、`api/v1/versions.py`、`ReviewWorkspace.tsx` 和 `VersionAuditWorkspace.tsx`。

本轮将05已锁定的审批/版本/审计意图硬化为服务、OpenAPI端点和前端类型。新增状态为可选 `execution_status`、受控 `edit_fields/course_choices`；既有Lite请求/SSE契约保持兼容。没有待协调者审批的契约变更提案。新增恢复确认、权重维护和报告下载端点是已批准功能的实现入口，由主会话统一持有；未让并行Worker修改共享契约。

## 最终结论

S3-01～S3-06通过本轮项目内轻量功能验收，M3收口。验收依据为普通全量的通过项、明确修复并专项复测的唯一契约清单失败、17项增量回归、完整前端检查、22项Edge和临时双库抽验。没有声称最后一次完整后端脚本全部通过，也没有把16项条件跳过的实库演练算作通过。

生产开关保持默认关闭，提供显式启用检查和初始化工具；正式部署、真实模型效果、所有并发竞争及外部存储切换不在本轮通过范围。本轮到M3验收收口为止，未启动M4开发。
