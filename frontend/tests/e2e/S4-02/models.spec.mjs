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
  await page.screenshot({
    path: info.outputPath(`${name}.png`),
    animations: 'disabled',
  });
}

function makeSession(user, token = `synthetic-${user.username}`) {
  return { token, user };
}

const ADMIN_USER = {
  id: 1,
  username: 'admin_demo',
  display_name: '陈安',
  role_code: 'admin',
  data_scope: 'all',
  unread_notification_count: 0,
};

const HR_USER = {
  id: 2,
  username: 'hr_demo',
  display_name: '林岚',
  role_code: 'hr',
  data_scope: 'all',
  unread_notification_count: 0,
};

function makeEndpoints() {
  return [
    {
      endpoint_ref: 'local_vllm_qwen32b',
      label: '内网私有推理集群 A',
      domain: 'local',
      capabilities: ['chat', 'embedding'],
      models: ['qwen2.5-32b-instruct', 'bge-m3-local'],
      available: true,
      price: null,
    },
    {
      endpoint_ref: 'cloud_cn_deepseek',
      label: '国内合规云端通道',
      domain: 'cloud',
      capabilities: ['chat', 'rerank'],
      models: ['deepseek-v3-cn', 'bge-reranker-cn'],
      available: true,
      price: {
        currency: 'CNY',
        input_per_million: '2.00',
        output_per_million: '8.00',
      },
    },
    {
      endpoint_ref: 'cloud_us_vision',
      label: '国际视觉分析通道',
      domain: 'cloud',
      capabilities: ['vision', 'chat'],
      models: ['vision-pro-2026'],
      available: true,
      price: {
        currency: 'USD',
        input_per_million: '2.50',
        output_per_million: '10.00',
      },
    },
  ];
}

function makeInitialRoutes() {
  return [
    {
      id: 101,
      row_version: 1,
      scenario: 'talent_archive_parse',
      data_class: 'sensitive',
      capability: 'chat',
      endpoint_ref: 'local_vllm_qwen32b',
      model_name: 'qwen2.5-32b-instruct',
      priority: 1,
      status: 'active',
    },
    {
      id: 102,
      row_version: 1,
      scenario: 'policy_public_qa',
      data_class: 'public',
      capability: 'chat',
      endpoint_ref: 'cloud_cn_deepseek',
      model_name: 'deepseek-v3-cn',
      priority: 10,
      status: 'active',
    },
  ];
}

function makeSkills() {
  return [
    {
      id: 1,
      skill_code: 'archive_parser',
      skill_name: '简历解析与画像抽取',
      provider_type: 'builtin',
      is_enabled: 1,
      custom_preference_rule: '优先识别核心项目业绩',
      call_count: 14,
      updated_at: '2026-12-15T09:00:00Z',
    },
  ];
}

test('S4-02-01：能力握手前零请求、models:v1未启用态、保留技能中心功能、只读权限与503不转Mock成功', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let modelRouteCalls = 0;
  let runChecksCalls = 0;
  let capPending = true;
  let releaseCap;
  const capGate = new Promise((resolve) => {
    releaseCap = resolve;
  });
  let currentCaps = {
    features: ['access:v1', 'nav:dashboard', 'nav:skills'],
    actions: [],
  };
  let failOnce = true;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(ADMIN_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's402-01', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      if (capPending) await capGate;
      return ok(currentCaps);
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/skills') return ok(makeSkills());
    if (path === '/admin/model-routes' && req.method() === 'GET') {
      modelRouteCalls += 1;
      if (failOnce) {
        failOnce = false;
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '模型路由服务暂不可用',
            request_id: 's402-503',
            data: null,
          },
        });
      }
      return ok({
        items: makeInitialRoutes(),
        endpoints: makeEndpoints(),
        total: 2,
        page: 1,
        page_size: 20,
        can_manage: false,
      });
    }
    if (path.startsWith('/assistant/runs/')) {
      runChecksCalls += 1;
      return route.abort();
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Handshake pending: zero requests to /admin/model-routes
  await page.goto('/skills?tab=models');
  expect(modelRouteCalls).toBe(0);
  expect(runChecksCalls).toBe(0);

  // Release capabilities WITHOUT models:v1 -> disabled state, zero requests
  capPending = false;
  releaseCap();
  await expect(page.getByText('模型路由与复核能力未启用')).toBeVisible();
  expect(modelRouteCalls).toBe(0);
  expect(runChecksCalls).toBe(0);
  await capture(page, info, 's402-disabled-capability');

  // Verify existing Skills tab still works normally
  await page.getByRole('tab', { name: /技能组件管理/ }).click();
  await expect(page.getByText('简历解析与画像抽取')).toBeVisible();

  // 2. Enable models:v1 WITHOUT models:manage -> 503 must show ErrorState (NOT mock), retry recovers read-only
  currentCaps = {
    features: ['access:v1', 'nav:dashboard', 'nav:skills', 'models:v1'],
    actions: [],
  };
  await page.goto('/skills?tab=models');
  await expect(page.getByText('模型路由服务暂不可用')).toBeVisible();
  expect(modelRouteCalls).toBe(1);

  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('只读视图（无管理权限）')).toBeVisible();
  await expect(page.getByText('talent_archive_parse')).toBeVisible();
  await expect(page.getByRole('button', { name: '新建模型路由' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '模拟验证' })).toHaveCount(0);
  expect(runChecksCalls).toBe(0);

  expect(errors).toEqual([]);
});

test('S4-02-02：路由Loading/Empty/多币种与未知定价、无密钥、同幂等键重试、409冲突刷新不覆盖与停用恢复', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const putHistory = [];
  const endpoints = makeEndpoints();
  let routes = [];
  let initialLoadingGate = true;
  let releaseInitial;
  const initialGate = new Promise((resolve) => {
    releaseInitial = resolve;
  });
  let createFailOnce = true;
  let updateConflictOnce = true;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(ADMIN_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's402-02', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:skills', 'models:v1'],
        actions: ['models:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/skills') return ok(makeSkills());
    if (path === '/admin/model-routes' && req.method() === 'GET') {
      if (initialLoadingGate) {
        initialLoadingGate = false;
        await initialGate;
      }
      return ok({
        items: routes,
        endpoints,
        total: routes.length,
        page: 1,
        page_size: 20,
        can_manage: true,
      });
    }
    if (path === '/admin/model-routes' && req.method() === 'PUT') {
      const body = req.postDataJSON();
      const headers = req.headers();
      putHistory.push({ body, headers });

      // Create path (body.id == null)
      if (body.id == null) {
        expect(headers['if-match']).toBeUndefined();
        expect(headers['idempotency-key']).toBeTruthy();
        // Ensure zero api_key or base_url leaked
        expect(Object.hasOwn(body.route, 'api_key')).toBe(false);
        expect(Object.hasOwn(body.route, 'base_url')).toBe(false);

        if (createFailOnce) {
          createFailOnce = false;
          return route.fulfill({
            status: 503,
            json: {
              code: 50302,
              message: '写库网络瞬断，请重试',
              request_id: 's402-retry',
              data: null,
            },
          });
        }
        const created = {
          ...body.route,
          id: 201,
          row_version: 1,
        };
        routes = [...routes, created];
        return ok(created);
      }

      // Update path (body.id != null)
      expect(headers['if-match']).toBeTruthy();
      expect(headers['idempotency-key']).toBeTruthy();

      if (updateConflictOnce && body.id === 201) {
        updateConflictOnce = false;
        // Simulate concurrent update on server to v2 with priority=5
        routes = routes.map((r) =>
          r.id === 201 ? { ...r, priority: 5, row_version: 2 } : r,
        );
        return route.fulfill({
          status: 409,
          json: {
            code: 40902,
            message: '模型路由版本冲突，请先核对服务端最新配置',
            request_id: 's402-409',
            data: null,
          },
        });
      }

      const target = routes.find((r) => r.id === body.id);
      const updated = {
        ...body.route,
        id: target.id,
        row_version: target.row_version + 1,
      };
      routes = routes.map((r) => (r.id === target.id ? updated : r));
      return ok(updated);
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Loading state
  await page.goto('/skills?tab=models');
  await expect(page.getByLabel('正在加载模型路由配置')).toBeVisible();
  await capture(page, info, 's402-loading');
  releaseInitial();

  // 2. Empty state + verify multi-currency separation & unknown price != 0元
  await expect(page.getByText('当前条件下暂无模型路由配置')).toBeVisible();
  await expect(page.getByText('价格未知（服务端未配置）').first()).toBeVisible();
  await expect(page.getByText(/CNY 区间：输入 ¥2\.00/)).toBeVisible();
  await expect(page.getByText(/USD 区间：输入 \$2\.50/)).toBeVisible();
  await expect(page.getByText(/0元|¥0/)).toHaveCount(0);
  await capture(page, info, 's402-empty');

  // 3. Create new route -> no API Key field -> first attempt 503 -> retry reuses SAME Idempotency-Key
  await page.getByRole('button', { name: '新建模型路由' }).first().click();
  const modal = page.getByRole('dialog', { name: '新建模型路由' });
  await expect(modal.locator('input[type="password"]')).toHaveCount(0);
  await expect(modal.getByText(/API Key|粘贴密钥/i)).toHaveCount(0);

  await modal.getByLabel('业务场景标识').fill('resume_vision_ocr');
  await modal.getByLabel('数据等级').selectOption('internal');
  await modal.getByLabel('服务端端点引用（endpoint_ref）').selectOption('cloud_us_vision');
  await modal.getByLabel('路由优先级（数值越小越优先）').fill('3');
  await modal.getByRole('button', { name: '确认创建路由' }).click();

  await expect(modal.getByText(/写库网络瞬断，请重试/)).toBeVisible();
  // Retry exact same intent
  await modal.getByRole('button', { name: '确认创建路由' }).click();
  await expect(page.getByText(/已新建模型路由「resume_vision_ocr」/)).toBeVisible();

  expect(putHistory.length).toBe(2);
  expect(putHistory[0].headers['idempotency-key']).toBe(
    putHistory[1].headers['idempotency-key'],
  );

  // 4. Edit route -> 409 conflict refreshes server latest, shows diff, does NOT auto-overwrite
  await page.getByRole('button', { name: '编辑配置' }).click();
  const editModal = page.getByRole('dialog', { name: /编辑模型路由 #201/ });
  await editModal.getByLabel('路由优先级（数值越小越优先）').fill('2');
  await editModal.getByRole('button', { name: '保存修改（v1）' }).click();

  await expect(editModal.getByText(/版本冲突（409）/)).toBeVisible();
  await expect(editModal.getByText(/服务端「5」 vs 本地「2」/)).toBeVisible();
  await capture(page, info, 's402-conflict');

  // Load latest v2, intentionally change to priority 4, save with If-Match "2"
  await editModal.getByRole('button', { name: '加载服务端最新版本' }).click();
  await editModal.getByLabel('路由优先级（数值越小越优先）').fill('4');
  await editModal.getByRole('button', { name: '保存修改（v2）' }).click();
  await expect(page.getByText(/已更新模型路由「resume_vision_ocr」（当前版本 v3）/)).toBeVisible();
  expect(putHistory[3].headers['if-match']).toBe('"2"');
  expect(putHistory[3].headers['idempotency-key']).not.toBe(
    putHistory[2].headers['idempotency-key'],
  );

  // 5. Disable route and re-enable route
  await page.getByRole('button', { name: '停用路由' }).click();
  await expect(page.getByText(/已切换为【已停用】（v4）/)).toBeVisible();
  await capture(page, info, 's402-routes-ready');

  await page.getByRole('button', { name: '重新启用' }).click();
  await expect(page.getByText(/已切换为【已启用】（v5）/)).toBeVisible();

  expect(errors).toEqual([]);
});

test('S4-02-03：固定探测（模拟与真实区分、无Prompt框、无付费批准不自动真实探测、同键重试）与复核差异（未接入/404/待人工复核/通过）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const probeCalls = [];
  let simProbeFailOnce = true;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(ADMIN_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's402-03', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:skills', 'models:v1'],
        actions: ['models:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/skills') return ok(makeSkills());
    if (path === '/admin/model-routes' && req.method() === 'GET') {
      return ok({
        items: makeInitialRoutes(),
        endpoints: makeEndpoints(),
        total: 2,
        page: 1,
        page_size: 20,
        can_manage: true,
      });
    }
    if (path === '/admin/model-routes/102/probe' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const headers = req.headers();
      probeCalls.push({ body, headers });
      expect(headers['idempotency-key']).toBeTruthy();

      if (body.mode === 'simulated') {
        if (simProbeFailOnce) {
          simProbeFailOnce = false;
          return route.fulfill({
            status: 503,
            json: {
              code: 50302,
              message: '探测网关超时，请重试',
              request_id: 's402-p503',
              data: null,
            },
          });
        }
        return ok({
          route_id: 102,
          mode: 'simulated',
          status: 'succeeded',
          latency_ms: 16,
          message: '固定无敏感模拟校验通过（未访问外部供应商）',
        });
      }

      // Live probe without budget_batch_id -> blocked
      if (!body.budget_batch_id) {
        return ok({
          route_id: 102,
          mode: 'live',
          status: 'blocked',
          latency_ms: null,
          message: '缺少有效付费预算批次批准，已阻断真实云端探测',
        });
      }

      return ok({
        route_id: 102,
        mode: 'live',
        status: 'succeeded',
        latency_ms: 342,
        message: '已按批准批次 #2026 完成真实云端固定探测',
      });
    }
    if (path === '/assistant/runs/999/checks' && req.method() === 'GET') {
      return route.fulfill({
        status: 404,
        json: {
          code: 40401,
          message: '未找到指定助手运行',
          request_id: 's402-404',
          data: null,
        },
      });
    }
    if (path === '/assistant/runs/501/checks' && req.method() === 'GET') {
      return ok({
        run_id: 501,
        status: 'needs_human_review',
        items: [
          {
            kind: 'schema',
            status: 'passed',
            summary: '输出字段符合 JSON 模板约束',
            expected: null,
            actual: null,
          },
          {
            kind: 'arithmetic',
            status: 'failed',
            summary: '部门在职人数合计数与数据库复算结果不一致',
            expected: '500',
            actual: '496',
          },
          {
            kind: 'evidence',
            status: 'passed',
            summary: '引用制度条款与来源版本匹配',
            expected: null,
            actual: null,
          },
          {
            kind: 'independent_review',
            status: 'not_available',
            summary: '当前环境未配置独立复核模型',
            expected: null,
            actual: null,
          },
        ],
      });
    }
    if (path === '/assistant/runs/502/checks' && req.method() === 'GET') {
      return ok({
        run_id: 502,
        status: 'passed',
        items: [
          { kind: 'schema', status: 'passed', summary: '结构校验通过' },
          { kind: 'arithmetic', status: 'passed', summary: '数字口径一致', expected: '500', actual: '500' },
          { kind: 'evidence', status: 'passed', summary: '出处引用核验一致' },
          { kind: 'independent_review', status: 'passed', summary: '独立复核模型结论一致' },
        ],
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/skills?tab=models');
  await expect(page.getByText('policy_public_qa')).toBeVisible();

  // Zero prompt editor textarea & zero auto probe calls on load
  await expect(page.locator('textarea')).toHaveCount(0);
  expect(probeCalls.length).toBe(0);

  // Explicit unwired state for RunChecksPanel (does not fabricate run_id)
  await expect(page.getByText('尚未绑定助手运行记录（未接入态）')).toBeVisible();

  // Simulated probe on route 102 -> 503 -> retry with exact same Idempotency-Key -> simulated pass wording
  const cloudCard = page.getByRole('article', { name: '模型路由 policy_public_qa' });
  await cloudCard.getByRole('button', { name: '模拟验证' }).click();
  await expect(cloudCard.getByText(/探测网关超时，请重试/)).toBeVisible();
  await cloudCard.getByRole('button', { name: '重试探测' }).click();

  await expect(
    cloudCard.getByText('模拟验证通过（非真实供应商连通性）'),
  ).toBeVisible();
  await expect(cloudCard.getByText('真实供应商连通性通过')).toHaveCount(0);
  expect(probeCalls[0].headers['idempotency-key']).toBe(
    probeCalls[1].headers['idempotency-key'],
  );

  // Live probe requires explicit inline confirmation; without budget batch -> blocked
  await cloudCard.getByRole('button', { name: '真实探测' }).click();
  expect(probeCalls.length).toBe(2); // opening confirm bar does NOT auto-fire
  await cloudCard.getByRole('button', { name: '确认真实探测' }).click();
  await expect(cloudCard.getByText('真实探测已阻断')).toBeVisible();

  // Live probe with budget batch -> succeeded
  await cloudCard.getByRole('button', { name: '真实探测' }).click();
  await cloudCard.getByLabel('付费批准批次号（可选）：').fill('2026');
  await cloudCard.getByRole('button', { name: '确认真实探测' }).click();
  await expect(cloudCard.getByText('真实通道探测通过')).toBeVisible();

  // Run checks: 404 is shown cleanly (never mocked)
  await page.getByLabel('输入已有助手运行编号').fill('999');
  await page.getByRole('button', { name: '查询核验记录' }).click();
  await expect(page.getByText(/未找到助手运行 #999/)).toBeVisible();

  // Run checks: 501 has missing independent_review + arithmetic mismatch -> explicit 待人工复核
  await page.getByLabel('输入已有助手运行编号').fill('501');
  await page.getByRole('button', { name: '查询核验记录' }).click();
  await expect(
    page.getByText('待人工复核：本次运行结果不可直接自动采信'),
  ).toBeVisible();
  await expect(page.getByText('500')).toBeVisible();
  await expect(page.getByText('496')).toBeVisible();
  await capture(page, info, 's402-probe-and-checks');

  // Run checks: 502 all passed
  await page.getByLabel('输入已有助手运行编号').fill('502');
  await page.getByRole('button', { name: '查询核验记录' }).click();
  await expect(page.getByText('综合结论：核验通过')).toBeVisible();

  expect(errors).toEqual([]);
});

test('S4-02-04：切换账号取消旧会话延迟请求并清空旧结果（禁止旧数据回填）', async ({
  page,
  baseURL,
}) => {
  const errors = [];
  let releaseAdminSlowReq;
  const adminSlowGate = new Promise((resolve) => {
    releaseAdminSlowReq = resolve;
  });
  let adminSlowRequested = false;

  page.on('pageerror', (e) => errors.push(e.message));

  // Seed admin session once without addInitScript so switching accounts persists across navigation
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const auth = req.headers().authorization || '';
    const isHr = auth.includes('hr_demo');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's402-04', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') {
      return ok({ enabled: false, default_password_hint: '', accounts: [] });
    }
    if (path === '/auth/logout') return ok(null);
    if (path === '/auth/login' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const target = body.username === 'hr_demo' ? HR_USER : ADMIN_USER;
      return ok({
        access_token: `synthetic-${target.username}`,
        expires_in: 3600,
        user: target,
      });
    }
    if (path === '/capabilities') {
      if (isHr) {
        return ok({
          features: ['access:v1', 'nav:dashboard', 'nav:skills'],
          actions: [],
        });
      }
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:skills', 'models:v1'],
        actions: ['models:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/talents/summary') {
      return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/skills') return ok(makeSkills());
    if (path === '/admin/ai-call-logs') {
      return ok({
        items: [],
        total: 0,
        page: 1,
        page_size: 20,
        summary: { total_calls: 0, total_tokens: 0, avg_latency_ms: 0, error_rate: 0 },
      });
    }
    if (path === '/admin/model-routes' && req.method() === 'GET') {
      if (!isHr) {
        adminSlowRequested = true;
        await adminSlowGate;
        return ok({
          items: [
            {
              id: 888,
              row_version: 1,
              scenario: 'admin_secret_route_leak_check',
              data_class: 'sensitive',
              capability: 'chat',
              endpoint_ref: 'local_vllm_qwen32b',
              model_name: 'qwen2.5-32b-instruct',
              priority: 1,
              status: 'active',
            },
          ],
          endpoints: makeEndpoints(),
          total: 1,
          page: 1,
          page_size: 20,
          can_manage: true,
        });
      }
      errors.push('hr_without_models_v1_must_not_request_model_routes');
      return route.abort();
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Seed admin session once, open /skills?tab=models and start slow request
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(ADMIN_USER));
  await page.goto('/skills?tab=models');
  await expect.poll(() => adminSlowRequested).toBe(true);

  // 2. Switch account to HR (without models:v1) before admin response arrives
  await page.getByRole('button', { name: /退出登录|切换账号/ }).click();
  await expect(page).toHaveURL('/login');
  await page.getByLabel('系统账号').fill('hr_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');

  // Release old admin response -> must NOT leak into HR session
  releaseAdminSlowReq();
  await page.getByRole('link', { name: 'AI 技能中心' }).click();
  await page.getByRole('tab', { name: /模型路由与复核/ }).click();
  await expect(page.getByText('模型路由与复核能力未启用')).toBeVisible();
  await expect(page.getByText('admin_secret_route_leak_check')).toHaveCount(0);

  expect(errors).toEqual([]);
});
