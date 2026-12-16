import { expect, test } from '@playwright/test';

async function capture(page, info, name) {
  await page.evaluate(() => document.fonts.ready);
  const bounds = await page.evaluate(() => [
    screen.width,
    screen.height,
    innerWidth,
    innerHeight,
    devicePixelRatio,
    visualViewport.scale,
    document.documentElement.scrollWidth,
  ]);
  expect(bounds).toEqual([1920, 1080, 1920, 1080, 1, 1, 1920]);
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    animations: 'disabled',
  });
}

function makeSseBody(events) {
  return events
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
}

const EXEC_USER = {
  id: 3,
  username: 'exec_demo',
  display_name: '沈明远',
  role_code: 'executive',
  dept_id: null,
  data_scope: 'all',
  bound_talent_id: null,
  unread_notification_count: 0,
};

const HR_USER = {
  id: 2,
  username: 'hr_demo',
  display_name: '林岚',
  role_code: 'hr',
  dept_id: 1,
  data_scope: 'all',
  bound_talent_id: null,
  unread_notification_count: 0,
};

async function loginAs(page, user) {
  await page.goto('/login');
  await page.getByLabel('系统账号').fill(user.username);
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
}

test('S8-02 管理层原首页保留，人才驾驶舱第二视图支持 503 不可用、时间/部门下钻、零额外调用切图与失权清理', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let metricsCalls = 0;
  let metricsMode = 'unavailable'; // unavailable -> ready -> drilldown -> revoked
  const capturedQueries = [];

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');

    if (path === '/health') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r0', data: {} } });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r1', data: { enabled: false, accounts: [], default_password_hint: '' } },
      });
    }
    if (path === '/auth/login') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r2', data: { access_token: 'synthetic-exec', expires_in: 3600, user: EXEC_USER } },
      });
    }
    if (path === '/notifications') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r3', data: { unread_count: 0, items: [] } },
      });
    }
    if (path === '/approvals') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r4', data: { items: [], total: 0, page: 1, page_size: 20 } },
      });
    }
    if (path === '/positions/shortage-alerts') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r5', data: [] } });
    }
    if (path === '/talents/summary') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'r6',
          data: {
            total: 25,
            in_service: 20,
            candidate_pool: 5,
            core: 8,
            departments: [
              { dept_id: 1, dept_name: '数字研发中心', in_service: 14, candidate_pool: 3 },
              { dept_id: 2, dept_name: '产品运营中心', in_service: 6, candidate_pool: 2 },
            ],
          },
        },
      });
    }
    if (path === '/dashboard/metrics') {
      metricsCalls += 1;
      capturedQueries.push(Object.fromEntries(url.searchParams.entries()));
      if (metricsMode === 'unavailable') {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '驾驶舱统计尚未接入', request_id: 'm1', data: null },
        });
      }
      if (metricsMode === 'revoked') {
        return route.fulfill({
          status: 403,
          json: { code: 40301, message: '当前部门授权已收回', request_id: 'm4', data: null },
        });
      }
      if (url.searchParams.get('department_id') === '1') {
        return route.fulfill({
          json: {
            code: 0,
            message: 'ok',
            request_id: 'm3',
            data: {
              query_id: 'q-cockpit-drill-1',
              scope: {
                metric: url.searchParams.get('metric') || 'structure',
                department_id: 1,
                start_date: url.searchParams.get('start_date'),
                end_date: url.searchParams.get('end_date'),
                dimension: url.searchParams.get('dimension') || 'level',
                population: url.searchParams.get('population') || 'active',
                denominator: '数字研发中心在职人数',
              },
              data_as_of: '2026-12-16T09:30:00Z',
              status: 'ready',
              columns: ['能力职级', '人数', '占比 (%)'],
              rows: [
                { 能力职级: 'L4', 人数: 6, '占比 (%)': 42.9 },
                { 能力职级: 'L3', 人数: 8, '占比 (%)': 57.1 },
                { 能力职级: 'L5', 人数: 0, '占比 (%)': 0 },
              ],
              total: 14,
              denominator_value: 14,
              limitations: ['仅统计数字研发中心已授权在职档案'],
            },
          },
        });
      }
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'm2',
          data: {
            query_id: 'q-cockpit-1',
            scope: {
              metric: url.searchParams.get('metric') || 'structure',
              department_id: null,
              start_date: url.searchParams.get('start_date'),
              end_date: url.searchParams.get('end_date'),
              dimension: url.searchParams.get('dimension') || 'department',
              population: url.searchParams.get('population') || 'active',
              denominator: '全授权范围在职人数',
            },
            data_as_of: '2026-12-16T09:30:00Z',
            status: 'ready',
            columns: ['所属部门', '人数', '空缺数'],
            rows: [
              { 所属部门: '数字研发中心', 人数: 14, 空缺数: 0 },
              { 所属部门: '产品运营中心', 人数: 6, 空缺数: null },
            ],
            total: 20,
            denominator_value: 20,
            limitations: ['仅包含当前账号授权部门'],
          },
        },
      });
    }
    if (path === '/chat/sessions') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'c1', data: { items: [], total: 0, page: 1, page_size: 20 } },
      });
    }
    return route.abort();
  });

  await loginAs(page, EXEC_USER);
  // 1) 原首页完整保留且不触发 /dashboard/metrics
  await expect(page.getByRole('heading', { name: '各部门人才分布' })).toBeVisible();
  expect(metricsCalls).toBe(0);

  // 2) 切换至第二视图：人才驾驶舱 -> 50302 不可用明确展示
  await page.getByRole('tab', { name: '人才驾驶舱' }).click();
  await expect(page.getByText('驾驶舱统计服务暂不可用')).toBeVisible();
  await expect(page.getByText(/驾驶舱统计尚未接入/)).toBeVisible();
  await capture(page, info, 'cockpit-unavailable');

  // 3) 恢复为就绪态 -> 核对未知与 0 明确区分、零额外调用切图
  metricsMode = 'ready';
  await page.getByRole('button', { name: '重新获取' }).click();
  await expect(page.getByText('数据截至：2026-12-16 09:30')).toBeVisible();
  await expect(page.locator('tbody').getByRole('cell', { name: '未知' })).toBeVisible();
  await expect(page.locator('tbody').getByRole('cell', { name: '0', exact: true })).toBeVisible();
  await capture(page, info, 'cockpit-ready');

  const countBeforeSwitch = metricsCalls;
  await page.getByRole('button', { name: '饼图' }).click();
  await page.getByRole('button', { name: '明细表' }).click();
  expect(metricsCalls).toBe(countBeforeSwitch);

  // 4) 日期倒挂拦截，合法日期 + 部门下钻正常发起并携带参数
  await page.getByLabel('起始日期').fill('2026-12-31');
  await page.getByLabel('结束日期').fill('2026-01-01');
  await page.getByRole('button', { name: '应用时间' }).click();
  await expect(page.getByText('统计起始日期不得晚于结束日期')).toBeVisible();
  expect(metricsCalls).toBe(countBeforeSwitch);

  await page.getByLabel('起始日期').fill('2026-01-01');
  await page.getByLabel('结束日期').fill('2026-12-31');
  await page.getByRole('button', { name: '应用时间' }).click();
  await page.getByRole('button', { name: '下钻部门' }).first().click();
  await expect(page.getByRole('button', { name: '返回全部授权部门' })).toBeVisible();
  await expect(page.getByText('分母口径：数字研发中心在职人数')).toBeVisible();
  const lastQuery = capturedQueries.at(-1);
  expect(lastQuery.department_id).toBe('1');
  expect(lastQuery.start_date).toBe('2026-01-01');
  expect(lastQuery.end_date).toBe('2026-12-31');
  expect(lastQuery.dimension).toBe('level');
  await capture(page, info, 'cockpit-drilldown');

  // 5) 失权清空旧统计与图表
  metricsMode = 'revoked';
  await page.getByRole('button', { name: '刷新统计' }).click();
  await expect(page.getByText('当前授权范围已变更或权限已失效')).toBeVisible();
  await expect(page.getByText('统计合计')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('S8-02 智能分析长回答独立滚动保持图表与提问框可见、未知与0区分、切图零调用与歧义澄清态', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let streamCalls = 0;
  const longParagraphs = Array.from(
    { length: 28 },
    (_, i) => `### 第 ${i + 1} 项结构洞察\n数字研发中心核心人才密度稳定，建议结合梯队结构与培养成效持续跟踪关键岗位储备。`,
  ).join('\n\n');

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');

    if (path === '/health') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r0', data: {} } });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r1', data: { enabled: false, accounts: [], default_password_hint: '' } },
      });
    }
    if (path === '/auth/login') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r2', data: { access_token: 'synthetic-exec', expires_in: 3600, user: EXEC_USER } },
      });
    }
    if (path === '/notifications') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r3', data: { unread_count: 0, items: [] } } });
    }
    if (path === '/approvals') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r4', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/positions/shortage-alerts') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r5', data: [] } });
    }
    if (path === '/talents/summary') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'r6',
          data: { total: 20, in_service: 18, candidate_pool: 2, core: 6, departments: [] },
        },
      });
    }
    if (path === '/chat/sessions') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'c1', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/ask-data/stream') {
      streamCalls += 1;
      const body = route.request().postDataJSON();
      if (body.question.includes('最近')) {
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          body: makeSseBody([
            { event: 'meta', data: { session_id: 201, message_id: 302, request_id: 's2' } },
            { event: 'step_status', data: { step: 'retrieving', label: '正在核对统计口径...' } },
            {
              event: 'chart_data',
              data: {
                generated_sql: '',
                recommended_chart: 'bar',
                columns: [],
                rows: [],
                analytics_result: {
                  query_id: 'q-clarify-1',
                  scope: { metric: 'structure', dimension: 'department', population: 'active' },
                  data_as_of: '2026-12-16T10:15:00Z',
                  status: 'clarification_required',
                  clarification: '“最近”存在时间歧义，请明确是近 30 天、近 90 天还是本年度？',
                  columns: [],
                  rows: [],
                  total: null,
                  denominator_value: null,
                  limitations: [],
                },
              },
            },
            { event: 'delta', data: { content: '请先补充明确的时间区间，系统将在确认口径后重新统计。' } },
            { event: 'done', data: { token_usage: { prompt_tokens: 10, completion_tokens: 20 }, latency_ms: 420 } },
          ]),
        });
      }
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: makeSseBody([
          { event: 'meta', data: { session_id: 201, message_id: 301, request_id: 's1' } },
          { event: 'step_status', data: { step: 'querying_db', label: '正在执行安全只读查数...' } },
          {
            event: 'chart_data',
            data: {
              generated_sql: 'SELECT dept_name, talent_count FROM analytics_view',
              recommended_chart: 'bar',
              columns: ['所属部门', '人数', '空缺数'],
              rows: [
                { 所属部门: '数字研发中心', 人数: 14, 空缺数: 0 },
                { 所属部门: '产品运营中心', 人数: 6, 空缺数: null },
              ],
              analytics_result: {
                query_id: 'q-long-1',
                scope: {
                  metric: 'structure',
                  dimension: 'department',
                  population: 'active',
                  denominator: '在职总数',
                },
                data_as_of: '2026-12-16T10:10:00Z',
                status: 'ready',
                columns: ['所属部门', '人数', '空缺数'],
                rows: [
                  { 所属部门: '数字研发中心', 人数: 14, 空缺数: 0 },
                  { 所属部门: '产品运营中心', 人数: 6, 空缺数: null },
                ],
                total: 20,
                denominator_value: 20,
                limitations: ['口径绑定授权部门范围'],
              },
            },
          },
          { event: 'delta', data: { content: longParagraphs } },
          { event: 'done', data: { token_usage: { prompt_tokens: 50, completion_tokens: 300 }, latency_ms: 880 } },
        ]),
      });
    }
    return route.abort();
  });

  await loginAs(page, EXEC_USER);
  await page.goto('/analytics');

  const input = page.getByPlaceholder(/向青脉小呱提问/);
  await input.fill('统计各部门人才分布');
  await page.getByRole('button', { name: '安全问数' }).click();

  await expect(page.getByText('数据截至 2026-12-16 10:10')).toBeVisible();
  await expect(page.getByText('第 28 项结构洞察')).toBeAttached();

  // 校验右侧长回答独立滚动，且滚动后左侧图表与底部提问坞保持在 1920×1080 视口内可见
  const rightPane = page.getByRole('region', { name: '小呱分析与建议' });
  const leftPane = page.getByRole('region', { name: '统计图表和明细' });
  const scrollMetrics = await rightPane.evaluate((el) => {
    const before = el.scrollTop;
    el.scrollTop = el.scrollHeight;
    return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, before, after: el.scrollTop };
  });
  expect(scrollMetrics.scrollHeight).toBeGreaterThan(scrollMetrics.clientHeight);
  expect(scrollMetrics.after).toBeGreaterThan(0);

  await expect(leftPane).toBeInViewport({ ratio: 0.8 });
  await expect(input).toBeInViewport({ ratio: 0.99 });

  // 切换到明细表：零额外模型调用 + 区分未知与 0
  const callsBeforeChartSwitch = streamCalls;
  await page.getByRole('button', { name: '明细表' }).click();
  expect(streamCalls).toBe(callsBeforeChartSwitch);
  await expect(page.locator('tbody').getByRole('cell', { name: '未知' })).toBeVisible();
  await expect(page.locator('tbody').getByRole('cell', { name: '0', exact: true })).toBeVisible();
  await capture(page, info, 'analytics-long-scroll');

  // 歧义追问触发澄清态，不返回伪 0 图表
  await input.fill('看看最近人员变化');
  await page.getByRole('button', { name: '安全问数' }).click();
  await expect(page.getByText('存在统计口径歧义，请先澄清后再出图')).toBeVisible();
  await expect(
    page.getByRole('status', { name: '口径澄清提示' }).getByText(/近 30 天、近 90 天还是本年度/),
  ).toBeVisible();
  await capture(page, info, 'analytics-clarification');

  expect(errors).toEqual([]);
});

test('S8-02 异步报告真实任务状态、错误 JSON 禁落盘、授权下载与失权清空旧内容', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let exportCreateAttempt = 0;
  let taskPollCount = 0;
  let downloadAttempt = 0;

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');

    if (path === '/health') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r0', data: {} } });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r1', data: { enabled: false, accounts: [], default_password_hint: '' } },
      });
    }
    if (path === '/auth/login') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r2', data: { access_token: 'synthetic-hr', expires_in: 3600, user: HR_USER } },
      });
    }
    if (path === '/notifications') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r3', data: { unread_count: 0, items: [] } } });
    }
    if (path === '/approvals') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r4', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/positions/shortage-alerts') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'r5', data: [] } });
    }
    if (path === '/talents/summary') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'r6', data: { total: 10, in_service: 8, candidate_pool: 2, core: 3, departments: [] } },
      });
    }
    if (path === '/chat/sessions') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'c1', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/ask-data/stream') {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: makeSseBody([
          { event: 'meta', data: { session_id: 501, message_id: 601, request_id: 's1' } },
          {
            event: 'chart_data',
            data: {
              generated_sql: 'SELECT dept_name, cnt FROM v_talent',
              recommended_chart: 'bar',
              columns: ['所属部门', '人数'],
              rows: [{ 所属部门: '数字研发中心', 人数: 8 }],
              analytics_result: {
                query_id: 'q-export-1',
                scope: { metric: 'structure', dimension: 'department', population: 'active' },
                data_as_of: '2026-12-16T11:00:00Z',
                status: 'ready',
                columns: ['所属部门', '人数'],
                rows: [{ 所属部门: '数字研发中心', 人数: 8 }],
                total: 8,
                denominator_value: 8,
                limitations: [],
              },
            },
          },
          { event: 'delta', data: { content: '数字研发中心当前在职 8 人，结构稳定。' } },
          { event: 'done', data: { token_usage: { prompt_tokens: 15, completion_tokens: 30 }, latency_ms: 350 } },
        ]),
      });
    }
    if (path === '/ask-data/exports') {
      exportCreateAttempt += 1;
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      if (exportCreateAttempt === 1) {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '异步报告尚未接入', request_id: 'e1', data: null },
        });
      }
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'e2', data: { task_id: 88, status: 'queued', progress: 15 } },
      });
    }
    if (path === '/tasks/88') {
      taskPollCount += 1;
      if (taskPollCount === 1) {
        return route.fulfill({
          json: {
            code: 0,
            message: 'ok',
            request_id: 't1',
            data: {
              task_id: 88,
              status: 'running',
              progress: 65,
              row_version: 2,
              stage: '正在复核统计口径与生成版式',
              actions: ['cancel'],
              succeeded: 0,
              failed: 0,
              unexecuted: 1,
              result_refs: [],
              error_code: null,
            },
          },
        });
      }
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 't2',
          data: {
            task_id: 88,
            status: 'succeeded',
            progress: 100,
            row_version: 3,
            stage: '报告已生成，等待授权下载',
            actions: [],
            succeeded: 1,
            failed: 0,
            unexecuted: 0,
            result_refs: ['/api/v1/ask-data/exports/88/download'],
            error_code: null,
          },
        },
      });
    }
    if (path === '/ask-data/exports/88/download') {
      downloadAttempt += 1;
      if (downloadAttempt === 1) {
        // 模拟错误 JSON 被误标成 application/octet-stream，前端必须拦截不保存文件
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
          body: JSON.stringify({ code: 50302, message: '报告附件生成异常，请稍后重试' }),
        });
      }
      if (downloadAttempt === 2) {
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/pdf' },
          body: Buffer.from('%PDF-1.4\n% synthetic verified report\n'),
        });
      }
      return route.fulfill({
        status: 403,
        json: { code: 40301, message: '导出权限已失效', request_id: 'd3', data: null },
      });
    }
    return route.abort();
  });

  await loginAs(page, HR_USER);
  await page.goto('/analytics');
  await page.getByPlaceholder(/向青脉小呱提问/).fill('统计数字研发中心人数');
  await page.getByRole('button', { name: '安全问数' }).click();
  await expect(page.getByText('数字研发中心当前在职 8 人，结构稳定。')).toBeVisible();

  // 1) 首次导出 50302 -> 明确展示不可用 + 提供同步回退入口
  await page.getByRole('button', { name: '导出高清 PDF' }).click();
  await expect(page.getByText('异步报告尚未接入')).toBeVisible();
  await expect(page.getByRole('button', { name: '改用旧版同步导出' })).toBeVisible();

  // 2) 二次发起异步报告 -> 展示真实任务状态并轮询至就绪
  await page.getByRole('button', { name: '导出高清 PDF' }).click();
  await expect(page.getByRole('button', { name: '授权下载报告' })).toBeVisible({ timeout: 5000 });
  await capture(page, info, 'analytics-async-export');

  // 3) 下载返回错误 JSON -> 绝不触发下载，显示错误提示
  let downloadTriggered = false;
  page.on('download', () => {
    downloadTriggered = true;
  });
  await page.getByRole('button', { name: '授权下载报告' }).click();
  await expect(page.getByText('报告附件生成异常，请稍后重试')).toBeVisible();
  expect(downloadTriggered).toBe(false);

  // 4) 合法 PDF 授权下载成功
  await page.getByRole('button', { name: '授权下载报告' }).click();
  await expect(page.getByText(/已通过授权核验并下载/)).toBeVisible();

  // 5) 下载时遭遇 40301 失权 -> 立即清空旧正文、图表与导出任务
  await page.getByRole('button', { name: '授权下载报告' }).click();
  await expect(page.getByText(/导出权限已失效/)).toBeVisible();
  await expect(page.getByText('数字研发中心当前在职 8 人，结构稳定。')).toHaveCount(0);
  await expect(page.getByLabel('报告导出任务状态')).toHaveCount(0);
  await capture(page, info, 'analytics-revoked-cleared');

  expect(errors).toEqual([]);
});
