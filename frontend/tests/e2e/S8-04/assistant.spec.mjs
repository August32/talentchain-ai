import { expect, test } from '@playwright/test';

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

function makeSseBody(events) {
  return events
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('');
}

const HR_USER = {
  id: 2,
  username: 'hr_demo',
  display_name: '林岚',
  role_code: 'hr',
  dept_id: 1,
  data_scope: 'all',
  bound_talent_id: null,
  unread_notification_count: 0,
};

const EMPLOYEE_USER = {
  id: 4,
  username: 'emp_demo',
  display_name: '陈安',
  role_code: 'employee',
  dept_id: 1,
  data_scope: 'self',
  bound_talent_id: 101,
  unread_notification_count: 0,
};

async function loginAs(page, username) {
  await page.goto('/login');
  await page.getByLabel('系统账号').fill(username);
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');
}

test('S8-04 全局助手可收起不遮挡快捷问数、503 不可用恢复、按 key 去重与获授权/未授权入口隔离', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let briefingAttempt = 0;
  let unexpectedWriteCalls = 0;

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const method = route.request().method();

    if (path === '/health') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'h1', data: { infrastructure: { mysql: 'ok' } } },
      });
    }
    if (path === '/capabilities') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'c1',
          data: {
            features: ['assistant:v1', 'access:v1', 'nav:dashboard', 'nav:analytics', 'nav:approvals', 'nav:talents'],
            actions: [],
          },
        },
      });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'd1', data: { enabled: false, accounts: [], default_password_hint: '' } },
      });
    }
    if (path === '/auth/login') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'l1', data: { access_token: 'synthetic-hr', expires_in: 3600, user: HR_USER } },
      });
    }
    if (path === '/notifications') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'n1', data: { unread_count: 0, items: [] } } });
    }
    if (path === '/approvals') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'a1', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/positions/shortage-alerts') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'p1', data: [] } });
    }
    if (path === '/talents/summary') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 't1',
          data: { total: 12, in_service: 10, candidate_pool: 2, core: 4, departments: [] },
        },
      });
    }
    if (path === '/assistant/memory') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'm1',
          data: { enabled: true, generation: 1, preferences: {}, items: [], row_version: 1 },
        },
      });
    }
    if (path === '/assistant/briefings') {
      expect(url.searchParams.get('page')).toBe('dashboard');
      briefingAttempt += 1;
      if (briefingAttempt === 1) {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '页面摘要尚未接入', request_id: 'b1', data: null },
        });
      }
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'b2',
          data: {
            items: [
              {
                key: 'pending-approval-1',
                title: '待核准档案合并提醒',
                summary: '有 2 条重复档案合并草稿等待 HR 人工核准。',
                evidence: [{ source: '待办审批队列', count: 2 }],
                data_as_of: '2026-12-16T15:00:00Z',
                action_path: '/approvals',
                talent_ids: [101],
              },
              {
                key: 'pending-approval-1',
                title: '待核准档案合并提醒（重复项应被去重）',
                summary: '不应重复渲染',
                evidence: [],
                data_as_of: '2026-12-16T15:00:00Z',
                action_path: '/approvals',
              },
              {
                key: 'admin-only-notice',
                title: '系统安全巡检提示',
                summary: '涉及权限管理配置项，仅授权管理员可进入。',
                evidence: [{ source: '系统审计' }],
                data_as_of: '2026-12-16T15:05:00Z',
                action_path: '/admin',
              },
            ],
          },
        },
      });
    }
    if (method !== 'GET') {
      unexpectedWriteCalls += 1;
    }
    return route.abort();
  });

  await loginAs(page, 'hr_demo');

  // 1) 保留快捷问数入口，且全局助手入口位于顶栏不遮挡主业务区
  await expect(page.getByRole('button', { name: /向小呱问数/ })).toBeVisible();
  const toggleBtn = page.getByRole('button', { name: '全局助手' });
  await expect(toggleBtn).toBeVisible();
  await toggleBtn.click();

  // 2) 首次 50302 明确展示不可用，绝不伪造 mock 摘要
  await expect(page.getByText('页面提醒与摘要暂不可用')).toBeVisible();
  await expect(page.getByText(/页面摘要尚未接入/)).toBeVisible();
  await capture(page, info, 'assistant-503');

  // 3) 重试恢复 -> 去重、依据、数据时间与获授权/未授权入口区分
  await page.getByRole('button', { name: '重新获取' }).click();
  await expect(page.getByRole('heading', { name: '待核准档案合并提醒' })).toHaveCount(1);
  await expect(page.getByText('待核准档案合并提醒（重复项应被去重）')).toHaveCount(0);
  await expect(page.getByText('· 来源：待办审批队列 · 数量：2')).toBeVisible();
  await expect(page.getByText('2026-12-16 15:00')).toBeVisible();
  await expect(page.getByText('当前账号无该入口权限')).toBeVisible();
  await expect(page.getByRole('button', { name: '前往查看' })).toHaveCount(1);
  await capture(page, info, 'assistant-briefings-ready');

  // 4) 点击获授权入口只导航，不自动触发任何业务写操作
  await page.getByRole('button', { name: '前往查看' }).click();
  await expect(page).toHaveURL('/approvals');
  expect(unexpectedWriteCalls).toBe(0);
  expect(errors).toEqual([]);
});

test('S8-04 切页取消旧请求禁晚到回填、移除对象中断旧运行、切号清空上下文与仅传页面名', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let activeUser = HR_USER;
  let releaseTalentsBriefing;
  const talentsGate = new Promise((resolve) => {
    releaseTalentsBriefing = resolve;
  });
  const briefingPagesRequested = [];
  let removeTagCalled = false;

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');

    if (path === '/health') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'h1', data: { infrastructure: { mysql: 'ok' } } },
      });
    }
    if (path === '/capabilities') {
      const navFeatures =
        activeUser.role_code === 'hr'
          ? ['nav:dashboard', 'nav:talents', 'nav:analytics', 'nav:approvals']
          : ['nav:dashboard', 'nav:assessments', 'nav:training', 'nav:knowledge'];
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'c1',
          data: { features: ['assistant:v1', 'access:v1', ...navFeatures], actions: [] },
        },
      });
    }
    if (path === '/auth/demo-accounts') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'd1', data: { enabled: false, accounts: [], default_password_hint: '' } },
      });
    }
    if (path === '/auth/login') {
      const body = route.request().postDataJSON();
      activeUser = body.username === 'emp_demo' ? EMPLOYEE_USER : HR_USER;
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'l1',
          data: { access_token: `synthetic-${activeUser.username}`, expires_in: 3600, user: activeUser },
        },
      });
    }
    if (path === '/auth/logout') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'lo1', data: null } });
    }
    if (path === '/notifications') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'n1', data: { unread_count: 0, items: [] } } });
    }
    if (path === '/approvals' || path === '/talents' || path === '/assessments' || path === '/training/plans' || path === '/chat/sessions') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'e1', data: { items: [], total: 0, page: 1, page_size: 20 } } });
    }
    if (path === '/departments' || path === '/positions/shortage-alerts') {
      return route.fulfill({ json: { code: 0, message: 'ok', request_id: 'e2', data: [] } });
    }
    if (path === '/talents/summary') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 't1', data: { total: 5, in_service: 5, candidate_pool: 0, core: 2, departments: [] } },
      });
    }
    if (path === '/assistant/memory') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'm1', data: { enabled: true, generation: 1, preferences: {}, items: [], row_version: 1 } },
      });
    }
    if (path === '/assistant/briefings') {
      const pageParam = url.searchParams.get('page');
      briefingPagesRequested.push(pageParam);
      // 严禁传包含私人数据的整段 URL
      expect(url.search).toBe(`?page=${pageParam}`);
      if (pageParam === 'talents') {
        await talentsGate;
        return route.fulfill({
          json: {
            code: 0,
            message: 'ok',
            request_id: 'bt1',
            data: {
              items: [
                {
                  key: 'stale-talent-briefing',
                  title: '人才页旧提醒（不得回填到分析页）',
                  summary: '仅属于人才页的晚到响应',
                  evidence: [],
                  data_as_of: '2026-12-16T15:10:00Z',
                },
              ],
            },
          },
        });
      }
      if (pageParam === 'analytics') {
        return route.fulfill({
          json: {
            code: 0,
            message: 'ok',
            request_id: 'ba1',
            data: {
              items: [
                {
                  key: 'analytics-briefing',
                  title: '智能分析口径提醒',
                  summary: '当前授权范围已对齐最新在职快照。',
                  evidence: [{ metric: '人才结构' }],
                  data_as_of: '2026-12-16T15:12:00Z',
                  talent_ids: [101],
                },
              ],
            },
          },
        });
      }
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'bd1',
          data: {
            items:
              activeUser.role_code === 'employee'
                ? [
                    {
                      key: 'emp-study-tip',
                      title: '本人学习进度提醒',
                      summary: '员工视角仅展示本人授权提醒。',
                      evidence: [{ source: '本人学习计划' }],
                      data_as_of: '2026-12-16T15:20:00Z',
                    },
                  ]
                : [],
          },
        },
      });
    }
    if (path === '/assistant/runs') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'ar1',
          data: {
            id: 701,
            session_id: 901,
            task_id: null,
            question: '预览人才 101 档案',
            tags: [101],
            plan: ['archive'],
            cursor: 0,
            status: 'paused',
            results: [],
            checks: [],
            stop_reason: null,
            row_version: 1,
          },
        },
      });
    }
    if (path === '/assistant/runs/701/stream') {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: makeSseBody([
          { event: 'meta', data: { session_id: 901, message_id: 951, request_id: 'as1' } },
          { event: 'step_status', data: { step: 'analyzing', label: '正在执行步骤 1' } },
          { event: 'delta', data: { content: 'HR 专属运行预览正文（移除标签或切号后不得保留）。' } },
          { event: 'done', data: { token_usage: { prompt_tokens: 10, completion_tokens: 20 }, latency_ms: 210 } },
        ]),
      });
    }
    if (path === '/assistant/runs/701') {
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'ar2',
          data: {
            id: 701,
            session_id: 901,
            task_id: null,
            question: '预览人才 101 档案',
            tags: removeTagCalled ? [] : [101],
            plan: ['archive'],
            cursor: 1,
            status: removeTagCalled ? 'interrupted' : 'completed',
            results: removeTagCalled
              ? []
              : [
                  {
                    module: 'archive',
                    model_mode: 'deterministic',
                    rows: [{ full_name: '林致远', talent_level: 'L4' }],
                    evidence: [{ source: '人才档案' }],
                  },
                ],
            checks: [],
            stop_reason: removeTagCalled ? '对象标签已移除，请按新范围新建运行' : null,
            row_version: removeTagCalled ? 3 : 2,
          },
        },
      });
    }
    if (path === '/assistant/runs/701/actions') {
      const body = route.request().postDataJSON();
      if (body.action === 'remove_tags') {
        removeTagCalled = true;
      }
      return route.fulfill({
        json: {
          code: 0,
          message: 'ok',
          request_id: 'ar3',
          data: {
            id: 701,
            session_id: 901,
            task_id: null,
            question: '预览人才 101 档案',
            tags: [],
            plan: ['archive'],
            cursor: 1,
            status: 'interrupted',
            results: [],
            checks: [],
            stop_reason: '对象标签已移除，请按新范围新建运行',
            row_version: 3,
          },
        },
      });
    }
    if (path === '/assistant/runs/701/checks') {
      return route.fulfill({
        json: { code: 0, message: 'ok', request_id: 'ac1', data: { run_id: 701, status: 'pending', items: [] } },
      });
    }
    return route.abort();
  });

  await loginAs(page, 'hr_demo');

  // 1) 进入带私密 query 的人才页，展开全局助手 -> 仅传 ?page=talents，挂起响应后切页到 /analytics
  await page.goto('/talents?talent_id=99&phone=13800001111');
  await page.getByRole('button', { name: '全局助手' }).click();
  await expect(page.getByLabel('正在加载页面提醒')).toBeVisible();

  // 切到 /analytics：旧请求应取消，释放晚到响应后不得回填人才页旧提醒
  await page.getByRole('button', { name: '关闭抽屉' }).click();
  await page.getByRole('link', { name: '智能分析' }).click();
  await expect(page).toHaveURL('/analytics');
  await page.getByRole('button', { name: '全局助手' }).click();
  await expect(page.getByRole('heading', { name: '智能分析口径提醒' })).toBeVisible();

  releaseTalentsBriefing();
  await page.waitForTimeout(200);
  await expect(page.getByText('人才页旧提醒（不得回填到分析页）')).toHaveCount(0);
  expect(briefingPagesRequested).toContain('talents');
  expect(briefingPagesRequested).toContain('analytics');

  // 2) 从提醒带入对象标签、执行运行，再移除对象标签 -> 立即清空旧正文与旧结果
  await page.getByRole('button', { name: '带入对象标签（仅预览）' }).click();
  await expect(page.getByRole('button', { name: '人才 #101 · 移除' })).toBeVisible();
  await page.getByLabel('助手任务问题').fill('预览人才 101 档案');
  await page.getByRole('button', { name: '开始运行' }).click();
  await expect(page.getByText(/林致远/)).toBeVisible();

  await page.getByRole('button', { name: '人才 #101 · 移除' }).click();
  await expect(page.getByText('对象标签已移除，请按新范围新建运行')).toBeVisible();
  await expect(page.getByText(/林致远/)).toHaveCount(0);
  await expect(page.getByText(/HR 专属运行预览正文/)).toHaveCount(0);

  // 3) 切换账号为普通员工 -> 清空旧摘要/会话/正文/对象标签，仅展示新账号提醒
  await page.getByRole('button', { name: '关闭抽屉' }).click();
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(page).toHaveURL('/login');
  await loginAs(page, 'emp_demo');
  await page.getByRole('button', { name: '全局助手' }).click();
  await expect(page.getByRole('heading', { name: '本人学习进度提醒' })).toBeVisible();
  await expect(page.getByText('智能分析口径提醒')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '人才 #101 · 移除' })).toHaveCount(0);
  await expect(page.getByText('运行 #701')).toHaveCount(0);
  await capture(page, info, 'assistant-account-isolated');

  expect(errors).toEqual([]);
});
