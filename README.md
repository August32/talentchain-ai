# 启脉智才 · TalentChain AI 2026

Standard 常规真实模型版本（2026-12-17接入联调）。

双击 **start.bat**，打开 http://127.0.0.1:5173 。默认真实模式，预算未批准时明确提示，不返回模拟结果。本轮按用户要求**没有新开预算或产生新模型调用**。

[真实运行配置、预算与索引说明](tasks/real-runtime/README.md) · [实测报告](docs/08-测试与评测报告.md) · [运维手册](docs/09-部署与运维手册.md)

管理员在AI技能中心查看模型运行状态。当前为“真实大模型·等待预算批准”，真实索引需要重建。账号密码仅存本机 `D:/TalentChain-Standard/private/interview-demo.json`。结束用 **stop.bat** 留卷停止；显式模拟备选为先停止后 `start.bat Demo`。

[此前小批真实测试](tasks/real-model-smoke/RESULTS-20261217.md)包含失败和未知费用预留，不是全绿。新增Embedding/重排/OCR适配仅本地验证，未做新付费验收；只能处理获准的合成专用空间。旧Lite标签及Dify业务实例保持。
