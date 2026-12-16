import { test, expect } from '@playwright/test';

async function setup(page, baseURL, admin = true, offline = false) {
  const user = { id: 2, username: 'demo', display_name: '演示用户', role_code: admin ? 'admin' : 'hr', dept_id: 1, data_scope: 'all', bound_talent_id: null, unread_notification_count: 0 };
  const row = { id: 1, code: 'talent_monthly', version_no: 2, skill_code: 'dify_monthly', workflow_ref: 'monthly-v2', test_status: 'passed', publish_status: 'draft' };
  const actions = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', data, request_id: 'synthetic' } });
    if (path === '/auth/login') return ok({ access_token: 'synthetic', expires_in: 3600, user });
    if (path === '/auth/me') return ok(user);
    if (path === '/auth/demo-accounts') return ok({ enabled: false, accounts: [], default_password_hint: '' });
    if (path === '/capabilities') return ok({ features: ['nav:dashboard', 'nav:skills'], actions: admin ? ['skills:manage'] : [] });
    if (path === '/health') return ok({ infrastructure: {} });
    if (path === '/notifications') return ok({ unread_count: 0, items: [] });
    if (path === '/talents/summary') return ok({ total: 0, in_service: 0, candidate_pool: 0, departments: [], core: 0 });
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/skills') return ok({ items: [{ id: 1, skill_code: 'dify_monthly', skill_name: '合成人才月报', provider_type: 'dify', is_enabled: 1, call_count: 0, config_json: {} }] });
    if (path === '/workflows') {
      if (offline) return route.fulfill({ status: 503, json: { code: 50302, message: '扩展服务暂不可用', data: null } });
      return ok({ items: [row, { ...row, id: 2, version_no: 1, workflow_ref: 'monthly-v1', publish_status: 'published' }] });
    }
    if (path.endsWith('/actions')) {
      const body = route.request().postDataJSON();
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      actions.push(body);
      if (body.action === 'publish') { expect(body.confirmed).toBe(true); row.publish_status = 'published'; }
      return ok({ workflow: row, task_id: body.action === 'run' || body.action === 'reconcile' ? 51 : null, status: body.action === 'run' ? 'queued' : 'succeeded' });
    }
    if (path === '/workflows/runs/51') return ok({ task_id: 51, workflow_version_id: 2, version_no: 1, code: 'talent_monthly', status: 'unknown', external_run_id: 'isolated-original', output: null, limitations: ['先核对原运行，避免重复发送'] });
    return ok({ items: [], total: 0, page: 1, page_size: 20 });
  });
  await page.goto('/login');
  await page.getByLabel('系统账号').fill('demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.goto('/skills?tab=workflows');
  return actions;
}

test('流程发布需确认，运行查询保留旧版本且未知状态只对账', async ({ page, baseURL }, info) => {
  const actions = await setup(page, baseURL);
  await page.getByRole('button', { name: '管理 1', exact: true }).click();
  await page.getByLabel('流程动作').selectOption('publish');
  await expect(page.getByRole('button', { name: '执行流程动作' })).toBeDisabled();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: '执行流程动作' }).click();
  await expect(page.getByRole('status')).toContainText('已完成');
  await page.getByLabel('流程动作').selectOption('run');
  await page.getByRole('button', { name: '执行流程动作' }).click();
  await expect(page.getByLabel('流程运行详情')).toContainText('原版本 v1');
  await expect(page.getByLabel('流程运行详情')).toContainText('结果未知');
  await page.getByLabel('流程动作').selectOption('reconcile');
  await page.getByRole('button', { name: '执行流程动作' }).click();
  await expect.poll(() => actions.length).toBe(3);
  expect(actions.map(a => a.action)).toEqual(['publish', 'run', 'reconcile']);
  expect(actions[2].task_id).toBe(51);
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale])).toEqual([1920, 1080, 1, 1]);
  await page.screenshot({ path: info.outputPath('workflows-original-version.png'), animations: 'disabled' });
});

test('扩展离线明确报错，普通业务用户没有发布或登记入口', async ({ page, baseURL }) => {
  await setup(page, baseURL, false, true);
  await expect(page.getByRole('alert')).toContainText('扩展服务暂不可用');
  await expect(page.getByText('登记新流程版本')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '刷新流程' })).toBeVisible();
});
