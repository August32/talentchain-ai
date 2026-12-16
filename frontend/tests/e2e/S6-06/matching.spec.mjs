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

const POSITIONS = [
  {
    id: 11,
    dept_id: 1,
    dept_name: '数字研发中心',
    job_name: '首席架构师',
    job_category: 'tech',
    target_headcount: 3,
    current_qualified_count: 1,
    min_education: '硕士',
    min_work_years: 6,
    required_skills_json: ['分布式架构', '高可用设计'],
    required_qualifications_json: ['高级系统架构设计师'],
    standard_radar_json: {
      技术能力: 88,
      业务理解: 80,
      工程落地: 85,
      项目管理: 78,
      沟通协作: 80,
      创新能力: 82,
    },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
];

const TALENTS = [
  {
    id: 101,
    user_id: null,
    person_status: 'in_service',
    full_name: '林致远',
    phone: '138****1011',
    dept_id: 1,
    dept_name: '数字研发中心',
    job_id: 11,
    job_name: '高级架构师',
    talent_level: 'L4',
    potential_grade: 'A',
    work_years: 8,
    highest_education: '硕士',
    school_name: '清江大学',
    major: '计算机科学',
    radar_scores: { 技术能力: 92, 业务理解: 84, 工程落地: 90, 项目管理: 80, 沟通协作: 86, 创新能力: 88 },
    profile_tags: { skills: ['分布式架构', '高可用设计'], domain_tags: ['政务云'], fit_positions: ['首席架构师'] },
    created_at: '2026-01-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
  {
    id: 102,
    user_id: null,
    person_status: 'in_service',
    full_name: '周明轩',
    phone: '139****2022',
    dept_id: 1,
    dept_name: '数字研发中心',
    job_id: 12,
    job_name: '架构师',
    talent_level: 'L3',
    potential_grade: 'A',
    work_years: 7,
    highest_education: '硕士',
    school_name: '海岳大学',
    major: '软件工程',
    radar_scores: { 技术能力: 85, 业务理解: 90, 工程落地: 82, 项目管理: 84, 沟通协作: 88, 创新能力: 80 },
    profile_tags: { skills: ['分布式架构'], domain_tags: ['政务云'], fit_positions: ['首席架构师'] },
    created_at: '2026-02-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
];

const OFFICIAL_WEIGHTS = {
  skill_fit: 0.35,
  experience_fit: 0.25,
  assessment_fit: 0.25,
  vector_score: 0.15,
};

function makeMatchResults() {
  return {
    scope_note: '当前授权可见范围：全单位在职与外部储备',
    items: [
      {
        job_id: 11,
        job_name: '首席架构师',
        job_version: 3,
        weights: OFFICIAL_WEIGHTS,
        candidate: {
          talent_id: 101,
          talent_name: '林致远',
          talent_version: 4,
          person_status: 'in_service',
          hard_filter_status: 'passed',
          hard_conditions: [
            { field: 'min_education', required: '硕士', actual: '硕士', status: 'passed', evidence: [] },
            { field: 'min_work_years', required: 6, actual: 8, status: 'passed', evidence: [] },
            { field: 'required_qualifications', required: ['高级系统架构设计师'], actual: ['高级系统架构设计师'], status: 'passed', evidence: [] },
          ],
          factors: [
            {
              key: 'skill_fit',
              score: 92,
              explanation: '命中核心分布式架构与高可用设计标签。',
              evidence: [{ source_type: 'archive', source_id: 101, source_version: 4, talent_id: 101, field: '技能标签', quote: '分布式架构、高可用设计' }],
            },
            {
              key: 'experience_fit',
              score: 0,
              explanation: '专项履历边界实测为 0 分。',
              evidence: [{ source_type: 'archive', source_id: 101, source_version: 4, talent_id: 101, field: '专项履历', quote: '专项分项实测 0 分' }],
            },
            {
              key: 'assessment_fit',
              score: null,
              explanation: '尚未完成本周期专项测评。',
              evidence: [],
            },
            {
              key: 'vector_score',
              score: 86,
              explanation: '语义经历与岗位高度相关。',
              evidence: [],
            },
          ],
          official_score: 88,
          official_rank: 1,
          advantages: ['核心架构技能全命中'],
          shortcomings: [],
          uncertainty: [],
        },
      },
      {
        job_id: 11,
        job_name: '首席架构师',
        job_version: 3,
        weights: OFFICIAL_WEIGHTS,
        candidate: {
          talent_id: 102,
          talent_name: '周明轩',
          talent_version: 2,
          person_status: 'in_service',
          hard_filter_status: 'passed',
          hard_conditions: [
            { field: 'min_education', required: '硕士', actual: '硕士', status: 'passed', evidence: [] },
            { field: 'min_work_years', required: 6, actual: 7, status: 'passed', evidence: [] },
          ],
          factors: [
            { key: 'skill_fit', score: 80, explanation: '具备分布式架构能力。', evidence: [] },
            { key: 'experience_fit', score: 94, explanation: '大型政务项目履历丰富。', evidence: [] },
            { key: 'assessment_fit', score: 86, explanation: '测评达标。', evidence: [] },
            { key: 'vector_score', score: 84, explanation: '经历语义匹配良好。', evidence: [] },
          ],
          official_score: 84,
          official_rank: 2,
          advantages: ['项目履历丰富'],
          shortcomings: [],
          uncertainty: [],
        },
      },
      {
        job_id: 11,
        job_name: '首席架构师',
        job_version: 3,
        weights: OFFICIAL_WEIGHTS,
        candidate: {
          talent_id: 103,
          talent_name: '许嘉禾',
          talent_version: 1,
          person_status: 'candidate_pool',
          hard_filter_status: 'pending_verification',
          hard_conditions: [
            { field: 'required_qualifications', required: ['高级系统架构设计师'], actual: null, status: 'pending_verification', evidence: [] },
          ],
          factors: [],
          official_score: null,
          official_rank: null,
          advantages: [],
          shortcomings: [],
          uncertainty: ['尚未提供资质证明原件，待核实'],
        },
      },
      {
        job_id: 11,
        job_name: '首席架构师',
        job_version: 3,
        weights: OFFICIAL_WEIGHTS,
        candidate: {
          talent_id: 104,
          talent_name: '陈刚',
          talent_version: 1,
          person_status: 'candidate_pool',
          hard_filter_status: 'failed',
          hard_conditions: [
            { field: 'min_education', required: '硕士', actual: '大专', status: 'failed', evidence: [] },
          ],
          factors: [],
          official_score: null,
          official_rank: null,
          advantages: [],
          shortcomings: ['不满足最低硕士学历硬门槛'],
          uncertainty: [],
        },
      },
    ],
  };
}

test('S6-06-01：旧圆环排名保留、待核实/硬条件排除、两版权重试算对照、继任周期依据与培养草稿409/403恢复', async ({
  page,
  baseURL,
}, info) => {
  const errors = [];
  const draftHeaders = [];
  let draftConflictOnce = true;
  let revokeAuth = false;
  let jobVersion = 3;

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
        json: { code: 0, message: 'ok', request_id: 's606-01', data },
      });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['access:v1', 'nav:dashboard', 'nav:matching', 'nav:graph'],
        actions: [],
      });
    }
    if (path === '/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/approvals') return ok({ items: [], total: 0 });
    if (path === '/departments') {
      return ok([{ id: 1, dept_name: '数字研发中心', parent_id: null, headcount: 20 }]);
    }
    if (path === '/positions') return ok(POSITIONS);
    if (path === '/positions/shortage-alerts') return ok([]);
    if (path === '/talents') return ok({ items: TALENTS, total: 2, page: 1, page_size: 100 });
    if (path === '/matching/m6/job-to-talents' && method === 'POST') {
      if (revokeAuth) {
        return route.fulfill({
          status: 403,
          json: { code: 40301, message: '匹配权限已收回', request_id: 's606-403', data: null },
        });
      }
      return ok(makeMatchResults());
    }
    if (path === '/positions/11/weight-suggestions' && method === 'POST') {
      return ok({
        job_id: 11,
        job_version: jobVersion,
        weights: { skill_fit: 0.2, experience_fit: 0.5, assessment_fit: 0.2, vector_score: 0.1 },
        reason: '结合关键架构岗位交付履历权重，建议提高履历年限匹配占比以观察排序变化。',
        evidence: [{ source_type: 'position', source_id: 11, field: '岗位说明书', quote: '强调大型政务系统落地经验' }],
        draft_only: true,
      });
    }
    if (path === '/matching/weight-simulations' && method === 'POST') {
      const body = req.postDataJSON();
      return ok({
        job_id: 11,
        job_version: jobVersion,
        snapshot_hash: 'snap-hash-20261216-abcdef',
        official_weights: OFFICIAL_WEIGHTS,
        simulated_weights: body.weights,
        scope_note: '试算范围：全单位授权可见人才',
        simulated: true,
        candidates: [
          {
            ...makeMatchResults().items[1].candidate,
            official_score: 84,
            official_rank: 2,
            simulated_score: 90,
            simulated_rank: 1,
          },
          {
            ...makeMatchResults().items[0].candidate,
            official_score: 88,
            official_rank: 1,
            simulated_score: 86,
            simulated_rank: 2,
          },
          {
            ...makeMatchResults().items[3].candidate,
            official_score: null,
            official_rank: null,
            simulated_score: null,
            simulated_rank: null,
          },
        ],
      });
    }
    if (path === '/positions/11/succession' && method === 'POST') {
      return ok({
        job_id: 11,
        job_version: jobVersion,
        snapshot_hash: `succ-hash-v${jobVersion}`,
        target: 3,
        in_service: 2,
        candidate_pool: 4,
        vacant: 1,
        overstaffed: 0,
        qualified_count: 1,
        qualification_pending_count: 1,
        scope_note: '继任范围：全单位授权可见人才',
        draft_only: true,
        candidates: [
          {
            candidate: makeMatchResults().items[0].candidate,
            tier: 'developing',
            expected_months: 6,
            preparation_basis: '需补齐专项测评并完成跨委办容灾演练，预计准备周期 6 个月。',
            gaps: ['缺少本周期专项测评记录'],
            evidence: [{ source_type: 'archive', source_id: 101, source_version: 4, talent_id: 101, field: '履历证据', quote: '已主导核心集群改造' }],
            uncertainty: [],
          },
          {
            candidate: makeMatchResults().items[2].candidate,
            tier: 'pending_verification',
            expected_months: null,
            preparation_basis: '资质证明尚未核实，暂不估算准备月数。',
            gaps: ['待补充高级系统架构设计师资质证明'],
            evidence: [],
            uncertainty: ['资质核验未完成'],
          },
        ],
      });
    }
    if (path === '/positions/11/succession-drafts' && method === 'POST') {
      draftHeaders.push({
        ifMatch: req.headers()['if-match'],
        idempotencyKey: req.headers()['idempotency-key'],
      });
      if (draftConflictOnce) {
        draftConflictOnce = false;
        jobVersion = 4;
        return route.fulfill({
          status: 409,
          json: { code: 40901, message: '岗位版本冲突', request_id: 's606-409', data: null },
        });
      }
      const body = req.postDataJSON();
      return ok({
        id: 801,
        job_id: 11,
        talent_id: body.talent_id,
        job_version: jobVersion,
        candidate: {
          candidate: makeMatchResults().items[0].candidate,
          tier: 'developing',
          expected_months: 6,
          preparation_basis: '需补齐专项测评并完成跨委办容灾演练，预计准备周期 6 个月。',
          gaps: ['缺少本周期专项测评记录'],
          evidence: [],
          uncertainty: [],
        },
        reason: body.reason,
        created_at: '2026-12-16T14:30:00Z',
        status: 'draft',
        dispatched: false,
      });
    }
    if (path === '/positions/11/succession-drafts/801' && method === 'GET') {
      return ok({
        id: 801,
        job_id: 11,
        talent_id: 101,
        job_version: jobVersion,
        candidate: {
          candidate: makeMatchResults().items[0].candidate,
          tier: 'developing',
          expected_months: 6,
          preparation_basis: '需补齐专项测评并完成跨委办容灾演练，预计准备周期 6 个月。',
          gaps: ['缺少本周期专项测评记录'],
          evidence: [],
          uncertainty: [],
        },
        reason: '安排跨委办容灾轮岗培养',
        created_at: '2026-12-16T14:30:00Z',
        status: 'draft',
        dispatched: false,
      });
    }
    if (path === '/graph/paths' && method === 'POST') {
      return ok({
        status: 'verified',
        nodes: [
          { key: 'talent:101', kind: 'talent', label: '林致远' },
          { key: 'skill:401', kind: 'skill', label: '分布式架构' },
        ],
        edges: [
          {
            key: 'rel:talent:101:has_skill:skill:401',
            relation_version: 1,
            start: 'talent:101',
            end: 'skill:401',
            kind: 'has_skill',
            layer: 'fact',
            confidence: null,
            source_type: 'talent_archive',
            source_id: 101,
            source_version: 4,
            evidence: [
              {
                evidence_id: 'ev-101-sk',
                source_type: 'talent_archive',
                source_id: 101,
                source_version: 4,
                label: '林致远-技能记录',
                locator: { section: '专业技能' },
                snippet: '具备分布式架构设计与落地经验。',
              },
            ],
          },
        ],
        paths: [['talent:101', 'skill:401']],
        limitation: null,
      });
    }
    return ok({});
  });

  await page.goto('/matching');
  // 1. 保留旧圆环排名（林致远 88 分、周明轩 84 分），待核实与硬条件排除单列不画 0 分圆环
  await expect(page.getByRole('button', { name: /林致远，综合匹配分 88/ })).toBeVisible();
  await expect(page.getByText('待核实（共 1 项 · 不计入正式名次）')).toBeVisible();
  await expect(page.getByText('硬性门槛未通过 · 已排除（共 1 项）')).toBeVisible();
  await capture(page, info, 's606-ranking-and-filters');

  // 点击林致远核验四项分项（含真实 0 分与 null 暂无依据）及局部图
  await page.getByRole('button', { name: /林致远，综合匹配分 88/ }).click();
  await expect(page.getByText('0 分', { exact: true })).toBeVisible();
  await expect(page.getByText('暂无依据', { exact: true })).toBeVisible();
  await expect(page.getByText('局部关系图谱', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // 2. 权重试算对照：AI 建议显式采纳为草稿 + 两版权重名次对照 + 硬条件失败仍不排名
  await page.getByRole('tab', { name: '权重试算对照' }).click();
  await page.getByRole('button', { name: '获取 AI 权重建议' }).click();
  await expect(page.getByText('AI 权重建议草稿（岗位版本 v3）')).toBeVisible();
  await page.getByRole('button', { name: '采纳为试算草稿' }).click();
  await expect(page.getByText(/尚未保存为正式权重/)).toBeVisible();

  await page.getByRole('button', { name: '开始权重试算' }).click();
  await expect(page.getByText(/冻结证据快照 snap-hash-20/)).toBeVisible();
  await expect(page.getByText('上升 1 名')).toBeVisible();
  await expect(page.getByText('仍不排名')).toBeVisible();
  await capture(page, info, 's606-weight-simulation');

  // 3. 继任梯队与培养草稿：编制独立、null 周期待核实、409保留草稿刷新后重提成功、status=draft/未派发
  await page.getByRole('tab', { name: '继任梯队与培养草稿' }).click();
  await expect(page.getByText('达标合格数')).toBeVisible();
  await expect(page.getByText('准备周期：6 个月')).toBeVisible();
  await expect(page.getByText('准备周期：待核实')).toBeVisible();
  await capture(page, info, 's606-succession-plan');

  await page.getByRole('button', { name: '起草培养草稿' }).first().click();
  await page.getByLabel('培养草稿说明').fill('安排跨委办容灾轮岗培养');
  await page.getByRole('button', { name: '保存培养草稿' }).click();
  // 首轮 409 冲突：保留草稿说明，提示刷新继任证据
  await expect(page.getByText(/已保留您的培养草稿说明/)).toBeVisible();
  await expect(page.getByLabel('培养草稿说明')).toHaveValue('安排跨委办容灾轮岗培养');
  await page.getByRole('button', { name: '刷新继任证据并重新确认' }).click();
  await page.getByRole('button', { name: '保存培养草稿' }).click();

  await expect(page.getByText('培养草稿已保存（草稿编号 #801）')).toBeVisible();
  await expect(page.getByText('状态：草稿')).toBeVisible();
  await expect(page.getByText('未派发', { exact: true })).toBeVisible();
  expect(draftHeaders[0].ifMatch).toBe('"3"');
  expect(draftHeaders[1].ifMatch).toBe('"4"');
  expect(Boolean(draftHeaders[0].idempotencyKey)).toBe(true);
  await page.getByRole('button', { name: '重新鉴权回读草稿' }).click();
  await expect(page.getByText('培养草稿已保存（草稿编号 #801）')).toBeVisible();
  await page.keyboard.press('Escape');

  // 4. 切回排名并触发 403 失权，受限结果清空
  await page.getByRole('tab', { name: '综合匹配排名' }).click();
  revokeAuth = true;
  await page.getByRole('button', { name: '重新匹配' }).click();
  await expect(page.getByText(/权限重验未通过 · 匹配结果已隐藏/)).toBeVisible();
  await expect(page.getByRole('button', { name: /林致远，综合匹配分 88/ })).toHaveCount(0);

  expect(errors).toEqual([]);
});
