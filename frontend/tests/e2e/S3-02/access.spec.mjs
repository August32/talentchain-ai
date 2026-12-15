import { test, expect } from '@playwright/test';

async function capture(page, info, name) {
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
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
}

function makeSession(user, token = `synthetic-${user.username}`) {
  return { token, user };
}

function makeContractRoles() {
  return [
    {
      id: 1,
      code: 'employee',
      is_preset: true,
      status: 'active',
      row_version: 1,
      rules: [
        { id: 101, resource: 'assessment', action: 'read', effect: 'allow', scope_type: 'self', targets: [] },
      ],
    },
    {
      id: 2,
      code: 'hr',
      is_preset: true,
      status: 'active',
      row_version: 2,
      rules: [
        { id: 201, resource: 'talent_archive', action: 'read', effect: 'allow', scope_type: 'dept_tree', targets: [] },
      ],
    },
    {
      id: 3,
      code: 'executive',
      is_preset: true,
      status: 'active',
      row_version: 1,
      rules: [
        { id: 301, resource: 'analytics', action: 'read', effect: 'allow', scope_type: 'all', targets: [] },
      ],
    },
    {
      id: 4,
      code: 'admin',
      is_preset: true,
      status: 'active',
      row_version: 2,
      rules: [
        { id: 401, resource: 'access_governance', action: 'manage', effect: 'allow', scope_type: 'all', targets: [] },
      ],
    },
    {
      id: 5,
      code: 'dept_auditor',
      is_preset: false,
      status: 'active',
      row_version: 1,
      rules: [
        {
          id: 501,
          resource: 'talent_archive',
          action: 'read',
          effect: 'allow',
          scope_type: 'selected_depts',
          targets: [{ object_type: 'department', object_id: 11 }],
        },
        {
          id: 502,
          resource: 'analytics',
          action: 'read',
          effect: 'allow',
          scope_type: 'project',
          targets: [{ object_type: 'project', object_id: 301 }],
        },
        {
          id: 503,
          resource: 'talent_archive',
          action: 'export',
          effect: 'deny',
          scope_type: 'all',
          targets: [],
        },
      ],
    },
  ];
}

function makeContractUserBindings() {
  return [
    {
      user_id: 1,
      username: 'admin_demo',
      display_name: '陈安',
      primary_role_code: 'admin',
      dept_id: 15,
      auth_epoch: 3,
      row_version: 2,
      bindings: [{ role_id: 4, scope_type: 'all' }],
    },
    {
      user_id: 4,
      username: 'emp_zhangwei',
      display_name: '张伟',
      primary_role_code: 'employee',
      dept_id: 11,
      auth_epoch: 4,
      row_version: 2,
      bindings: [
        { role_id: 1, scope_type: 'self' },
        { role_id: 5, scope_type: 'dept' },
      ],
    },
  ];
}

const SPACE_CHOICES = {
  department: [
    { object_id: 11, label: '当前空间 · 研发一部' },
    { object_id: 12, label: '当前空间 · 数据中台部' },
    { object_id: 13, label: '当前空间 · 政务交付部' },
    { object_id: 14, label: '当前空间 · 人力资源部' },
    { object_id: 15, label: '当前空间 · 安全审计部' },
    { object_id: 16, label: '当前空间 · 人工智能研究院' },
    { object_id: 17, label: '当前空间 · 云网运营中心' },
  ],
  project: [
    { object_id: 301, label: '当前空间 · 数智底座一期' },
    { object_id: 302, label: '当前空间 · 人才梯队专项' },
  ],
  talent: [
    { object_id: 901, label: '陆青禾 · 研发一部' },
    { object_id: 902, label: '许知行 · 数据中台部' },
    { object_id: 903, label: '江浸月 · 政务交付部' },
    { object_id: 904, label: '顾南乔 · 人工智能研究院' },
    { object_id: 905, label: '叶星澜 · 安全审计部' },
    { object_id: 906, label: '程远洲 · 云网运营中心' },
    { object_id: 907, label: '宋知微 · 人力资源部' },
  ],
};

function serveChoicePage(url) {
  const kind = url.searchParams.get('kind') || 'talent';
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const pageSize = Math.max(1, Number(url.searchParams.get('page_size') || 6));
  const pool = SPACE_CHOICES[kind] || [];
  const filtered = q ? pool.filter((item) => item.label.toLowerCase().includes(q)) : pool;
  const start = (page - 1) * pageSize;
  return {
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    page_size: pageSize,
  };
}

test('A04：access:v1 空授权空导航不预取审批、自定义角色跨预设登录直达人才页、默认管理员敏感详情受限与深链拒绝', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let approvalPrefetchesDuringPending = 0;
  let capabilitiesPending = false;
  let releaseCapGate;
  let capGate = Promise.resolve();
  page.on('pageerror', (e) => errors.push(e.message));

  const scenarios = [
    {
      name: 'employee_empty_v1',
      user: { id: 10, username: 'emp_empty', display_name: '张伟', role_code: 'employee', data_scope: 'self', unread_notification_count: 0 },
      caps: { features: ['access:v1'], actions: [] },
      expectedPaths: [],
      visitPath: '/dashboard',
      blockedText: '当前账号角色无权访问该业务模块',
    },
    {
      name: 'hr_pending_no_prefetch',
      user: { id: 2, username: 'hr_demo', display_name: '林岚', role_code: 'hr', data_scope: 'all', unread_notification_count: 0 },
      caps: { features: ['access:v1', 'nav:dashboard', 'nav:talents', 'nav:operations'], actions: ['access_grants:approve'] },
      expectedPaths: ['/dashboard', '/operations', '/talents'],
      visitPath: '/dashboard',
      gateCapabilities: true,
      blockedDeepLink: '/analytics',
      blockedText: '当前账号角色无权访问该业务模块',
    },
    {
      name: 'admin_default_no_sensitive',
      user: { id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 },
      caps: {
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge', 'nav:skills', 'nav:operations', 'nav:admin', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: ['roles:manage', 'mask_rules:manage', 'access_grants:apply'],
      },
      expectedPaths: ['/admin', '/dashboard', '/knowledge', '/operations', '/skills'],
      visitPath: '/dashboard',
      blockedDeepLink: '/talents',
      blockedText: '管理员默认不可查看敏感人才详情',
      captureName: 'admin-default-blocked',
    },
  ];

  let activeUser = scenarios[0].user;
  let activeCaps = scenarios[0].caps;

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-a04', data } });
    const empty = { items: [], total: 0, page: 1, page_size: 20, unread_count: 0 };

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') return ok({ enabled: false, default_password_hint: '', accounts: [] });
    if (path === '/auth/login' && req.method() === 'POST') {
      return ok({ access_token: `synthetic-${activeUser.username}`, expires_in: 3600, user: activeUser });
    }
    if (path === '/capabilities') {
      await capGate;
      return ok(activeCaps);
    }
    if (path === '/approvals') {
      if (capabilitiesPending) approvalPrefetchesDuringPending += 1;
      return ok(empty);
    }
    if (path === '/notifications' || path === '/assessments' || path === '/training/plans') return ok(empty);
    if (path === '/departments') return ok({ items: [] });
    if (path === '/skills') return ok([{ skill_name: '人才画像', is_enabled: true, call_count: 8 }]);
    if (path === '/admin/ai-call-logs') {
      return ok({ ...empty, summary: { total_calls: 8, total_tokens: 1200, avg_latency_ms: 420, error_rate: 0 } });
    }
    if (path === '/talents/summary') {
      return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    }
    if (path === '/talents') return ok(empty);
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/tasks') return ok(empty);

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. access:v1 with ZERO nav:* -> empty sidebar, does NOT fall back to employee preset nav
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(scenarios[0].user));
  await page.goto('/dashboard');
  await expect(page.getByText('当前账号角色无权访问该业务模块')).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主业务导航' }).getByRole('link')).toHaveCount(0);

  // 2. While capabilities are pending, AppShell must NOT prefetch /approvals
  activeUser = scenarios[1].user;
  activeCaps = scenarios[1].caps;
  capabilitiesPending = true;
  capGate = new Promise((resolve) => {
    releaseCapGate = resolve;
  });
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(scenarios[1].user));
  await page.goto('/dashboard');
  await expect(page.getByLabel('正在核验有效权限')).toBeVisible();
  expect(approvalPrefetchesDuringPending).toBe(0);
  capabilitiesPending = false;
  releaseCapGate();
  const navLinks = page.getByRole('navigation', { name: '主业务导航' }).getByRole('link');
  await expect
    .poll(async () => (await navLinks.evaluateAll((nodes) => nodes.map((n) => n.pathname))).sort())
    .toEqual(scenarios[1].expectedPaths);

  // 3. Default admin without talents:sensitive_detail blocked on /talents
  activeUser = scenarios[2].user;
  activeCaps = scenarios[2].caps;
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(scenarios[2].user));
  await page.goto('/talents');
  await expect(page.getByText('管理员默认不可查看敏感人才详情')).toBeVisible();
  await capture(page, info, 'admin-default-blocked');

  // 4. Custom role on employee base identity granting nav:talents -> login lands directly on /talents and renders real TalentsPage!
  activeUser = {
    id: 19,
    username: 'emp_custom_talent',
    display_name: '沈清河',
    role_code: 'employee',
    data_scope: 'self',
    unread_notification_count: 0,
  };
  activeCaps = {
    features: ['access:v1', 'role_label:dept_auditor', 'nav:talents', 'nav:operations'],
    actions: [],
  };
  await page.goto('/login');
  await page.evaluate(() => localStorage.removeItem('tc_auth_session_v1'));
  await page.goto('/login');
  await page.getByLabel('系统账号').fill('emp_custom_talent');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/talents');
  await expect(page.getByText('当前筛选条件下暂无人才档案', { exact: true })).toBeVisible();
  await expect(page.getByText('dept_auditor').first()).toBeVisible();
  await capture(page, info, 'custom-role-talents-entry');

  // Remove nav:talents -> deep-link to /talents is denied!
  activeCaps = { features: ['access:v1', 'nav:operations'], actions: [] };
  await page.reload();
  await expect(page.getByText('当前账号角色无权访问该业务模块')).toBeVisible();

  // Admin secondary tab deep-link denied when capability lacks access:grants
  activeUser = scenarios[2].user;
  activeCaps = { features: ['access:v1', 'nav:dashboard', 'nav:admin'], actions: [] };
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(scenarios[2].user));
  await page.goto('/admin?tab=grants');
  await expect(page.getByText('限时访问授权不可用')).toBeVisible();
  await expect(page.getByRole('button', { name: '角色与字段脱敏' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('A02 + A05：共享契约对齐、真实对象分页搜索选择、独立绑定分页、5×3 脱敏整集替换与 40902 冲突差异提示', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const writes = [];
  const roles = makeContractRoles();
  const userBindings = makeContractUserBindings();
  const maskViews = {
    4: {
      role_id: 4,
      role_version: 2,
      rules: [
        { id: 701, role_id: 4, entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'hide', row_version: 1 },
        { id: 702, role_id: 4, entity: 'talent_archive', field_name: 'resume_file_path', scenario: 'page', method: 'hide', row_version: 1 },
      ],
    },
    5: { role_id: 5, role_version: 1, rules: [] },
  };
  let triggerMaskConflictOnce = true;
  let choiceFailOnce = true;
  let releaseInitial;
  const initialGate = new Promise((resolve) => {
    releaseInitial = resolve;
  });
  let gatedOnce = false;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession({ id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 }));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-a02', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:admin', 'nav:operations', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: ['roles:manage', 'mask_rules:manage', 'access_grants:apply'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/admin/roles' && req.method() === 'GET') {
      if (!gatedOnce) {
        gatedOnce = true;
        await initialGate;
      }
      return ok({ items: roles, total: roles.length, page: 1, page_size: 20 });
    }
    if (path === '/admin/users/role-bindings' && req.method() === 'GET') {
      return ok({ items: userBindings, total: userBindings.length, page: 1, page_size: 20 });
    }
    if (path === '/admin/access-choices' && req.method() === 'GET') {
      if (choiceFailOnce && url.searchParams.get('kind') === 'department') {
        choiceFailOnce = false;
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '当前空间部门选项暂不可用', request_id: 's302-a05', data: null },
        });
      }
      return ok(serveChoicePage(url));
    }
    if (path === '/admin/roles' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      // Strict A02 assertion: no display_name field sent
      expect(Object.hasOwn(body, 'display_name')).toBe(false);
      const created = {
        id: 6,
        code: body.code,
        is_preset: false,
        status: 'active',
        row_version: 1,
        rules: body.rules.map((r, i) => ({ ...r, id: 600 + i + 1 })),
      };
      roles.push(created);
      maskViews[6] = { role_id: 6, role_version: 1, rules: [] };
      return ok(created);
    }
    if (path === '/admin/roles/5' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const target = roles.find((r) => r.id === 5);
      target.status = body.status;
      target.row_version += 1;
      target.rules = body.rules.map((r, i) => ({ ...r, id: 550 + i + 1 }));
      return ok(target);
    }
    if (path === '/admin/users/4/roles' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      // Strict A02 assertion: AccessBindingInput only allows 4 binding scopes
      for (const b of body.bindings) {
        expect(['self', 'dept', 'dept_tree', 'all']).toContain(b.scope_type);
      }
      const u = userBindings.find((item) => item.user_id === 4);
      u.auth_epoch += 1;
      u.row_version += 1;
      u.bindings = body.bindings;
      return ok(u);
    }
    if (path === '/admin/mask-rules' && req.method() === 'GET') {
      const roleId = Number(url.searchParams.get('role_id'));
      return ok(maskViews[roleId] ?? { role_id: roleId, role_version: 1, rules: [] });
    }
    if (path === '/admin/mask-rules' && req.method() === 'PUT') {
      const roleId = Number(url.searchParams.get('role_id'));
      const body = req.postDataJSON();
      writes.push({ path, roleId, body, headers: req.headers() });
      if (triggerMaskConflictOnce) {
        triggerMaskConflictOnce = false;
        maskViews[roleId].role_version = 3;
        maskViews[roleId].rules = [
          { id: 709, role_id: roleId, entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'reveal', row_version: 3 },
        ];
        return route.fulfill({
          status: 409,
          json: { code: 40902, message: '角色脱敏集合版本冲突', request_id: 's302-a02', data: null },
        });
      }
      const view = maskViews[roleId];
      view.role_version += 1;
      view.rules = body.rules.map((r, i) => ({ ...r, id: 800 + i, role_id: roleId, row_version: view.role_version }));
      return ok(view);
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Loading state & verify NO testing-only copy like "非流式配置页" or "思考/流式态不适用" in UI
  await page.goto('/admin?tab=roles_mask');
  await expect(page.getByLabel('正在加载权限治理配置')).toBeVisible();
  await expect(page.getByText(/非流式|思考\/流式态不适用/)).toHaveCount(0);
  await capture(page, info, 'roles-loading');
  releaseInitial();

  // 2. Select custom role dept_auditor -> department choice picker hits 503 error -> retry loads current-space choices (zero hardcoded names!)
  await page.getByRole('option', { name: /dept_auditor/ }).click();
  await expect(page.getByText('当前空间部门选项暂不可用')).toBeVisible();
  await page.getByRole('button', { name: '重试加载' }).click();
  await expect(page.getByText('当前空间 · 研发一部').first()).toBeVisible();
  await expect(page.getByText('当前空间 · 数智底座一期').first()).toBeVisible();
  // Verify pagination on choice picker works (page 2 has 云网运营中心)
  await page.getByRole('button', { name: '部门下一页' }).click();
  await expect(page.getByText('当前空间 · 云网运营中心')).toBeVisible();
  await capture(page, info, 'roles-matrix');

  // 3. Create custom role using strict AccessRoleCreate (code + real department choice via search)
  await page.getByRole('button', { name: '新建自定义角色' }).click();
  const modal = page.getByRole('dialog', { name: '新建自定义角色' });
  await modal.getByLabel(/角色唯一编码/).fill('project_reviewer');
  await modal.getByLabel('搜索部门').fill('研究院');
  await modal.getByRole('button', { name: '搜索部门' }).click();
  await modal.getByLabel('当前空间 · 人工智能研究院').check();
  await modal.getByRole('button', { name: '创建自定义角色' }).click();
  await expect(page.getByText(/已创建自定义角色「project_reviewer」/)).toBeVisible();
  expect(writes[0].body.rules[0].targets).toEqual([{ object_type: 'department', object_id: 16 }]);

  // 4. Independent user role bindings drawer (self account blocked from editing; edit user #4)
  await expect(page.getByText('本人账号不可自改')).toBeVisible();
  await page.getByRole('button', { name: '配置角色与范围' }).click();
  const drawer = page.getByRole('dialog', { name: /配置多角色与数据范围/ });
  await drawer.getByLabel('project_reviewer').check();
  await drawer.getByRole('button', { name: '保存并刷新授权代次' }).click();
  await expect(page.getByText(/授权代次递增至 #5/)).toBeVisible();
  expect(writes[1].headers['if-match']).toBe('"2"');

  // 5. Dynamic field masking matrix: 5 scenarios x 3 methods, resume_file_path locked to hide, 40902 conflict diff then reload & save
  await page.getByRole('button', { name: '动态字段脱敏矩阵' }).click();
  await page.getByLabel('选择脱敏目标角色').selectOption('4');
  await expect(page.getByLabel('原始简历文件位置在页面展示的脱敏策略')).toBeDisabled();
  await page.getByLabel('联系电话在页面展示的脱敏策略').selectOption('partial');
  await page.getByRole('button', { name: /保存脱敏规则（角色版本 v2）/ }).click();
  // First PUT returns 40902 -> conflict diff displayed, NOT silently overwritten!
  await expect(page.getByText(/脱敏规则集版本冲突（40902）：服务端已更新至角色版本 v3/)).toBeVisible();
  await expect(page.getByText(/服务端「明文可见」 vs 本地「局部遮盖」/)).toBeVisible();
  await capture(page, info, 'mask-conflict-diff');

  // Accept server latest, re-apply partial, save cleanly with If-Match "3"
  await page.getByRole('button', { name: '加载服务端最新脱敏配置' }).click();
  await page.getByLabel('联系电话在页面展示的脱敏策略').selectOption('partial');
  await page.getByRole('button', { name: /保存脱敏规则（角色版本 v3）/ }).click();
  await expect(page.getByText(/已按角色整集保存.*角色版本 v4/)).toBeVisible();
  expect(writes[3].headers['if-match']).toBe('"3"');
  expect(writes[3].headers['idempotency-key']).toBeTruthy();
  await capture(page, info, 'mask-matrix');

  expect(errors).toEqual([]);
});

test('A03 核心：自然到期无点击自动清空、跨窗口撤权重验、后台恢复先隐藏再重验', async ({
  page,
  baseURL,
}, info) => {
  const baseTime = Date.parse('2026-12-15T10:00:00Z');
  await page.clock.install({ time: baseTime });

  const errors = [];
  let grantStatus = 'approved';
  let grantActive = true;
  let grantRevokedAt = null;
  let grantExpiresIso = new Date(baseTime + 60_000).toISOString();
  let getGrantCalls = 0;
  let readCalls = [];
  let releaseResumeCheck = null;
  let epochChanged = false;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession({ id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 }));

  const currentServerIso = async () => {
    const ms = await page.evaluate(() => Date.now());
    return new Date(ms).toISOString();
  };

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-a03', data } });
    const nowIso = await currentServerIso();

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:admin', 'access:grants'],
        actions: ['access_grants:apply', 'access_grants:revoke', 'talents:sensitive_detail'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    const buildGrant = () => {
      const expired = Date.parse(nowIso) >= Date.parse(grantExpiresIso);
      const effectiveStatus = grantStatus === 'revoked' ? 'revoked' : expired ? 'expired' : grantStatus;
      const effectiveActive = effectiveStatus === 'approved' && grantActive && !expired;
      return {
        id: 810,
        applicant_id: 1,
        approver_id: 2,
        purpose: '核查同步异常联系方式（限时只读）',
        scope_snapshot: {
          resource: 'talent_archive',
          object_ids: [901],
          actions: ['read'],
          scenarios: ['page'],
          fields: ['phone', 'email'],
        },
        starts_at: new Date(baseTime - 60_000).toISOString(),
        expires_at: grantExpiresIso,
        status: effectiveStatus,
        revoked_at: grantRevokedAt,
        row_version: 2,
        is_currently_active: effectiveActive,
        available_actions: effectiveActive ? ['revoke'] : [],
        server_time: nowIso,
      };
    };
    if (path === '/access-grants' && req.method() === 'GET') {
      return ok({ items: [buildGrant()], total: 1, page: 1, page_size: 20, server_time: nowIso });
    }
    if (path === '/access-grants/810' && req.method() === 'GET') {
      getGrantCalls += 1;
      if (epochChanged) {
        return route.fulfill({
          status: 403,
          json: { code: 40301, message: '授权已变化', request_id: 's302-epoch', data: null },
        });
      }
      if (releaseResumeCheck) {
        const wait = releaseResumeCheck;
        releaseResumeCheck = null;
        await wait;
      }
      return ok(buildGrant());
    }
    if (path === '/access-grants/810/read' && req.method() === 'POST') {
      const body = req.postDataJSON();
      readCalls.push(body);
      return ok({
        grant_id: 810,
        object_id: body.object_id,
        purpose: body.purpose,
        expires_at: grantExpiresIso,
        server_time: nowIso,
        values: { phone: '138****6021', email: 'l***@qimai-demo.cn' },
      });
    }
    if (path.startsWith('/talents/')) {
      errors.push(`must_not_call_legacy_talent_endpoint:${path}`);
      return route.abort();
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Open active sensitive detail via dedicated POST /access-grants/810/read
  await page.goto('/admin?tab=grants');
  await expect(page.getByText(/限时访问授权生效中（授权单 #810/)).toBeVisible();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021')).toBeVisible();
  expect(readCalls[0]).toEqual({ object_id: 901, purpose: '核查同步异常联系方式（限时只读）' });
  await capture(page, info, 'a03-active-detail');

  // 2. Natural expiry: fast-forward clock 2 minutes WITHOUT clicking refresh -> detail auto-clears!
  await page.clock.fastForward(120_000);
  await expect(page.getByText('138****6021')).toHaveCount(0);
  await expect(page.getByText(/限时访问授权 #810 已自然到期，敏感详情已自动清除/)).toBeVisible();
  await capture(page, info, 'a03-auto-expired');

  // 3. Re-extend grant for background tab resume test: hide old detail during revalidation, wipe if revoked
  const extendedNow = await page.evaluate(() => Date.now());
  grantExpiresIso = new Date(extendedNow + 600_000).toISOString();
  grantStatus = 'approved';
  grantActive = true;
  await page.getByRole('button', { name: '刷新授权状态' }).click();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021')).toBeVisible();

  // Simulate another window revoking grant #810, then background tab resumes visibility
  grantStatus = 'revoked';
  grantActive = false;
  grantRevokedAt = new Date(extendedNow + 5_000).toISOString();
  let releaseCheck;
  releaseResumeCheck = new Promise((resolve) => {
    releaseCheck = resolve;
  });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  // Old sensitive detail MUST be hidden immediately while revalidating
  await expect(page.getByLabel('正在重新核验限时授权有效性')).toBeVisible();
  await expect(page.getByText('138****6021')).toHaveCount(0);
  releaseCheck();
  await expect(page.getByText(/已在其他会话被撤销，敏感详情已立即清空/)).toBeVisible();
  await expect(page.getByText('138****6021')).toHaveCount(0);
  expect(getGrantCalls).toBeGreaterThanOrEqual(1);

  // 4. Cross-window periodic revalidation detects remote revocation while page stays visible
  const nextNow = await page.evaluate(() => Date.now());
  grantExpiresIso = new Date(nextNow + 600_000).toISOString();
  grantStatus = 'approved';
  grantActive = true;
  grantRevokedAt = null;
  await page.getByRole('button', { name: '刷新授权状态' }).click();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021')).toBeVisible();

  // Remote session revokes while tab stays open -> periodic 15s revalidation catches & wipes it
  grantStatus = 'revoked';
  grantActive = false;
  grantRevokedAt = new Date(nextNow + 10_000).toISOString();
  await page.clock.fastForward(16_000);
  await expect(page.getByText('138****6021')).toHaveCount(0);
  await expect(page.getByText(/已在其他会话被撤销，敏感详情已立即清空/)).toBeVisible();

  // A revoked session may receive 403 before it can read the new grant status.
  grantStatus = 'approved';
  grantActive = true;
  grantRevokedAt = null;
  await page.getByRole('button', { name: '刷新授权状态' }).click();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021')).toBeVisible();
  epochChanged = true;
  await page.clock.fastForward(16_000);
  await expect(page.getByText(/原授权状态已清空/)).toBeVisible();
  await expect(page.getByText('138****6021')).toHaveCount(0);
  await expect(page.getByText(/限时访问授权生效中/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查看已授权敏感详情' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查看与处理 #810' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('A03 + A05：完整申请/禁自审/HR审批/撤权，以及失效后延迟返回与切号后延迟返回禁止回填敏感数据', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const writes = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const adminUser = { id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 };
  const hrUser = { id: 2, username: 'hr_demo', display_name: '林岚', role_code: 'hr', data_scope: 'all', unread_notification_count: 0 };
  const nowIso = new Date().toISOString();
  const inTwoHours = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

  let grants = [];
  let delayedReadGate = null;

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const authHeader = req.headers().authorization || '';
    const isHr = authHeader.includes('hr_demo');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-e11', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') return ok({ enabled: false, default_password_hint: '', accounts: [] });
    if (path === '/auth/logout') return ok(null);
    if (path === '/auth/login' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const targetUser = body.username === 'hr_demo' ? hrUser : adminUser;
      return ok({ access_token: `synthetic-${targetUser.username}`, expires_in: 3600, user: targetUser });
    }
    if (path === '/capabilities') {
      if (isHr) {
        return ok({
          features: ['access:v1', 'nav:dashboard', 'nav:talents', 'nav:approvals', 'nav:operations', 'access:grants'],
          actions: ['access_grants:approve', 'access_grants:revoke'],
        });
      }
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:admin', 'nav:operations', 'access:grants'],
        actions: ['access_grants:apply', 'access_grants:revoke'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/talents/summary') {
      return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/skills') return ok([{ skill_name: '人才画像', is_enabled: true, call_count: 8 }]);
    if (path === '/admin/ai-call-logs') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, summary: { total_calls: 0, total_tokens: 0, avg_latency_ms: 0, error_rate: 0 } });
    }
    if (path === '/admin/access-choices') return ok(serveChoicePage(url));
    if (path === '/access-grants' && req.method() === 'GET') {
      return ok({ items: grants, total: grants.length, page: 1, page_size: 20, server_time: new Date().toISOString() });
    }
    if (path === '/access-grants' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const created = {
        id: 803,
        applicant_id: 1,
        approver_id: null,
        purpose: body.purpose,
        scope_snapshot: body.scope_snapshot,
        starts_at: body.starts_at,
        expires_at: body.expires_at,
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
        server_time: nowIso,
      };
      grants = [created, ...grants];
      return ok(created);
    }
    if (path === '/access-grants/803' && req.method() === 'GET') {
      const g = grants.find((item) => item.id === 803);
      return ok({ ...g, server_time: new Date().toISOString() });
    }
    if (path === '/access-grants/803/actions' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const target = grants.find((g) => g.id === 803);
      if (body.action === 'approve') {
        target.status = 'approved';
        target.approver_id = 2;
        target.is_currently_active = true;
        target.available_actions = ['revoke'];
        target.row_version += 1;
        target.starts_at = new Date(Date.now() - 60_000).toISOString();
        target.expires_at = inTwoHours;
      } else if (body.action === 'revoke') {
        target.status = 'revoked';
        target.is_currently_active = false;
        target.revoked_at = new Date().toISOString();
        target.available_actions = [];
        target.row_version += 1;
      }
      return ok({ ...target, server_time: new Date().toISOString() });
    }
    if (path === '/access-grants/803/read' && req.method() === 'POST') {
      const body = req.postDataJSON();
      if (delayedReadGate) {
        const wait = delayedReadGate;
        delayedReadGate = null;
        await wait;
      }
      return ok({
        grant_id: 803,
        object_id: body.object_id,
        purpose: body.purpose,
        expires_at: inTwoHours,
        server_time: new Date().toISOString(),
        values: { phone: '139****8811', email: 'lu***@qimai-demo.cn' },
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Admin submits grant using real /admin/access-choices?kind=talent (submit disabled until object chosen!)
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(adminUser));
  await page.goto('/admin?tab=grants');
  await expect(page.getByText('默认受限状态：系统管理员敏感详情默认不可见')).toBeVisible();
  await expect(page.getByText(/非流式|思考\/流式态不适用/)).toHaveCount(0);

  await page.getByRole('button', { name: '发起限时访问申请' }).click();
  const applyDialog = page.getByRole('dialog', { name: '发起限时访问授权申请' });
  await expect(applyDialog.getByRole('button', { name: '提交限时访问申请' })).toBeDisabled();
  await applyDialog.getByLabel('搜索人员档案').fill('陆青禾');
  await applyDialog.getByRole('button', { name: '搜索人员档案' }).click();
  await applyDialog.getByLabel('陆青禾 · 研发一部').check();
  await applyDialog.getByLabel(/核查用途说明/).fill('核查当前空间研发一部陆青禾档案脱敏联系方式一致性，仅只读核对不下载。');
  await applyDialog.getByRole('button', { name: '提交限时访问申请' }).click();
  await expect(page.getByText(/已提交限时访问申请 #803/)).toBeVisible();
  expect(writes[0].body.scope_snapshot).toEqual({
    resource: 'talent_archive',
    object_ids: [901],
    actions: ['read'],
    scenarios: ['page'],
    fields: ['phone', 'email'],
  });
  expect(Object.hasOwn(writes[0].body, 'applicant_id')).toBe(false);

  // 2. Anti-self-approval check
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const selfDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await expect(selfDrawer.getByText(/禁止自审：申请人不可审批本人发起的限时访问申请/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(selfDrawer).toHaveCount(0);

  // 3. Switch to HR -> approve #803 with review_comment
  await page.getByRole('button', { name: '切换账号' }).click();
  await page.getByLabel('系统账号').fill('hr_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');

  await page.getByRole('button', { name: '临时授权审批' }).click();
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const hrDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await hrDrawer.getByLabel('审批说明（驳回时必填）').fill('核准限时只读');
  await hrDrawer.getByRole('button', { name: '批准限时授权' }).click();
  await expect(page.getByText(/已批准限时访问授权 #803/)).toBeVisible();
  expect(writes[1].body).toEqual({ action: 'approve', review_comment: '核准限时只读' });
  expect(writes[1].headers['if-match']).toBe('"1"');
  await capture(page, info, 'grants-hr-approved');

  // 4. Switch back to Admin -> Test LATE RESPONSE AFTER REVOCATION does NOT repopulate sensitive detail!
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '切换账号' }).click();
  await page.getByLabel('系统账号').fill('admin_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
  await page.goto('/admin?tab=grants');

  let releaseLateReadAfterRevoke;
  delayedReadGate = new Promise((resolve) => {
    releaseLateReadAfterRevoke = resolve;
  });
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();

  // While /read is still in-flight, revoke #803!
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const revokeDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await revokeDrawer.getByRole('button', { name: '立即撤销授权' }).click();
  await revokeDrawer.getByRole('button', { name: '确认立即撤销' }).click();
  await expect(page.getByText(/限时访问授权 #803 已立即撤销/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(revokeDrawer).toHaveCount(0);

  // Release delayed /read response -> MUST NOT populate sensitive phone!
  releaseLateReadAfterRevoke();
  await expect(page.getByText('139****8811')).toHaveCount(0);
  await capture(page, info, 'grants-revoked-late-dropped');

  // 5. Re-enable grant -> Start in-flight /read -> Switch account -> Release delayed /read -> Zero leak!
  grants[0].status = 'approved';
  grants[0].is_currently_active = true;
  grants[0].revoked_at = null;
  grants[0].available_actions = ['revoke'];
  await page.getByRole('button', { name: '刷新授权状态' }).click();

  let releaseLateReadAfterSwitch;
  delayedReadGate = new Promise((resolve) => {
    releaseLateReadAfterSwitch = resolve;
  });
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(page).toHaveURL('/login');
  releaseLateReadAfterSwitch();
  await page.getByLabel('系统账号').fill('hr_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
  await expect(page.getByText('139****8811')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('A02：live 模式 503/404 绝不静默伪造，支持空态、错误恢复与显式隔离测试 Mock', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let mode = '503';
  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession({ id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 }));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-err', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:admin', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: ['roles:manage', 'mask_rules:manage', 'access_grants:apply'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/admin/roles' || path === '/admin/users/role-bindings') {
      if (mode === '503') {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '权限治理服务暂不可用', request_id: 's302-err', data: null },
        });
      }
      if (mode === '404') {
        return route.fulfill({
          status: 404,
          json: { code: 40401, message: '权限接口尚未开放', request_id: 's302-err', data: null },
        });
      }
      return ok({ items: [], total: 0, page: 1, page_size: 20 });
    }
    return route.abort();
  });

  // 1. Live 503 error state (NO silent mock, NO mock opt-in button on 503!)
  await page.goto('/admin?tab=roles_mask');
  await expect(page.getByText('角色与脱敏规则加载或保存失败')).toBeVisible();
  await expect(page.getByText('权限治理服务暂不可用')).toBeVisible();
  await expect(page.getByRole('button', { name: '启用隔离测试 Mock' })).toHaveCount(0);
  await capture(page, info, 'roles-error-503');

  // 2. Recover to empty state
  mode = 'empty';
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('暂无角色定义')).toBeVisible();
  await capture(page, info, 'roles-empty');

  // 3. Explicit 404 shows "接口尚未开放" + opt-in isolated Mock toggle
  mode = '404';
  await page.getByRole('button', { name: '刷新配置' }).click();
  await expect(page.getByRole('heading', { name: '权限配置接口尚未开放' })).toBeVisible();
  await page.getByRole('button', { name: '启用隔离测试 Mock' }).click();
  await expect(page.getByText('隔离测试 Mock 沙箱（仅本地验证）')).toBeVisible();
  await expect(page.getByRole('option', { name: /dept_auditor/ })).toBeVisible();
  await capture(page, info, 'roles-isolated-mock');

  // Exit Mock cleanly back to live empty state
  mode = 'empty';
  await page.getByRole('button', { name: '退出 Mock 返回真实接口' }).click();
  await expect(page.getByText('暂无角色定义')).toBeVisible();

  expect(errors).toEqual([]);
});
