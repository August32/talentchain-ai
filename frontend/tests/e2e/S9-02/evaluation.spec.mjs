import { test, expect } from '@playwright/test';

test('评测分母与未测分列，零费用记录、版本比较和合法JSON附件', async ({ page, baseURL }, info) => {
  const user = { id: 1, username: 'admin', display_name: '演示管理员', role_code: 'admin', data_scope: 'all', dept_id: 1, bound_talent_id: null, unread_notification_count: 0 };
  const make = (id, kind = 'offline_non_model_baseline') => ({ id, kind, dataset_version: kind === 'frozen_model' ? 'frozen660' : 'offline10', model_version: 'offline', prompt_version: 'p1', index_version: 'i1', code_version: 'c1', status: 'completed', total: kind === 'frozen_model' ? 660 : 10, executed: kind === 'frozen_model' ? 0 : 10, passed: kind === 'frozen_model' ? 0 : 9, failed: kind === 'frozen_model' ? 0 : 1, untested: kind === 'frozen_model' ? 660 : 0, cost: '0', currency: 'CNY', external_calls: 0, results: [{ case_id: 'case-1', status: kind === 'frozen_model' ? 'not_run' : 'failed', reason: '保留原始失败与未测', attempt_no: 1 }], limitations: ['没有执行真实模型，不作为答案质量验收'] });
  const runs = [make(1), make(2, 'frozen_model')];
  let selected = runs[1], exports = 0;
  const actions = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = data => route.fulfill({ json: { code: 0, message: 'ok', data, request_id: 'synth' } });
    if (path === '/auth/login') return ok({ access_token: 'synthetic', expires_in: 3600, user });
    if (path === '/auth/me') return ok(user);
    if (path === '/auth/demo-accounts') return ok({ enabled: false, accounts: [], default_password_hint: '' });
    if (path === '/capabilities') return ok({ features: ['nav:dashboard', 'nav:operations', 'tasks'], actions: ['operations:manage'] });
    if (path === '/health') return ok({ infrastructure: {} });
    if (path === '/notifications') return ok({ unread_count: 0, items: [] });
    if (path === '/talents/summary') return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/eval/datasets') return ok({ items: [{ version: 'offline10', kind: 'offline_non_model_baseline', case_count: 10, frozen: true, manifest_hash: 'offline-hash', status: 'ready' }, { version: 'frozen660', kind: 'frozen_model', case_count: 660, frozen: true, manifest_hash: 'frozen-hash', status: 'not_run' }] });
    if (path === '/eval/runs') {
      if (route.request().method() === 'POST') { expect(route.request().postDataJSON().budget_limit).toBe('0'); return ok(runs[1]); }
      return ok({ items: runs });
    }
    if (path === '/admin/prompts') return ok({ items: [] });
    if (path.endsWith('/actions')) {
      const body = route.request().postDataJSON(); actions.push(body.action);
      expect(route.request().headers()['idempotency-key']).toBeTruthy();
      if (body.action === 'export') {
        exports += 1;
        if (exports === 1) return ok(null); // error-envelope-like response is not a file
        return route.fulfill({ headers: { 'Content-Disposition': 'attachment; filename="evaluation.json"', 'Content-Type': 'application/json' }, body: JSON.stringify({ run: selected }) });
      }
      selected = { ...selected, compared_to: body.other_run_id, differences: [{ case_id: 'case-1', before: 'failed', after: 'not_run' }] };
      return ok(selected);
    }
    if (path.startsWith('/eval/runs/')) return ok(runs.find(r => r.id === Number(path.split('/').at(-1))));
    return ok({ items: [], total: 0 });
  });
  await page.goto('/login');
  await page.getByLabel('系统账号').fill('admin');
  await page.getByLabel('登录密码').fill('synthetic');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.goto('/operations?view=evaluation');
  await page.getByLabel('评测集版本').selectOption('frozen660');
  await page.getByRole('button', { name: '创建零费用评测记录' }).click();
  await expect(page.getByLabel('评测运行详情')).toContainText('总数 660 · 已执行 0 · 通过 0 · 失败 0 · 未测 660');
  await page.getByLabel('比较运行').selectOption('1');
  await page.getByRole('button', { name: '比较版本' }).click();
  await expect(page.getByLabel('评测运行详情')).toContainText('与运行 #1 的差异');
  await page.getByRole('button', { name: '导出评测记录' }).click();
  await expect(page.getByRole('alert')).toContainText('未保存文件');
  await page.getByRole('button', { name: '查看 2', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出评测记录' }).click();
  expect((await downloaded).suggestedFilename()).toBe('evaluation-2.json');
  expect(actions).toEqual(['compare', 'export', 'export']);
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio, visualViewport.scale])).toEqual([1920,1080,1,1]);
  await page.screenshot({ path: info.outputPath('evaluation-untested660.png'), animations: 'disabled' });
});
