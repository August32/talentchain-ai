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

const EXEC_USER = {
  id: 3,
  username: 'exec_demo',
  display_name: '陈总',
  role_code: 'executive',
  data_scope: 'department',
  unread_notification_count: 0,
};

function makeSession(user) {
  return { token: `synthetic-${user.username}`, user };
}

// 注意：当前实时部门已改名为「数字研发新中心」，用于验证历史周期快照绝不被当前改名污染
const LIVE_DEPARTMENTS = [
  { id: 1, dept_name: '数字研发新中心', parent_id: null, headcount: 10 },
];

const TALENT_LIST = [
  {
    id: 101,
    user_id: null,
    person_status: 'in_service',
    full_name: '林致远',
    phone: '138****1011',
    dept_id: 1,
    dept_name: '数字研发新中心',
    job_id: 11,
    job_name: '高级架构师',
    talent_level: 'L4',
    potential_grade: 'A',
    work_years: 8,
    highest_education: '硕士',
    school_name: '清江大学',
    major: '计算机科学',
    radar_scores: { 技术能力: 92, 业务理解: 84, 工程落地: 90, 项目管理: 80, 沟通协作: 86, 创新能力: 88 },
    profile_tags: { skills: ['分布式架构'], domain_tags: ['政务云'], fit_positions: ['首席架构师'] },
    created_at: '2026-01-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
];

function makeInitialCycles() {
  return {
    cycles: [
      {
        id: 202,
        period: '2026-Q4',
        version_no: 1,
        created_at: '2026-12-01T09:00:00Z',
        created_by: 2,
        reason: '四季度初版盘点',
      },
      {
        id: 201,
        period: '2026-Q3',
        version_no: 1,
        created_at: '2026-09-30T09:00:00Z',
        created_by: 2,
        reason: '三季度归档快照',
      },
    ],
    details: {
      202: {
        id: 202,
        period: '2026-Q4',
        version_no: 1,
        created_at: '2026-12-01T09:00:00Z',
        created_by: 2,
        reason: '四季度初版盘点',
        unassigned_in_service: 2,
        scope_note: '当前账号授权可见口径：全单位 2 个可见部门（未授权部门已隐藏）',
        low_threshold: 40,
        high_threshold: 70,
        departments: [
          {
            dept_id: 1,
            dept_name: '数智研究院（Q4历史快照名）',
            parent_id: null,
            positions: [
              {
                job_id: 11,
                job_name: '高级架构师',
                dept_id: 1,
                dept_name: '数智研究院（Q4历史快照名）',
                target: 4,
                in_service: 3,
                candidate_pool: 5,
                vacant: 1,
                overstaffed: 0,
              },
            ],
          },
          {
            dept_id: 2,
            dept_name: '核心平台子组',
            parent_id: 1,
            positions: [
              {
                job_id: 12,
                job_name: '平台工程师',
                dept_id: 2,
                dept_name: '核心平台子组',
                target: 2,
                in_service: 3,
                candidate_pool: 1,
                vacant: 0,
                overstaffed: 1,
              },
            ],
          },
        ],
        talents: [
          {
            talent_id: 101,
            full_name: '林致远',
            dept_id: 1,
            dept_name: '数智研究院（Q4历史快照名）',
            job_id: 11,
            job_name: '高级架构师',
            performance: 65,
            potential: 78,
            position: 8,
            status: 'scored',
            source_version: 2,
            evidence: {
              source_type: 'performance', source_id: 901, source_version: 2, talent_id: 101,
              performance_source: '2026Q4 绩效考评 v2',
              potential_source: '2026Q4 综合测评 v2',
            },
            calibration_version: 1,
            calibrations: [],
          },
          {
            talent_id: 102,
            full_name: '周明轩',
            dept_id: 2,
            dept_name: '核心平台子组',
            job_id: 12,
            job_name: '平台工程师',
            performance: null,
            potential: null,
            position: null,
            status: 'missing_evidence',
            source_version: null,
            evidence: {},
            calibration_version: 1,
            calibrations: [],
          },
        ],
      },
      201: {
        id: 201,
        period: '2026-Q3',
        version_no: 1,
        created_at: '2026-09-30T09:00:00Z',
        created_by: 2,
        reason: '三季度归档快照',
        unassigned_in_service: 1,
        scope_note: '当前账号授权可见口径：2026-Q3 归档范围',
        low_threshold: 40,
        high_threshold: 70,
        departments: [
          {
            dept_id: 1,
            dept_name: '原信息工程部（Q3历史名）',
            parent_id: null,
            positions: [
              {
                job_id: 11,
                job_name: '系统架构师',
                dept_id: 1,
                dept_name: '原信息工程部（Q3历史名）',
                target: 3,
                in_service: 3,
                candidate_pool: 2,
                vacant: 0,
                overstaffed: 0,
              },
            ],
          },
        ],
        talents: [],
      },
    },
  };
}

test('S6-04-01：HR 组织树与历史快照不随改名变化、编制下钻、九宫格缺依据、409保留草稿校准与失权清理', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const state = makeInitialCycles();
  const writeHeaders = [];
  let conflictOnce = true;
  let revokeAuth = false;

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
        json: { code: 0, message: 'ok', request_id: 's604-01', data },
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
    if (path === '/departments') return ok(LIVE_DEPARTMENTS);
    if (path === '/talents/summary') {
      return ok({
        total: 1,
        in_service: 1,
        candidate_pool: 0,
        core: 1,
        core_high_potential: 1,
        departments: [{ dept_id: 1, dept_name: '数字研发新中心', count: 1 }],
      });
    }
    if (path === '/talents') {
      return ok({ items: TALENT_LIST, total: 1, page: 1, page_size: 20 });
    }
    if (path === '/reviews/cycles' && method === 'GET') {
      if (revokeAuth) {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '盘点访问权限已收回',
            request_id: 's604-403',
            data: null,
          },
        });
      }
      return ok({ items: state.cycles });
    }
    if (path === '/reviews/cycles' && method === 'POST') {
      const body = req.postDataJSON();
      writeHeaders.push({
        type: 'create_cycle',
        idempotencyKey: req.headers()['idempotency-key'],
      });
      const created = {
        ...state.details[202],
        id: 203,
        period: body.period,
        version_no: 2,
        reason: body.reason,
        low_threshold: body.low_threshold ?? 40,
        high_threshold: body.high_threshold ?? 70,
      };
      state.details[203] = created;
      state.cycles = [
        {
          id: 203,
          period: created.period,
          version_no: 2,
          created_at: created.created_at,
          created_by: HR_USER.id,
          reason: created.reason,
        },
        ...state.cycles,
      ];
      return ok(created);
    }
    if (/^\/reviews\/cycles\/(\d+)$/.test(path) && method === 'GET') {
      const id = Number(path.split('/').pop());
      return ok(state.details[id]);
    }
    if (path === '/reviews/cycles/202/talents/101/calibrations' && method === 'POST') {
      const proof = req.postDataJSON().evidence;
      expect(proof.source_type).toBe('performance');
      expect(proof.source_id).toBe(901);
      expect(proof.talent_id).toBe(101);
      writeHeaders.push({
        type: 'calibrate',
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      if (conflictOnce) {
        conflictOnce = false;
        // 模拟他人抢先推进了 calibration_version 到 2
        state.details[202] = {
          ...state.details[202],
          talents: state.details[202].talents.map((t) =>
            t.talent_id === 101 ? { ...t, calibration_version: 2 } : t,
          ),
        };
        return route.fulfill({
          status: 409,
          json: {
            code: 40901,
            message: '校准版本冲突',
            request_id: 's604-409',
            data: null,
          },
        });
      }
      const body = req.postDataJSON();
      state.details[202] = {
        ...state.details[202],
        talents: state.details[202].talents.map((t) =>
          t.talent_id === 101
            ? {
                ...t,
                performance: body.performance,
                potential: body.potential,
                position: 9,
                status: 'calibrated',
                calibration_version: 3,
                calibrations: [
                  {
                    id: 701,
                    actor_id: HR_USER.id,
                    reason: body.reason,
                    created_at: '2026-12-16T12:15:00Z',
                    before: { performance: 65, potential: 78, position: 8 },
                    after: {
                      performance: body.performance,
                      potential: body.potential,
                      position: 9,
                    },
                  },
                ],
              }
            : t,
        ),
      };
      return ok(state.details[202]);
    }
    return ok({});
  });

  await page.goto('/talents');
  await page.getByRole('button', { name: '组织编制与盘点' }).click();

  // 1. 核验授权口径、历史组织名（不被实时「数字研发新中心」覆盖）、独立储备与无岗位在职
  await expect(page.getByText(/全单位 2 个可见部门/)).toBeVisible();
  await expect(page.getByText('数智研究院（Q4历史快照名）').first()).toBeVisible();
  await expect(page.getByText('核心平台子组').first()).toBeVisible();
  await expect(page.getByText('不计入在职')).toBeVisible();
  await expect(page.getByText('无岗位在职')).toBeVisible();
  await capture(page, info, 's604-org-headcount');

  // 切换到 2026-Q3 历史快照，验证历史组织名独立固化
  await page.getByLabel('选择盘点周期版本').selectOption('201');
  await expect(page.getByText('原信息工程部（Q3历史名）').first()).toBeVisible();

  // 切回 2026-Q4 并切换九宫格
  await page.getByLabel('选择盘点周期版本').selectOption('202');
  await page.getByRole('tab', { name: '周期盘点九宫格与校准' }).click();
  await expect(page.getByText('正式职级不随盘点与校准自动改变')).toBeVisible();
  await expect(page.getByText('待补充依据区（共 1 人）')).toBeVisible();
  await expect(page.getByText('周明轩')).toBeVisible();
  await capture(page, info, 's604-nine-box');

  // 2. 下钻林致远 -> 差异预览 -> 409 冲突刷新保留草稿 -> 再次提交成功
  await page.getByRole('button', { name: /林致远/ }).click();
  await expect(page.getByText('2026Q4 绩效考评 v2')).toBeVisible();
  await page.getByLabel('校准绩效分').fill('82');
  await page.getByLabel('校准潜力分').fill('85');
  await page.getByLabel('校准原因说明').fill('四季度架构交付优异');
  await page.getByLabel('校准依据说明').fill('2026Q4 项目验收纪要');
  await expect(page.getByText('校准前差异预览')).toBeVisible();
  await expect(page.getByText(/对应第 9 格（高潜 · 高绩）/)).toBeVisible();

  // 首次提交触发 409：刷新版本为 v2，且保留草稿内容不丢失
  await page.getByRole('button', { name: '提交人工校准' }).click();
  await expect(page.getByText(/保留您的待提交草稿/)).toBeVisible();
  await expect(page.getByLabel('校准原因说明')).toHaveValue('四季度架构交付优异');
  await expect(page.getByText('校准版本 v2')).toBeVisible();

  // 再次提交使用最新 If-Match ("2") 成功并追加校准历史
  await page.getByRole('button', { name: '提交人工校准' }).click();
  await expect(page.getByText(/已完成「林致远」本周期盘点校准/)).toBeVisible();
  await expect(page.getByText('校准历史留痕（只追加 · 共 1 条）')).toBeVisible();
  expect(writeHeaders[0].ifMatch).toBe('"1"');
  expect(writeHeaders[1].ifMatch).toBe('"2"');
  await capture(page, info, 's604-calibration-detail');

  // 关闭人员校准抽屉并触发 403 失权刷新，受限数据清空
  await page.keyboard.press('Escape');
  revokeAuth = true;
  await page.getByRole('button', { name: '刷新快照' }).click();
  await expect(page.getByText(/权限重验未通过 · 盘点内容已隐藏/)).toBeVisible();
  await expect(page.getByText('数智研究院（Q4历史快照名）')).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('S6-04-02：管理层（executive）只读查看组织编制与九宫格，禁止创建周期与校准写入', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const state = makeInitialCycles();

  page.on('pageerror', (e) => errors.push(e.message));

  await page.addInitScript((sess) => {
    localStorage.setItem('tc_auth_session_v1', JSON.stringify(sess));
  }, makeSession(EXEC_USER));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({
        status: 200,
        json: { code: 0, message: 'ok', request_id: 's604-02', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:talents'],
        actions: [],
      });
    }
    if (path === '/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/approvals') return ok({ items: [], total: 0 });
    if (path === '/departments') return ok(LIVE_DEPARTMENTS);
    if (path === '/talents/summary') {
      return ok({
        total: 1,
        in_service: 1,
        candidate_pool: 0,
        core: 1,
        core_high_potential: 1,
        departments: [],
      });
    }
    if (path === '/talents') {
      return ok({ items: TALENT_LIST, total: 1, page: 1, page_size: 20 });
    }
    if (path === '/reviews/cycles') return ok({ items: state.cycles });
    if (path === '/reviews/cycles/202') return ok(state.details[202]);
    return ok({});
  });

  await page.goto('/talents');
  await page.getByRole('button', { name: '组织编制与盘点' }).click();
  await expect(page.getByText('只读查看模式')).toBeVisible();
  await expect(page.getByRole('button', { name: '新建周期盘点' })).toHaveCount(0);

  await page.getByRole('tab', { name: '周期盘点九宫格与校准' }).click();
  await page.getByRole('button', { name: /林致远/ }).click();
  await expect(page.getByText('只读权限')).toBeVisible();
  await expect(page.getByRole('button', { name: '提交人工校准' })).toHaveCount(0);
  await capture(page, info, 's604-executive-readonly');

  expect(errors).toEqual([]);
});
