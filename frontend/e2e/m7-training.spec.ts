import { expect, test, type Page, type TestInfo } from '@playwright/test';

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const bounds = await page.evaluate(() => [
    screen.width,
    screen.height,
    innerWidth,
    innerHeight,
    devicePixelRatio,
    visualViewport?.scale ?? 1,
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

const EMP_USER = {
  id: 4,
  username: 'emp_demo',
  display_name: '张辰',
  role_code: 'employee',
  data_scope: 'self',
  bound_talent_id: 101,
  unread_notification_count: 0,
};

const TALENTS = [
  {
    id: 101,
    user_id: 4,
    person_status: 'in_service',
    full_name: '张辰',
    phone: '138****1011',
    dept_id: 1,
    dept_name: '数字研发中心',
    job_id: 11,
    job_name: '高级后端工程师',
    talent_level: 'L3',
    potential_grade: 'A',
    work_years: 6,
    highest_education: '硕士',
    school_name: '清江大学',
    major: '计算机科学',
    radar_scores: {
      技术能力: 76,
      工程落地: 74,
      业务理解: 80,
      项目管理: 78,
      沟通协作: 82,
      创新能力: 79,
    },
    profile_tags: { skills: ['分布式架构'], domain_tags: ['政务云'], fit_positions: ['首席架构师'] },
    created_at: '2026-01-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
];

const DIAGNOSIS = {
  talent_id: 101,
  full_name: '张辰',
  job_name: '首席架构师',
  weaknesses: [
    { dimension: '技术能力', standard_score: 88, actual_score: 72, gap: 16 },
    { dimension: '工程落地', standard_score: 85, actual_score: 74, gap: 11 },
  ],
};

const COURSES = [
  {
    id: 41,
    course_title: '高可用分布式架构演进实务',
    target_dimension: '技术能力',
    target_level: 'L4',
    content_type: 'doc',
    resource_url: '',
    duration_hours: 4,
    course_summary: '涵盖多活容灾、分布式事务与幂等保障实战要点。',
    created_at: '2026-11-01T00:00:00Z',
  },
];

const ACTIVE_PLAN = {
  id: 601,
  talent_id: 101,
  talent_name: '张辰',
  source_assessment_id: 301,
  plan_title: '张辰 · 首席架构师关键短板培养计划',
  weakness_diagnosis: DIAGNOSIS.weaknesses,
  course_items_json: [
    {
      course_id: 41,
      course_title: '高可用分布式架构演进实务',
      checked_in: true,
      checked_in_at: '2026-12-15T10:00:00Z',
    },
  ],
  progress_pct: 100,
  quiz_questions_json: null,
  quiz_score: 85,
  quiz_passed: true,
  due_date: '2026-12-30T00:00:00Z',
  status: 'active',
  created_at: '2026-12-10T00:00:00Z',
};

const TIMELINE = {
  talent_id: 101,
  full_name: '张辰',
  current_level: 'L3',
  events: [
    {
      id: 1,
      talent_id: 101,
      event_type: 'assessment',
      event_title: '基线能力测评完成',
      summary: '技术能力 72 分，工程落地 74 分。',
      snapshot_json: {
        score: 74,
        radar_scores: { 技术能力: 72, 工程落地: 74, 业务理解: 80, 项目管理: 78, 沟通协作: 82, 创新能力: 79 },
      },
      occurred_at: '2026-12-01T08:00:00Z',
    },
    {
      id: 2,
      talent_id: 101,
      event_type: 'training',
      event_title: '复测与培养对照更新',
      summary: '技术能力同卷复测提升至 86 分，正式职级保持 L3 待审批。',
      snapshot_json: {
        score: 84,
        radar_scores: { 技术能力: 86, 工程落地: 78, 业务理解: 80, 项目管理: 78, 沟通协作: 82, 创新能力: 79 },
      },
      occurred_at: '2026-12-16T08:00:00Z',
    },
  ],
};

const EFFECTS = {
  plan_id: 601,
  talent_id: 101,
  formal_level_changed: false,
  items: [
    {
      dimension: '技术能力',
      comparable: true,
      reason: '同卷同量规前后测可比',
      baseline_assessment_id: 301,
      baseline_report_version: 2,
      retest_assessment_id: 401,
      retest_report_version: 1,
      baseline_paper_version_id: 501,
      retest_paper_version_id: 501,
      baseline_score: 72,
      retest_score: 86,
      delta: 14,
    },
    {
      dimension: '工程落地',
      comparable: false,
      reason: '复测试卷版本与基线不一致，不计算提升差值',
      baseline_assessment_id: 301,
      baseline_report_version: 2,
      retest_assessment_id: 402,
      retest_report_version: 1,
      baseline_paper_version_id: 501,
      retest_paper_version_id: 502,
      baseline_score: 74,
      retest_score: 82,
      delta: null,
    },
  ],
};

async function seedAuth(page: Page, user: typeof HR_USER | typeof EMP_USER) {
  await page.addInitScript(
    (payload) => {
      window.localStorage.setItem(
        'tc_auth_session_v1',
        JSON.stringify({
          token: `synthetic-${payload.username}`,
          user: payload,
        }),
      );
    },
    user,
  );
}

test('S7-04 HR 端：继任桥接重验、有来源草稿审批、复测发起与可比/不可比效果对照', async ({ page }, info) => {
  await seedAuth(page, HR_USER);

  let generatePayload: Record<string, unknown> | null = null;
  let retestPayload: Record<string, unknown> | null = null;
  let generateIdemKey: string | null = null;
  let retestIdemKey: string | null = null;

  const steps = [
    {
      id: 701,
      row_version: 2,
      step_no: 1,
      course_id: 41,
      course_version_id: 141,
      course_title: '高可用分布式架构演进实务',
      status: 'completed',
      baseline_id: 301,
      retest_id: null as number | null,
      learning_record_ids: [8801],
      due_at: '2026-12-25T00:00:00Z',
      reminder: '已完成必修课件，请发起同卷复测审批',
    },
  ];

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    const ok = (data: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 0, message: 'ok', data }),
      });

    if (path === '/api/v1/health') return ok({ status: 'ok' });
    if (path === '/api/v1/auth/me') return ok(HR_USER);
    if (path === '/api/v1/capabilities') return ok({ features: [], actions: [] });
    if (path === '/api/v1/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/api/v1/approvals') return ok({ items: [], total: 1 });
    if (path === '/api/v1/talents') return ok({ items: TALENTS, total: 1, page: 1, page_size: 50 });
    if (path === '/api/v1/talents/101/growth-timeline') return ok(TIMELINE);
    if (path === '/api/v1/training/courses') return ok({ items: COURSES });
    if (path === '/api/v1/training/diagnosis/101') return ok(DIAGNOSIS);
    if (path === '/api/v1/training/plans') return ok({ items: [ACTIVE_PLAN] });

    if (path === '/api/v1/positions/11/succession-drafts/901' && method === 'GET') {
      return ok({
        id: 901,
        job_id: 11,
        talent_id: 101,
        job_version: 3,
        candidate: {
          candidate: {
            talent_id: 101,
            talent_name: '张辰',
            talent_version: 4,
            person_status: 'in_service',
            hard_filter_status: 'passed',
            hard_conditions: [],
            factors: [],
            total_score: 82,
            rank: 1,
            evidence_only_summary: '高潜力骨干',
          },
          tier: 'developing',
          expected_months: 6,
          preparation_basis: '按当前培养周期估算 6 个月',
          gaps: ['技术能力', '工程落地'],
          evidence: [],
          uncertainty: [],
        },
        reason: '高潜力骨干，补齐分布式高可用短板后可纳入首席架构师梯队',
        created_at: '2026-12-16T06:00:00Z',
        status: 'draft',
        dispatched: false,
      });
    }

    if (path === '/api/v1/training/plans/generate' && method === 'POST') {
      generatePayload = req.postDataJSON() as Record<string, unknown>;
      generateIdemKey = req.headers()['idempotency-key'] ?? null;
      return ok({
        approval_id: 7701,
        plan: { ...ACTIVE_PLAN, id: 602, status: 'draft' },
      });
    }

    if (path === '/api/v1/training/plans/601/steps' && method === 'GET') {
      return ok({ items: steps });
    }

    if (path === '/api/v1/training/plans/601/retests' && method === 'POST') {
      retestPayload = req.postDataJSON() as Record<string, unknown>;
      retestIdemKey = req.headers()['idempotency-key'] ?? null;
      steps[0].retest_id = 409;
      return ok({
        plan_id: 601,
        step_id: 701,
        assessment_id: 409,
        approval_id: 7702,
        status: 'draft',
      });
    }

    if (path === '/api/v1/training/plans/601/effects' && method === 'GET') {
      return ok(EFFECTS);
    }

    return ok({});
  });

  await page.goto('/training?succession_candidate_id=901&talent_id=101&job_id=11');
  await expect(page.getByText('继任建议来源已核验')).toBeVisible({ timeout: 15000 });
  await expect(page.getByText('候选人：张辰（草稿单 901）')).toBeVisible();

  // 1. 基于继任草稿生成带来源培养草稿
  await page.getByRole('button', { name: '基于继任草稿生成培养方案' }).click();
  await page.getByPlaceholder('输入正整数基线测评编号').fill('301');
  await page.getByRole('button', { name: '确认生成并推送审批' }).click();
  await expect(page.getByText('草稿已入审批队列')).toBeVisible();
  expect(generatePayload).toEqual({
    talent_id: 101,
    succession_candidate_id: 901,
    baseline_assessment_id: 301,
  });
  expect(generateIdemKey).toBeTruthy();
  await page.getByRole('button', { name: '留在成长台账' }).click();

  // 2. 阶段任务与复测草稿发起
  await expect(page.getByText('阶段任务、服务端提醒与复测派发')).toBeVisible();
  await expect(page.getByText('服务端提醒：已完成必修课件，请发起同卷复测审批')).toBeVisible();
  await page.getByRole('button', { name: '发起复测草稿' }).click();
  await page.getByPlaceholder('输入正整数卷版编号').fill('501');
  await page.getByRole('button', { name: '提交复测草稿至审批' }).click();
  await expect(page.getByText('已生成复测草稿（测评单 409 · 审批单 7702）')).toBeVisible();
  expect(retestPayload).toEqual({
    step_id: 701,
    expected_version: 2,
    paper_version_id: 501,
    time_limit_minutes: 30,
  });
  expect(retestIdemKey).toBeTruthy();

  // 3. 效果对照：可比与不可比分列，正式职级不变
  await expect(page.getByText('复测与培养效果逐维对照')).toBeVisible();
  await expect(page.getByText('同卷同量规可比')).toBeVisible();
  await expect(page.getByText('+14')).toBeVisible();
  await expect(page.getByText('不可比', { exact: true })).toBeVisible();
  await expect(page.getByText('复测试卷版本与基线不一致，不计算提升差值')).toBeVisible();
  await capture(page, info, 'm7-training-hr-flow');
});

test('S7-04 员工端：仅本人隔离、阶段完成 409 冲突保留输入后重载恢复', async ({ page }, info) => {
  await seedAuth(page, EMP_USER);

  let foreignRequested = false;
  let stepVersion = 2;
  let failFirstComplete = true;
  let completePayload: Record<string, unknown> | null = null;
  let completeIdemKey: string | null = null;

  const steps = [
    {
      id: 701,
      row_version: stepVersion,
      step_no: 1,
      course_id: 41,
      course_version_id: 141,
      course_title: '高可用分布式架构演进实务',
      status: 'active',
      baseline_id: 301,
      retest_id: null,
      learning_record_ids: [8801],
      due_at: '2026-12-25T00:00:00Z',
      reminder: '请在截止前确认完成阶段学习',
    },
  ];

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    if (path.includes('/999') || path.includes('succession-drafts')) {
      foreignRequested = true;
    }

    const ok = (data: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ code: 0, message: 'ok', data }),
      });

    if (path === '/api/v1/health') return ok({ status: 'ok' });
    if (path === '/api/v1/auth/me') return ok(EMP_USER);
    if (path === '/api/v1/capabilities') return ok({ features: [], actions: [] });
    if (path === '/api/v1/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/api/v1/talents/101/growth-timeline') return ok(TIMELINE);
    if (path === '/api/v1/training/courses') return ok({ items: COURSES });
    if (path === '/api/v1/training/diagnosis/101') return ok(DIAGNOSIS);
    if (path === '/api/v1/training/plans') return ok({ items: [ACTIVE_PLAN] });

    if (path === '/api/v1/training/plans/601/steps' && method === 'GET') {
      return ok({ items: steps.map((s) => ({ ...s, row_version: stepVersion })) });
    }

    if (path === '/api/v1/training/plans/601/steps/701/complete' && method === 'POST') {
      completePayload = req.postDataJSON() as Record<string, unknown>;
      completeIdemKey = req.headers()['idempotency-key'] ?? null;
      if (failFirstComplete) {
        failFirstComplete = false;
        stepVersion = 3;
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 40902,
            message: '步骤版本已更新，请重载最新步骤后重试',
            data: null,
          }),
        });
      }
      steps[0].status = 'completed';
      stepVersion = 4;
      return ok({ ...steps[0], row_version: stepVersion });
    }

    if (path === '/api/v1/training/plans/601/effects' && method === 'GET') {
      return ok(EFFECTS);
    }

    return ok({});
  });

  // 故意传入他人 talent_id 与继任参数，验证员工仅加载本人
  await page.goto('/training?talent_id=999&succession_candidate_id=901&job_id=11');
  await expect(page.getByText('我的能力短板赋能与成长轨迹')).toBeVisible({ timeout: 15000 });
  expect(foreignRequested).toBe(false);
  await expect(page.getByRole('button', { name: /AI 定制培训草稿/ })).toHaveCount(0);

  // 首次完成阶段触发 409 冲突 -> 重载最新步骤 -> 再次提交成功
  await page.getByRole('button', { name: '确认完成阶段' }).click();
  await expect(page.getByText('步骤版本已更新，请重载最新步骤后重试')).toBeVisible();
  await page.getByRole('button', { name: '重载最新步骤' }).click();
  await expect(page.getByText('版本 v3')).toBeVisible();
  await page.getByRole('button', { name: '确认完成阶段' }).click();
  await expect(page.getByText('已确认完成（不直接增加能力分，需经复测评定提升）')).toBeVisible();
  expect(completePayload).toEqual({
    expected_version: 3,
    learning_record_id: 8801,
  });
  expect(completeIdemKey).toBeTruthy();
  await capture(page, info, 'm7-training-emp-steps');
});
