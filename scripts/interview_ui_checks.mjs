import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'frontend/package.json'));
const { chromium, expect } = require('@playwright/test');
const accounts = JSON.parse(readFileSync('D:/TalentChain-Standard/private/interview-demo.json', 'utf8')).accounts;
const runs = JSON.parse(readFileSync(path.join(root, '.standard-local/interview/workflow-source-results.json'), 'utf8'));
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const evidence = [];
try {
  for (const role of ['admin', 'hr', 'employee']) {
    const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:5173/login');
    await page.locator('#login-username').fill(accounts[role].username);
    await page.locator('#login-password').fill(accounts[role].password);
    await page.locator('form button[type="submit"]').click();
    await page.waitForURL(url => !url.pathname.includes('login'));
    if (role === 'admin') {
      await page.goto('http://127.0.0.1:5173/operations?view=evaluation');
      await page.getByRole('button', { name: '查看 2', exact: true }).click();
      await expect(page.getByLabel('评测运行详情')).toContainText('总数 660 · 已执行 0 · 通过 0 · 失败 0 · 未测 660');
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: '导出评测记录' }).click();
      await expect((await download).suggestedFilename()).toMatch(/^evaluation-/);
    } else if (role === 'hr') {
      await page.goto('http://127.0.0.1:5173/skills');
      await page.getByRole('tab', { name: '流程版本与运行' }).click();
      await expect(page).toHaveURL(/tab=workflows/);
      await expect(page.getByLabel('流程版本管理')).toContainText('制度变更影响');
      await page.getByLabel('运行编号', { exact: true }).fill(String(runs[2].task_id));
      await page.getByRole('button', { name: '查询运行', exact: true }).click();
      await expect(page.getByLabel('流程运行详情')).toContainText('已完成');
    } else {
      await page.goto('http://127.0.0.1:5173/assessments');
      await expect(page.getByRole('button', { name: '开始作答', exact: true }).first()).toBeVisible();
      await page.goto('http://127.0.0.1:5173/training');
      await expect(page.getByText('当前账号无权查看档案成长时间轴', { exact: true })).toBeVisible();
      await expect(page.getByText('张伟岗位能力提升计划', { exact: true })).toBeVisible();
    }
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: path.join(root, `.standard-local/interview/browser/${role}-final-feature.png`) });
    if (errors.length) throw new Error(errors.join('; '));
    evidence.push({ role, realAPI: true, pageErrors: 0 });
    await ctx.close();
  }
} finally { await browser.close(); }
writeFileSync(path.join(root, '.standard-local/interview/ui-results.json'), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ realLocalUI: true, checks: evidence }));
