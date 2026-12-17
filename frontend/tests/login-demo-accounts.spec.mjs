import { test, expect } from '@playwright/test';

const DEMO_ACCOUNTS = [
  {
    username: 'hr_demo',
    display_name: '林岚',
    role_code: 'hr',
    role_label: 'HR专员',
    password_hint: 'Talent@2026',
  },
  {
    username: 'exec_demo',
    display_name: '陈分管',
    role_code: 'executive',
    role_label: '管理层',
    password_hint: 'Talent@2026',
  },
  {
    username: 'emp_zhangwei',
    display_name: '张伟',
    role_code: 'employee',
    role_label: '员工',
    password_hint: 'Talent@2026',
  },
  {
    username: 'admin_demo',
    display_name: '林管理员',
    role_code: 'admin',
    role_label: '系统管理员',
    password_hint: 'Talent@2026',
  },
  {
    username: 'synthetic.demo.hr_reviewer',
    display_name: '合成演示·独立HR复核',
    role_code: 'hr',
    role_label: '独立复核HR',
    password_hint: 'ReviewerSecret@2026',
  },
];

test('login FloatingPanel lists 5 test accounts with fill-form and one-click login', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const loginBodies = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const empty = { items: [], total: 0, page: 1, page_size: 20 };

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');

    if (path === '/health') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'test', data: { status: 'ok' } },
      });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'test',
          data: {
            enabled: true,
            default_password_hint: 'Talent@2026',
            accounts: DEMO_ACCOUNTS,
          },
        },
      });
    }
    if (path === '/auth/login') {
      const payload = route.request().postDataJSON();
      loginBodies.push(payload);
      const matched =
        DEMO_ACCOUNTS.find((a) => a.username === payload.username) ?? DEMO_ACCOUNTS[0];
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'test',
          data: {
            access_token: 'synthetic-token',
            expires_in: 3600,
            user: {
              id: 5,
              username: matched.username,
              display_name: matched.display_name,
              role_code: matched.role_code,
              data_scope: matched.role_code === 'employee' ? 'self' : 'all',
              unread_notification_count: 0,
            },
          },
        },
      });
    }
    const stubs = {
      '/notifications': { ...empty, unread_count: 0 },
      '/approvals': empty,
      '/assessments': empty,
      '/training/plans': empty,
      '/talents/summary': {
        total: 20,
        in_service: 16,
        candidate_pool: 4,
        core: 5,
        departments: [{ dept_id: 1, dept_name: '研发部', in_service: 16, candidate_pool: 4 }],
      },
      '/positions/shortage-alerts': [],
    };
    if (Object.hasOwn(stubs, path)) {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'test', data: stubs[path] },
      });
    }
    return route.fulfill({
      json: { code: 0, message: 'ok', request_id: 'test', data: empty },
    });
  });

  await page.goto('/login');
  await expect(page.getByRole('button', { name: '测试账号（5）' })).toBeVisible();

  await page.getByRole('button', { name: '测试账号（5）' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('已自动匹配本机凭据')).toBeVisible();
  await expect(dialog.getByText('synthetic.demo.hr_reviewer')).toBeVisible();
  await expect(dialog.getByText('独立复核HR')).toBeVisible();

  await page.evaluate(() => document.fonts.ready);
  const bounds = await page.evaluate(() => [
    screen.width,
    screen.height,
    innerWidth,
    innerHeight,
    devicePixelRatio,
    visualViewport.scale,
    document.documentElement.scrollWidth,
  ]);
  expect(bounds).toEqual([1920, 1080, 1920, 1080, 1, 1, 1920]);
  await page.screenshot({
    path: info.outputPath('login-demo-panel-open.png'),
    animations: 'disabled',
  });

  // 1. 测试「填入」按钮：仅回填账号与独立密码，不直接登录
  await dialog.getByRole('button', { name: '回填 独立复核HR 账号和密码' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('系统账号')).toHaveValue('synthetic.demo.hr_reviewer');
  await expect(page.getByLabel('登录密码')).toHaveValue('ReviewerSecret@2026');
  await expect(page.getByRole('status')).toContainText('已填入「独立复核HR · synthetic.demo.hr_reviewer」');
  expect(loginBodies).toHaveLength(0);

  // 2. 再次打开并点击卡片：一键直接登录
  await page.getByRole('button', { name: '测试账号（5）' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /独立复核HR/ }).first().click();
  await expect(page).toHaveURL('/dashboard');
  expect(loginBodies).toEqual([
    { username: 'synthetic.demo.hr_reviewer', password: 'ReviewerSecret@2026' },
  ]);
  expect(errors).toEqual([]);
});
