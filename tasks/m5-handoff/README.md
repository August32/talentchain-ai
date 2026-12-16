# M5 协调与检查点

## 最终状态（2026-12-16，以本段为准）

S5-01～S5-05及E07/E10已按用户授权完成项目内轻量验收，代码`10a6c8f`，详见[最终报告](acceptance-M5-20261216.md)及[变更清单](modified-files.txt)。后端全覆盖初轮610通过/17跳过/2失败，两个失败修复后各专项通过；前端20单测及最终34项Playwright通过，lint/types/build通过。实服务与替代传输、原生中断及原始失败分列。M4迁移遗留已闭环，MySQL0006/PG0005 ready；Standard已停止、卷保留。后端会话收尾idle，前端无需继续派单，协调者不进入M6。以下启动和中间状态按当时记录保留，不覆盖本段。

2026-12-15：主协调会话 01a279a7-e138-75f0-8a5e-989211946d42 接管主仓共享契约。原主会话和M4协调者停止主仓写入。起点 c122077，干净；M4轻量验收有效，生产未验收。Standard迭代期，Lite标签和M1快照保留。

## 共同契约

机器契约：backend/app/schemas/knowledge.py → scripts/knowledge_contracts.py → frontend/src/types/knowledge.ts。现有PolicyVersion/PolicyChunk/KBDocument与迁移为数据真理源，不新建重复版本表。expected_version指文档row_version；PolicyVersion本身为快照，无row_version。file_id必须是当前空间可访问的FileObject，不能接受客户端路径；上传注册衔接由协调者处理。

沿用响应信封、错误码及既有SSE事件，不新增未经协调的事件名。新API按05 §4.2；旧 /kb/chat/stream 保持兼容，新 /policy/stream 使用PolicyQuestion；来源重新鉴权。PolicyResult为最终结构，须在现有SSE语义中传输或由来源端点返回，具体挂载由协调者审查。权限拒绝走现有403，service_unavailable不可作为no_evidence。初始single，bounded仅S5-03门禁开放后启用。0.35不可降低。图谱证据可能来自非制度源，若现有PolicySource不适用先提案，不伪造制度来源。

## 全阶段依赖

后端 S5-01 → 等待S5-01/02合并真实接口联调通过 → S5-03 → S5-04。
前端 S5-02 → 等待S5-03合并通过 → S5-05。一次一个Task，完整包无需重新派单，门禁只能由本协调者记录放行。Mock不得代替合并联调。等待时完善当前Task测试或报告。

检查点回报写各树tasks/m5-handoff/backend-progress.md或frontend-progress.md，列提交、文件、命令结果、失败/跳过/未测、提案；协调者合并后在主仓本文件追加放行提交。前端无自动渠道，用户复制提示词投递；协调交接以主仓本文件明确记录为准，未记录不得越门禁。

## 边界与验证

共享Schemas/Models/Alembic/OpenAPI/TS/Tokens、路由注册、Context、capabilities、锁文件、docs仅协调者写。Worker只写工作包独占目录与各自专项测试、进度文件。业务仅异步ORM，图仅受控适配器；逐点逐边鉴权，删源撤权立即失效，不暴露隐藏标题路径计数。
仅合成材料、隔离mock传输，沿用M4受控执行链；禁真实付费模型或未经批准外发，禁用冻结660条调参。仅协调者管理Standard，Worker禁止启停/迁移服务；禁动Lite/Dify、删卷、重置旧树、推送发布。结束停止本次启动的服务并留卷。

2026-12-15预检：Graph preflight通过，free RAM 1.9GiB，Docker limit15.2GiB；Standard无运行容器。未启动或迁移。M4 MySQL0006/PG0004仅离线核验；实库升级前备份核验、按脚本迁移及ready检查仍待完成。预检通过不算服务验收。

最终逐项报告S5-01～05、E07/E10证据与M4迁移闭环；模拟/隔离真实API/真实Standard/未测分列，不自动进入M6。

共同起点：7f526ed；codex/m5-backend与codex/m5-frontend均已创建并关联本聊天，旧树保留。后端桌面会话01a279ac-b308-7041-8e73-f6f0d32860ad已派完整包，当前仅放行S5-01；前端完整提示词已交用户复制，未冒称自动通知。当前S5-03/04/05未放行。
初始检查：Ruff、knowledge_contracts.py --check、前端tsc、11项契约及旧接口专项通过。生成器首轮runpy模块导入失败已修复复测；全量回归正在收集，尚不计通过。

后续预检RAM降至1.3GiB，Graph启动被preflight拒绝，未绕过；M4实库迁移仍阻断。前端lint/tsc/20单测/build通过，大分包提示保留，无页面改动未跑Playwright。文件解析与引用兼容增量专项16通过，Ruff通过；新增CitationItem.policy_source可选，Worker发citations时保留旧四字段并附完整PolicySource。正文delta禁止塞JSON。policy_files.register_policy_file仅接服务端上传key，resolve_policy_file要求活跃可访问制度源和摘要匹配，不能拿游离FileObject越权。

S5-01首批实现d535569已合并为1e25b3c，来源GET/历史入口复验/严格路由清单在c9e9165接入；未完成正文保护a611282合并为0feebe3。协调联合55项通过，其后两入口专项10项通过，补丁后回归另记。不代表S5-01/02验收：持久Milvus版本索引及真实接口联调仍缺，后端继续S5-01补齐或提契约方案，S5-03/04/05未放行。前端共享基础仍可按工作包推进S5-02，最终按协调基线同步。

## S5-01/02联合检查点放行（2026-12-15）
代码基线5d41c96及本次验收记录提交：S5-01/02已完成项目内轻量合并联调，证据见acceptance-S5-01-02-20261215.md；持久manifest/索引、真实API浏览器链与真实Milvus适配器分别实测，边界保留。后端现在仅放行S5-03，不需用户重复派单；补检最多一轮，原0.35门槛不变，阶段淘汰原因只能针对可见候选，逐句核验与同期冲突来源须持久化，单轮/补检同题对照，有据误拒/无据误答分列。S5-03合并通过前S5-04与前端S5-05仍锁。前端S5-02已合并并由协调者修复失权正文与索引准备显示，后续从主仓本检查点同步，不能覆盖修复。

## S5-03检查点放行（2026-12-15）
S5-03在62c7e3c/ca8ecb5/1d9a6c3基线按项目内轻量范围通过，详情见acceptance-S5-03-20261215.md；PG0005已备份后实库升级且ready，服务已停止留卷。现在放行后端S5-04与前端S5-05，仍各自一次一个Task，不进入M6。前端先从主仓本检查点同步全部共享与协调修复，再做完整前端包后半段；图谱来源/共享契约由协调者补齐。前端没有自动投递渠道，本条供用户转交与Antigravity只读核对，未冒称已通知。

