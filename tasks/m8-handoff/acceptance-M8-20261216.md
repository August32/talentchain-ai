# M8 面试版轻量收口

用户夜间完整收尾授权下，S8-01～06完成面试版功能集成，允许自动进入必要M9。不是完整生产门禁验收。01/02、03/04分别沿用此前轻量检查点与原失败记录。

最后组后端7a12de0/ab0321b，前端b222f55（实际Codex执行，Antigravity通道不可用后接替；无目录并发写）。完整版本测试/发布/停用/回退、原版本绑定、未知对账、来源撤回清正文与草稿/HITL守卫已实现，前端公开所需界面已合入。Worker报告：backend6专项通过、11契约分轮通过；前端lint/tsc/3单测/2专项浏览器（受控响应）通过。

协调实测独立Dify：scripts/workflow.py verify(wait=True)服务+合成echo通过；scripts/m8_local_workflows.py在tcstd_workflow创建仅本项目三专用app、固定发布版本、无模型start-code-end。人才月报/部门培养草稿/制度影响三次真实HTTP Dify运行全部succeeded、total_tokens0、费用0，证据.standard-local/m8-real-dify.json。输入为合成联调payload；与Worker真实FastAPI/SQLite来源授权/生命周期测试分列，不混称三流程在完整业务实栈同次贯通。

原失败：本机导入器初轮draft400（environment_variables已改接口）、重复draft409（补hash/相同定义免写）、publish422（marked_name长度）均已修复，最终3真实运行通过。流程绑定密钥只存独立Standard本机管理空间，不打印、不入Git。未触碰D:/Dify旧业务实例/卷/流程/密钥。

Core实库已启动，MySQL0007/PG0011 ready；初始业务User/Department/Position/TalentArchive全0，经显式interview seed填5合成账号、20档案/课程/制度legacy；首轮内置skill重复1062回滚后修复为保留迁移已有配置，再次成功。没有迁移/删除旧业务数据，没有改生产ACCESS_POLICY_ENABLED默认；本机面试启动子进程将显式启用当前合成空间已初始化权限。

E08统计/导出与E09运行/取消/来源检查为此前分轮轻量证据。实库独立报告/Workflow Redis Worker进程和真实应用浏览器正在最终交付阶段抽验，结果另记，不提前记通过。真实供应商、660模型质量、生产并发、长稳、Linux、外部客户端认证未验收。用户本次要求面试可用，保留这些限制而不阻止必要M9收尾；不宣称完整Standard生产验收通过。

## 2026-12-17 最终增量

实库来源授权→FastAPI→独立 Redis Worker→真实 Dify 三流程（task16/19/22）已分项成功，均只草稿/零模型调用；统计报告 task5 Word37105 bytes 下载成功且员工403。上述结果补齐早先“未测”项，不能改写早先轮次。真实Edge四角色核心页面及3角色追加功能抽验通过；最终11后端专项、53前端单测、lint/tsc/build通过。原失败及模型/生产未测边界见[08](../../docs/08-测试与评测报告.md)。M8按面试版轻量范围收口，M9必要评测管理已合入，不代表原完整生产门禁。
