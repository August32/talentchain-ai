# M8 共同基线自检

起点01e6089且主仓干净，13个既有工作树保留。仅新增首批Schema/生成TS/OpenAPI边界及派单文档，没有实现M8业务，不迁移/启停服务，不发生外部费用。

- `uv run --project backend ruff check backend scripts/analytics_contracts.py` 通过。
- Standard Python `scripts/analytics_contracts.py --check` 通过。
- `uv run --project backend pytest backend/tests/test_analytics_m8_contracts.py backend/tests/test_standard_contracts.py -q` 最终13通过，11.46秒，保留Vanna/Pydantic弃用提示。
- `frontend: pnpm tsc --noEmit` 退出0。
- `git diff --check` 通过，仅CRLF提示。

原轮：类型初版+既有契约12通过；新增三个OpenAPI操作后既有操作白名单1失败/11通过，再加OpenAPI专项轮1失败/12通过。已按明确三操作及两个可选字段更新兼容断言，Lite64操作JSON与M1快照不变，未放宽任意新增操作。最终13通过单列，不将多轮合为一次。

后端整库、前端lint/test/build/Playwright、真实API/实库/供应商及Dify三流程本轮尚未执行；本轮仅契约准备，不宣称AGENTS全部交付门禁或M8验收。新增接口50302和连续口径明确拒绝是边界占位，待Worker实现后再验收。前端无生产UI变化，视觉验收留在S8-02。
