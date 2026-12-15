import { test, expect } from '@playwright/test';

async function setup(page, baseURL, audit = false) {
  await page.addInitScript(() => localStorage.setItem('tc_auth_session_v1', JSON.stringify({
    token: 'synthetic-version', user: { id: 2, username: 'reviewer', display_name: '合成复核员',
      role_code: 'hr', data_scope: 'all', unread_notification_count: 0 } })));
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', data, request_id: 'version' } });
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') return ok({ features: ['access:v1', 'nav:operations',
      ...(audit ? ['audit:v1'] : ['versions:v1', 'versions:archive'])], actions: [] });
    if (path === '/versions') return ok({ object_type: 'archive', object_id: 1, row_version: 4,
      can_restore: true, current_version_id: 2, items: [
        { id: 2, version_no: 2, operator_id: 2, source: 'business', valid_from: '2026-12-15T08:00:00Z', valid_to: null, snapshot: { full_name: '新版姓名', phone: null } },
        { id: 1, version_no: 1, operator_id: 2, source: 'business', valid_from: '2026-12-14T08:00:00Z', valid_to: '2026-12-15T08:00:00Z', snapshot: { full_name: '旧版姓名', phone: null } },
      ] });
    if (path === '/versions/diff') return ok({ changes: [{ field: 'full_name', before: '旧版姓名', after: '新版姓名' }] });
    if (path === '/versions/1/restore-drafts') {
      expect(route.request().headers()['if-match']).toBe('"4"');
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      return ok({ task_id: 12, status: 'waiting_approval', approval_ids: [11] });
    }
    if (path === '/admin/traces/trace-test') return ok({ request_id: 'trace-test', business: [
      { id: 1, action: 'access_denied', resource_type: 'talent', created_at: '2026-12-15T08:00:00Z' }],
      model_calls: [{ id: 1, model_name: 'synthetic', status: 'error', latency_ms: 100, prompt_tokens: 10, completion_tokens: 0 }] });
    if (path === '/admin/alerts') return ok({ items: [{ kind: 'access_denied', message: '近7天有访问拒绝记录', count: 1 }] });
    if (path === '/admin/audit-reports') return ok({ task_id: 15, download_url: '/admin/audit-reports/15/download' });
    if (path === '/admin/audit-reports/15/download') return route.fulfill({ status: 403, json: { code: 40301, message: '权限已变化', data: null } });
    return ok({ items: [], total: 0, unread_count: 0 });
  });
}

test('历史比较使用可见字段，恢复先建审批草稿且不覆盖旧版', async ({ page, baseURL }, info) => {
  await setup(page, baseURL);
  await page.goto('/operations');
  await page.getByLabel('版本业务对象编号').fill('1');
  await page.getByRole('button', { name: '读取版本', exact: true }).click();
  await expect(page.getByText('共 2 个可见版本 · 当前对象版本 4')).toBeVisible();
  await page.getByRole('button', { name: '比较差异' }).click();
  await expect(page.getByRole('cell', { name: '旧版姓名', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '新版姓名', exact: true })).toBeVisible();
  await page.getByLabel('恢复原因').fill('合成数据验收恢复');
  await page.getByRole('button', { name: '创建恢复草稿' }).click();
  await expect(page.getByText('恢复草稿已进入审批，原业务数据尚未改变。')).toBeVisible();
  await expect(page.getByRole('button', { name: '确认恢复为新版本' })).toHaveCount(0);
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale]))
    .toEqual([1920, 1080, 1, 1]);
  await page.screenshot({ path: info.outputPath('version-restore-draft.png'), animations: 'disabled' });
});

test('审计串联模型与业务元数据，下载403不会保存成报告', async ({ page, baseURL }) => {
  await setup(page, baseURL, true);
  let downloads = 0;
  page.on('download', () => downloads++);
  await page.goto('/operations');
  await page.getByLabel('审计请求标识').fill('trace-test');
  await page.getByRole('button', { name: '查询链路' }).click();
  await expect(page.getByRole('heading', { name: '业务访问与操作 · 1 条' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '模型调用 · 1 条' })).toBeVisible();
  await page.getByRole('button', { name: '下载近7天审计报告' }).click();
  await expect(page.getByRole('alert')).toContainText('报告下载未通过权限或格式核验');
  expect(downloads).toBe(0);
});
