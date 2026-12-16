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
  unread_notification_count: 1,
};

const POSITIONS = [
  {
    id: 11,
    dept_id: 1,
    dept_name: '数字研发中心',
    job_name: '后端架构师',
    job_category: 'tech',
    target_headcount: 3,
    current_qualified_count: 1,
    min_education: '本科',
    min_work_years: 5,
    required_skills_json: ['分布式系统', '高可用设计'],
    required_qualifications_json: [],
    standard_radar_json: {
      技术能力: 85,
      工程落地: 85,
      业务理解: 80,
      项目管理: 75,
      沟通协作: 80,
      创新能力: 78,
    },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
];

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
      技术能力: 86,
      工程落地: 84,
      业务理解: 78,
      项目管理: 74,
      沟通协作: 80,
      创新能力: 79,
    },
    profile_tags: { skills: ['分布式系统'], domain_tags: ['政务云'], fit_positions: ['后端架构师'] },
    created_at: '2026-01-10T08:00:00Z',
    updated_at: '2026-12-10T08:00:00Z',
  },
];

const COMPLETED_ASSESSMENT = {
  id: 301,
  talent_id: 101,
  talent_name: '张辰',
  job_id: 11,
  paper_title: '2026 后端架构师 L3 能力测评',
  questions_snapshot: [
    {
      question_idx: 0,
      capability_dim: '技术能力',
      question_type: 'single',
      stem: '在分布式事务中，如何保证幂等消费？',
      options_json: ['A. 使用业务唯一幂等键去重', 'B. 依赖客户端重试顺序'],
      score_weight: 50,
      reference_answer: 'A',
      rubric: { '0分': '选项错误', '50分': '选择 A 并理解幂等键去重' },
    },
    {
      question_idx: 1,
      capability_dim: '工程落地',
      question_type: 'scenario',
      stem: '请给出核心服务灰度发布与快速回滚方案。',
      options_json: null,
      score_weight: 50,
      reference_answer: '分批切流、监控告警与一键回滚',
      rubric: { '0分': '缺少回滚策略', '30分': '仅含灰度切流', '50分': '含灰度、监控阈值与回滚演练' },
    },
  ],
  answers_json: [
    { question_idx: 0, answer: 'A' },
    { question_idx: 1, answer: '按 5%/20%/100% 切流，配置错误率熔断并保留旧版本镜像一键回滚。' },
  ],
  time_limit_minutes: 30,
  remaining_seconds: 0,
  tab_switch_count: 0,
  total_score: 78,
  dimension_scores: {
    技术能力: 88,
    工程落地: 72,
    业务理解: 76,
    项目管理: 74,
    沟通协作: 80,
    创新能力: 78,
  },
  ai_evaluation_report: '技术基础扎实，灰度发布方案结构清晰，建议补充回滚后数据一致性核验步骤。',
  suggested_level: 'L4',
  status: 'completed',
  started_at: '2026-12-15T08:00:00Z',
  assigned_at: '2026-12-15T07:50:00Z',
  submitted_at: '2026-12-15T08:22:00Z',
  created_at: '2026-12-15T07:00:00Z',
};

const ASSIGNED_ASSESSMENT = {
  id: 201,
  talent_id: 101,
  talent_name: '张辰',
  job_id: 11,
  paper_title: '2026 分布式系统专项限时测评',
  questions_snapshot: [
    {
      question_idx: 0,
      capability_dim: '技术能力',
      question_type: 'single',
      stem: '高并发读写分离下，如何降低主从延迟带来的读脏风险？',
      options_json: ['A. 关键写后读路由主库', 'B. 关闭从库同步'],
      score_weight: 50,
      // 故意注入参考答案，验证员工未交卷前被前端强制剥离不渲染
      reference_answer: 'SECRET_REF_ANSWER_999',
    },
    {
      question_idx: 1,
      capability_dim: '工程落地',
      question_type: 'scenario',
      stem: '请简述接口限流与降级预案的设计要点。',
      options_json: null,
      score_weight: 50,
      reference_answer: 'SECRET_SCENARIO_KEY_888',
    },
  ],
  answers_json: null,
  time_limit_minutes: 30,
  remaining_seconds: 1200,
  tab_switch_count: 0,
  total_score: null,
  dimension_scores: null,
  ai_evaluation_report: null,
  suggested_level: null,
  status: 'assigned',
  started_at: '2026-12-16T08:00:00Z',
  assigned_at: '2026-12-16T07:50:00Z',
  submitted_at: null,
  created_at: '2026-12-16T07:00:00Z',
};

async function seedAuth(page: Page, user: typeof HR_USER | typeof EMP_USER) {
  await page.addInitScript(
    (payload) => {
      window.localStorage.setItem(
        'tc-auth-storage',
        JSON.stringify({
          state: {
            token: `synthetic-${payload.username}`,
            user: payload,
            backendMode: 'live',
          },
          version: 0,
        }),
      );
    },
    user,
  );
}

test('S7-02 HR 端：进度卡、题库质量巡检、冻结试卷版本与评分复核对照', async ({ page }, info) => {
  await seedAuth(page, HR_USER);

  const questions = [
    {
      id: 1,
      row_version: 1,
      question_version_id: 101,
      job_category: 'tech',
      capability_dim: '技术能力',
      difficulty_level: 'L3',
      question_type: 'single',
      stem: '分布式事务中如何保证幂等消费？',
      options_json: ['A. 业务唯一幂等键', 'B. 无条件重试'],
      reference_answer: 'A',
      score_weight: 10,
      knowledge_point: '幂等设计',
      rubric: { '0分': '选错', '10分': '选 A' },
      source: 'manual',
      reason: '基线题',
    },
    {
      id: 2,
      row_version: 1,
      question_version_id: 102,
      job_category: 'tech',
      capability_dim: '工程落地',
      difficulty_level: 'L3',
      question_type: 'scenario',
      stem: '请给出核心服务灰度发布与快速回滚方案。',
      options_json: null,
      reference_answer: '灰度切流与回滚演练',
      score_weight: 20,
      knowledge_point: '发布治理',
      rubric: { '0分': '无回滚方案', '20分': '完整灰度与回滚' },
      source: 'manual',
      reason: '基线题',
    },
    {
      id: 3,
      row_version: 1,
      question_version_id: 103,
      job_category: 'tech',
      capability_dim: '技术能力',
      difficulty_level: 'L3',
      question_type: 'single',
      stem: '分布式事务中如何保证幂等消费？',
      options_json: ['A. 业务唯一幂等键', 'B. 无条件重试'],
      reference_answer: 'A',
      score_weight: 10,
      knowledge_point: '幂等设计',
      rubric: { '0分': '选错', '10分': '选 A' },
      source: 'ai',
      reason: '模拟重复题',
    },
  ];

  const reviews = [
    {
      assessment_id: 301,
      report_version: 2,
      paper_version_id: 501,
      original_score: 78,
      new_score: 83,
      basis: '情景题已覆盖熔断与回滚步骤，按原量规补加 5 分',
      reviewer_id: 2,
      created_at: '2026-12-16T08:30:00Z',
    },
  ];

  let paperCreateHeaderKey: string | null = null;
  let reviewCreateHeaderKey: string | null = null;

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
    if (path === '/api/v1/assessments') {
      return ok({ items: [COMPLETED_ASSESSMENT, ASSIGNED_ASSESSMENT], total: 2, page: 1, page_size: 20 });
    }
    if (path === '/api/v1/positions') return ok({ items: POSITIONS, total: 1 });
    if (path === '/api/v1/talents') return ok({ items: TALENTS, total: 1, page: 1, page_size: 100 });

    if (path === '/api/v1/questions' && method === 'GET') {
      return ok({ items: questions, total: questions.length, page: 1, page_size: 100 });
    }
    if (path === '/api/v1/papers' && method === 'POST') {
      paperCreateHeaderKey = req.headers()['idempotency-key'] ?? null;
      const body = req.postDataJSON() as { title: string; question_version_ids: number[] };
      return ok({
        id: 501,
        paper_version_id: 501,
        title: body.title,
        question_version_ids: body.question_version_ids,
        duplicate_question_ids: [],
        missing_dimensions: [],
        content_hash: 'sha256:9f84c2e17b0a5d3e11223344',
      });
    }
    if (path === '/api/v1/papers/501' && method === 'GET') {
      return ok({
        id: 501,
        paper_version_id: 501,
        title: '2026 后端架构师 L3 冻结卷',
        question_version_ids: [101, 102],
        duplicate_question_ids: [],
        missing_dimensions: [],
        content_hash: 'sha256:9f84c2e17b0a5d3e11223344',
      });
    }
    if (path === '/api/v1/assessments/301/reviews' && method === 'GET') {
      return ok({ items: reviews });
    }
    if (path === '/api/v1/assessments/301/reviews' && method === 'POST') {
      reviewCreateHeaderKey = req.headers()['idempotency-key'] ?? null;
      const body = req.postDataJSON() as {
        expected_report_version: number;
        new_score: number;
        basis: string;
      };
      expect(body.expected_report_version).toBe(2);
      const next = {
        assessment_id: 301,
        report_version: 3,
        paper_version_id: 501,
        original_score: 83,
        new_score: body.new_score,
        basis: body.basis,
        reviewer_id: 2,
        created_at: '2026-12-16T09:15:00Z',
      };
      reviews.push(next);
      return ok(next);
    }

    return ok({});
  });

  await page.goto('/assessments');
  await expect(page.getByRole('heading', { name: '智能测评' })).toBeVisible();
  await expect(page.getByText('2026 后端架构师 L3 能力测评')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: '测评流程进度' }).first()).toBeVisible();
  await capture(page, info, 'm7-hr-tasks');

  // 1. 题库与质量巡检
  await page.getByRole('button', { name: '题库与质量' }).click();
  await expect(page.getByText('题库版本与质量巡检')).toBeVisible();
  await expect(page.getByText('重复题干').first()).toBeVisible();
  await expect(page.getByText('缺口：业务理解')).toBeVisible();
  await capture(page, info, 'm7-hr-questions');

  // 2. 冻结试卷版本
  await page.getByRole('button', { name: '冻结试卷版本' }).click();
  await expect(page.getByText('去重组卷与冻结试卷版本')).toBeVisible();
  await page.getByPlaceholder('如：2026 后端架构师 L3 标准卷').fill('2026 后端架构师 L3 冻结卷');
  await page.getByRole('button', { name: /题版 #101/ }).click();
  await page.getByRole('button', { name: /题版 #102/ }).click();
  await expect(page.getByText('满足冻结条件')).toBeVisible();
  await page.getByRole('button', { name: '冻结试卷版本' }).last().click();
  await expect(page.getByText('sha256:9f84c2e17b0a5d3e11223344')).toBeVisible();
  expect(paperCreateHeaderKey).toBeTruthy();
  await capture(page, info, 'm7-hr-papers');

  // 3. 报告抽屉：复核前后对照、历史与原量规 + 提交新复核
  await page.getByRole('button', { name: '测评任务' }).click();
  await page.getByRole('button', { name: '查看报告' }).click();
  await expect(page.getByText('评分复核前后对照与报告历史')).toBeVisible();
  await expect(page.getByText('78 分 → 83 分')).toBeVisible();
  await expect(page.getByText('原量规与题目快照')).toBeVisible();
  await expect(page.getByText('含灰度、监控阈值与回滚演练')).toBeVisible();

  await page.getByLabel('复核后新分数（0～100）').fill('86');
  await page
    .getByPlaceholder('请说明参照原评分量规调整分数的客观依据…')
    .fill('二次核对监控阈值与回滚演练描述均达标');
  await page
    .getByPlaceholder('请摘录员工答卷中的关键表述作为评分证据…')
    .fill('配置错误率熔断并保留旧版本镜像一键回滚');
  await page.getByRole('button', { name: '提交复核并生成新版报告' }).click();
  await expect(page.getByText('已生成复核报告 v3（83 → 86 分）')).toBeVisible();
  expect(reviewCreateHeaderKey).toBeTruthy();
  await capture(page, info, 'm7-hr-review-drawer');
});

test('S7-02 员工端：禁止展示未交卷参考答案、服务端倒计时、刷新续答与断流防护', async ({ page }, info) => {
  await seedAuth(page, EMP_USER);

  let serverRowVersion = 2;
  let serverAnswers = [{ question_idx: 0, answer: 'A' }];
  let saveCalls = 0;
  let failNextSubmit = true;

  await page.addInitScript(() => {
    // 写入陈旧的本机草稿，验证服务端回读答案覆盖本机草稿
    window.localStorage.setItem('tc_exam_draft_201', JSON.stringify({ 0: 'B' }));
  });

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
    if (path === '/api/v1/auth/me') return ok(EMP_USER);
    if (path === '/api/v1/capabilities') return ok({ features: [], actions: [] });
    if (path === '/api/v1/notifications') return ok({ items: [], unread_count: 0 });
    if (path === '/api/v1/assessments' && method === 'GET') {
      return ok({ items: [ASSIGNED_ASSESSMENT], total: 1, page: 1, page_size: 20 });
    }
    if (path === '/api/v1/assessments/201' && method === 'GET') {
      return ok(ASSIGNED_ASSESSMENT);
    }
    if (path === '/api/v1/assessments/201/session' && method === 'GET') {
      return ok({
        assessment_id: 201,
        row_version: serverRowVersion,
        paper_version_id: 501,
        server_now: '2026-12-16T08:00:00.000Z',
        deadline_at: '2026-12-16T08:15:00.000Z',
        answers_json: serverAnswers,
        status: 'assigned',
      });
    }
    if (path === '/api/v1/assessments/201/answers' && method === 'PUT') {
      saveCalls += 1;
      const body = req.postDataJSON() as {
        expected_version: number;
        answers_json: Array<{ question_idx: number; answer: string }>;
      };
      expect(req.headers()['idempotency-key']).toBeTruthy();
      expect(body.expected_version).toBe(serverRowVersion);
      serverRowVersion += 1;
      serverAnswers = body.answers_json;
      return ok({
        assessment_id: 201,
        row_version: serverRowVersion,
        paper_version_id: 501,
        server_now: '2026-12-16T08:01:00.000Z',
        deadline_at: '2026-12-16T08:15:00.000Z',
        answers_json: serverAnswers,
        status: 'assigned',
      });
    }
    if (path === '/api/v1/assessments/201/submit' && method === 'POST') {
      if (failNextSubmit) {
        failNextSubmit = false;
        return route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            code: 50302,
            message: '阅卷连接中断，本次交卷尚未完成',
            data: null,
          }),
        });
      }
      return ok({
        ...ASSIGNED_ASSESSMENT,
        status: 'completed',
        total_score: 88,
        submitted_at: '2026-12-16T08:05:00Z',
      });
    }

    return ok({});
  });

  await page.goto('/assessments');
  await expect(page.getByRole('heading', { name: '我的测评' })).toBeVisible();
  // 员工不可见 HR 题库与冻结试卷页签
  await expect(page.getByRole('button', { name: '题库与质量' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '冻结试卷版本' })).toHaveCount(0);

  await page.getByRole('button', { name: '继续作答' }).click();
  await expect(page.getByText('限时在线测评中')).toBeVisible();
  await expect(page.getByText('已从服务端续答恢复')).toBeVisible();
  await expect(page.getByText('冻结卷 V501')).toBeVisible();

  // 严禁展示参考答案给未交卷员工
  await expect(page.getByText('SECRET_REF_ANSWER_999')).toHaveCount(0);
  await expect(page.getByText('SECRET_SCENARIO_KEY_888')).toHaveCount(0);

  // 填写主观题并触发服务端 CAS 保存
  await page
    .getByPlaceholder('请写下你的判断、依据和具体做法…')
    .fill('令牌桶限流配合核心接口降级兜底，确保主流程可用。');
  await page.getByRole('button', { name: '保存进度' }).click();
  await expect(page.getByText('已同步服务端（版本 v3）')).toBeVisible();
  expect(saveCalls).toBeGreaterThanOrEqual(1);

  // 刷新页面后自动续答，且以服务端回读答案为准
  await page.reload();
  await expect(page.getByText('限时在线测评中')).toBeVisible();
  await expect(
    page.getByPlaceholder('请写下你的判断、依据和具体做法…'),
  ).toHaveValue('令牌桶限流配合核心接口降级兜底，确保主流程可用。');
  await capture(page, info, 'm7-emp-exam-resume');

  // 交卷断流不可误判完成，必须停留考场并可重试
  await page.getByRole('button', { name: '提交试卷' }).click();
  await expect(page.getByText('阅卷连接中断，本次交卷尚未完成')).toBeVisible();
  await expect(page.getByText('限时在线测评中')).toBeVisible();
});
