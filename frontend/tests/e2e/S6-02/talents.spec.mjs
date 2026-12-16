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

const HR_USER = {
  id: 2,
  username: 'hr_demo',
  display_name: '林岚',
  role_code: 'hr',
  data_scope: 'all',
  unread_notification_count: 0,
};

function makeSession(user) {
  return { token: `synthetic-${user.username}`, user };
}

function sseBody(events) {
  return events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join('');
}

const DEPARTMENTS = [
  { id: 1, dept_name: '数字研发中心', parent_id: null, headcount: 20 },
  { id: 2, dept_name: '数据治理部', parent_id: null, headcount: 15 },
];

const TALENT_LIST = [
  {
    id: 101,
    user_id: null,
    person_status: 'in_service',
    full_name: '林致远',
    phone: '138****1011',
    dept_id: 1,
    dept_name: '数字研发中心',
    job_id: 11,
    job_name: '高级系统架构师',
    talent_level: 'L4',
    potential_grade: 'A',
    work_years: 8,
    highest_education: '硕士',
    school_name: '清江大学',
    major: '计算机科学',
    radar_scores: {
      技术能力: 92,
      业务理解: 84,
      工程落地: 90,
      项目管理: 80,
      沟通协作: 86,
      创新能力: 88,
    },
    profile_tags: {
      skills: ['分布式架构', '云原生', '高可用设计'],
      domain_tags: ['政务云'],
      fit_positions: ['首席架构师'],
    },
    created_at: '2026-01-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
  {
    id: 102,
    user_id: null,
    person_status: 'in_service',
    full_name: '周明轩',
    phone: '139****2022',
    dept_id: 2,
    dept_name: '数据治理部',
    job_id: 12,
    job_name: '数据治理专家',
    talent_level: 'L3',
    potential_grade: 'A',
    work_years: 6,
    highest_education: '硕士',
    school_name: '海岳大学',
    major: '软件工程',
    radar_scores: {
      技术能力: 85,
      业务理解: 91,
      工程落地: 82,
      项目管理: 84,
      沟通协作: 89,
      创新能力: 79,
    },
    profile_tags: {
      skills: ['数据治理', '安全脱敏', '主数据建模'],
      domain_tags: ['政务数据'],
      fit_positions: ['数据架构师'],
    },
    created_at: '2026-02-12T08:00:00Z',
    updated_at: '2026-12-11T08:00:00Z',
  },
  {
    id: 103,
    user_id: null,
    person_status: 'candidate_pool',
    full_name: '许嘉禾',
    phone: '137****3033',
    dept_id: null,
    dept_name: null,
    job_id: null,
    job_name: null,
    talent_level: 'L3',
    potential_grade: 'B',
    work_years: 5,
    highest_education: '本科',
    school_name: '江南理工',
    major: '信息工程',
    radar_scores: {
      技术能力: 80,
      业务理解: 78,
    },
    profile_tags: {
      skills: ['前端工程', '数据可视化'],
      domain_tags: ['效能平台'],
      fit_positions: ['高级前端工程师'],
    },
    created_at: '2026-03-01T08:00:00Z',
    updated_at: '2026-12-12T08:00:00Z',
  },
];

function makeDetail(item) {
  return {
    ...item,
    birth_year: 1992,
    ai_summary: `${item.full_name}具备扎实工程与业务落地经验。`,
    work_experiences: [
      {
        company: '启脉数科',
        title: item.job_name ?? '核心研发工程师',
        period: '2021-2026',
        highlights: '主导政务核心平台架构升级与稳定性治理。',
      },
    ],
    project_experiences: [
      {
        name: '政务云高可用改造一期',
        role: '技术负责人',
        summary: '完成多活容灾与核心链路治理。',
        tech_stack: item.profile_tags.skills,
      },
    ],
  };
}

function makeHistory(talentId) {
  if (talentId === 101) {
    return {
      items: [
        {
          id: 501,
          talent_id: 101,
          version_no: 2,
          valid_from: '2026-11-01T00:00:00Z',
          valid_to: null,
          reason: '2026Q4 架构复测刷新',
          dimensions: [
            {
              dimension: '技术能力',
              score: 92,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'assessment',
                  source_id: 801,
                  source_version: 2,
                  label: '林致远-2026Q4 架构能力测评',
                  excerpt: '系统容灾与高并发设计题获得满分评价。',
                  page: 3,
                },
                {
                  // 故意混入他人证据，验证前端严格过滤
                  talent_id: 102,
                  source_type: 'assessment',
                  source_id: 999,
                  source_version: 1,
                  label: '他人串用证据-不应展示',
                  excerpt: '不应出现在林致远依据中。',
                  page: 9,
                },
              ],
            },
            {
              dimension: '业务理解',
              score: 84,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'archive',
                  source_id: 101,
                  source_version: 3,
                  label: '林致远-政务云项目履历',
                  excerpt: '牵头梳理跨委办业务流程。',
                  page: 1,
                },
              ],
            },
            {
              dimension: '工程落地',
              score: 90,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'archive',
                  source_id: 101,
                  source_version: 3,
                  label: '林致远-项目交付记录',
                  excerpt: '按期交付核心集群迁移，零重大事故。',
                  page: 2,
                },
              ],
            },
            {
              dimension: '项目管理',
              score: 80,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'training',
                  source_id: 601,
                  source_version: 1,
                  label: '林致远-敏捷研发管理结业',
                  excerpt: '完成项目风险控制实战演练。',
                  page: 1,
                },
              ],
            },
            {
              dimension: '沟通协作',
              score: 86,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'assessment',
                  source_id: 801,
                  source_version: 2,
                  label: '林致远-跨团队协作情景题',
                  excerpt: '能够清晰推进多部门协同方案。',
                  page: 4,
                },
              ],
            },
            {
              dimension: '创新能力',
              score: 88,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'archive',
                  source_id: 101,
                  source_version: 3,
                  label: '林致远-技术专利与架构创新',
                  excerpt: '提出轻量灰度发布方案。',
                  page: 2,
                },
              ],
            },
          ],
        },
        {
          id: 500,
          talent_id: 101,
          version_no: 1,
          valid_from: '2026-01-10T00:00:00Z',
          valid_to: '2026-10-31T23:59:59Z',
          reason: '初始履历建档',
          dimensions: [
            {
              dimension: '技术能力',
              score: 85,
              evidence: [
                {
                  talent_id: 101,
                  source_type: 'archive',
                  source_id: 101,
                  source_version: 1,
                  label: '林致远-初版履历',
                  excerpt: '具备分布式系统开发背景。',
                  page: 1,
                },
              ],
            },
            {
              dimension: '创新能力',
              score: null,
              evidence: [],
            },
          ],
        },
      ],
    };
  }
  if (talentId === 102) {
    return {
      items: [
        {
          id: 502,
          talent_id: 102,
          version_no: 2,
          valid_from: '2026-11-05T00:00:00Z',
          valid_to: null,
          reason: '2026Q4 数据治理复测',
          dimensions: [
            {
              dimension: '技术能力',
              score: 85,
              evidence: [
                {
                  talent_id: 102,
                  source_type: 'assessment',
                  source_id: 802,
                  source_version: 2,
                  label: '周明轩-数据治理专项测评',
                  excerpt: '数据血缘与脱敏规则设计严谨。',
                  page: 2,
                },
              ],
            },
            {
              dimension: '业务理解',
              score: 91,
              evidence: [
                {
                  talent_id: 102,
                  source_type: 'archive',
                  source_id: 102,
                  source_version: 2,
                  label: '周明轩-委办数据标准项目',
                  excerpt: '深度参与政务数据共享规范编制。',
                  page: 1,
                },
              ],
            },
            {
              dimension: '工程落地',
              score: 82,
              evidence: [
                {
                  talent_id: 102,
                  source_type: 'archive',
                  source_id: 102,
                  source_version: 2,
                  label: '周明轩-脱敏引擎上线记录',
                  excerpt: '顺利完成敏感字段策略切换。',
                  page: 2,
                },
              ],
            },
            {
              dimension: '项目管理',
              score: 84,
              evidence: [
                {
                  talent_id: 102,
                  source_type: 'training',
                  source_id: 602,
                  source_version: 1,
                  label: '周明轩-数据项目统筹培养',
                  excerpt: '制定里程碑与验收清单。',
                  page: 1,
                },
              ],
            },
            {
              dimension: '沟通协作',
              score: 89,
              evidence: [
                {
                  talent_id: 102,
                  source_type: 'assessment',
                  source_id: 802,
                  source_version: 2,
                  label: '周明轩-跨部门协调测评',
                  excerpt: '推动多业务方达成数据口径一致。',
                  page: 3,
                },
              ],
            },
            {
              // 故意缺少评分，验证未评分留空且不计算差值
              dimension: '创新能力',
              score: null,
              evidence: [],
            },
          ],
        },
      ],
    };
  }
  return { items: [] };
}

function makeGraphView(entityKey) {
  const is102 = entityKey === 'talent:102';
  const label = is102 ? '周明轩' : '林致远';
  return {
    status: 'verified',
    nodes: [
      { key: entityKey, kind: 'talent', label },
      { key: 'project:301', kind: 'project', label: is102 ? '政务数据治理一期' : '政务云高可用改造一期' },
      { key: 'skill:401', kind: 'skill', label: is102 ? '数据治理' : '分布式架构' },
    ],
    edges: [
      {
        key: `rel:${entityKey}:worked_on:project:301`,
        relation_version: 2,
        start: entityKey,
        end: 'project:301',
        kind: 'worked_on',
        layer: 'fact',
        confidence: null,
        source_type: 'project_experience',
        source_id: 301,
        source_version: 2,
        evidence: [
          {
            evidence_id: `ev-${entityKey}-proj`,
            source_type: 'project_experience',
            source_id: 301,
            source_version: 2,
            label: `${label}-项目履历`,
            locator: { section: '核心职责' },
            snippet: '担任核心技术负责人，完成关键架构交付。',
          },
        ],
      },
      {
        key: `rel:${entityKey}:inferred_skill:skill:401`,
        relation_version: 1,
        start: entityKey,
        end: 'skill:401',
        kind: 'inferred_skill',
        layer: 'inference',
        confidence: 0.82,
        source_type: 'assessment',
        source_id: 801,
        source_version: 2,
        evidence: [
          {
            evidence_id: `ev-${entityKey}-skill`,
            source_type: 'assessment',
            source_id: 801,
            source_version: 2,
            label: `${label}-测评推断线索`,
            locator: { section: '技能推断' },
            snippet: '测评表现与该核心技能高度关联。',
          },
        ],
      },
    ],
    paths: [[entityKey, 'project:301']],
    limitation: null,
  };
}

test('S6-02-01：上传进度切页与刷新恢复、任务号回查及失权清理', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  let taskPollCount = 0;
  let revokeTaskAuth = false;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
    if (!sessionStorage.getItem('tc_s602_seeded')) {
      sessionStorage.setItem('tc_s602_seeded', '1');
      sessionStorage.setItem(
        'tc_active_resume_upload_v1',
        JSON.stringify({
          taskId: 'task-m6-recover-01',
          queueNames: ['林致远_最新履历.pdf', '张伟_重复简历.pdf'],
          ownerUserId: sess.user.id,
          total: 2,
        }),
      );
    }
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
        json: { code: 0, message: 'ok', request_id: 's602-01', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:talents', 'nav:graph'],
        actions: [],
      });
    }
    if (path === '/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/approvals') return ok({ items: [], total: 0 });
    if (path === '/departments') return ok(DEPARTMENTS);
    if (path === '/talents/summary') {
      return ok({
        total: 3,
        in_service: 2,
        candidate_pool: 1,
        core: 3,
        core_high_potential: 2,
        departments: [{ dept_id: 1, dept_name: '数字研发中心', count: 1 }],
      });
    }
    if (path === '/talents') {
      return ok({ items: TALENT_LIST, total: 3, page: 1, page_size: 20 });
    }
    if (path === '/talents/tasks/task-m6-recover-01') {
      if (revokeTaskAuth) {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '当前账号无权查看该解析任务',
            request_id: 's602-01-403',
            data: null,
          },
        });
      }
      taskPollCount += 1;
      if (taskPollCount <= 1) {
        return ok({
          task_id: 'task-m6-recover-01',
          total: 2,
          done: 1,
          failed: 0,
          hitl_count: 0,
          status: 'processing',
          items: [
            {
              filename: '林致远_最新履历.pdf',
              result_status: 'completed',
              talent_id: 101,
              error_msg: null,
            },
          ],
        });
      }
      return ok({
        task_id: 'task-m6-recover-01',
        total: 2,
        done: 2,
        failed: 0,
        hitl_count: 1,
        status: 'completed',
        items: [
          {
            filename: '林致远_最新履历.pdf',
            result_status: 'completed',
            talent_id: 101,
            error_msg: null,
          },
          {
            filename: '张伟_重复简历.pdf',
            result_status: 'awaiting_approval',
            talent_id: null,
            error_msg: null,
          },
        ],
      });
    }
    if (path === '/analytics/dashboard/overview') {
      return ok({
        total_talents: 3,
        in_service_count: 2,
        candidate_pool_count: 1,
        pending_approvals: 1,
        active_positions: 2,
        dept_distribution: [],
        level_distribution: [],
      });
    }
    return ok({});
  });

  await page.goto('/talents');
  await expect(page.getByText('林致远')).toBeVisible();

  // 刷新后应自动恢复上传任务轮询并收到完成横幅
  await page.reload();
  await expect(
    page.getByText(/批量解析完成：成功入库 1 份，待审批查重 1 份/),
  ).toBeVisible({ timeout: 10000 });

  // 切页到工作台再切回人才台账，横幅与进度仍保留
  await page.goto('/dashboard');
  await page.goto('/talents');
  await expect(
    page.getByText(/批量解析完成：成功入库 1 份，待审批查重 1 份/),
  ).toBeVisible();

  // 打开上传抽屉并按任务编号回查进度，确认审批不等于自动生效提示
  await page.getByRole('button', { name: '查看明细' }).click();
  await expect(page.getByLabel('上传任务编号')).toHaveValue('task-m6-recover-01');
  await page.getByRole('button', { name: '回查进度' }).click();
  await expect(
    page.getByText(/审批通过不等于自动生效，须待版本化回执执行完成/),
  ).toBeVisible();
  await capture(page, info, 's602-upload-recovery');

  // 失权（403）后再次回查应清空已回查的任务结果并提示权限变更
  revokeTaskAuth = true;
  await page.getByRole('button', { name: '回查进度' }).click();
  await expect(page.getByRole('alert')).toContainText('权限已变更');
  await expect(
    page.getByText(/审批通过不等于自动生效，须待版本化回执执行完成/),
  ).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('S6-02-02：标签治理二级入口新增、编辑并发冲突刷新与画像历史/局部图/多人叠加对比', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const tagWriteHeaders = [];
  let tags = [
    {
      id: 1,
      category: '专业技能',
      canonical_name: '分布式架构',
      aliases: ['微服务架构', '高可用架构'],
      row_version: 2,
    },
  ];
  let conflictOnce = true;
  let revokeHistoryAuth = false;
  let revokeRagAuth = false;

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
    const method = req.method();
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's602-02', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:talents', 'nav:graph'],
        actions: [],
      });
    }
    if (path === '/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/approvals') return ok({ items: [], total: 0 });
    if (path === '/departments') return ok(DEPARTMENTS);
    if (path === '/talents/summary') {
      return ok({
        total: 3,
        in_service: 2,
        candidate_pool: 1,
        core: 3,
        core_high_potential: 2,
        departments: [{ dept_id: 1, dept_name: '数字研发中心', count: 1 }],
      });
    }
    if (path === '/talents' && method === 'GET') {
      return ok({ items: TALENT_LIST, total: 3, page: 1, page_size: 20 });
    }
    if (path === '/talents/tags' && method === 'GET') {
      return ok({ items: tags });
    }
    if (path === '/talents/tags' && method === 'POST') {
      const body = req.postDataJSON();
      tagWriteHeaders.push({
        method,
        idempotencyKey: req.headers()['idempotency-key'],
      });
      const created = {
        id: 2,
        category: body.category,
        canonical_name: body.canonical_name,
        aliases: body.aliases ?? [],
        row_version: 1,
      };
      tags = [created, ...tags];
      return ok(created);
    }
    if (path === '/talents/tags/1' && method === 'PUT') {
      tagWriteHeaders.push({
        method,
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      if (conflictOnce) {
        conflictOnce = false;
        tags = tags.map((t) => (t.id === 1 ? { ...t, row_version: 3 } : t));
        return route.fulfill({
          status: 409,
          json: {
            code: 40901,
            message: '版本冲突',
            request_id: 's602-tag-409',
            data: null,
          },
        });
      }
      const body = req.postDataJSON();
      const updated = {
        id: 1,
        category: body.category,
        canonical_name: body.canonical_name,
        aliases: body.aliases ?? [],
        row_version: 4,
      };
      tags = tags.map((t) => (t.id === 1 ? updated : t));
      return ok(updated);
    }
    if (/^\/talents\/(101|102|103)$/.test(path) && method === 'GET') {
      const id = Number(path.split('/').pop());
      const found = TALENT_LIST.find((t) => t.id === id);
      return ok(makeDetail(found));
    }
    if (/^\/talents\/(101|102|103)\/profile-history$/.test(path)) {
      if (revokeHistoryAuth) {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '权限变更，禁止查看历史画像',
            request_id: 's602-hist-403',
            data: null,
          },
        });
      }
      const id = Number(path.split('/')[2]);
      return ok(makeHistory(id));
    }
    if (path === '/versions') {
      return ok({
        object_type: 'archive',
        object_id: 101,
        row_version: 3,
        can_restore: true,
        current_version_id: 22,
        items: [
          {
            id: 22,
            version_no: 3,
            operator_id: 2,
            source: 'merge_approval',
            valid_from: '2026-12-01T00:00:00Z',
            valid_to: null,
            snapshot: {},
          },
          {
            id: 21,
            version_no: 2,
            operator_id: 2,
            source: 'manual_update',
            valid_from: '2026-06-01T00:00:00Z',
            valid_to: '2026-11-30T23:59:59Z',
            snapshot: {},
          },
        ],
      });
    }
    if (path === '/versions/diff') {
      return ok({
        changes: [
          { field: 'talent_level', before: 'L3', after: 'L4' },
          { field: 'job_name', before: '系统架构师', after: '高级系统架构师' },
        ],
      });
    }
    if (path === '/graph/paths' && method === 'POST') {
      const body = req.postDataJSON();
      return ok(makeGraphView(body.entity_key));
    }
    if (path === '/talents/rag/stream' && method === 'POST') {
      if (revokeRagAuth) {
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          body: sseBody([
            { event: 'meta', data: { session_id: 1, message_id: 2, request_id: 'rag-403' } },
            { event: 'error', data: { code: 40301, message: '权限已收回，无法继续研判' } },
          ]),
        });
      }
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: sseBody([
          { event: 'meta', data: { session_id: 1, message_id: 1, request_id: 'rag-ok' } },
          { event: 'step_status', data: { step: 'retrieving', label: '检索两位候选人履历与测评证据' } },
          { event: 'delta', data: { content: '林致远在系统架构维度表现突出，周明轩在数据治理业务理解更优。' } },
          { event: 'done', data: { latency_ms: 420, token_usage: { prompt_tokens: 100, completion_tokens: 50 } } },
        ]),
      });
    }
    return ok({});
  });

  await page.goto('/talents');
  await expect(page.getByText('林致远')).toBeVisible();

  // 1. 标签治理二级入口：新增 + 编辑触发 409 冲突刷新
  await page.getByRole('button', { name: '标签治理' }).click();
  await expect(page.getByText('人才技能标签治理')).toBeVisible();
  await page.getByLabel('标签标准名称').fill('大模型工程');
  await page.getByLabel('同义词列表').fill('LLM工程、智能体开发');
  await page.getByRole('button', { name: '新增标准标签' }).click();
  await expect(page.getByText('已新增标准标签「大模型工程」')).toBeVisible();

  // 编辑已有标签，首轮触发 409 版本冲突并自动刷新
  const editButtons = page.getByRole('button', { name: '编辑' });
  await editButtons.last().click();
  await page.getByRole('button', { name: '保存标签修改' }).click();
  await expect(page.getByText(/该标签已被他人更新，已为您刷新最新标签列表/)).toBeVisible();
  expect(tagWriteHeaders.some((h) => h.method === 'POST' && Boolean(h.idempotencyKey))).toBe(true);
  expect(tagWriteHeaders.some((h) => h.method === 'PUT' && h.ifMatch === '"2"' && Boolean(h.idempotencyKey))).toBe(true);
  await capture(page, info, 's602-skill-tags-drawer');
  await page.getByRole('button', { name: '关闭', exact: true }).click();

  // 2. 人才画像详情 -> 画像历史（同人证据过滤 + 档案版本差异）+ 局部关系图 + 失权重验
  await page.getByRole('button', { name: '全景画像' }).first().click();
  await expect(page.getByRole('tab', { name: '画像历史' })).toBeVisible();
  await page.getByRole('tab', { name: '画像历史' }).click();
  await expect(page.getByText('林致远-2026Q4 架构能力测评')).toBeVisible();
  // 跨人串用证据严禁展示
  await expect(page.getByText('他人串用证据-不应展示')).toHaveCount(0);
  // 核对档案版本差异
  await page.getByRole('button', { name: '核对版本差异' }).click();
  await expect(page.getByRole('cell', { name: '高级系统架构师', exact: true })).toBeVisible();
  await capture(page, info, 's602-profile-history');

  // 局部关系图
  await page.getByRole('tab', { name: '局部关系图' }).click();
  await expect(page.getByText('政务云高可用改造一期')).toBeVisible();
  await expect(page.getByText('AI 推断参考', { exact: true })).toBeVisible();

  // 权限收回后点击重新鉴权刷新画像历史，受限快照清空
  await page.getByRole('tab', { name: '画像历史' }).click();
  revokeHistoryAuth = true;
  await page.getByRole('button', { name: '重新鉴权刷新' }).click();
  await expect(page.getByText(/权限重验未通过 · 历史内容已隐藏/)).toBeVisible();
  await expect(page.getByText('林致远-2026Q4 架构能力测评')).toHaveCount(0);
  revokeHistoryAuth = false;

  // 关闭全景画像抽屉
  await page.keyboard.press('Escape');

  // 3. 勾选 2 人 -> 叠加雷达对比 + 逐人分数来源对齐 + 局部图切换 + 流式研判与失权清理
  await page.getByRole('checkbox', { name: '选择 林致远' }).click();
  await page.getByRole('checkbox', { name: '选择 周明轩' }).click();
  await page.getByRole('button', { name: '对比画像' }).first().click();

  await expect(page.getByText('六维能力对比')).toBeVisible();
  await expect(page.getByText('「技术能力」分数来源逐人核验')).toBeVisible();
  await expect(page.getByText('林致远-2026Q4 架构能力测评')).toBeVisible();
  await expect(page.getByText('周明轩-数据治理专项测评')).toBeVisible();
  // 跨人证据不可出现在对比依据中
  await expect(page.getByText('他人串用证据-不应展示')).toHaveCount(0);
  // 切换到未评分维度（创新能力）：周明轩显示未评分
  await page.getByRole('rowheader', { name: '创新能力' }).click();
  await expect(page.getByText('「创新能力」分数来源逐人核验')).toBeVisible();
  await expect(page.getByText('未评分', { exact: true }).first()).toBeVisible();
  await capture(page, info, 's602-radar-comparison');

  // 对比抽屉内切换局部关系图并切换候选人
  await page.getByRole('tab', { name: '局部关系图' }).click();
  await expect(page.getByText('政务云高可用改造一期')).toBeVisible();
  await page.getByRole('button', { name: '周明轩', exact: true }).click();
  await expect(page.getByText('政务数据治理一期')).toBeVisible();

  // AI 对比研判：流式成功 + 失权隐藏
  await page.getByRole('tab', { name: 'AI 对比研判' }).click();
  await page.getByRole('button', { name: '发起流式研判' }).click();
  await expect(
    page.getByText(/林致远在系统架构维度表现突出，周明轩在数据治理业务理解更优/),
  ).toBeVisible();

  revokeRagAuth = true;
  await page.getByRole('button', { name: '发起流式研判' }).click();
  await expect(page.getByText(/权限已变更 · 研判内容已隐藏/)).toBeVisible();
  await expect(
    page.getByText(/林致远在系统架构维度表现突出，周明轩在数据治理业务理解更优/),
  ).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('S6-02-03：技能熟练度与异人复核、标签图谱映射版本与只采已批及近期任务列表恢复', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const mappingHeaders = [];
  const skillReviewHeaders = [];

  const tags = [
    {
      id: 1,
      category: '专业技能',
      canonical_name: '分布式架构',
      aliases: ['微服务架构'],
      row_version: 3,
    },
  ];
  let mappings = [];
  let skills = [
    {
      id: 91,
      talent_id: 101,
      tag_id: 1,
      original_label: '核心高可用架构设计',
      proficiency: 0,
      evidence: {
        talent_id: 101,
        source_type: 'assessment',
        source_id: 801,
        source_version: 2,
        label: '林致远-架构专项测评',
        excerpt: '实测边界题得分 0 分，按实记录。',
        page: 2,
      },
      row_version: 2,
      submitted_by: 9, // 他人提交，当前 HR(id=2) 可复核
      review_status: 'pending',
      reviews: [],
    },
    {
      id: 92,
      talent_id: 101,
      tag_id: 1,
      original_label: '本人提交待审技能',
      proficiency: null,
      evidence: {
        talent_id: 101,
        source_type: 'archive',
        source_id: 101,
        source_version: 1,
        label: '林致远-个人履历',
        excerpt: '履历提及相关架构经验，尚未评分。',
        page: 1,
      },
      row_version: 1,
      submitted_by: HR_USER.id, // 本人提交，禁止自审
      review_status: 'pending',
      reviews: [],
    },
  ];
  let revokeSkillAuth = false;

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
    const method = req.method();
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's602-03', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:talents', 'nav:graph'],
        actions: [],
      });
    }
    if (path === '/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/approvals') return ok({ items: [], total: 0 });
    if (path === '/departments') return ok(DEPARTMENTS);
    if (path === '/talents/summary') {
      return ok({
        total: 3,
        in_service: 2,
        candidate_pool: 1,
        core: 3,
        core_high_potential: 2,
        departments: [{ dept_id: 1, dept_name: '数字研发中心', count: 1 }],
      });
    }
    if (path === '/talents' && method === 'GET') {
      return ok({ items: TALENT_LIST, total: 3, page: 1, page_size: 20 });
    }
    if (path === '/talents/tasks' && method === 'GET') {
      return ok({
        items: [
          {
            task_id: 'task-m6-list-09',
            total: 1,
            done: 1,
            failed: 0,
            hitl_count: 0,
            status: 'completed',
            items: [
              {
                filename: '林致远_复测补充.pdf',
                result_status: 'completed',
                talent_id: 101,
                error_msg: null,
              },
            ],
          },
        ],
      });
    }
    if (path === '/talents/tasks/task-m6-list-09' && method === 'GET') {
      return ok({
        task_id: 'task-m6-list-09',
        total: 1,
        done: 1,
        failed: 0,
        hitl_count: 0,
        status: 'completed',
        items: [
          {
            filename: '林致远_复测补充.pdf',
            result_status: 'completed',
            talent_id: 101,
            error_msg: null,
          },
        ],
      });
    }
    if (path === '/talents/tags' && method === 'GET') {
      return ok({ items: tags });
    }
    if (path === '/talents/tags/1/graph-mapping' && method === 'GET') {
      return ok({ items: mappings });
    }
    if (path === '/talents/tags/1/graph-mapping' && method === 'PUT') {
      const body = req.postDataJSON();
      mappingHeaders.push({
        method,
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      const nextVer = mappings.length + 1;
      const created = {
        id: 200 + nextVer,
        tag_id: 1,
        node_key: body.node_key,
        reason: body.reason,
        version_no: nextVer,
        row_version: nextVer === 1 ? 1 : 4,
        submitted_by: nextVer === 1 ? 9 : HR_USER.id, // v1 模拟他人提交可复核，v2 本人提交禁自审
        review_status: 'pending',
        reviewer_id: null,
        reviewed_at: null,
        review_note: null,
      };
      mappings = [created, ...mappings];
      return ok(created);
    }
    if (path === '/talents/tags/1/graph-mapping/201/review' && method === 'POST') {
      const body = req.postDataJSON();
      mappingHeaders.push({
        method: 'REVIEW',
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      mappings = mappings.map((m) =>
        m.id === 201
          ? {
              ...m,
              row_version: m.row_version + 1,
              review_status: body.status,
              reviewer_id: HR_USER.id,
              reviewed_at: '2026-12-16T11:50:00Z',
              review_note: body.note,
            }
          : m,
      );
      return ok(mappings.find((m) => m.id === 201));
    }
    if (path === '/talents/101' && method === 'GET') {
      return ok(makeDetail(TALENT_LIST[0]));
    }
    if (path === '/talents/101/skills' && method === 'GET') {
      if (revokeSkillAuth) {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '技能查看权限已收回',
            request_id: 's602-skill-403',
            data: null,
          },
        });
      }
      return ok({ items: skills });
    }
    if (path === '/talents/101/skills/91/review' && method === 'POST') {
      const body = req.postDataJSON();
      skillReviewHeaders.push({
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      skills = skills.map((s) =>
        s.id === 91
          ? {
              ...s,
              row_version: s.row_version + 1,
              review_status: body.status,
              reviews: [
                {
                  status: body.status,
                  note: body.note,
                  reviewed_at: '2026-12-16T11:52:00Z',
                },
              ],
            }
          : s,
      );
      return ok(skills.find((s) => s.id === 91));
    }
    return ok({});
  });

  await page.goto('/talents');
  await expect(page.getByText('林致远')).toBeVisible();

  // 1. 近期上传任务列表（GET /talents/tasks）恢复
  await page.getByRole('button', { name: /批量上传简历/ }).click();
  await expect(page.getByText('本人近期解析批次（1）')).toBeVisible();
  await expect(page.getByText('task-m6-list-09')).toBeVisible();
  await page.getByRole('button', { name: '查看进度' }).click();
  await expect(page.getByText('林致远_复测补充.pdf')).toBeVisible();
  await page.getByRole('button', { name: '关闭' }).click();

  // 2. 标签治理二级入口：图谱映射版本绑定 If-Match、skill: 前缀校验、异人复核与只采已批准版本
  await page.getByRole('button', { name: '标签治理' }).click();
  await page.getByRole('button', { name: '图谱映射' }).first().click();
  await expect(page.getByText('暂无已批准采用映射（待复核）')).toBeVisible();

  // 非 skill: 前缀应被前端拦截
  await page.getByLabel('图谱技能节点标识').fill('talent:101');
  await page.getByLabel('映射依据说明').fill('测试非法前缀');
  await page.getByRole('button', { name: '提交新映射版本' }).click();
  await expect(page.getByText(/必须以 skill: 开头/)).toBeVisible();

  // 首版提交应绑定 tag.row_version ("3")
  await page.getByLabel('图谱技能节点标识').fill('skill:distributed_arch');
  await page.getByLabel('映射依据说明').fill('对齐图谱标准架构节点');
  await page.getByRole('button', { name: '提交新映射版本' }).click();
  await expect(page.getByText(/已提交图谱映射新版本 v1/)).toBeVisible();
  expect(mappingHeaders[0].ifMatch).toBe('"3"');
  expect(Boolean(mappingHeaders[0].idempotencyKey)).toBe(true);

  // 批准 v1（If-Match 绑定 v1.row_version "1"）后，当前采用显示 skill:distributed_arch
  await page.getByLabel('映射 v1 复核意见').fill('核对图谱节点一致，同意采用');
  await page.getByRole('button', { name: '批准采用' }).click();
  await expect(
    page.getByText('当前采用：skill:distributed_arch（v1）'),
  ).toBeVisible();
  expect(mappingHeaders[1].ifMatch).toBe('"1"');

  // 提交二版映射：应绑定最新 mapping.row_version ("2")，且二版未批准前仍只采用 v1，并禁止自审
  await page.getByLabel('图谱技能节点标识').fill('skill:cloud_distributed');
  await page.getByLabel('映射依据说明').fill('尝试细化云架构节点');
  await page.getByRole('button', { name: '提交新映射版本' }).click();
  await expect(page.getByText(/已提交图谱映射新版本 v2/)).toBeVisible();
  expect(mappingHeaders[2].ifMatch).toBe('"2"');
  await expect(
    page.getByText('当前采用：skill:distributed_arch（v1）'),
  ).toBeVisible();
  await expect(page.getByText('禁止自审')).toBeVisible();
  await capture(page, info, 's602-tag-graph-mapping');
  await page.getByRole('button', { name: '关闭' }).click();

  // 3. 人才画像 -> 技能与审核：真实 0 分、未评分、禁止自审、异人复核与 403 失权清空
  await page.getByRole('button', { name: '全景画像' }).first().click();
  await page.getByRole('tab', { name: '技能与审核' }).click();
  await expect(page.getByText('熟练度 0 分')).toBeVisible();
  await expect(page.getByText('熟练度：未评分')).toBeVisible();
  await expect(page.getByText('禁止自审')).toBeVisible();

  await page.getByLabel('技能 核心高可用架构设计 复核原因').fill('已核对测评原件');
  await page.getByRole('button', { name: '复核批准' }).click();
  await expect(page.getByText(/已完成技能「核心高可用架构设计」复核批准/)).toBeVisible();
  expect(skillReviewHeaders[0].ifMatch).toBe('"2"');
  await capture(page, info, 's602-talent-skills-review');

  // 失权（403）重验立即清空受限技能列表
  revokeSkillAuth = true;
  await page.getByRole('button', { name: '重新鉴权刷新' }).click();
  await expect(page.getByText(/权限重验未通过 · 技能记录已隐藏/)).toBeVisible();
  await expect(page.getByText('核心高可用架构设计')).toHaveCount(0);

  expect(errors).toEqual([]);
});
