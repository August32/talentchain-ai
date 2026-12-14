import { test, expect } from '@playwright/test';

async function setup(page, baseURL, role = 'employee') {
  let requests = 0;
  let failure = false;
  let features = ['access:v1', 'nav:talents'];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.addInitScript(role => localStorage.setItem('tc_auth_session_v1', JSON.stringify({
    token: 'synthetic-routing', user: {
      id: 3, username: 'synthetic-routing', display_name: '合成核查员', role_code: role,
      data_scope: 'self', unread_notification_count: 0,
    },
  })), role);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', request_id: 'routing', data } });
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      await gate;
      if (failure) return route.fulfill({ status: 503, json: { code: 50302, message: '合成授权服务不可用', data: null } });
      return ok({ features, actions: [] });
    }
    if (path === '/notifications' || path === '/approvals') return ok({ items: [], total: 0, unread_count: 0 });
    if (path === '/departments') return ok({ items: [] });
    if (path === '/talents/summary') return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    if (path === '/talents') {
      requests++;
      return ok({ items: [], total: 0, page: 1, page_size: 20 });
    }
    return route.abort();
  });
  return {
    release,
    requests: () => requests,
    setFailure: value => { failure = value; },
    revoke: () => { features = ['access:v1']; },
  };
}

test('核验完成前不加载业务，自定义角色跨预设导航可达，空授权深链拒绝', async ({ page, baseURL }, info) => {
  const service = await setup(page, baseURL);
  await page.goto('/talents');
  await expect(page.getByLabel('正在核验有效权限')).toBeVisible();
  expect(service.requests()).toBe(0);
  service.release();
  await expect(page.getByText('当前筛选条件下暂无人才档案', { exact: true })).toBeVisible();
  expect(service.requests()).toBe(1);
  await expect(page.getByText('当前账号角色无权访问该业务模块', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale]))
    .toEqual([1920, 1080, 1, 1]);
  await page.screenshot({ path: info.outputPath('custom-role-actual-page.png'), animations: 'disabled' });
  service.revoke();
  await page.reload();
  await expect(page.getByText('当前账号角色无权访问该业务模块', { exact: true })).toBeVisible();
  expect(service.requests()).toBe(1);
});

test('授权服务失败不按旧角色加载业务，恢复后可重验', async ({ page, baseURL }) => {
  const service = await setup(page, baseURL, 'hr');
  service.setFailure(true);
  service.release();
  await page.goto('/talents');
  await expect(page.getByText('暂时无法核验页面权限', { exact: true })).toBeVisible();
  expect(service.requests()).toBe(0);
  service.setFailure(false);
  await page.reload();
  await expect(page.getByText('当前筛选条件下暂无人才档案', { exact: true })).toBeVisible();
  expect(service.requests()).toBe(1);
});
