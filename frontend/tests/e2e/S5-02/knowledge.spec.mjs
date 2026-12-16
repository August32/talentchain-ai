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

const HR_USER = {
  id: 2,
  username: 'hr_demo',
  display_name: '林岚',
  role_code: 'hr',
  data_scope: 'all',
  unread_notification_count: 0,
};

const EMPLOYEE_USER = {
  id: 3,
  username: 'emp_demo',
  display_name: '周明',
  role_code: 'employee',
  data_scope: 'self',
  unread_notification_count: 0,
};

function sseBody(events) {
  return events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join('');
}

function makeDocs() {
  return [
    {
      id: 10,
      doc_title: '2026年数字化技术序列晋升管理办法',
      file_ext: 'pdf',
      visibility_level: 'public',
      chunk_count: 18,
      index_status: 'ready',
      uploaded_by: 2,
      created_at: '2026-01-10T09:00:00Z',
      row_version: 2,
      file_id: 501,
      current_version_id: 201,
    },
    {
      id: 11,
      doc_title: 'HR薪酬职级评定内部执行细则',
      file_ext: 'docx',
      visibility_level: 'hr',
      chunk_count: 12,
      index_status: 'ready',
      uploaded_by: 2,
      created_at: '2026-02-01T09:00:00Z',
      row_version: 1,
      file_id: 502,
      current_version_id: 205,
    },
  ];
}

test('S5-02-01：制度版本维护（Loading/503不转Mock/Empty/同幂等键重试发布/409冲突不覆盖/废止内联确认）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let docs = makeDocs();
  let versions = [];
  let versionsFailOnce = true;
  let createFailOnce = true;
  let retireConflictOnce = true;
  const createCalls = [];
  const retireCalls = [];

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
        json: { code: 0, message: 'ok', request_id: 's502-01', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge'],
        actions: ['policy:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions') return ok({ items: [] });
    if (path === '/kb/documents' && req.method() === 'GET') {
      return ok({ items: docs });
    }
    if (path === '/kb/documents/10/versions' && req.method() === 'GET') {
      if (versionsFailOnce) {
        versionsFailOnce = false;
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '制度版本服务暂不可用',
            request_id: 's502-v503',
            data: null,
          },
        });
      }
      return ok({ items: versions });
    }
    if (path === '/kb/documents/10/versions' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const headers = req.headers();
      createCalls.push({ body, headers });
      expect(headers['if-match']).toBe('"2"');
      expect(headers['idempotency-key']).toBeTruthy();
      expect(body.file_id).toBe(501);
      expect(body.expected_version).toBe(2);

      if (createFailOnce) {
        createFailOnce = false;
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '写入版本瞬断，请重试',
            request_id: 's502-c503',
            data: null,
          },
        });
      }
      const created = {
        id: 202,
        document_id: 10,
        version_no: 2,
        valid_from: body.valid_from,
        valid_to: body.valid_to,
        status: 'active',
        visibility: body.visibility,
        replaces_id: body.replaces_id,
      };
      versions = [created];
      docs = docs.map((d) =>
        d.id === 10 ? { ...d, row_version: 3, current_version_id: 202 } : d,
      );
      return ok(created);
    }
    if (path === '/policy-versions/202/retire' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const headers = req.headers();
      retireCalls.push({ body, headers });
      if (retireConflictOnce) {
        retireConflictOnce = false;
        docs = docs.map((d) => (d.id === 10 ? { ...d, row_version: 4 } : d));
        return route.fulfill({
          status: 409,
          json: {
            code: 40902,
            message: '文档版本冲突',
            request_id: 's502-409',
            data: null,
          },
        });
      }
      expect(headers['if-match']).toBe('"4"');
      expect(body.expected_version).toBe(4);
      versions = versions.map((v) =>
        v.id === 202 ? { ...v, status: 'retired' } : v,
      );
      return ok(versions[0]);
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge');
  await expect(page.getByText('2026年数字化技术序列晋升管理办法')).toBeVisible();
  await capture(page, info, 's502-empty-state');

  // Open drawer and expand version management
  await page.getByRole('button', { name: '分级制度与版本管理' }).click();
  const drawer = page.getByRole('dialog', { name: '企业制度知识库与版本维护' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: '版本维护' }).first().click();

  // First GET fails with 503 -> ErrorState (never mock), retry -> Empty state
  await expect(drawer.getByText('制度检索或存储服务暂不可用，请稍后重试。')).toBeVisible();
  await drawer.getByRole('button', { name: '重新尝试' }).click();
  await expect(drawer.getByText('该制度暂无版本记录')).toBeVisible();

  // Open create version form -> test client date validation -> 503 -> retry reuses Idempotency-Key
  await drawer.getByRole('button', { name: '发布新版本' }).click();
  await drawer.getByLabel('生效开始日期').fill('2026-06-01');
  await drawer.getByLabel('失效结束日期').fill('2026-05-01');
  await drawer.getByRole('button', { name: '确认发布新版本' }).click();
  await expect(drawer.getByText('失效日期必须晚于生效开始日期。')).toBeVisible();

  await drawer.getByLabel('失效结束日期').fill('2027-06-01');
  await drawer.getByRole('button', { name: '确认发布新版本' }).click();
  await expect(drawer.getByText('制度检索或存储服务暂不可用，请稍后重试。')).toBeVisible();

  // Retry exact same intent
  await drawer.getByRole('button', { name: '确认发布新版本' }).click();
  await expect(drawer.getByText(/已发布新版本 v2/)).toBeVisible();
  expect(createCalls.length).toBe(2);
  expect(createCalls[0].headers['idempotency-key']).toBe(
    createCalls[1].headers['idempotency-key'],
  );

  // Capture versions drawer state with active v2
  await capture(page, info, 's502-versions-drawer');

  // Retire v2 -> first attempt 409 conflict refreshes doc to row_version 4 without auto-overwrite -> retry succeeds
  await drawer.getByRole('button', { name: '废止版本' }).click();
  await drawer.getByLabel('废止原因').fill('已被 2027 年修订版替代');
  await drawer.getByRole('button', { name: '确认废止' }).click();
  await expect(drawer.getByText(/该制度文档已被其他操作更新/)).toBeVisible();

  await drawer.getByRole('button', { name: '确认废止' }).click();
  await expect(drawer.getByText(/已废止版本 v2/)).toBeVisible();
  await expect(drawer.getByText('已废止', { exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});

test('S5-02-02：历史适用日期、流式思考与中断、条款精准定位（零文件路径泄露）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const streamPayloads = [];
  let streamCount = 0;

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
        json: { code: 0, message: 'ok', request_id: 's502-02', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge'],
        actions: ['policy:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/chat/sessions') return ok({ items: [] });
    if (path === '/kb/documents') return ok({ items: makeDocs() });

    if (path === '/policy/stream' && req.method() === 'POST') {
      streamCount += 1;
      const body = req.postDataJSON();
      streamPayloads.push(body);
      const source = {
        evidence_id: 'ev-10-202-1',
        kb_doc_id: 10,
        policy_version_id: 202,
        chunk_id: 9001,
        doc_title: '2026年数字化技术序列晋升管理办法',
        version_no: 2,
        clause: '第四章 第十二条',
        locator: {
          page: 6,
          table: '晋升门槛对照表',
          row: 3,
          col: 2,
          file_path: 'policies/internal_secret_path.pdf',
          object_key: 'policies/internal_secret_path.pdf',
        },
        snippet: '技术序列晋升 L4 专家需满 5 年相关经验且年度测评综合得分达到 85 分及以上。',
        retrieval_round: 1,
        score: 0.91,
      };
      const payload = sseBody([
        { event: 'meta', data: { session_id: 301, message_id: 400 + streamCount, request_id: 'req-stream' } },
        { event: 'step_status', data: { step: 'retrieving', label: '正在按生效日期检索授权制度条款...' } },
        {
          event: 'citations',
          data: {
            citations: [
              {
                kb_doc_id: 10,
                doc_title: source.doc_title,
                section_title: source.clause,
                snippet: source.snippet,
                policy_source: source,
              },
            ],
          },
        },
        {
          event: 'delta',
          data: {
            content:
              '根据 **2026年数字化技术序列晋升管理办法（v2）** [来源 1]，技术序列晋升 L4 专家需满足以下条件：\n- 相关工作年限满 5 年\n- 年度能力测评综合得分达到 85 分及以上',
          },
        },
        {
          event: 'done',
          data: { token_usage: { prompt_tokens: 120, completion_tokens: 68 }, latency_ms: 420 },
        },
      ]);
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: payload,
      });
    }

    if (path === '/chat/messages/401/sources' && req.method() === 'GET') {
      return ok({
        outcome: 'answered',
        answer: '技术序列晋升 L4 专家需满 5 年且测评达 85 分。',
        sentence_support: [{sentence: '技术序列晋升 L4 专家需满 5 年且测评达 85 分。',
          evidence_ids: ['ev-10-202-1']}],
        retrieval_trace: [{round: 1, stage: 'verification', reason: 'selected'}],
        sources: [
          {
            evidence_id: 'ev-10-202-1',
            kb_doc_id: 10,
            policy_version_id: 202,
            chunk_id: 9001,
            doc_title: '2026年数字化技术序列晋升管理办法',
            version_no: 2,
            clause: '第四章 第十二条',
            locator: {
              page: 6,
              table: '晋升门槛对照表',
              row: 3,
              col: 2,
              file_path: 'policies/internal_secret_path.pdf',
            },
            snippet: '技术序列晋升 L4 专家需满 5 年相关经验且年度测评综合得分达到 85 分及以上。',
            retrieval_round: 1,
            score: 0.91,
          },
        ],
        elimination_reasons: [],
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge');
  await expect(page.getByText('青脉小呱 · 企业制度问答')).toBeVisible();

  // Select historical as_of date and ask question
  await page.getByLabel('指定制度适用日期').fill('2025-06-01');
  await expect(page.getByText('按 2025-06-01 历史生效口径检索')).toBeVisible();

  await page
    .getByPlaceholder(/输入制度政策咨询问题/)
    .fill('技术序列晋升 L4 专家需要满足什么年限与测评成绩门槛？');
  await page.getByRole('button', { name: '发送提问' }).click();

  await expect(page.getByText('原文制度条款定位')).toBeVisible();
  await expect(page.getByText('v2', { exact: true })).toBeVisible();
  await expect(page.getByText('第四章 第十二条', { exact: true })).toBeVisible();
  await expect(
    page.getByText('第 6 页 · 表格「晋升门槛对照表」 · 第 3 行第 2 列', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('技术序列晋升 L4 专家需满 5 年相关经验且年度测评综合得分达到 85 分及以上。').last(),
  ).toBeVisible();

  // Never leak file_path or object_key
  await expect(page.getByText(/internal_secret_path/)).toHaveCount(0);
  await page.getByText('查看条款核验记录', {exact:true}).click();
  await expect(page.getByText('已逐句核对 1 句结论。', {exact:true})).toBeVisible();
  await expect(page.getByText('第 1 轮：已核对原文依据', {exact:true})).toBeVisible();

  // Verify request payload uses retrieval_mode: 'single' and as_of
  expect(streamPayloads[0]).toMatchObject({
    retrieval_mode: 'single',
    as_of: '2025-06-01T23:59:59+08:00',
  });

  await capture(page, info, 's502-answered-citations');
  expect(errors).toEqual([]);
});

test('S5-02-03：严格区分无据拒答（no_evidence + 拒答原因）与服务故障（503 / service_unavailable 恢复）', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let streamAttempt = 0;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(EMPLOYEE_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's502-03', data },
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
    if (path === '/chat/sessions') return ok({ items: [] });
    if (path === '/kb/documents') {
      return ok({ items: [makeDocs()[0]] });
    }

    if (path === '/policy/stream' && req.method() === 'POST') {
      streamAttempt += 1;
      if (streamAttempt === 1) {
        // First question: no_evidence refusal
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          body: sseBody([
            { event: 'meta', data: { session_id: 302, message_id: 501, request_id: 'req-no-ev' } },
            { event: 'delta', data: { content: '当前授权制度库中未检索到免费班车发车时间表的有效条款，建议向行政或 HR 核实。' } },
            { event: 'done', data: { token_usage: { prompt_tokens: 60, completion_tokens: 30 }, latency_ms: 210 } },
          ]),
        });
      }
      if (streamAttempt === 2) {
        // Second question: HTTP 503 service unavailable (must NOT be shown as no_evidence)
        return route.fulfill({
          status: 503,
          json: {
            code: 50302,
            message: '制度检索引擎暂不可用，请稍后重试',
            request_id: 'req-503',
            data: null,
          },
        });
      }
      // Third attempt (retry): succeeds with service_unavailable outcome in sources to verify outcome banner too
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        body: sseBody([
          { event: 'meta', data: { session_id: 302, message_id: 502, request_id: 'req-recover' } },
          { event: 'delta', data: { content: '检索服务恢复中，本次核验未完成。' } },
          { event: 'done', data: { token_usage: { prompt_tokens: 40, completion_tokens: 20 }, latency_ms: 180 } },
        ]),
      });
    }

    if (path === '/chat/messages/501/sources') {
      return ok({
        outcome: 'no_evidence',
        answer: '当前授权制度库中未检索到有效条款。',
        sources: [],
        elimination_reasons: ['below_threshold', 'empty_retrieval'],
      });
    }

    if (path === '/chat/messages/502/sources') {
      return ok({
        outcome: 'service_unavailable',
        answer: '',
        sources: [],
        elimination_reasons: ['service_unavailable'],
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  await page.goto('/knowledge');
  // Employee must NOT see manage docs button
  await expect(page.getByRole('button', { name: '分级制度与版本管理' })).toHaveCount(0);

  // 1. Ask ungrounded question -> no_evidence + sanitized elimination_reasons
  await page.getByPlaceholder(/输入制度政策咨询问题/).fill('公司员工免费班车发车时间表是什么？');
  await page.getByRole('button', { name: '发送提问' }).click();

  await expect(page.getByText('无有效制度依据')).toBeVisible();
  await expect(page.getByText('未找到有效依据')).toBeVisible();
  await expect(page.getByText('候选条款相关度未达到采信标准，已自动过滤')).toBeVisible();

  // 2. Ask second question -> HTTP 503 -> service error banner (NOT no_evidence)
  await page.getByPlaceholder(/输入制度政策咨询问题/).fill('年度绩效申诉期限是几天？');
  await page.getByRole('button', { name: '发送提问' }).click();

  await expect(page.getByText('制度检索服务暂不可用').first()).toBeVisible();
  await expect(page.getByRole('button', { name: '重新尝试' })).toBeVisible();
  await capture(page, info, 's502-refusal-vs-service-error');

  // 3. Click retry -> recovers into explicit service_unavailable outcome banner
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('服务异常')).toBeVisible();
  await expect(page.getByRole('button', { name: '重新提问' })).toBeVisible();

  expect(errors).toEqual([]);
});

test('S5-02-04：撤权后旧引用立即隐藏受限正文，且切账号清空旧会话与旧制度列表', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let sourceRevoked = false;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const auth = req.headers().authorization || '';
    const isEmployee = auth.includes('emp_demo');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's502-04', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/auth/demo-accounts') {
      return ok({ enabled: false, default_password_hint: '', accounts: [] });
    }
    if (path === '/auth/logout') return ok(null);
    if (path === '/auth/login' && req.method() === 'POST') {
      const body = req.postDataJSON();
      const target = body.username === 'emp_demo' ? EMPLOYEE_USER : HR_USER;
      return ok({
        access_token: `synthetic-${target.username}`,
        expires_in: 3600,
        user: target,
      });
    }
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:knowledge'],
        actions: isEmployee ? [] : ['policy:manage'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/talents/summary') {
      return ok({ total: 0, in_service: 0, candidate_pool: 0, core: 0, departments: [] });
    }
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/assessments' || path === '/training/plans') return ok({ items: [] });

    if (path === '/kb/documents') {
      return ok({ items: isEmployee ? [makeDocs()[0]] : makeDocs() });
    }
    if (path === '/chat/sessions') {
      return ok({
        items: isEmployee
          ? []
          : [
              {
                id: 901,
                user_id: 2,
                session_type: 'policy_rag',
                title: 'HR薪酬职级评定咨询记录',
                context_meta: null,
                created_at: '2026-12-15T08:00:00Z',
                updated_at: '2026-12-15T08:05:00Z',
              },
            ],
      });
    }
    if (path === '/chat/sessions/901/messages') {
      return ok({
        items: [
          {
            id: 7001,
            session_id: 901,
            sender_role: 'user',
            content: 'HR 薪酬职级评定的内部核算系数是多少？',
            citations: null,
            generated_sql: null,
            chart_payload: null,
            created_at: '2026-12-15T08:01:00Z',
          },
          {
            id: 7002,
            session_id: 901,
            sender_role: 'assistant',
            content: '依据原历史记录，相关条款可参见 [来源 1]。',
            citations: [
              {
                kb_doc_id: 11,
                doc_title: 'HR薪酬职级评定内部执行细则',
                section_title: '第三条 薪酬系数',
                snippet: '机密正文：内部系数为 1.35 倍，仅 HR 业务级可见。',
              },
            ],
            generated_sql: null,
            chart_payload: null,
            created_at: '2026-12-15T08:01:05Z',
          },
        ],
      });
    }
    if (path === '/chat/messages/7002/sources') {
      if (!sourceRevoked) {
        return ok({
          outcome: 'answered',
          answer: '依据原历史记录。',
          sources: [
            {
              evidence_id: 'ev-11-1',
              kb_doc_id: 11,
              policy_version_id: 205,
              chunk_id: 9100,
              doc_title: 'HR薪酬职级评定内部执行细则',
              version_no: 1,
              clause: '第三条 薪酬系数',
              locator: { page: 2 },
              snippet: '机密正文：内部系数为 1.35 倍，仅 HR 业务级可见。',
              retrieval_round: 1,
              score: 0.88,
            },
          ],
          elimination_reasons: [],
        });
      }
      return route.fulfill({
        status: 403,
        json: {
          code: 40301,
          message: '当前权限已变更，原引用条款不可访问',
          request_id: 's502-revoked',
          data: null,
        },
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Seed HR session and open historical session 901 -> initially authorized
  await page.goto('/login');
  await page.evaluate((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(HR_USER));
  await page.goto('/knowledge');

  await page.getByRole('button', { name: 'HR薪酬职级评定咨询记录' }).click();
  await expect(
    page.getByText('机密正文：内部系数为 1.35 倍，仅 HR 业务级可见。').last(),
  ).toBeVisible();

  // 2. Revoke permission on server and click "重新核验出处" -> restricted body MUST disappear immediately
  sourceRevoked = true;
  await page.getByRole('button', { name: '重新核验出处' }).click();

  await expect(page.getByText('原引用条款正文已隐藏')).toBeVisible();
  await expect(
    page.getByText('机密正文：内部系数为 1.35 倍，仅 HR 业务级可见。'),
  ).toHaveCount(0);
  // Inline [来源 1] button must also be removed so popover cannot expose stale snippet
  await expect(page.getByRole('button', { name: /来源1/ })).toHaveCount(0);
  await capture(page, info, 's502-revoked-hidden');

  // 3. Switch account to Employee -> HR-only doc & session cleared
  await page.getByRole('button', { name: /退出登录|切换账号/ }).click();
  await expect(page).toHaveURL('/login');
  await page.getByLabel('系统账号').fill('emp_demo');
  await page.getByLabel('登录密码').fill('synthetic-only');
  await page.getByRole('button', { name: '进入数字化人才平台' }).click();
  await expect(page).toHaveURL('/dashboard');

  await page.getByRole('navigation', { name: '主业务导航' }).getByRole('link', { name: '制度知识库问答' }).click();
  await expect(page.getByText('HR薪酬职级评定内部执行细则')).toHaveCount(0);
  await expect(page.getByText('HR薪酬职级评定咨询记录')).toHaveCount(0);

  expect(errors).toEqual([]);
});
