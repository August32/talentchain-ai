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

function sseBody(events) {
  return events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join('');
}

function makeEntities() {
  return [
    { key: 'talent:101', kind: 'talent', label: '林岚' },
    { key: 'position:201', kind: 'position', label: '数字化架构师' },
    { key: 'project:301', kind: 'project', label: '政务云重构一期' },
    { key: 'skill:401', kind: 'skill', label: '分布式架构' },
  ];
}

function makeVerifiedGraphView() {
  return {
    status: 'verified',
    nodes: [
      { key: 'talent:101', kind: 'talent', label: '林岚' },
      { key: 'project:301', kind: 'project', label: '政务云重构一期' },
      { key: 'skill:401', kind: 'skill', label: '分布式架构' },
      { key: 'position:201', kind: 'position', label: '数字化架构师' },
    ],
    edges: [
      {
        key: 'rel:talent:101:worked_on:project:301',
        relation_version: 3,
        start: 'talent:101',
        end: 'project:301',
        kind: 'worked_on',
        layer: 'fact',
        confidence: null,
        source_type: 'project_experience',
        source_id: 301,
        source_version: 2,
        evidence: [
          {
            evidence_id: 'ev-proj-301-1',
            source_type: 'project_experience',
            source_id: 301,
            source_version: 2,
            label: '项目履历：政务云重构一期',
            locator: {
              section: '核心职责',
              file_path: 'resumes/secret_local_path.pdf',
              object_key: 'resumes/secret_local_path.pdf',
            },
            snippet: '担任核心架构负责人，主导微服务拆分与高可用容灾改造。',
          },
        ],
      },
      {
        key: 'rel:talent:101:inferred_fit:position:201',
        start: 'talent:101',
        end: 'position:201',
        kind: 'inferred_fit',
        layer: 'inference',
        confidence: 0.78,
        source_type: 'assessment',
        source_id: 501,
        source_version: 1,
        evidence: [
          {
            evidence_id: 'ev-assess-501-1',
            source_type: 'assessment',
            source_id: 501,
            source_version: 1,
            label: '2026Q1 架构能力测评记录',
            locator: { section: '系统设计维度' },
            snippet: '系统设计维度得分 89 分，与数字化架构师岗位核心能力要求高度相关。',
          },
        ],
      },
    ],
    paths: [
      ['talent:101', 'project:301'],
      ['talent:101', 'position:201'],
    ],
    limitation: null,
  };
}

test('S5-05-01：实体检索、1～3跳局部图、事实/推断分层、非制度来源核验与待核验纠错（同幂等键重试）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const pathRequests = [];
  const correctionCalls = [];
  let correctionFailOnce = true;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(HR_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's505-01', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge', 'nav:graph'],
        actions: ['policy:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions' || path === '/kb/documents') {
      return ok({ items: [] });
    }
    if (path === '/graph/entities' && req.method() === 'GET') {
      return ok({ items: makeEntities() });
    }
    if (path === '/graph/paths' && req.method() === 'POST') {
      pathRequests.push(req.postDataJSON());
      return ok(makeVerifiedGraphView());
    }
    if (path === '/graph/corrections' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const headers = req.headers();
      correctionCalls.push({ body, headers });
      expect(headers['if-match']).toBe('"3"');
      expect(headers['idempotency-key']).toBeTruthy();
      expect(body.expected_version).toBe(3);
      expect(body.evidence_ids).toEqual(['ev-proj-301-1']);

      if (correctionFailOnce) {
        correctionFailOnce = false;
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '纠错提交服务暂不可用，请重试',
            request_id: 's505-c503',
            data: null,
          },
        });
      }
      return ok({
        relation_key: body.relation_key,
        version_no: 3,
        status: 'pending',
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/graph');
  await expect(page.getByText('人才与制度关系图谱探索')).toBeVisible();

  // Select entity "林岚" -> loads 2-hop graph
  await page.getByRole('button', { name: /林岚/ }).click();
  await expect(page.getByText('多跳路径已完成逐点逐边权限与来源核验')).toBeVisible();

  // Verify fact vs inference distinction & non-policy source types (never disguised as policy)
  await expect(page.getByText('事实依据', { exact: true })).toBeVisible();
  await expect(page.getByText('AI 推断参考', { exact: true })).toBeVisible();
  await expect(page.getByText('参考置信度 78%')).toBeVisible();
  await expect(page.getByText('非硬性门槛 · 不可直接用于审批')).toBeVisible();
  await expect(page.getByText('来源类型：项目履历')).toBeVisible();
  await expect(page.getByText('来源类型：能力测评记录')).toBeVisible();

  await capture(page, info, 's505-graph-verified');

  // Switch hops to 3 and re-explore
  await page.getByRole('button', { name: '3 跳' }).click();
  await page.getByRole('button', { name: '探索局部图谱' }).click();
  expect(pathRequests[pathRequests.length - 1].hops).toBe(3);

  // Open edge evidence drawer for fact edge (project_experience)
  await page.getByRole('button', { name: '核验原依据 / 纠错' }).first().click();
  const drawer = page.getByRole('dialog', { name: '关系原始依据核验与纠错提交' });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('项目履历：政务云重构一期')).toBeVisible();
  await expect(drawer.getByText('核心职责')).toBeVisible();
  // Never leak file_path or object_key
  await expect(drawer.getByText(/secret_local_path/)).toHaveCount(0);

  // Submit correction -> 503 -> retry reuses exact same Idempotency-Key -> returns pending (NOT applied)
  await drawer
    .getByLabel('关系纠错原因说明')
    .fill('最新项目台账显示已转交架构交接，需复核当前任职状态。');
  await drawer.getByRole('button', { name: '提交待核验纠错' }).click();
  await expect(drawer.getByText(/图谱服务当前不可用/)).toBeVisible();

  await drawer.getByRole('button', { name: '提交待核验纠错' }).click();
  await expect(
    drawer.getByText('纠错申请已提交（当前状态：待核验，尚未生效）'),
  ).toBeVisible();
  expect(correctionCalls.length).toBe(2);
  expect(correctionCalls[0].headers['idempotency-key']).toBe(
    correctionCalls[1].headers['idempotency-key'],
  );

  await capture(page, info, 's505-edge-evidence-drawer');
  expect(errors).toEqual([]);
});

test('S5-05-02：图服务离线（unavailable）与局部受限（partial）明确限制，绝不编造多跳', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let pathAttempt = 0;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(HR_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's505-02', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge'],
        actions: [],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions' || path === '/kb/documents') {
      return ok({ items: [] });
    }
    if (path === '/graph/entities') return ok({ items: makeEntities() });
    if (path === '/graph/paths' && req.method() === 'POST') {
      pathAttempt += 1;
      if (pathAttempt === 1) {
        return ok({
          status: 'unavailable',
          nodes: [],
          edges: [],
          paths: [],
          limitation: '图数据库离线，当前多跳路径未验证。',
        });
      }
      return ok({
        status: 'partial',
        nodes: makeVerifiedGraphView().nodes.slice(0, 2),
        edges: [makeVerifiedGraphView().edges[0]],
        paths: [['talent:101', 'project:301']],
        limitation: '图服务降级，仅展示关系库直连事实，2～3 跳多跳结论未验证。',
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge?tab=graph');
  await page.getByRole('button', { name: /林岚/ }).click();

  // 1. Offline / unavailable state: explicit limitation, zero fabricated edges
  await expect(page.getByText('图谱服务离线 · 多跳关系未验证')).toBeVisible();
  await expect(page.getByText('图数据库离线，当前多跳路径未验证。')).toBeVisible();
  await expect(page.getByRole('button', { name: '核验原依据 / 纠错' })).toHaveCount(0);

  // 2. Retry -> partial state with clear limitation banner
  await page.getByRole('button', { name: '重新尝试连接' }).click();
  await expect(page.getByText('局部关系已核验 · 多跳路径存在限制')).toBeVisible();
  await expect(
    page.getByText('图服务降级，仅展示关系库直连事实，2～3 跳多跳结论未验证。'),
  ).toBeVisible();

  await capture(page, info, 's505-graph-offline-and-partial');
  expect(errors).toEqual([]);
});

test('S5-05-03：图谱问答流、运维重建权限与同键重试、撤权后全量清理旧节点与路径', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let revoked = false;
  let sourceRemoved = false;
  let delayEntities = false;
  let releaseEntities;
  const delayedEntities = new Promise(resolve => { releaseEntities = resolve; });
  let markEntitiesStarted;
  const entitiesStarted = new Promise(resolve => { markEntitiesStarted = resolve; });
  let rebuildFailOnce = true;
  const rebuildCalls = [];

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
        json: { code: 0, message: 'ok', request_id: 's505-03', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge', 'tasks'],
        actions: ['graph:rebuild'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions' || path === '/kb/documents') {
      return ok({ items: [] });
    }
    if (path === '/graph/entities') {
      if (delayEntities) {
        markEntitiesStarted();
        await delayedEntities;
      }
      return ok({ items: sourceRemoved ? makeEntities().filter(n => n.kind !== 'project') : makeEntities() });
    }
    if (path === '/graph/paths' && req.method() === 'POST') {
      if (revoked) {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '当前权限已撤销，受限图谱路径已清理',
            request_id: 's505-403',
            data: null,
          },
        });
      }
      if (sourceRemoved) return ok({status:'verified', nodes:[], edges:[], paths:[], limitation:null});
      return ok(makeVerifiedGraphView());
    }
    if (path === '/graph/stream' && req.method() === 'POST') {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: sseBody([
          { event: 'meta', data: { session_id: 901, message_id: 902, request_id: 'req-gstream' } },
          { event: 'step_status', data: { step: 'retrieving', label: '正在逐边核验图谱路径依据...' } },
          {
            event: 'delta',
            data: { content: '依据项目履历，林岚曾担任政务云重构一期核心架构负责人。' },
          },
          {
            event: 'done',
            data: { token_usage: { prompt_tokens: 90, completion_tokens: 40 }, latency_ms: 310 },
          },
        ]),
      });
    }
    if (path === '/graph/sync' && req.method() === 'GET') {
      return ok({
        items: [
          {
            relation_id: 701,
            source_version: 2,
            status: 'ready',
            watermark: '2026-12-15T14:00:00Z',
            failures: 0,
            task_id: 8800,
          },
        ],
      });
    }
    if (path === '/graph/rebuilds' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const headers = req.headers();
      rebuildCalls.push({ body, headers });
      expect(headers['idempotency-key']).toBeTruthy();
      if (rebuildFailOnce) {
        rebuildFailOnce = false;
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '任务队列瞬断，请重试',
            request_id: 's505-r503',
            data: null,
          },
        });
      }
      return ok({ task_id: 8801, status: 'queued', progress: 0 });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge?tab=graph');
  await page.getByRole('button', { name: /林岚/ }).click();
  await expect(page.getByText('政务云重构一期').first()).toBeVisible();

  // 1. Run Graph Q&A stream
  await page.getByLabel('输入图谱关系问答问题').fill('林岚具备哪些项目架构经验？');
  await page.getByRole('button', { name: '发送追问' }).click();
  await expect(
    page.getByText('依据项目履历，林岚曾担任政务云重构一期核心架构负责人。'),
  ).toBeVisible();

  // 2. Open Sync & Rebuild drawer -> trigger rebuild -> 503 -> retry reuses Idempotency-Key -> TaskReceipt
  await page.getByRole('button', { name: '同步水位与重建' }).click();
  const syncDrawer = page.getByRole('dialog', { name: '图谱同步水位与补偿重建' });
  await expect(syncDrawer.getByText('关系记录 #701')).toBeVisible();
  await syncDrawer.getByRole('button', { name: '发起重建任务' }).click();
  await syncDrawer.getByRole('button', { name: '确认提交任务' }).click();
  await expect(syncDrawer.getByText(/图谱服务当前不可用/)).toBeVisible();

  await syncDrawer.getByRole('button', { name: '重试提交任务' }).click();
  await expect(syncDrawer.getByText('图谱任务已受理（任务编号 #8801）')).toBeVisible();
  expect(rebuildCalls.length).toBe(2);
  expect(rebuildCalls[0].headers['idempotency-key']).toBe(
    rebuildCalls[1].headers['idempotency-key'],
  );
  await syncDrawer.getByRole('button', { name: '关闭抽屉' }).click();

  // A deleted intermediate source may produce an authorized empty graph, not 403.
  sourceRemoved = true;
  await page.getByRole('button', {name:'探索局部图谱'}).click();
  await expect(page.getByText('依据项目履历，林岚曾担任政务云重构一期核心架构负责人。')).toHaveCount(0);
  await expect(page.getByText('政务云重构一期')).toHaveCount(0);
  sourceRemoved = false;
  await page.getByRole('button', {name:/林岚/}).click();
  await expect(page.getByText('政务云重构一期').first()).toBeVisible();

  // 3. Revoke permission and re-verify -> ALL old nodes, edges, Q&A, and titles MUST be purged immediately
  delayEntities = true;
  await page.getByRole('button', {name:'搜索实体'}).click();
  await entitiesStarted;
  revoked = true;
  await page.getByRole('button', { name: '探索局部图谱' }).click();
  await expect(page.getByText('受限图谱内容已清理')).toBeVisible();
  const oldResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/graph/entities');
  releaseEntities();
  await oldResponse;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(page.getByRole('button', {name:/林岚/})).toHaveCount(0);
  await expect(page.getByText('政务云重构一期')).toHaveCount(0);
  await expect(
    page.getByText('依据项目履历，林岚曾担任政务云重构一期核心架构负责人。'),
  ).toHaveCount(0);

  await capture(page, info, 's505-sync-and-revoked');
  expect(errors).toEqual([]);
});

test('S5-05-04：制度冲突来源对照显示（保留逐句核验与检索记录）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(HR_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's505-04', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge', 'policy:bounded'],
        actions: ['policy:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions' || path === '/kb/documents') {
      return ok({ items: [] });
    }
    if (path === '/policy/stream' && req.method() === 'POST') {
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: sseBody([
          { event: 'meta', data: { session_id: 950, message_id: 951, request_id: 'req-conflict' } },
          {
            event: 'delta',
            data: { content: '同期两份制度对培训审批时限存在不同口径，请对照原文核实。' },
          },
          {
            event: 'done',
            data: { token_usage: { prompt_tokens: 100, completion_tokens: 45 }, latency_ms: 280 },
          },
        ]),
      });
    }
    if (path === '/chat/messages/951/sources') {
      return ok({
        outcome: 'conflict',
        answer: '同期两份制度对培训审批时限存在不同口径，请对照原文核实。',
        sources: [
          {
            evidence_id: 'ev-conf-1',
            kb_doc_id: 21,
            policy_version_id: 301,
            chunk_id: 8001,
            doc_title: '2026年员工培训管理办法',
            version_no: 2,
            clause: '第三章 第八条',
            locator: { page: 4 },
            snippet: '外派培训申请须提前 5 个工作日提交部门与 HR 会签。',
            retrieval_round: 1,
            score: 0.92,
          },
          {
            evidence_id: 'ev-conf-2',
            kb_doc_id: 22,
            policy_version_id: 302,
            chunk_id: 8002,
            doc_title: '专项人才外派培养补充通知',
            version_no: 1,
            clause: '第二条 审批时限',
            locator: { page: 1 },
            snippet: '外派培训申请须提前 10 个工作日提交审批，并附费用预算表。',
            retrieval_round: 2,
            score: 0.89,
          },
        ],
        elimination_reasons: ['conflict_detected'],
        sentence_support: [
          {
            sentence: '同期两份制度对培训审批时限存在不同口径，请对照原文核实。',
            evidence_ids: ['ev-conf-1', 'ev-conf-2'],
          },
        ],
        retrieval_trace: [
          { round: 1, stage: 'retrieval', reason: 'selected' },
          { round: 2, stage: 'conflict', reason: 'concurrent_conflict' },
        ],
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge');
  await page.getByPlaceholder(/输入制度政策咨询问题/).fill('外派培训申请需要提前几天提交？');
  await page.getByRole('button', { name: '发送提问' }).click();

  await expect(page.getByText('同期制度条款存在口径差异')).toBeVisible();
  await expect(page.getByText('同期冲突条款出处对照（共 2 处）')).toBeVisible();
  await expect(page.getByText('冲突出处 1')).toBeVisible();
  await expect(page.getByText('冲突出处 2')).toBeVisible();
  await expect(page.getByText('查看条款核验记录')).toBeVisible();

  await capture(page, info, 's505-policy-conflict-sources');
  expect(errors).toEqual([]);
});
