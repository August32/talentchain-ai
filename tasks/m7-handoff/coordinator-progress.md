# M7 协调进度

## 2026-12-16 启动
- 基线d0b4b9d，后端codex/m7-backend与前端codex/m7-frontend均从此建立，attach_worktree均成功。
- 后端独立线程01a27db1-ba02-77c3-be1a-5c7d1669a987（host local）已实际启动，最近状态active，正在读取派单和规则。
- 前端派单frontend-M7-antigravity.md已提供给用户转交，无自动投递渠道，尚未确认接单。
- 验证：uv run --project backend ruff check backend/app/schemas/assessment_m7.py backend/tests/test_assessment_m7_contracts.py通过；uv run --project backend pytest backend/tests/test_assessment_m7_contracts.py backend/tests/test_standard_contracts.py -q：16 passed/1依赖弃用warning，13.73秒。未跑全后端/前端或真实服务，不算功能验收。

## 共享审批链初审待闭合
- approval_service.dispatch当前按assessment_id/talent_id/status派发，尚无冻结paper_version_id/hash核对；旧生成未绑定paper_version_id。需在后端组卷接口集成前由协调者补共享payload与执行前验证；不能只在新UI校验。
- assessment_service.submit旧路径在模型前持久submitted_at但仍assigned，必须专项验证并发交卷只评分/落报告一次及模型失败恢复；此服务由后端Worker修复。
- ScoreReview现有表仅总分/理由/复核人，逐题原量规/作答证据/各版完整报告持久结构仍需后端提案，主协调处理Schema/Models及必要迁移。
- S7-03/04仍未放行，M7未完成，E03/E04/E06均待验收。未启动Standard、未迁移、未付费外发、未push发布。

## 2026-12-16 首批集成与共享修补
- 后端a0a2751合入07b9080，前端8e4335e合入546f645。后端仍在独立线程补持久逐题报告、复核、冻结生成及离线超时；未完成首组验收。
- 共享ad532ac：AssessmentReport完整JSON证据、唯一assessment/report_version、ORM禁止改写删除；PG0011。生成请求增加可选paper_version_id，输出增加row_version/deadline_at。审批派发锁定paper_version_id/hash/原题快照/限时，未冻结旧草稿不放行。
- 共享9212e9b：引用测评的调级/培养建议携带source_report_version；执行前锁源卷、同人才/当前授权/最新报告比对，旧报告拒绝生效。12项审批冻结/报告不可变/旧报告守卫专项通过（12.42秒）。
- 新增workers/assessments.py轮询入口（61fac55），需后端timeout适配交付后才可运行，本轮尚未启动该Worker。
- 前端e1826cf接入冻结版本选择，明确主观题逐题0～100复核；9212e9b修复父报告分数刷新清空成功提示。旧知识库浏览器用例定位到主业务导航，保留撤权断言。

### 实测与原始失败保留
- 后端契约/首批专项22 passed/1依赖warning（19.45秒）；冻结/报告持久不可改9 passed（12.06秒），增加旧报告守卫后12 passed（12.42秒）。并非整库通过。
- backend目录uv run ruff check .通过。一次误在仓库根运行ruff check .，报告10项既有scripts规则错误；未改无关脚本，改回规定backend目录通过。
- frontend pnpm lint/tsc --noEmit通过，pnpm test 39/39通过；默认TEMP构建失败（esbuild临时文件删除Access denied），改为既有.standard-local/build-temp后pnpm build通过，保留分包体积warning，未关压缩/修改依赖。
- 前端新2浏览器首轮因测试错误会话存储格式都失败；修正后1通过/1文本歧义失败；后一次初始HR加载超5秒失败，截图实际已加载，启动等待调整15秒。再一轮2通过（45.6秒）。
- 全42浏览器首轮40通过/2失败（2.6分钟）：新复核成功提示被effect清空、旧知识库导航双匹配；修复后最终完整42通过（2.5分钟）。员工用例结束时tab-switch请求遇预览代理8000拒绝，独立记录，不算真实API通过。
- 截图含m7-hr-tasks/questions/papers/review-drawer及m7-emp-exam-resume，位于.standard-local/browser，各用例断言1920×1080/DPR1/scale1；已目视检查报告抽屉及员工考场，无布局遮挡。此目录复跑可能覆盖，不声称不可变原始文件。
- 新增backend/tests/test_assessment_browser_integration.py（待接入后端交付运行），计划真FastAPI/隔离SQLite/Edge续答交卷；assigned合成fixture不称完整审批链。

### 备份与实库迁移
Core预检free RAM1.8GiB/Docker15.2GiB/disk38.8GiB通过。迁移前双库逻辑备份D:/TalentChain-Standard/backups/pre-m7-assessment-20261216T074418Z，mysql.sql63442字节与pgsql.dump142927字节，SHA256清单写入回读一致、MySQL建表文本/PG归档目录核验通过。未做恢复演练，不保证跨库同刻快照。
uv run alembic -x db=pgsql upgrade pgsql@head成功，0010→0011。standard.ps1 check Core双库ready，Redis Streams交付/认领/确认及隔离检查通过。后端test_core/history/migrations联合8通过2 opt-in迁移演练跳过（15.19秒），真实四库探针已执行通过；不把两跳过说成已验收迁移双路径。
浏览器验证前已standard.ps1 stop Core停止本轮服务保留卷。无付费/外发/部署/push，真实供应商及生产性能未测。
