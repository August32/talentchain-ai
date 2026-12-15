// Run through TC_ACCESS_BROWSER_DRILL with the disposable migration test only.
import { chromium, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid drill port');
const password = readFileSync(0, 'utf8');
const browser = await chromium.launch({ channel: 'msedge' });
try {
  const size = { width: 1920, height: 1080 };
  const page = await browser.newPage({ viewport: size, screen: size, deviceScaleFactor: 1 });
  const origin = 'http://127.0.0.1:' + port;
  await page.goto(origin + '/login');
  await page.getByPlaceholder('请输入账号名，如 hr_demo').fill('drill_employee');
  await page.getByPlaceholder('请输入密码', { exact: true }).fill(password);
  const login = page.waitForResponse(origin + '/api/v1/auth/login');
  const caps = page.waitForResponse(origin + '/api/v1/capabilities');
  await page.locator('button[type=submit]').click();
  expect((await login).status()).toBe(200);
  expect((await caps).status()).toBe(200);
  await expect(page).toHaveURL(origin + '/dashboard');
  await expect(page.getByText('我的学习进度', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio])).toEqual([1920, 1080, 1]);
  mkdirSync('../.standard-local/access-live', { recursive: true });
  await page.screenshot({ path: '../.standard-local/access-live/employee.png' });
  for (const [name, tab] of [['admin', 'roles_mask'], ['hr', 'talents'], ['lead', 'grants'], ['executive', 'grants']]) {
    const view = await browser.newPage({ viewport: size, screen: size, deviceScaleFactor: 1 });
    await view.goto(origin + '/login');
    await view.getByPlaceholder('请输入账号名，如 hr_demo').fill('drill_' + name);
    await view.getByPlaceholder('请输入密码', { exact: true }).fill(password);
    await view.locator('button[type=submit]').click();
    await expect(view).toHaveURL(origin + '/dashboard');
    if (name === 'hr') {
      const listing = view.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/talents');
      await view.goto(origin + '/talents');
      expect((await listing).status()).toBe(200);
      await expect(view.getByText('演练人才', { exact: true }).first()).toBeVisible();
      await expect(view.getByText('13812345671')).toHaveCount(0);
      await view.screenshot({path:'../.standard-local/access-live/hr.png'});
      await view.close();
      continue;
    }
    const response = view.waitForResponse(r => r.url().startsWith(origin + '/api/v1/' +
      (tab === 'grants' ? 'access-grants' : 'admin/roles')));
    await view.goto(origin + '/admin?tab=' + tab);
    expect((await response).status()).toBe(200);
    await expect(view.getByRole('button', {name:'限时访问授权', exact:true})).toBeVisible();
    if (name === 'admin') {
      await expect(view.getByRole('option', {name:/hr_lead/})).toBeVisible();
    } else {
      await expect(view.getByText('演练核对', {exact:true}).first()).toBeVisible();
      await expect(view.getByRole('button', {name:'部门组织与角色账号'})).toHaveCount(0);
      await expect(view.getByRole('button', {name:'业务安全审计日志'})).toHaveCount(0);
    }
    await view.screenshot({path:'../.standard-local/access-live/' + name + '.png'});
    await view.close();
  }
  // Two genuinely independent browser contexts. Never share storage or inject sessions.
  async function grantPage(name) {
    const view = await browser.newPage({ viewport: size, screen: size, deviceScaleFactor: 1 });
    await view.goto(origin + '/login');
    await view.getByLabel('系统账号').fill('drill_' + name);
    await view.getByLabel('登录密码').fill(password);
    await view.locator('button[type=submit]').click();
    await expect(view).toHaveURL(origin + '/dashboard');
    await view.goto(origin + '/admin?tab=grants');
    return view;
  }
  const requester = await grantPage('other');
  await requester.getByRole('button', {name:'发起限时访问申请'}).click();
  const form = requester.getByRole('dialog', {name:'发起限时访问授权申请'});
  await form.getByLabel('演练人才', {exact:true}).check();
  await form.getByLabel(/核查用途说明/).fill('演练人员联系方式核对');
  const submitted = requester.waitForResponse(r =>
    r.request().method() === 'POST' && r.url() === origin + '/api/v1/access-grants');
  await form.getByRole('button', {name:'提交限时访问申请'}).click();
  const created = await submitted;
  expect(created.status()).toBe(200);
  const id = (await created.json()).data.id;
  const reviewer = await grantPage('lead');
  await reviewer.getByRole('button', {name:'查看与处理 #' + id, exact:true}).click();
  const drawer = reviewer.getByRole('dialog', {name:'限时访问授权详情 · #' + id});
  await drawer.getByLabel('审批说明（驳回时必填）').fill('合成演练核查');
  await drawer.getByRole('button', {name:'批准限时授权'}).click();
  await expect(reviewer.getByText('已批准限时访问授权 #' + id, {exact:false})).toBeVisible();
  await requester.close();
  const active = await grantPage('other');
  await active.getByRole('button', {name:'查看已授权敏感详情'}).click();
  const phone = active.getByText('13812345671', {exact:true});
  await expect(phone).toBeVisible();
  await drawer.getByRole('button', {name:'立即撤销授权'}).click();
  await drawer.getByRole('button', {name:'确认立即撤销'}).click();
  await expect(reviewer.getByText('限时访问授权 #' + id + ' 已立即撤销', {exact:false})).toBeVisible();
  await expect(phone).toHaveCount(0, {timeout:22000});
  await expect(active.getByText(/原授权状态已清空/)).toBeVisible();
  await expect(active.getByText(/限时访问授权生效中/)).toHaveCount(0);
  await expect(active.getByRole('button', {name:'查看已授权敏感详情'})).toHaveCount(0);
  await expect(active.getByRole('button', {name:'查看与处理 #' + id, exact:true})).toHaveCount(0);
  await active.screenshot({path:'../.standard-local/access-live/revoked.png'});
  await active.close();
  await reviewer.close();
} finally {
  await browser.close();
}
