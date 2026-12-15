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
} finally {
  await browser.close();
}
