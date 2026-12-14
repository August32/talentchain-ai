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

function makeInitialRoles() {
  return [
    {
      id: 1,
      code: 'employee',
      display_name: '普通员工（预设）',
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
      display_name: 'HR 专员（预设）',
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
      display_name: '管理决策层（预设）',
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
      display_name: '系统管理员（预设）',
      is_preset: true,
      status: 'active',
      row_version: 2,
      rules: [
        { id: 401, resource: 'access_governance', action: 'manage', effect: 'allow', scope_type: 'all', targets: [] },
        { id: 402, resource: 'talent_archive', action: 'read_sensitive_detail', effect: 'deny', scope_type: 'all', targets: [] },
      ],
    },
    {
      id: 5,
      code: 'dept_auditor',
      display_name: '部门专项核查员（自定义）',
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
          targets: [
            { object_type: 'department', object_id: 1, object_label: '数字研发一部' },
            { object_type: 'department', object_id: 2, object_label: '数据治理与智能部' },
          ],
        },
        {
          id: 502,
          resource: 'analytics',
          action: 'read',
          effect: 'allow',
          scope_type: 'project',
          targets: [
            { object_type: 'project', object_id: 201, object_label: '政务大模型底座专项（2026）' },
          ],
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

function makeInitialUserBindings() {
  return [
    {
      user_id: 1,
      username: 'admin_demo',
      display_name: '陈安',
      primary_role_code: 'admin',
      dept_name: '安全合规与审计部',
      auth_epoch: 3,
      row_version: 2,
      bindings: [
        { role_id: 4, role_code: 'admin', role_label: '系统管理员（预设）', scope_type: 'all' },
      ],
    },
    {
      user_id: 4,
      username: 'emp_zhangwei',
      display_name: '张伟',
      primary_role_code: 'employee',
      dept_name: '数字研发一部',
      auth_epoch: 4,
      row_version: 2,
      bindings: [
        { role_id: 1, role_code: 'employee', role_label: '普通员工（预设）', scope_type: 'self' },
        { role_id: 5, role_code: 'dept_auditor', role_label: '部门专项核查员（自定义）', scope_type: 'selected_depts' },
      ],
    },
  ];
}

function makeInitialMaskRules() {
  return [
    {
      id: 701,
      role_id: 4,
      role_code: 'admin',
      entity: 'talent_archive',
      field_name: 'phone',
      scenario: 'page_detail',
      method: 'hide',
      row_version: 1,
    },
    {
      id: 702,
      role_id: 2,
      role_code: 'hr',
      entity: 'talent_archive',
      field_name: 'phone',
      scenario: 'page_detail',
      method: 'mask_middle',
      row_version: 1,
    },
  ];
}

test('四角色与自定义角色能力裁剪导航、二级菜单、默认管理员敏感详情不可见及深链受限', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const scenarios = [
    {
      name: 'employee',
      user: { id: 10, username: 'emp_demo', display_name: '张伟', role_code: 'employee', data_scope: 'self', unread_notification_count: 0 },
      caps: {
        features: ['nav:dashboard', 'nav:assessments', 'nav:training', 'nav:knowledge', 'nav:operations', 'tasks'],
        actions: [],
      },
      expectedPaths: ['/assessments', '/dashboard', '/knowledge', '/operations', '/training'],
      blockedDeepLink: '/admin',
      blockedText: '当前有效能力未开放该业务模块',
    },
    {
      name: 'hr',
      user: { id: 2, username: 'hr_demo', display_name: '林岚', role_code: 'hr', data_scope: 'all', unread_notification_count: 0 },
      caps: {
        features: ['nav:dashboard', 'nav:talents', 'nav:matching', 'nav:approvals', 'nav:operations', 'tasks'],
        actions: ['access_grants:approve', 'access_grants:revoke'],
      },
      expectedPaths: ['/approvals', '/dashboard', '/matching', '/operations', '/talents'],
      blockedDeepLink: '/analytics',
      blockedText: '当前有效能力未开放该业务模块',
    },
    {
      name: 'executive',
      user: { id: 3, username: 'exec_demo', display_name: '顾明远', role_code: 'executive', data_scope: 'all', unread_notification_count: 0 },
      caps: {
        features: ['nav:dashboard', 'nav:analytics', 'nav:approvals', 'nav:operations', 'tasks'],
        actions: ['access_grants:approve'],
      },
      expectedPaths: ['/analytics', '/approvals', '/dashboard', '/operations'],
      blockedDeepLink: '/talents',
      blockedText: '当前有效能力未开放该业务模块',
    },
    {
      name: 'admin_default_no_sensitive',
      user: { id: 1, username: 'admin_demo', display_name: '陈安', role_code: 'admin', data_scope: 'all', unread_notification_count: 0 },
      caps: {
        features: ['nav:dashboard', 'nav:knowledge', 'nav:skills', 'nav:operations', 'nav:admin', 'tasks', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: ['roles:manage', 'mask_rules:manage', 'access_grants:apply'],
      },
      expectedPaths: ['/admin', '/dashboard', '/knowledge', '/operations', '/skills'],
      blockedDeepLink: '/talents',
      blockedText: '管理员默认不可查看敏感人才详情',
      captureName: 'admin-default-blocked',
    },
    {
      name: 'custom_dept_auditor',
      user: { id: 11, username: 'auditor_demo', display_name: '沈清河', role_code: 'hr', data_scope: 'dept', unread_notification_count: 0 },
      caps: {
        features: ['role_label:部门专项核查员', 'nav:dashboard', 'nav:analytics', 'nav:operations', 'tasks'],
        actions: [],
      },
      expectedPaths: ['/analytics', '/dashboard', '/operations'],
      blockedDeepLink: '/knowledge',
      blockedText: '当前有效能力未开放该业务模块',
      customLabel: '部门专项核查员',
      captureName: 'custom-role-pruned',
    },
  ];

  let activeScenario = scenarios[0];

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-cap', data } });
    const empty = { items: [], total: 0, page: 1, page_size: 20, unread_count: 0 };

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') {
      return ok({ enabled: false, default_password_hint: '', accounts: [] });
    }
    if (path === '/capabilities') return ok(activeScenario.caps);
    if (path === '/departments') return ok({ items: [] });
    if (path === '/notifications' || path === '/approvals' || path === '/assessments' || path === '/training/plans') {
      return ok(empty);
    }
    if (path === '/skills') return ok([{ skill_name: '人才画像', is_enabled: true, call_count: 8 }]);
    if (path === '/admin/ai-call-logs') {
      return ok({ ...empty, summary: { total_calls: 8, total_tokens: 1200, avg_latency_ms: 420, error_rate: 0 } });
    }
    if (path === '/talents/summary') {
      return ok({
        total: 20,
        in_service: 15,
        candidate_pool: 5,
        core: 4,
        departments: [{ dept_id: 1, dept_name: '数字研发一部', in_service: 15, candidate_pool: 5 }],
      });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/talents') return ok(empty);
    if (path === '/kb/documents' || path === '/chat/sessions') return ok(empty);
    if (path === '/tasks') return ok(empty);

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  for (const sc of scenarios) {
    activeScenario = sc;
    await page.goto('/login');
    await page.evaluate((sess) => {
      localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
    }, makeSession(sc.user));

    await page.goto('/dashboard');
    const navLinks = page.getByRole('navigation', { name: '主业务导航' }).getByRole('link');
    await expect
      .poll(async () =>
        (await navLinks.evaluateAll((nodes) => nodes.map((n) => n.pathname))).sort(),
      )
      .toEqual(sc.expectedPaths);

    if (sc.customLabel) {
      await expect(page.getByText(sc.customLabel).first()).toBeVisible();
    }

    // Verify restricted deep link is blocked
    await page.goto(sc.blockedDeepLink);
    await expect(page.getByText(sc.blockedText)).toBeVisible();
    if (sc.captureName) {
      await capture(page, info, sc.captureName);
    }
  }

  // Verify admin sub-tab deep-link blocked when capability lacks access:grants
  activeScenario = {
    ...scenarios[3],
    caps: {
      features: ['nav:dashboard', 'nav:admin', 'tasks'],
      actions: [],
    },
  };
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(scenarios[3].user));
  await page.goto('/admin?tab=grants');
  await expect(page.getByText('限时访问授权不可用')).toBeVisible();
  await expect(page.getByRole('button', { name: '角色与字段脱敏' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '限时访问授权' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('角色六类范围维护、自定义角色创建、多角色分配、字段脱敏矩阵与键盘交互', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const writes = [];
  const roles = makeInitialRoles();
  const userBindings = makeInitialUserBindings();
  const maskRules = makeInitialMaskRules();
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
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-rm', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['nav:dashboard', 'nav:admin', 'nav:operations', 'access:roles', 'access:mask_rules', 'access:grants'],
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
      return ok({ items: roles, user_bindings: userBindings });
    }
    if (path === '/admin/roles' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const created = {
        id: 6,
        code: body.code,
        display_name: body.display_name,
        is_preset: false,
        status: 'active',
        row_version: 1,
        rules: body.rules.map((r, i) => ({ ...r, id: 600 + i + 1 })),
      };
      roles.push(created);
      return ok(created);
    }
    if (path === '/admin/roles/5' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const target = roles.find((r) => r.id === 5);
      target.row_version += 1;
      target.rules = body.rules.map((r, i) => ({ ...r, id: 550 + i + 1 }));
      return ok(target);
    }
    if (path === '/admin/users/4/roles' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const u = userBindings.find((item) => item.user_id === 4);
      u.auth_epoch += 1;
      u.row_version += 1;
      u.bindings = body.bindings.map((b) => {
        const r = roles.find((item) => item.id === b.role_id);
        return { role_id: b.role_id, role_code: r.code, role_label: r.display_name, scope_type: b.scope_type };
      });
      return ok(u);
    }
    if (path === '/admin/mask-rules' && req.method() === 'GET') {
      return ok({ items: maskRules });
    }
    if (path === '/admin/mask-rules' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const existing = maskRules.find(
        (m) =>
          m.role_id === body.role_id &&
          m.entity === body.entity &&
          m.field_name === body.field_name &&
          m.scenario === body.scenario,
      );
      if (existing) {
        existing.method = body.method;
        existing.row_version += 1;
        return ok(existing);
      }
      const added = {
        id: 799,
        role_id: body.role_id,
        role_code: roles.find((r) => r.id === body.role_id)?.code ?? 'custom',
        entity: body.entity,
        field_name: body.field_name,
        scenario: body.scenario,
        method: body.method,
        row_version: 1,
      };
      maskRules.push(added);
      return ok(added);
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Loading state
  await page.goto('/admin?tab=roles_mask');
  await expect(page.getByLabel('正在加载权限治理配置')).toBeVisible();
  await capture(page, info, 'roles-loading');
  releaseInitial();

  // 2. Role list, 6 scopes & explicit deny display
  await expect(page.getByRole('option', { name: /部门专项核查员/ })).toBeVisible();
  await page.getByRole('option', { name: /部门专项核查员/ }).click();
  await expect(page.getByText('显式拒绝（优先）')).toBeVisible();
  await expect(page.getByText('政务大模型底座专项（2026）').first()).toBeVisible();
  await capture(page, info, 'roles-matrix');

  // 3. Toggle rule effect and save with If-Match + Idempotency-Key
  await page.getByRole('switch', { name: '切换规则 1 允许或显式拒绝' }).click();
  await page.getByRole('button', { name: /保存规则（v1）/ }).click();
  await expect(page.getByText(/已保存角色「部门专项核查员（自定义）」/)).toBeVisible();
  expect(writes[0].headers['if-match']).toBe('"1"');
  expect(writes[0].headers['idempotency-key']).toBeTruthy();

  // 4. Create new custom role with selected_depts scope
  await page.getByRole('button', { name: '新建自定义角色' }).click();
  const modal = page.getByRole('dialog', { name: '新建自定义角色' });
  await modal.getByLabel('角色唯一编码').fill('project_reviewer');
  await modal.getByLabel('角色显示名称').fill('项目专项评审员');
  await modal.getByRole('button', { name: '创建自定义角色' }).click();
  await expect(page.getByText(/已创建自定义角色「项目专项评审员」/)).toBeVisible();

  // 5. Assign multi-role to user #4 & verify auth epoch increment + Escape close
  await page.getByRole('button', { name: '配置角色与范围' }).nth(1).click();
  const drawer = page.getByRole('dialog', { name: /配置多角色与数据范围/ });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel('项目专项评审员').check();
  await drawer.getByRole('button', { name: '保存并刷新授权代次' }).click();
  await expect(page.getByText(/授权代次递增至 #5/)).toBeVisible();
  expect(writes[2].headers['if-match']).toBe('"2"');

  // 6. Switch to dynamic field masking matrix & update cell
  await page.getByRole('button', { name: '动态字段脱敏矩阵' }).click();
  await expect(page.getByText('未显式配置的敏感字段默认按「完全隐藏」处理')).toBeVisible();
  await page.getByLabel('选择脱敏目标角色').selectOption('4');
  await page.getByLabel('联系电话在页面详情的脱敏策略').selectOption('mask_middle');
  await expect(page.getByText(/已更新为「中间掩码」/)).toBeVisible();
  await capture(page, info, 'mask-matrix');

  expect(errors).toEqual([]);
});

test('E11 限时访问授权：默认不可见、申请、禁自审、切换 HR 审批清除旧状态、受控查看、撤权与到期清空详情', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const writes = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const adminUser = {
    id: 1,
    username: 'admin_demo',
    display_name: '陈安',
    role_code: 'admin',
    data_scope: 'all',
    unread_notification_count: 1,
  };
  const hrUser = {
    id: 2,
    username: 'hr_demo',
    display_name: '林岚',
    role_code: 'hr',
    data_scope: 'all',
    unread_notification_count: 0,
  };

  let grants = [
    {
      id: 802,
      applicant_id: 1,
      applicant_name: '陈安（系统管理员）',
      approver_id: 2,
      approver_name: '林岚（HR 负责人）',
      purpose: '历史季度安全演练档案字段抽查（已到期自动回收）',
      scope_snapshot: {
        scope_type: 'selected_depts',
        resource: 'talent_archive',
        target_ids: [502],
        target_labels: ['苏婉清（数据治理与智能部 · 资深专家）'],
        actions: ['read_sensitive_detail'],
      },
      starts_at: '2026-12-10T08:00:00Z',
      expires_at: '2026-12-10T12:00:00Z',
      status: 'expired',
      revoked_at: null,
      row_version: 2,
      is_currently_active: false,
      available_actions: [],
      review_comment: '单日演练只读核查',
    },
  ];
  let forceExpireNextRefresh = false;

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const authHeader = req.headers().authorization || '';
    const isHr = authHeader.includes('hr_demo');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 's302-grant', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') {
      return ok({ enabled: false, default_password_hint: '', accounts: [] });
    }
    if (path === '/auth/logout') return ok(null);
    if (path === '/auth/login' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const targetUser = body.username === 'hr_demo' ? hrUser : adminUser;
      return ok({ access_token: `synthetic-${targetUser.username}`, expires_in: 3600, user: targetUser });
    }
    if (path === '/capabilities') {
      if (isHr) {
        return ok({
          features: ['nav:dashboard', 'nav:talents', 'nav:approvals', 'nav:operations', 'access:grants'],
          actions: ['access_grants:approve', 'access_grants:revoke'],
        });
      }
      const hasActive = grants.some((g) => g.status === 'approved' && g.is_currently_active);
      return ok({
        features: ['nav:dashboard', 'nav:admin', 'nav:operations', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: hasActive
          ? ['roles:manage', 'mask_rules:manage', 'access_grants:apply', 'access_grants:revoke', 'talents:sensitive_detail']
          : ['roles:manage', 'mask_rules:manage', 'access_grants:apply', 'access_grants:revoke'],
      });
    }
    if (path === '/notifications') {
      return ok({
        unread_count: isHr ? 0 : 1,
        items: isHr
          ? []
          : [
              {
                id: 91,
                receiver_user_id: 1,
                notify_type: 'hitl_pending',
                title: '管理员专属旧通知',
                content: '切换账号后该通知不应残留',
                link_path: null,
                is_read: 0,
                created_at: '2026-12-14T09:00:00Z',
              },
            ],
      });
    }
    if (path === '/approvals') return ok({ items: [], total: 0, page: 1, page_size: 20 });
    if (path === '/talents/summary') {
      return ok({
        total: 20,
        in_service: 15,
        candidate_pool: 5,
        core: 4,
        departments: [{ dept_id: 1, dept_name: '数字研发一部', in_service: 15, candidate_pool: 5 }],
      });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/skills') return ok([{ skill_name: '人才画像', is_enabled: true, call_count: 8 }]);
    if (path === '/admin/ai-call-logs') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, summary: { total_calls: 8, total_tokens: 1000, avg_latency_ms: 400, error_rate: 0 } });
    }
    if (path === '/access-grants' && req.method() === 'GET') {
      if (forceExpireNextRefresh) {
        grants = grants.map((g) =>
          g.status === 'approved'
            ? { ...g, status: 'expired', is_currently_active: false, available_actions: [] }
            : g,
        );
        forceExpireNextRefresh = false;
      }
      return ok({ items: grants });
    }
    if (path === '/access-grants' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const created = {
        id: 803,
        applicant_id: 1,
        applicant_name: '陈安（系统管理员）',
        approver_id: null,
        approver_name: null,
        purpose: body.purpose,
        scope_snapshot: body.scope_snapshot,
        starts_at: body.starts_at,
        expires_at: body.expires_at,
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
      };
      grants = [created, ...grants];
      return ok(created);
    }
    if (path === '/access-grants/803/actions' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const target = grants.find((g) => g.id === 803);
      if (body.action === 'approve') {
        target.status = 'approved';
        target.approver_id = 2;
        target.approver_name = '林岚（HR 负责人）';
        target.is_currently_active = true;
        target.available_actions = ['revoke'];
        target.row_version += 1;
        target.review_comment = body.comment || '仅限本次异常核查只读访问';
      } else if (body.action === 'revoke') {
        target.status = 'revoked';
        target.is_currently_active = false;
        target.revoked_at = '2026-12-14T14:30:00Z';
        target.available_actions = [];
        target.row_version += 1;
      }
      return ok(target);
    }
    if (path === '/talents/tasks/stale') {
      if (isHr) {
        errors.push('stale_upload_polled_after_account_switch');
        return route.abort();
      }
      return ok({ task_id: 'stale', total: 1, done: 0, failed: 0, hitl_count: 0, status: 'processing', items: [] });
    }
    if (path === '/talents/501' && req.method() === 'GET') {
      const active = grants.find((g) => g.id === 803 && g.status === 'approved' && g.is_currently_active);
      if (!active) {
        return route.fulfill({
          status: 403,
          json: { code: 40301, message: '限时授权已失效，拒绝查看敏感详情', request_id: 's302-grant', data: null },
        });
      }
      return ok({
        talent_id: 501,
        full_name: '林致远',
        dept_name: '数字研发一部',
        phone: '138****6021（授权核查视图）',
        email: 'l***@qimai-demo.cn',
        id_card_masked: '1101**********3812',
        grant_id: 803,
        expires_at: active.expires_at,
        watermark: '限时只读授权 #803 · 严禁下载或外发',
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Admin enters grants tab -> Default locked posture, zero sensitive plaintext
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
    localStorage.setItem('tc_exam_draft_99', JSON.stringify({ 1: 'A' }));
    sessionStorage.setItem('tc_active_resume_upload_v1', JSON.stringify({ taskId: 'stale', queueNames: ['a.pdf'], ownerUserId: 1, total: 1 }));
  }, makeSession(adminUser));

  await page.goto('/admin?tab=grants');
  await expect(page.getByText('默认受限状态：系统管理员敏感详情默认不可见')).toBeVisible();
  await expect(page.getByText('138****6021')).toHaveCount(0);
  await capture(page, info, 'grants-default-locked');

  // 2. Admin submits temporary access grant with long purpose text
  await page.getByRole('button', { name: '发起限时访问申请' }).click();
  const applyDialog = page.getByRole('dialog', { name: '发起限时访问授权申请' });
  await applyDialog
    .getByLabel('核查用途说明（必填）')
    .fill('核查研发一部首席架构师林致远在组织同步中的脱敏联系方式与历史履历版本一致性，仅执行只读核对，不下载、不导出任何敏感原文。');
  await applyDialog.getByRole('button', { name: '提交限时访问申请' }).click();
  await expect(page.getByText(/已提交限时访问申请 #803/)).toBeVisible();

  // 3. Anti-self-approval check: admin opening their own pending grant cannot approve
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const selfDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await expect(selfDrawer.getByText(/禁止自审：申请人不可审批本人发起的限时访问申请/)).toBeVisible();
  await expect(selfDrawer.getByRole('button', { name: '批准限时授权' })).toHaveCount(0);
  await capture(page, info, 'grants-self-review-blocked');
  await page.keyboard.press('Escape');

  // 4. Switch account to HR Lead -> Verify old localStorage/sessionStorage & notifications wiped!
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(page).toHaveURL('/login');
  const staleAfterLogout = await page.evaluate(() => ({
    draft: localStorage.getItem('tc_exam_draft_99'),
    upload: sessionStorage.getItem('tc_active_resume_upload_v1'),
  }));
  expect(staleAfterLogout).toEqual({ draft: null, upload: null });

  await page.getByLabel('系统账号').fill('hr_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');

  // HR Lead opens header approver drawer & approves grant #803
  await page.getByRole('button', { name: '临时授权审批' }).click();
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const hrDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await hrDrawer.getByLabel('审批说明（驳回时必填）').fill('核准限时只读核查，禁止外发');
  await hrDrawer.getByRole('button', { name: '批准限时授权' }).click();
  await expect(page.getByText(/已批准限时访问授权 #803/)).toBeVisible();
  expect(writes[1].headers['if-match']).toBe('"1"');
  expect(writes[1].headers['idempotency-key']).toBeTruthy();
  await capture(page, info, 'grants-hr-approved');

  // 5. Switch account back to Admin -> Inspect active sensitive detail -> Expiry wipe check -> Revoke wipe check
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '切换账号' }).click();
  await page.getByLabel('系统账号').fill('admin_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');

  await page.goto('/admin?tab=grants');
  await expect(page.getByText(/限时访问授权生效中（授权单 #803/)).toBeVisible();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021（授权核查视图）')).toBeVisible();
  await capture(page, info, 'grants-active-detail');

  // Revoke active grant via inline confirmation -> Sensitive detail MUST disappear immediately!
  await page.getByRole('button', { name: '查看与处理 #803' }).click();
  const revokeDrawer = page.getByRole('dialog', { name: '限时访问授权详情 · #803' });
  await revokeDrawer.getByRole('button', { name: '立即撤销授权' }).click();
  await expect(revokeDrawer.getByText(/确认立即撤销授权 #803/)).toBeVisible();
  await revokeDrawer.getByRole('button', { name: '确认立即撤销' }).click();
  await expect(page.getByText(/限时访问授权 #803 已立即撤销，受控敏感详情已清空/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(revokeDrawer).toHaveCount(0);
  await expect(page.getByText('138****6021（授权核查视图）')).toHaveCount(0);
  await capture(page, info, 'grants-revoked-wiped');

  // Re-activate grant to verify expiry on refresh also wipes sensitive detail
  grants[0].status = 'approved';
  grants[0].is_currently_active = true;
  grants[0].available_actions = ['revoke'];
  await page.getByRole('button', { name: '刷新授权状态' }).click();
  await page.getByRole('button', { name: '查看已授权敏感详情' }).click();
  await expect(page.getByText('138****6021（授权核查视图）')).toBeVisible();

  forceExpireNextRefresh = true;
  await page.getByRole('button', { name: '刷新授权状态' }).click();
  await expect(page.getByText('138****6021（授权核查视图）')).toHaveCount(0);
  await expect(page.getByText(/限时访问授权 #803 已到期或已被撤销，先前查看的敏感详情已立即清空/)).toBeVisible();

  expect(errors).toEqual([]);
});

test('服务异常不静默伪造，支持空态、错误恢复与显式隔离测试 Mock', async ({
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
        features: ['nav:dashboard', 'nav:admin', 'access:roles', 'access:mask_rules', 'access:grants'],
        actions: ['roles:manage', 'mask_rules:manage', 'access_grants:apply'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/admin/roles' || path === '/admin/mask-rules') {
      if (mode === '503') {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '权限治理服务暂不可用', request_id: 's302-err', data: null },
        });
      }
      if (mode === '404') {
        return route.fulfill({
          status: 404,
          json: { code: 40401, message: '权限配置接口尚未部署', request_id: 's302-err', data: null },
        });
      }
      return ok({ items: [], user_bindings: [] });
    }
    return route.abort();
  });

  // 1. 503 Error state (no silent mock)
  await page.goto('/admin?tab=roles_mask');
  await expect(page.getByText('角色与脱敏规则加载或保存失败')).toBeVisible();
  await expect(page.getByText('权限治理服务暂不可用')).toBeVisible();
  await capture(page, info, 'roles-error-503');

  // 2. Recover to empty state
  mode = 'empty';
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('暂无角色定义')).toBeVisible();
  await capture(page, info, 'roles-empty');

  // 3. Explicit isolated Mock toggle when backend returns 404
  mode = '404';
  await page.getByRole('button', { name: '刷新配置' }).click();
  await expect(page.getByRole('button', { name: '启用隔离测试 Mock' })).toBeVisible();
  await page.getByRole('button', { name: '启用隔离测试 Mock' }).click();
  await expect(page.getByText('隔离测试 Mock 沙箱（仅本地验证）')).toBeVisible();
  await expect(page.getByRole('option', { name: /部门专项核查员/ })).toBeVisible();
  await capture(page, info, 'roles-isolated-mock');

  // Exit Mock cleanly
  mode = 'empty';
  await page.getByRole('button', { name: '退出 Mock 返回真实接口' }).click();
  await expect(page.getByText('暂无角色定义')).toBeVisible();

  expect(errors).toEqual([]);
});
