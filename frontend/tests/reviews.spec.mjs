import { test, expect } from '@playwright/test';

test('多级审批区分批准和生效，提交版本与幂等键，收件箱可返回详情', async ({ page, baseURL }, info) => {
  let row = { id: 11, approval_type: 'level_change', status: 'pending', row_version: 1,
    draft_version: 1, before_snapshot: { talent_level: 'L2' }, after_snapshot: { new_level: 'L3' },
    steps: [{ step_no: 1, status: 'pending', approver_id: 2 }], actions: ['approve', 'reject', 'return'],
    task_id: null, execution_status: null };
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('tc_auth_session_v1', JSON.stringify({
    token: 'synthetic-review', user: { id: 2, username: 'hr', display_name: '合成复核员',
      role_code: 'hr', data_scope: 'all', unread_notification_count: 0 } }))); 
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', data, request_id: 'review' } });
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') return ok({ features: ['access:v1', 'reviews:v1', 'nav:approvals'], actions: [] });
    if (path === '/reviews/approvals') return ok({ items: [row] });
    if (path === '/reviews/approvals/11') return ok(row);
    if (path === '/reviews/approvals/11/decisions') {
      expect(route.request().headers()['if-match']).toBe('"1"');
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      row = { ...row, status: 'approved', row_version: 2, actions: [], task_id: 15,
        execution_status: 'queued', steps: [{ step_no: 1, approver_id: 2, status: 'approved' }] };
      return ok(row);
    }
    if (path === '/inbox') return ok({ items: [{ id: 8, title: '待办提醒', content: '请核对当前版本',
      is_read: false, link_path: '/approvals?approval_id=11', target_type: 'approval', target_id: 11 }] });
    if (path === '/notifications/8/read') return ok(null);
    if (path === '/notifications' || path === '/approvals') return ok({ items: [], total: 0, unread_count: 0 });
    return ok({ items: [] });
  });
  await page.goto('/approvals');
  await expect(page.getByRole('heading', { name: '等级调整 #11' })).toBeVisible();
  await page.getByLabel('审批意见').fill('已核对合成资料');
  await page.getByRole('button', { name: '批准当前版本' }).click();
  await expect(page.locator('section').getByText('已批准 · 待执行 · 草稿 v1', { exact: true })).toBeVisible();
  await expect(page.getByText('已核验生效', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/执行任务 #15/)).toBeVisible();
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale]))
    .toEqual([1920, 1080, 1, 1]);
  await page.screenshot({ path: info.outputPath('review-approved-not-effective.png'), animations: 'disabled' });
  await page.getByRole('button', { name: '收件箱', exact: true }).click();
  await expect(page.getByText('待办提醒 · 未读')).toBeVisible();
  await page.getByRole('button', { name: '查看详情', exact: true }).click();
  await expect(page.getByRole('heading', { name: '等级调整 #11' })).toBeVisible();
  expect(errors).toEqual([]);
});
