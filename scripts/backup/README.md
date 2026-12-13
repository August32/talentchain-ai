# Standard 任务与备份操作

从仓库根目录在 PowerShell 中启动本机隔离依赖及独立 Worker。

```powershell
./scripts/standard.ps1 up Graph
./scripts/backup/worker.ps1
```

Worker 启动时核对 Standard 文件根、双库标记、迁移版本、Redis、只读连接和向量空间。使用 -Once 只执行一次维护与消费检查，可能处理已有任务。持续运行时每分钟检查到期日程与过期备份。默认没有启用的备份计划。重启后补一次到期备份，从本次触发时刻起重新计时。停机使用 Ctrl+C，未确认消息和到期租约由下次运行接管。

## 已认证操作

当前使用拥有全单位范围的系统管理员。前缀为 `/api/v1`，字段及响应见 FastAPI OpenAPI。各次 POST 携带独立的 Idempotency-Key，同一次请求重试沿用原值。操作已有资源时用 If-Match 传双引号包裹的当前版本，例如 `"1"`。

| 方法和路径 | 用途 |
|---|---|
| GET /backups | 分页查看清单摘要和当前 schedule 版本 |
| PUT /backup-schedules/1 | 例如 `{"enabled":true,"interval_hours":24,"retention_days":30}`。启用后下次维护立即执行首轮。禁用时传 false |
| POST /backups | 例如 `{"target":"local","retention_days":30}` |
| POST /backups/{id}/actions | action 取 verify、restore_drill、expire。只允许清理到期副本 |
| GET /tasks、GET /tasks/{id} | 默认看本人，运维可带 scope=all，按 status 筛选。结果按回执累计 |
| POST /tasks/{id}/actions | 按返回的 actions 选择 cancel、retry、resume。单项事务提交后再响应取消，保留已完成结果 |

## 存储与恢复边界

- 默认从 D:/TalentChain-Standard/storage 读取业务文件。可将 API 和 Worker 一起配置为 TC_STORAGE=s3，提供 TC_S3_ENDPOINT、TC_S3_ACCESS 和 TC_S3_SECRET。仅支持 HTTPS 或回环 HTTP。使用独立桶 tc-standard-m0 和前缀 tc/standard/m0/。管理员预置该前缀下的 .space 对象，其字节须与本机 Standard 的 .space 文件一致。不要把凭据写入仓库。切换后端前另行迁移历史文件。
- 备份保存在 D:/TalentChain-Standard/backups 的受限目录，包含敏感数据。清单使用当前空间的 JWT 密钥做带用途前缀的 HMAC 校验，轮换密钥前需保留校验能力。备份未加密，须保护目录权限和磁盘。逻辑快照分别执行，建议选择低写入时段。若跨库核对或校验失败，检查 Worker 错误日志，保留异常副本并重新备份。
- 恢复仅在指定本地 Docker 环境新建临时实例，使用锁定镜像和随机回环端口。验完销毁临时实例。仅验证关系数据、文件、任务和索引重建来源，无运行库覆盖入口，不连接生产队列，不把演练数据发布到图谱、向量库或工作流服务。
- 在 backend 下设置 TC_STANDARD=m0、UV_PROJECT_ENVIRONMENT=D:/TalentChain-Standard/runtime 和 TC_BACKUP_DRILL=1 后运行 `uv run pytest tests/test_standard_tasks.py tests/test_standard_backup.py`。使用现有本地 MinIO 镜像的隔离实例，无需使用 Lite 凭据或数据卷。
