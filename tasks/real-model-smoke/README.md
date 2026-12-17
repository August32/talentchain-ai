# 单批真实模型小测：已停止并归档

2026-12-17，用户填写独立官方配置后，唯一batch1共10次真实请求，已停止。已知费用估算0.012725元，未知超时保留0.033792元，总保守占用0.046517元；不是8场景全绿。5项基本断言通过、2项模型文本需复核、1项测评未通过。

见[实际结果与回执](RESULTS-20261217.md)。正常演示恢复Core离线默认，不自动继续收费或再建5元批次。

---

## 以下为执行前历史阻断快照（当时尚未调用）

# 单批真实模型小测：待配置，尚未调用

2026-12-17。用户授权同一批累计至多 CNY5.00、30次全部外部供应商调用（重试、修复、Embedding、重排、OCR均计入）；只合成数据，不使用冻结660。不是另加一个5元批次。

## 实际状态

只读核对真实Standard账本：BudgetBatch0、ModelExecutionApproval0、ModelDispatch0、ModelBudgetReservation0。本轮真实供应商外发0次、费用0（未发起请求，不是未知费用填0）。尚无batch ID；取得可用配置并绑定每个完整payload之后才建立唯一持久批次。

Standard private/space.env无模型key/endpoint，独立模型配置不存在，当前进程也没有模型key。仓库旧版根.env有key/endpoint及 qwen-plus/qwen-turbo/text-embedding-v3/gte-rerank-v2 名称，但未授权自动复用，也未匹配已核验的官方地域端点；未输出key/private URL、未访问供应商探测。不能把旧配置模型名当作Standard已配置，更不能套用阿里云价格到未知端点。

## 已完成的无费用准备

- 增加可显式安装的 OfficialChatTransport，只接受已定价的官方北京HTTPS端点，不读取dotenv、不跟随重定向、不自动重试、禁止搜索/思考与其他付费工具；输入UTF8字节保守上界、协议余量与输出token限制，缺usage/超时/鉴权失败保留整笔预留，不能按0释放。
- RoutedExecution 仍在完整payload批准、来源重验与持久预留之后派发；新增同BudgetBatch行锁下的持久attempt配额，失败/未知/结算不补回调用次数，所有配置的重试额度一起占用，最多30。不改变原有模拟默认。
- 9项联合无外发测试通过；加输入协议余量后3适配器专项再次通过；Ruff通过。测试用MockTransport，明确不算真实模型验收。
- 标准配置模板 scripts/model-smoke-config.example.json；只读零外发预检 scripts/model_smoke_preflight.py。当前明确返回 missing_standard_model_config。

## 需要的本机配置

把模板复制为 `D:/TalentChain-Standard/private/model-smoke.json`，只在本机填入与官方北京端点匹配的百炼API key；不要把key发到聊天或入Git。本轮不自动替换用户密钥、不使用第三方代理或其它账号。已有私有/未知端点必须先确认供应商、实际地域和官方费率，不能冒用模板价。配置完成并不等于业务factory已安装或测试已执行。

已于2026-12-17查阅[官方qwen-plus价目](https://help.aliyun.com/zh/model-studio/qwen-plus)：北京、非思考、输入≤128K，输入0.8元/百万token，输出2元/百万token；alias对应文档快照qwen-plus-2025-12-01。此价格仅作官方北京候选，当前未知旧端点价格仍未核实。模型/区域/日期变化须重新核价，不假定免费额度；最终账单可能滞后。

## 待执行八场景与恢复点

人才文本解析/画像与匹配2，制度有据/无据拒答2，问数追问与同口径导出2，测评生成与培养建议2，全部尚未执行。至少一条需真浏览器→FastAPI→受控真实模型→真实返回/存储，保留业务HITL；裸prompt不能冒充整链。OCR/Embedding/重排可明确未测，不为凑场景自动增加收费调用。

接续先复核本文件和DB账本；无批次时仅创建一个5元批次、有批次则复用原batch ID及剩余额度。绑定服务端完整输入来源/哈希批准与单次保守上界，每次持久预留后发送，未知结果不盲重发；上限任一达到即停。配置/价目与业务执行factory完成后方可开始真实链路；完成或失败均恢复离线默认，08/09追加真实model/usage/预留/结算/耗时/失败及未测。现在不要把8场景记为通过。
