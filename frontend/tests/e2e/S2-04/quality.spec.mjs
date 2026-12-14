import { test, expect } from '@playwright/test';

function makeIssues(space = 'sim-anomaly-01') {
  return [
    {
      id: 401,
      row_version: 1,
      space,
      category: 'time_conflict',
      rule_code: 'Q_TIME_OVERLAP_TENURE',
      rule_name: '重叠任职时间冲突',
      severity: 'high',
      object_type: 'career_event',
      object_id: 9012,
      object_label: '林致远 · 任职履历（编号 9012）',
      source_version: 3,
      issue: '同一员工在「数据中台部」与「人工智能研究院」存在全职任职区间重叠。',
      status: 'open',
      evidence: [
        {
          source_type: 'career_event',
          source_ref: 'career_events#9011',
          field: 'tenure_end',
          detail: '原部门「数据中台部」任职区间：2024-03-01 ～ 2025-11-30',
          observed_at: '2026-12-14T10:12:00Z',
        },
        {
          source_type: 'career_event',
          source_ref: 'career_events#9012',
          field: 'tenure_start',
          detail: '新部门「人工智能研究院」任职区间：2025-07-01 ～ 至今',
          observed_at: '2026-12-14T10:12:00Z',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '建议将原部门任职截止日调整为 2025-06-30（仅生成修复草稿）。',
        strategy: 'adjust_tenure_boundary_draft',
        created_at: null,
        before_snapshot: {
          dept_name: '数据中台部',
          tenure_start: '2024-03-01',
          tenure_end: '2025-11-30',
        },
        after_snapshot: {
          dept_name: '数据中台部',
          tenure_start: '2024-03-01',
          tenure_end: '2025-06-30',
        },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
    {
      id: 402,
      row_version: 1,
      space,
      category: 'orphan_record',
      rule_code: 'Q_ORPHAN_POSITION',
      rule_name: '孤立岗位无有效部门归属',
      severity: 'high',
      object_type: 'position',
      object_id: 3045,
      object_label: '首席算法架构师 · 岗位（编号 3045）',
      source_version: 2,
      issue: '岗位引用的部门编号 99 已软删除，编制核算存在孤立记录。',
      status: 'open',
      evidence: [
        {
          source_type: 'position',
          source_ref: 'positions#3045',
          field: 'dept_id',
          detail: 'dept_id=99 在部门表中已软删除',
          observed_at: '2026-12-14T10:12:04Z',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '建议重新归属至承接部门「人工智能研究院」。',
        strategy: 'rebind_orphan_position_draft',
        created_at: null,
        before_snapshot: { dept_id: 99, dept_name: '（已撤销）创新实验室' },
        after_snapshot: { dept_id: 12, dept_name: '人工智能研究院' },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
    {
      id: 403,
      row_version: 1,
      space,
      category: 'duplicate',
      rule_code: 'Q_DUP_TALENT_ARCHIVE',
      rule_name: '疑似重复人才档案',
      severity: 'high',
      object_type: 'talent_archive',
      object_id: 5108,
      object_label: '周明轩 · 人才档案（编号 5108）',
      source_version: 1,
      issue: '与在库主档 5021 高度相似，建议生成合并审批草稿。',
      status: 'open',
      evidence: [
        {
          source_type: 'talent_archive',
          source_ref: 'talent_archives#5021',
          field: 'archive_status',
          detail: '向量相似度 0.96，院校与履历重合',
          observed_at: '2026-12-14T10:12:08Z',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '提交 HR 重复档案合并审批草稿。',
        strategy: 'hitl_archive_merge_draft',
        created_at: null,
        before_snapshot: { archive_status: '两份独立档案' },
        after_snapshot: { archive_status: '待 HR 审批合并至主档 5021' },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
    {
      id: 404,
      row_version: 1,
      space,
      category: 'completeness',
      rule_code: 'Q_MISSING_EDU_CONTACT',
      rule_name: '核心档案字段完整性缺失',
      severity: 'medium',
      object_type: 'talent_archive',
      object_id: 5219,
      object_label: '苏婉清 · 人才档案（编号 5219）',
      source_version: 2,
      issue: '缺少最高学历与脱敏联系电话字段。',
      status: 'open',
      evidence: [
        {
          source_type: 'talent_archive',
          source_ref: 'talent_archives#5219',
          field: 'highest_education',
          detail: '原始入职扫描件标明硕士研究生',
          observed_at: '2026-12-14T10:12:12Z',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '生成学历补全草稿。',
        strategy: 'complete_profile_fields_draft',
        created_at: null,
        before_snapshot: { highest_education: '' },
        after_snapshot: { highest_education: '硕士' },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
    {
      id: 405,
      row_version: 1,
      space,
      category: 'expired_certificate',
      rule_code: 'Q_CERT_EXPIRED',
      rule_name: '关键资质证书已过期',
      severity: 'medium',
      object_type: 'certificate',
      object_id: 7740,
      object_label: '信息系统项目管理师 · 证书（编号 7740）',
      source_version: 1,
      issue: '证书有效期已于 2026-10-31 截止。',
      status: 'open',
      evidence: [
        {
          source_type: 'certificate',
          source_ref: 'certificates#7740',
          field: 'certificate_valid_until',
          detail: '到期日早于当前检查日期',
          observed_at: '2026-12-14T10:12:16Z',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '标记过期并生成续期提醒草稿。',
        strategy: 'mark_expired_certificate_draft',
        created_at: null,
        before_snapshot: { certificate_status: '有效' },
        after_snapshot: { certificate_status: '已过期（待复审提醒）' },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
    {
      id: 406,
      row_version: 1,
      space,
      category: 'index_drift',
      rule_code: 'Q_INDEX_VERSION_DRIFT',
      rule_name: '关系库与派生索引版本偏差',
      severity: 'low',
      object_type: 'sync_state',
      object_id: 6603,
      object_label: '人才向量与图谱投影 · 同步项（编号 6603）',
      source_version: 5,
      issue: '向量与图谱投影版本 v3 滞后于权威源 v5。',
      status: 'open',
      evidence: [
        {
          source_type: 'sync_state',
          source_ref: 'sync_states#6603',
          field: 'index_version',
          detail: '当前索引版本 v3，源版本 v5',
          observed_at: '2026-12-14T10:12:20Z',
          watermark: 'wm:sim-anomaly-01:v3->v5',
        },
      ],
      repair_draft: {
        draft_id: null,
        approval_id: null,
        summary: '生成增量补偿重建草稿。',
        strategy: 'index_compensation_draft',
        created_at: null,
        before_snapshot: { index_version: 3, sync_status: 'stale' },
        after_snapshot: { index_version: 5, sync_status: 'queued_rebuild' },
        source_modified: false,
      },
      draft_id: null,
      approval_id: null,
      updated_at: '2026-12-14T10:15:00Z',
    },
  ];
}

function summarize(space, items) {
  const by_category = {
    completeness: 0,
    duplicate: 0,
    time_conflict: 0,
    expired_certificate: 0,
    orphan_record: 0,
    index_drift: 0,
  };
  for (const item of items) by_category[item.category] += 1;
  return {
    space,
    total: items.length,
    open_count: items.filter((i) => i.status === 'open').length,
    draft_count: items.filter((i) => i.status === 'draft_created').length,
    high_severity_count: items.filter((i) => i.severity === 'high').length,
    by_category,
    last_scan_at: '2026-12-14T10:15:00Z',
    active_scan_task: null,
  };
}

async function seedAdmin(page) {
  await page.addInitScript(() => {
    localStorage.setItem(
      'tc_auth_session_v1',
      JSON.stringify({
        token: 'synthetic-admin',
        user: {
          id: 1,
          display_name: '陈安',
          username: 'admin',
          role_code: 'admin',
          data_scope: 'all',
          unread_notification_count: 0,
        },
      }),
    );
  });
}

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
  await page.screenshot({ path: info.outputPath(`${name}.png`), animations: 'disabled' });
}

test('数据质量概览、六类筛选、证据下钻、修复差异预览、草稿生成与扫描态', async ({
  page,
  baseURL,
}, info) => {
  await seedAdmin(page);
  const errors = [];
  const writes = [];
  const issues = makeIssues('sim-anomaly-01');
  let scanPolls = 0;
  let releaseInitial;
  const initialGate = new Promise((resolve) => {
    releaseInitial = resolve;
  });
  let gatedOnce = false;

  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'q-e2e', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') {
      return ok({
        features: ['tasks', 'backups', 'simulations', 'quality'],
        actions: ['backups:manage', 'health:probe', 'simulations:manage', 'quality:scan', 'quality:draft'],
      });
    }
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/quality/issues' && req.method() === 'GET') {
      if (!gatedOnce) {
        gatedOnce = true;
        await initialGate;
      }
      const cat = url.searchParams.get('category') || '';
      const filtered = cat ? issues.filter((i) => i.category === cat) : issues;
      return ok({
        items: filtered,
        total: filtered.length,
        page: 1,
        page_size: 10,
        summary: summarize('sim-anomaly-01', issues),
      });
    }
    if (path === '/quality/scans' && req.method() === 'POST') {
      writes.push({ path, body: req.postDataJSON(), headers: req.headers() });
      return ok({
        space: 'sim-anomaly-01',
        task: {
          task_id: 9501,
          status: 'running',
          progress: 50,
          row_version: 1,
          stage: 'quality_scan',
          actions: [],
          succeeded: 3,
          failed: 0,
          unexecuted: 3,
          result_refs: ['quality_scan:9501:space:sim-anomaly-01'],
          error_code: null,
        },
      });
    }
    if (path === '/tasks/9501' && req.method() === 'GET') {
      scanPolls += 1;
      const done = scanPolls >= 2;
      return ok({
        task_id: 9501,
        status: done ? 'succeeded' : 'running',
        progress: done ? 100 : 50,
        row_version: done ? 2 : 1,
        stage: 'quality_scan',
        actions: [],
        succeeded: done ? 6 : 3,
        failed: 0,
        unexecuted: done ? 0 : 3,
        result_refs: ['quality_scan:9501:space:sim-anomaly-01'],
        error_code: null,
      });
    }
    if (path === '/quality/issues/401/drafts' && req.method() === 'POST') {
      writes.push({ path, body: req.postDataJSON(), headers: req.headers() });
      const target = issues.find((i) => i.id === 401);
      target.row_version = 2;
      target.status = 'draft_created';
      target.draft_id = 8801;
      target.approval_id = 6101;
      target.repair_draft.draft_id = 8801;
      target.repair_draft.approval_id = 6101;
      return ok({
        issue: target,
        draft_id: 8801,
        approval_id: 6101,
        source_modified: false,
      });
    }

    errors.push(`unexpected:${req.method()}:${path}`);
    return route.abort();
  });

  // 1. Loading state
  await page.goto('/admin?tab=quality&space=sim-anomaly-01');
  await expect(page.getByLabel('正在加载数据质量中心')).toBeVisible();
  await capture(page, info, 'loading');
  releaseInitial();

  // 2. Overview & 6 categories
  await expect(page.getByText('重叠任职时间冲突')).toBeVisible();
  await expect(page.getByText('孤立岗位无有效部门归属')).toBeVisible();
  await expect(page.getByText('疑似重复人才档案')).toBeVisible();
  await expect(page.getByText('核心档案字段完整性缺失')).toBeVisible();
  await expect(page.getByText('关键资质证书已过期')).toBeVisible();
  await expect(page.getByText('关系库与派生索引版本偏差')).toBeVisible();
  await capture(page, info, 'overview');

  // 3. Filter by category card
  await page.getByRole('button', { name: /时间冲突/ }).click();
  await expect(page.locator('tbody tr')).toHaveCount(1);

  // 4. Evidence drill-down & Before/After diff preview
  await page.getByRole('button', { name: '查看异常 #401 证据与修复预览' }).click();
  const drawer = page.getByRole('dialog', { name: '异常证据下钻与修复预览 · #401' });
  await expect(drawer.getByText('career_events#9011')).toBeVisible();
  await expect(drawer.getByRole('cell', { name: '2025-11-30', exact: true })).toBeVisible();
  await expect(drawer.getByRole('cell', { name: '2025-06-30', exact: true })).toBeVisible();
  await drawer.getByLabel('仅看差异字段').check();
  await expect(drawer.locator('tbody tr')).toHaveCount(1);
  await capture(page, info, 'drawer-diff');

  // 5. Generate repair draft (non-destructive)
  await drawer.getByRole('button', { name: '生成修复草稿' }).click();
  await expect(drawer.getByText(/已生成修复草稿 #8801/)).toBeVisible();
  await expect(drawer.getByText(/业务源数据未修改/)).toBeVisible();
  // Verify original source value in diff table remains untouched
  await expect(drawer.getByRole('cell', { name: '2025-11-30', exact: true })).toBeVisible();
  expect(writes[0].headers['if-match']).toBe('"1"');
  expect(writes[0].headers['idempotency-key']).toBeTruthy();
  await capture(page, info, 'draft-created');
  await page.keyboard.press('Escape');

  // 6. Trigger quality scan -> scanning progress strip -> completed
  await page.getByRole('button', { name: '发起质量扫描' }).click();
  await expect(page.getByLabel('质量扫描进行中')).toBeVisible();
  await expect(page.getByText('50%')).toBeVisible();
  await capture(page, info, 'scanning');
  await expect(page.getByText(/质量扫描已完成（任务 #9501）/)).toBeVisible({ timeout: 8000 });

  expect(errors).toEqual([]);
});

test('跨空间访问被拒绝（40301）与空态切换隔离验证', async ({ page, baseURL }, info) => {
  await seedAdmin(page);
  const errors = [];
  const issues = makeIssues('sim-anomaly-01');
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'iso-q', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') return ok({ features: ['quality'], actions: ['quality:scan'] });
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/quality/issues') {
      const sp = url.searchParams.get('space');
      if (sp === 'sim-frozen-eval') {
        return route.fulfill({
          status: 403,
          json: {
            code: 40301,
            message: '跨空间访问被拒绝：无权访问冻结评测空间 sim-frozen-eval',
            request_id: 'iso-q',
            data: null,
          },
        });
      }
      if (sp === 'sim-demo-01') {
        return ok({
          items: [],
          total: 0,
          page: 1,
          page_size: 10,
          summary: summarize('sim-demo-01', []),
        });
      }
      return ok({
        items: issues,
        total: issues.length,
        page: 1,
        page_size: 10,
        summary: summarize('sim-anomaly-01', issues),
      });
    }
    return route.abort();
  });

  await page.goto('/admin?tab=quality&space=sim-anomaly-01');
  await expect(page.getByText('重叠任职时间冲突')).toBeVisible();

  // Switch to clean demo space -> Empty state & old rows cleared
  await page.getByLabel('切换质量检查空间').selectOption('sim-demo-01');
  await expect(page.getByText('当前空间与筛选条件下暂无质量异常')).toBeVisible();
  await expect(page.getByText('重叠任职时间冲突')).toHaveCount(0);
  await capture(page, info, 'empty');

  // Switch to forbidden frozen evaluation space -> 40301 rejection
  await page.getByLabel('切换质量检查空间').selectOption('sim-frozen-eval');
  await expect(page.getByText('跨空间访问被拒绝（40301）')).toBeVisible();
  await expect(page.getByText(/无权访问冻结评测空间/)).toBeVisible();
  await capture(page, info, 'cross-space-denied');

  // Recovery back to authorized space
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('重叠任职时间冲突')).toBeVisible();
  expect(errors).toEqual([]);
});

test('服务异常不静默伪造，支持重试恢复与显式隔离 Mock', async ({ page, baseURL }, info) => {
  await seedAdmin(page);
  const errors = [];
  let mode = '503';
  const issues = makeIssues('sim-anomaly-01');
  page.on('pageerror', (e) => errors.push(e.message));

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== baseURL) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    const path = url.pathname.replace('/api/v1', '');
    const ok = (data) =>
      route.fulfill({ status: 200, json: { code: 0, message: 'ok', request_id: 'err-q', data } });

    if (path === '/health') return ok({ infrastructure: { mode: 'standard' } });
    if (path === '/capabilities') return ok({ features: ['quality'], actions: ['quality:scan'] });
    if (path === '/notifications' || path === '/approvals') {
      return ok({ items: [], total: 0, page: 1, page_size: 20, unread_count: 0 });
    }
    if (path === '/quality/issues') {
      if (mode === '503') {
        return route.fulfill({
          status: 503,
          json: { code: 50302, message: '质量中心服务暂不可用', request_id: 'err-q', data: null },
        });
      }
      if (mode === '404') {
        return route.fulfill({
          status: 404,
          json: { code: 40401, message: '质量接口尚未部署', request_id: 'err-q', data: null },
        });
      }
      return ok({
        items: issues,
        total: issues.length,
        page: 1,
        page_size: 10,
        summary: summarize('sim-anomaly-01', issues),
      });
    }
    return route.abort();
  });

  // 1. Live 503 error state (zero silent mock fallback)
  await page.goto('/admin?tab=quality&space=sim-anomaly-01');
  await expect(page.getByText('数据质量异常列表加载失败')).toBeVisible();
  await expect(page.getByText('质量中心服务暂不可用')).toBeVisible();
  await capture(page, info, 'error');

  // 2. Retry recovers when service comes back
  mode = 'ok';
  await page.getByRole('button', { name: '重新尝试' }).click();
  await expect(page.getByText('重叠任职时间冲突')).toBeVisible();

  // 3. Explicit opt-in isolated Mock sandbox when endpoint returns 404
  mode = '404';
  await page.getByRole('button', { name: '刷新列表' }).click();
  await expect(page.getByRole('button', { name: '启用隔离测试 Mock' })).toBeVisible();
  await page.getByRole('button', { name: '启用隔离测试 Mock' }).click();
  await expect(page.getByText('隔离测试 Mock 沙箱（仅本地验证）')).toBeVisible();
  await expect(page.getByText('重叠任职时间冲突')).toBeVisible();
  await capture(page, info, 'isolated-mock');

  expect(errors).toEqual([]);
});
