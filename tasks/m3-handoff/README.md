# M3 并行派单

M2工程基线为 e745f44，用户于2026-12-14明确验收并批准本次分工。
本派单连同docs/00验收记录提交后，两分支从该同一协调提交分叉。不要使用旧M2分支。

| 执行方 | 当前任务 | 指令 | 工作目录与分支 |
| --- | --- | --- | --- |
| Codex独立会话 | S3-01 权限后端 | [后端派单](backend-S3-01.md) | C:/Users/Windows/.codex/worktrees/m3-backend/TalentChain_AI_2026，codex/m3-backend |
| Antigravity | S3-02 权限前端 | [前端派单](frontend-S3-02-antigravity.md) | C:/Users/Windows/.codex/worktrees/m3-frontend/TalentChain_AI_2026，codex/m3-frontend |

共享契约由当前主会话独占。先完成两端契约核对，详细共享Schema缺口通过提案同步，不让前后端各自定义线上协议。已存在M1契约保持不变，迁移和新路由注册由主会话统一处理。

前后端完成后分别提交，由主会话检查文件边界、契约差异、完整测试和真实接口联调。两者汇合后才分派S3-03/S3-04，随后S3-05/S3-06。阶段结束后提交M3验收。

原M2工作树保留，不删除、不重置。新工作树通过git worktree add建立并检查HEAD一致。基础设施测试由主会话协调，避免并行启停与测试空间冲突。真实模型未测、模型调参小集及评分适配器未完成的历史边界继续保留。

前端派单可直接把此消息发给Antigravity：

“请打开 C:/Users/Windows/.codex/worktrees/m3-frontend/TalentChain_AI_2026 ，读取 tasks/m3-handoff/frontend-S3-02-antigravity.md ，只执行 S3-02，按指令先核对契约及组件选款。独占目录外的契约和接入点由主会话处理，完成后提交分支并返回提交号。”

实际共同分叉点：c1c9e33。后端新会话ID：01a274e9-d66d-7ac0-998c-d7bf2d435e91（标题“M3 后端 · S3-01 权限与授权”）。已回读确认命令工作目录正确。前端工作树已就绪，Antigravity尚未自动收到派单，请使用上方可复制指令。应用中的默认输出目录与Git目录分离，后端必须每次显式设置工作目录。

2026-12-15 修复同步：主会话已提交共享契约1cc1e46和持久回执5a81059，并同步两工作树。后端已从4df937a继续S3-01服务开发；前端分支新增协调者共享路由/抽屉修补dc50e63。两业务分支仍未合入主分支，当前阶段未验收。后端服务收到只读复核意见并继续修订，不能用共享底座252项通过代替该分支的新业务验收。

Antigravity本轮应读取[修复派单](frontend-S3-02-remediation.md)及[接入说明](access-v1-integration.md)，保留dc50e63，只继续S3-02，不重复实现共享App.tsx或进入S3-04。
