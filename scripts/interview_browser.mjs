// Real local API/browser smoke. Credentials stay in the private demo manifest.
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const { chromium, expect } = require('@playwright/test');
const accounts = JSON.parse(readFileSync('D:/TalentChain-Standard/private/interview-demo.json', 'utf8')).accounts;
const output = path.join(root, '.standard-local/interview/browser');
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [];
try {
  for (const role of ['admin', 'executive', 'hr', 'employee']) {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:5173/login');
    await page.locator('#login-username').fill(accounts[role].username);
    await page.locator('#login-password').fill(accounts[role].password);
    const response = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
    const began = Date.now();
    await page.locator('form button[type="submit"]').click();
    const login = await response;
    if (login.status() !== 200) throw new Error(`${role} login HTTP ${login.status()}`);
    await page.waitForURL(url => !url.pathname.includes('login'));
    await page.locator('main').waitFor();
    await expect(page.getByLabel('正在加载工作台')).toBeHidden({ timeout: 20000 });
    const coreReadyMs = Date.now() - began;
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(output, role + '-dashboard.png'), fullPage: false });
    const routes = role === 'hr' ? ['/talents', '/analytics'] : role === 'admin' ? ['/skills', '/operations'] : [];
    for (const route of routes) {
      await page.goto('http://127.0.0.1:5173' + route);
      await page.locator('main').waitFor();
      await page.waitForLoadState('networkidle');
      if (page.url().includes('/login')) throw new Error(`${role} lost login on ${route}`);
      await page.screenshot({ path: path.join(output, role + route.replaceAll('/', '-') + '.png') });
    }
    const viewport = await page.evaluate(() => ({ inner: [innerWidth, innerHeight], dpr: devicePixelRatio,
      scale: visualViewport.scale, width: document.documentElement.scrollWidth }));
    if (viewport.inner.join() !== '1920,1080' || viewport.dpr !== 1 || viewport.scale !== 1) {
      throw new Error('Unexpected browser viewport');
    }
    if (errors.length) throw new Error(`${role} page errors: ${errors.join('; ')}`);
    results.push({ role, login: 200, routes, viewport, pageErrors: 0, coreReadyMs });
    await context.close();
  }
} finally { await browser.close(); }
writeFileSync(path.join(root, '.standard-local/interview/browser-results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify({ realLocalAPI: true, roles: results.length, synthetic: true, screenshots: output }));
