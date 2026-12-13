import { test, expect } from '@playwright/test';

const task = (task_id, stage, status, succeeded, failed, unexecuted) => ({
  task_id,
  stage,
  status,
  succeeded,
  failed,
  unexecuted,
  row_version: 3,
  progress: Math.floor((100 * succeeded) / (succeeded + failed + unexecuted)),
  actions: status === 'failed' ? ['retry'] : status === 'running' ? ['cancel'] : [],
  result_refs: succeeded ? ['backup:21:verify'] : [],
  error_code: failed ? 50302 : null,
});

async function setup(page, baseURL, admin) {
  const errors = [],
    writes = [];
  const role = admin ? 'admin' : 'employee';
  await page.addInitScript(
    (role_code) =>
      localStorage.setItem(
        'tc_auth_session_v1',
        JSON.stringify({
          token: 'synthetic',
          user: {
            id: 1,
            display_name: '陈安',
            username: 'user',
            role_code,
            data_scope: role_code === 'admin' ? 'all' : 'self',
            unread_notification_count: 0,
          },
        }),
      ),
    role,
  );
  page.on('pageerror', (e) => errors.push(e.message));
  const tasks = admin
    ? [
        task(43, 'verify', 'running', 6, 0, 4),
        task(42, 'backup', 'failed', 0, 1, 0),
        task(41, 'verify', 'cancelled', 8, 0, 2),
        task(40, 'restore_drill', 'succeeded', 1, 0, 0),
      ]
    : [];
  let offline = false;
  const schedule = { id: 1, enabled: false, row_version: 1, interval_hours: 24, retention_days: 30 };
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const respond = (data, status = 200) =>
      route.fulfill({
        status,
        json: {
          code: status === 200 ? 0 : 50302,
          data,
          request_id: 'fixture',
          message: status === 200 ? 'ok' : '任务服务暂不可用',
        },
      });
    const paginate = (items) => ({ items, total: items.length, page: 1, page_size: 8 });
    if (path === '/capabilities')
      return respond(
        admin
          ? { features: ['tasks', 'backups'], actions: ['backups:manage', 'health:probe'] }
          : { features: ['tasks'], actions: [] },
      );
    if (path === '/notifications' || path === '/approvals')
      return respond({ ...paginate([]), unread_count: 0 });
    if (path === '/tasks') {
      if (url.searchParams.get('scope') !== (admin ? 'all' : 'mine')) errors.push('invalid scope');
      const status = url.searchParams.get('status');
      return offline
        ? respond(null, 503)
        : respond(paginate(tasks.filter((t) => !status || status === t.status)));
    }
    if (path === '/health' && !url.searchParams.has('probe_db'))
      return respond({ infrastructure: { mode: 'fast' } });
    if (!admin) {
      errors.push(req.url());
      return route.abort();
    }
    if (path === '/health')
      return respond({ infrastructure: { mysql: 'healthy', pgsql: 'healthy', redis: 'unreachable' } });
    const current = tasks.find(
      (t) => path === '/tasks/' + t.task_id || path === '/tasks/' + t.task_id + '/actions',
    );
    if (req.method() === 'GET' && current) return respond(current);
    if (req.method() !== 'GET') {
      const body = req.postDataJSON();
      writes.push([path, body, req.headers()]);
      if (current) {
        current.status = body.action === 'cancel' ? 'cancelled' : 'queued';
        current.actions = [];
        current.row_version++;
        return respond(current);
      }
      if (path === '/backup-schedules/1')
        return respond(Object.assign(schedule, body, { row_version: 2 }));
      const added = task(44, body.action || 'backup', 'queued', 0, 0, 1);
      tasks.unshift(added);
      return respond(added);
    }
    if (path === '/backups')
      return respond({
        ...paginate([
          {
            id: 21,
            created_at: '2026-12-13T01:00:00Z',
            expires_at: '2027-01-12T01:00:00Z',
            checksum: 'e2ad08137dca'.repeat(5),
            expired: false,
            row_version: 1,
          },
        ]),
        schedule,
      });
    errors.push(path);
    return route.abort();
  });
  return {
    errors,
    writes,
    offline(value) {
      offline = value;
    },
  };
}

test('运维任务回读、部分取消、备份计划与隔离恢复', async ({ page, baseURL }, info) => {
  const env = await setup(page, baseURL, true);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const shot = (name) =>
    page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route('**/api/v1/tasks?*', async (route) => {
    await gate;
    await route.fallback();
  }, { times: 1 });
  await page.goto('/operations');
  await expect(page.getByLabel('加载列表')).toBeVisible();
  await shot('loading');
  release();
  await expect(button('查看任务 #43')).toBeVisible();
  await expect(page.getByText('不可用', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => [
      innerWidth,
      innerHeight,
      devicePixelRatio,
      document.documentElement.scrollWidth,
    ]),
  ).toEqual([1920, 1080, 1, 1920]);
  await shot('tasks');
  await button('查看任务 #43').click();
  await page.reload();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('成功 6')).toBeVisible();
  await expect(button('关闭抽屉')).toBeFocused();
  await shot('detail');
  await button('取消任务').click();
  await page.keyboard.press('Shift+Tab');
  await expect(button('确认取消任务')).toBeFocused();
  await button('确认取消任务').click();
  await expect(drawer.getByText('部分完成 · 已取消')).toBeVisible();
  await expect(drawer.getByText('未执行 4')).toBeVisible();
  expect(env.writes[0][2]['if-match']).toBe('"3"');
  await page.keyboard.press('Escape');
  await page.getByLabel('任务状态').selectOption('failed');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await button('查看任务 #42').click();
  await button('重试').click();
  await button('确认重试').click();
  await expect(drawer.getByText('排队中')).toBeVisible();
  await button('关闭抽屉').click();
  await button('备份管理').click();
  await button('修改计划').click();
  await page.getByLabel('启用定时备份').check();
  await button('确认定时备份').click();
  await expect(page.getByText('每 24 小时执行，保留 30 天')).toBeVisible();
  await shot('backups');
  await button('隔离恢复演练').click();
  await expect(page.getByText(/运行库保持不变/)).toBeVisible();
  expect(env.writes).toHaveLength(3);
  await button('确认隔离恢复演练').click();
  await expect(drawer.getByText('排队中')).toBeVisible();
  expect(env.writes[3][1].action).toBe('restore_drill');
  expect(env.writes[3][2]['idempotency-key']).toBeTruthy();
  await button('关闭抽屉').click();
  env.offline(true);
  await button('刷新').click();
  await expect(page.getByText('列表加载失败')).toBeVisible();
  await shot('error');
  env.offline(false);
  await button('重新尝试').click();
  await expect(button('查看任务 #44')).toBeVisible();
  expect(env.errors).toEqual([]);
});

test('普通账号无法通过备份链接加载清单或恢复', async ({ page, baseURL }, info) => {
  const env = await setup(page, baseURL, false);
  await page.goto('/operations?tab=backups');
  await expect(page.getByText('暂无符合条件的任务')).toBeVisible();
  await expect(page.getByText(/立即备份|备份管理|隔离恢复演练|服务监控/)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('mine.png') });
  expect([...env.writes, ...env.errors]).toEqual([]);
});
