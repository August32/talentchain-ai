import { test, expect } from '@playwright/test';

const DEFAULT_SCALE = {
  departments: 15,
  positions: 50,
  in_service: 500,
  candidate_pool: 1000,
  policies: 70,
};

function buildEvents(runId, seed) {
  const rows = [
    [1, '2026-01-01T09:00:00Z', 'org_bootstrap', '组织架构与岗位编制初始化', false, '生成 15 个部门、50 个岗位编制基线'],
    [2, '2026-01-04T09:00:00Z', 'talent_seed_import', '合成人才档案入库与画像生成', false, '写入 500 名在职员工与 1,000 名外部储备档案'],
    [3, '2026-01-08T09:00:00Z', 'policy_publish', '制度文档多版本发布与索引', false, '发布 70 份合成制度及历史版本索引'],
    [4, '2026-01-19T09:00:00Z', 'project_assignment', '重点项目成员分配与履历同步', false, '关联核心研发项目履历、证书与技能标签证据'],
    [5, '2026-02-05T09:00:00Z', 'performance_review', '周期绩效与潜力盘点入账', false, '生成季度绩效与潜力评估快照'],
    [6, '2026-02-18T09:00:00Z', 'assessment_dispatch', '能力测评派发（敏感操作待审批）', true, '拟向 18 名关键岗位候选人派发年度能力测评（待 HR 审批确认）'],
    [7, '2026-03-06T09:00:00Z', 'level_change_proposal', '职级晋升建议提交（敏感操作待审批）', true, '依据测评与履历生成 6 条职级晋升建议草稿（待 HR 审批确认）'],
    [8, '2026-03-21T09:00:00Z', 'department_transfer', '跨部门岗位调动与快照更新', false, '执行 4 条授权内部轮岗并同步组织名称快照'],
  ];
  return rows.map(([event_no, scheduled_at, action, action_label, requires_approval, summary]) => ({
    id: runId * 100 + event_no,
    run_id: runId,
    event_no,
    scheduled_at,
    business_key: `biz:sim:${seed}:evt-${String(event_no).padStart(3, '0')}`,
    action,
    action_label,
    status: event_no <= 3 ? 'completed' : 'pending',
    approval_id: null,
    requires_approval,
    result: event_no <= 3 ? { summary, reproducible: true } : { planned: summary },
  }));
}

function makeRun({ id, space, seed = 20261214, base_date = '2026-01-01', scale = DEFAULT_SCALE, task = null, resetTarget }) {
  const events = buildEvents(id, seed);
  return {
    id,
    row_version: 1,
    space,
    source_label: '100% 合成数据 · 虚构国有数字科技企业（仅管理后台注明来源，业务页保持正常文案）',
    enterprise_name: '启脉数科集团（虚构合成企业）',
    dataset_isolation: `演示空间 ${space} 独立建库 · 与异常样本集、冻结评测集及 Lite 隔离`,
    seed,
    generator_version: 'sim-gen-2.1.0',
    dictionary_version: 'dict-2026.12',
    base_date,
    scale,
    status: 'ready',
    virtual_at: events[2].scheduled_at,
    cursor_no: 3,
    total_events: events.length,
    reset_target_space: resetTarget,
    previous_space: null,
    active_task: task,
    task_id: task?.task_id ?? null,
    events,
    updated_at: '2026-12-14T11:30:00Z',
  };
}

async function seedSession(page, role_code = 'admin') {
  await page.addInitScript((role) => {
    localStorage.setItem(
      'tc_auth_session_v1',
      JSON.stringify({
        token: `synthetic-${role}`,
        user: {
          id: role === 'admin' ? 1 : 2,
          display_name: role === 'admin' ? '陈安' : '林岚',
          username: role,
          role_code: role,
          data_scope: role === 'employee' ? 'self' : 'all',
          unread_notification_count: 0,
        },
      }),
    );
  }, role_code);
}

async function assertViewport(page) {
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
}

async function capture(page, info, name) {
  await page.evaluate(() => document.fonts.ready);
  await assertViewport(page);
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
}

test('模拟数据来源、规模、游标推进、暂停、关闭重查与重置新空间', async ({ page, baseURL }, info) => {
  await seedSession(page, 'admin');
  const errors = [];
  const writes = [];
  const runs = new Map();
  const tasks = new Map();
  let nextRunId = 101;
  let nextTaskId = 801;
  let nextApprovalId = 5001;
  let gateGetRun = null;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'sim-e2e', data } });
    const fail = (status, code, message) =>
      route.fulfill({ status, json: { code, message, request_id: 'sim-e2e', data: null } });

    if (path === '/capabilities') return ok({features: ['simulations'], actions: ['simulations:manage']});
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/simulations' && req.method() === 'POST') {
      const body = req.postDataJSON();
      writes.push({ path, body, headers: req.headers() });
      const id = nextRunId++;
      const taskId = nextTaskId++;
      const space = body.space || 'sim-demo-01';
      const task = {
        task_id: taskId,
        status: 'succeeded',
        progress: 100,
        row_version: 1,
        stage: 'simulation_bootstrap',
        actions: [],
        succeeded: 3,
        failed: 0,
        unexecuted: 0,
        result_refs: [`simulation:${id}:space:${space}`],
        error_code: null,
      };
      const created = makeRun({
        id,
        space,
        seed: body.seed,
        base_date: body.base_date,
        scale: body.scale,
        task,
        resetTarget: 'sim-demo-02',
      });
      created.events = created.events.filter(e => ![4, 5].includes(e.event_no)).map(e => e.event_no > 5 ? {...e,event_no:e.event_no-2} : e);
      runs.set(id, created);
      tasks.set(taskId, task);
      return ok({ run: created, task });
    }

    const taskMatch = /^\/tasks\/(\d+)$/.exec(path);
    if (taskMatch && req.method() === 'GET') {
      const found = tasks.get(Number(taskMatch[1]));
      return found ? ok(found) : fail(404, 40401, '未找到任务');
    }

    const getMatch = /^\/simulations\/(\d+)$/.exec(path);
    if (getMatch && req.method() === 'GET') {
      if (gateGetRun) {
        const wait = gateGetRun;
        gateGetRun = null;
        await wait;
      }
      const found = runs.get(Number(getMatch[1]));
      return found ? ok(found) : fail(404, 40401, '未找到模拟运行');
    }

    const actMatch = /^\/simulations\/(\d+)\/actions$/.exec(path);
    if (actMatch && req.method() === 'POST') {
      const id = Number(actMatch[1]);
      const current = runs.get(id);
      if (!current) return fail(404, 40401, '未找到模拟运行');
      const body = req.postDataJSON();
      const headers = req.headers();
      writes.push({ path, body, headers });
      if (headers['if-match'] !== `"${current.row_version}"`) {
        return fail(409, 40902, '模拟运行版本冲突');
      }

      if (body.action === 'advance') {
        const steps = body.steps || 1;
        const nextCursor = Math.min(current.total_events, current.cursor_no + steps);
        let virtualAt = current.virtual_at;
        const events = current.events.map((evt) => {
          if (evt.event_no > current.cursor_no && evt.event_no <= nextCursor) {
            virtualAt = evt.scheduled_at;
            if (evt.requires_approval) {
              return {
                ...evt,
                status: 'waiting_approval',
                approval_id: nextApprovalId++,
                result: { ...(evt.result ?? {}), note: '已挂起等待 HR 审批确认，不跳过人工审批' },
              };
            }
            return {
              ...evt,
              status: 'completed',
              result: { ...(evt.result ?? {}), reproducible: true },
            };
          }
          return evt;
        });
        const task = {
          task_id: nextTaskId++,
          status: 'waiting_approval',
          progress: Math.round((nextCursor / current.total_events) * 100),
          row_version: 1,
          stage: 'simulation_advance',
          actions: [],
          succeeded: steps,
          failed: 0,
          unexecuted: current.total_events - nextCursor,
          result_refs: [`simulation:${id}:space:${current.space}`],
          error_code: null,
        };
        const updated = {
          ...current,
          row_version: current.row_version + 1,
          status: 'running',
          cursor_no: nextCursor,
          virtual_at: virtualAt,
          events,
          active_task: task,
          task_id: task.task_id,
        };
        runs.set(id, updated);
        tasks.set(task.task_id, task);
        return ok({ run: updated, task });
      }

      if (body.action === 'pause') {
        const task = {
          task_id: nextTaskId++,
          status: 'paused',
          progress: Math.round((current.cursor_no / current.total_events) * 100),
          row_version: 1,
          stage: 'simulation_pause',
          actions: [],
          succeeded: current.cursor_no,
          failed: 0,
          unexecuted: current.total_events - current.cursor_no,
          result_refs: [`simulation:${id}:space:${current.space}`],
          error_code: null,
        };
        const updated = {
          ...current,
          row_version: current.row_version + 1,
          status: 'paused',
          active_task: task,
          task_id: task.task_id,
        };
        runs.set(id, updated);
        tasks.set(task.task_id, task);
        return ok({ run: updated, task });
      }

      if (body.action === 'reset') {
        const newId = nextRunId++;
        const targetSpace = body.target_space || 'sim-demo-02';
        const task = {
          task_id: nextTaskId++,
          status: 'succeeded',
          progress: 100,
          row_version: 1,
          stage: 'simulation_reset',
          actions: [],
          succeeded: 3,
          failed: 0,
          unexecuted: 0,
          result_refs: [`simulation:${newId}:space:${targetSpace}`],
          error_code: null,
        };
        const nextRun = makeRun({
          id: newId,
          space: targetSpace,
          seed: current.seed,
          base_date: current.base_date,
          scale: current.scale,
          task,
          resetTarget: 'sim-demo-03',
        });
        nextRun.previous_space = current.space;
        runs.set(newId, nextRun);
        tasks.set(task.task_id, task);
        return ok({ run: nextRun, task });
      }
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Empty state
  await page.goto('/admin?tab=simulations');
  await expect(page.getByText('尚未选择或创建合成企业模拟运行')).toBeVisible();
  await capture(page, info, 'empty');

  // 2. Create run with default enterprise scale
  await page.getByRole('button', { name: '新建模拟运行' }).first().click();
  await expect(page.getByRole('dialog', { name: '新建合成企业模拟运行' })).toBeVisible();
  await page.getByRole('button', { name: '确认生成模拟运行' }).click();
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #101')).toBeVisible();
  await expect(page.getByText('合成数据来源声明')).toBeVisible();
  await expect(page.getByText('当前空间 · sim-demo-01')).toBeVisible();
  await expect(page.getByText('500', { exact: true })).toBeVisible();
  await expect(page.getByText('1,000', { exact: true })).toBeVisible();
  await expect(page.getByText('当前游标 #3', { exact: true })).toBeVisible();
  await expect(page.getByText('sim-demo-02').first()).toBeVisible();
  expect(writes[0].body.scale).toEqual({ departments: 15, positions: 50, employees: 500, candidates: 1000, policies: 70 });
  expect(writes[0].headers['idempotency-key']).toBeTruthy();
  await capture(page, info, 'overview');

  // 3. Loading state verification on reload
  let releaseReload;
  gateGetRun = new Promise((resolve) => {
    releaseReload = resolve;
  });
  await page.reload();
  await expect(page.getByLabel('正在加载模拟运行')).toBeVisible();
  await capture(page, info, 'loading');
  releaseReload();
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #101')).toBeVisible();

  // A single advance reaches the next approval event.
  await page.getByRole('button', { name: '推进模拟时间' }).click();
  await expect(page.getByText('当前游标 #4', { exact: true })).toBeVisible();
  await expect(page.getByText('待批审批单 #5001')).toBeVisible();
  expect(writes[1].headers['if-match']).toBe('"1"');
  expect(writes[1].body).toEqual({ action: 'advance' });
  await capture(page, info, 'advanced');

  // 5. Inspect event receipt drawer
  await page.getByRole('button', { name: '查看事件 #4 详情' }).click();
  const drawer = page.getByRole('dialog', { name: '事件回执详情 · #4' });
  await expect(drawer.getByText('审批单 #5001（待 HR 确认）')).toBeVisible();
  await capture(page, info, 'drawer');
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  // 6. Pause simulation
  await page.getByRole('button', { name: '暂停模拟' }).click();
  await expect(page.getByText('已暂停').first()).toBeVisible();
  expect(writes[2].headers['if-match']).toBe('"2"');
  expect(writes[2].body).toEqual({ action: 'pause' });

  // 7. Re-query original run after closing / reopening without ?run= param
  await page.goto('/admin?tab=simulations');
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #101')).toBeVisible();
  await expect(page.getByText('当前游标 #4', { exact: true })).toBeVisible();
  await expect(page.getByText('已暂停').first()).toBeVisible();

  // 8. Reset to new isolated space
  await page.getByRole('button', { name: '重置至新空间' }).click();
  const resetDialog = page.getByRole('dialog', { name: '确认重置并切换至新隔离空间' });
  await expect(resetDialog.getByText('sim-demo-01').first()).toBeVisible();
  await expect(resetDialog.getByText('sim-demo-02').first()).toBeVisible();
  await capture(page, info, 'reset-modal');
  await resetDialog.getByRole('button', { name: '确认重置并切换空间' }).click();
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #102')).toBeVisible();
  await expect(page.getByText('当前空间 · sim-demo-02')).toBeVisible();
  await expect(page.getByText(/空间隔离已生效/)).toBeVisible();
  await expect(page.getByText('sim-demo-03').first()).toBeVisible();
  expect(writes[3].headers['if-match']).toBe('"3"');
  expect(writes[3].body).toEqual({ action: 'reset' });
  await capture(page, info, 'reset-done');

  expect(errors).toEqual([]);
});

test('切换空间后隔离旧任务，延迟返回的旧空间任务不会污染新空间', async ({ page, baseURL }) => {
  await seedSession(page, 'admin');
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  let polled = 0;
  let releaseStaleTask;
  const staleTaskGate = new Promise((resolve) => {
    releaseStaleTask = resolve;
  });

  const run1 = makeRun({
    id: 201,
    space: 'sim-alpha-01',
    resetTarget: 'sim-alpha-02',
    task: {
      task_id: 701,
      status: 'running',
      progress: 40,
      row_version: 1,
      stage: 'simulation_advance',
      actions: [],
      succeeded: 2,
      failed: 0,
      unexecuted: 3,
      result_refs: ['simulation:201:space:sim-alpha-01'],
      error_code: null,
    },
  });

  const run2 = makeRun({
    id: 202,
    space: 'sim-alpha-02',
    resetTarget: 'sim-alpha-03',
    task: {
      task_id: 702,
      status: 'succeeded',
      progress: 100,
      row_version: 1,
      stage: 'simulation_reset',
      actions: [],
      succeeded: 3,
      failed: 0,
      unexecuted: 0,
      result_refs: ['simulation:202:space:sim-alpha-02'],
      error_code: null,
    },
  });

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'iso-e2e', data } });

    if (path === '/capabilities') return ok({features: ['simulations'], actions: ['simulations:manage']});
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/simulations/201') {
      if (polled++) {
        await staleTaskGate;
        return ok({ ...run1, active_task: { ...run1.active_task, progress: 85 } });
      }
      return ok(run1);
    }
    if (path === '/simulations/202') return ok(run2);
    if (path === '/simulations/201/actions' && req.method() === 'POST') {
      return ok({ run: run2, task: run2.active_task });
    }
    return route.abort();
  });

  await page.goto('/admin?tab=simulations&run=201&space=sim-alpha-01');
  await expect(page.getByText('任务 #701').first()).toBeVisible();

  // Reset while task #701 poll is still blocked in-flight
  await page.getByRole('button', { name: '重置至新空间' }).click();
  await page.getByRole('button', { name: '确认重置并切换空间' }).click();
  await expect(page.getByText('当前空间 · sim-alpha-02')).toBeVisible();
  await expect(page.getByText('任务 #702').first()).toBeVisible();

  // Release delayed stale task response from old space sim-alpha-01
  releaseStaleTask();
  await page.waitForTimeout(150);

  // Verify old task #701 / 85% never leaks into sim-alpha-02
  await expect(page.getByText('任务 #702').first()).toBeVisible();
  await expect(page.getByText('任务 #701')).toHaveCount(0);
  await expect(page.getByText('85%')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('接口异常不静默伪造，支持显式启用隔离 Mock，且普通业务页保持正常文案', async ({
  page,
  baseURL,
}, info) => {
  await seedSession(page, 'admin');
  const errors = [];
  let offline = true;
  page.on('pageerror', (e) => errors.push(e.message));

  const recoveredRun = makeRun({
    id: 301,
    space: 'sim-recover-01',
    resetTarget: 'sim-recover-02',
  });

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'err-e2e', data } });

    if (path === '/capabilities') return ok({features: ['simulations'], actions: ['simulations:manage']});
    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/simulations/301') {
      if (offline) {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '模拟数据服务暂不可用', request_id: 'err-e2e', data: null },
        });
      }
      return ok(recoveredRun);
    }
    if (path === '/talents/summary') {
      return ok({
        total: 21,
        in_service: 18,
        candidate_pool: 3,
        core: 6,
        departments: [{ dept_id: 1, dept_name: '研发部', in_service: 18, candidate_pool: 3 }],
      });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/skills') return ok([{ skill_name: '人才画像', is_enabled: true, call_count: 8 }]);
    if (path === '/admin/ai-call-logs') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, summary: { total_calls: 8, avg_latency_ms: 540, error_rate: 0 } });
    }
    return route.fulfill({
      status: 404,
      json: { code: 40401, message: '接口尚未部署', request_id: 'err-e2e', data: null },
    });
  });

  // 1. Live error state does NOT fabricate mock data silently
  await page.goto('/admin?tab=simulations&run=301');
  await expect(page.getByText('模拟运行数据加载或操作失败')).toBeVisible();
  await expect(page.getByText('模拟数据服务暂不可用')).toBeVisible();
  await capture(page, info, 'error');

  // 2. Retry succeeds when backend recovers
  offline = false;
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #301')).toBeVisible();

  // 3. Explicit isolated Mock toggle when endpoint is unavailable
  offline = true;
  await page.goto('/admin?tab=simulations&run=404');
  await expect(page.getByRole('button', { name: '启用隔离测试 Mock' })).toBeVisible();
  await page.getByRole('button', { name: '启用隔离测试 Mock' }).click();
  await expect(page.getByText('隔离测试 Mock 沙箱（仅本地验证）')).toBeVisible();
  await expect(page.getByText('当前空间 · sim-demo-01')).toBeVisible();
  await capture(page, info, 'isolated-mock');

  offline = false;
  await page.getByRole('button', { name: '退出 Mock 返回真实接口' }).click();
  await expect(page.getByText('启脉数科集团（虚构合成企业） · 运行 #301')).toBeVisible();
  await expect(page.getByText('当前空间 · sim-demo-01')).toHaveCount(0);

  // 4. Normal business page retains normal business copy without simulation banners
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { name: '技能使用情况' })).toBeVisible();
  await expect(page.getByText(/合成数据来源声明|重置至新空间|模拟业务事件游标轨道/)).toHaveCount(0);

  expect(errors).toEqual([]);
});
