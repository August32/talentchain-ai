import { test, expect } from '@playwright/test';

test('核心首页不等待岗位缺口，核算中不伪造零且结果随后更新', async ({ page, baseURL }, info) => {
  const user = { id: 2, username: 'hr', display_name: '合成人事', role_code: 'hr', dept_id: 1, data_scope: 'all', bound_talent_id: null, unread_notification_count: 0 };
  let release, calls = 0, settled = false;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', data, request_id: 'synthetic' } });
    if (path === '/auth/login') return ok({ access_token: 'synthetic', expires_in: 3600, user });
    if (path === '/auth/me') return ok(user);
    if (path === '/auth/demo-accounts') return ok({ enabled: false, accounts: [], default_password_hint: '' });
    if (path === '/capabilities') return ok({ features: ['nav:dashboard', 'nav:talents', 'nav:analytics'], actions: [] });
    if (path === '/health') return ok({ infrastructure: {} });
    if (path === '/notifications') return ok({ unread_count: 0, items: [] });
    if (path === '/talents/summary') return ok({ total: 20, in_service: 15, candidate_pool: 5, core: 8, departments: [{ dept_id: 1, dept_name: '合成部门', in_service: 15, candidate_pool: 5 }] });
    if (path === '/positions/shortage-alerts') {
      calls++; await delayed; settled = true;
      return ok([{ job_id: 1, job_name: '合成岗位', dept_id: 1, dept_name: '合成部门', target_headcount: 5, current_qualified_count: 2, shortage_gap: 3, risk_level: 'high', recommended_backups: [] }]);
    }
    return ok({ items: [], total: 0, page: 1, page_size: 20 });
  });
  try {
    await page.goto('/login');
    await page.getByLabel('系统账号').fill('hr');
    await page.getByLabel('登录密码').fill('synthetic');
    const started = Date.now();
    await page.getByRole('button', { name: '进入数字化人才平台' }).click();
    await expect(page.getByRole('link', { name: /在库人才/ })).toContainText('20');
    const visibleMs = Date.now() - started;
    await expect(page.getByText('核算中', { exact: true })).toBeVisible();
    expect(settled).toBe(false);
    expect(calls).toBe(1);
    await expect(page.getByText('本地合成演示 · AI为离线规则输出')).toBeVisible();
    await info.attach('core-render-timing', { body: JSON.stringify({ core_visible_ms: visibleMs, shortage_resolved: settled, scope: 'controlled API responses only; not backend performance' }), contentType: 'application/json' });
    release();
    await expect(page.getByRole('link', { name: /岗位缺口/ })).toContainText('涉及 1 个岗位');
    await expect(page.getByRole('link', { name: /岗位缺口/ })).toContainText('3');
    expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale])).toEqual([1920,1080,1,1]);
    await page.screenshot({ path: info.outputPath('dashboard-progressive.png'), animations: 'disabled' });
  } finally { release(); }
});
