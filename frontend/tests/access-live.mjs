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
} finally {
  await browser.close();
}
