import { displayPaper } from '../assessments/progress';
import { analyticsM8Api } from '@/services/analytics';
import {
  authOrgApi,
  employeeTasks,
  matchingApi,
  skillsHitlAdminApi as operations,
  talentApi,
} from '@/services/api';
import {
  hasCapabilityFeature,
  isModernAccessCapabilities,
  useAuthStore,
} from '@/stores/authStore';
import type { AssessmentOut, TrainingPlanOut, UserRole } from '@/types';
import { scopedInFlight } from './inFlight';

const shortages = scopedInFlight<Awaited<ReturnType<typeof matchingApi.getShortageAlerts>>>();
useAuthStore.subscribe((next, previous) => {
  if (next.token !== previous.token || next.sessionNonce !== previous.sessionNonce) shortages.clear();
});

type Metric = [name: string, value: number | string, unit: string, detail: string, path: string];
export type Action = { title: string; hint: string; path: string; tag: string };
export type AuthorizedDepartment = { dept_id: number; dept_name: string };
export type Overview = {
  metrics: Metric[];
  title: string;
  note: string;
  labels: string[];
  series: { name: string; data: number[] }[];
  tasks: Action[];
  moreApprovals?: number;
  message: string;
  departments?: AuthorizedDepartment[];
};

export async function loadOverviewShortages(base: Overview, role: UserRole): Promise<Overview> {
  if (role !== 'hr' && role !== 'executive') return base;
  const session = useAuthStore.getState();
  const key = `${session.token}:${session.sessionNonce}`;
  try {
    const alerts = await shortages.get(key, matchingApi.getShortageAlerts);
    if (useAuthStore.getState().token !== session.token || useAuthStore.getState().sessionNonce !== session.sessionNonce) return base;
    const gaps = alerts.filter(g => g.shortage_gap > 0).sort((a,b) => b.shortage_gap-a.shortage_gap);
    const needs = gaps.map(g => {
      const inService = Math.max(0, g.target_headcount - g.shortage_gap);
      return {
        title: g.job_name,
        hint: `${g.dept_name} · 在职 ${inService} / 目标 ${g.target_headcount} 人 · 达标 ${g.current_qualified_count} 人`,
        path: '/matching?job=' + g.job_id,
        tag: '缺 ' + g.shortage_gap + ' 人',
      };
    });
    return { ...base, metrics: base.metrics.map(m => m[0] === '岗位缺口' ? ['岗位缺口', gaps.reduce((sum,g) => sum+g.shortage_gap,0), '人', '涉及 ' + gaps.length + ' 个岗位', '/matching'] : m), tasks: role === 'hr' ? [...base.tasks, ...needs] : [...needs, ...base.tasks], message: base.message.split('，岗位缺口')[0] + (gaps.length ? `，${gaps.length} 个岗位需要补充人员。` : '，暂无岗位缺口。') };
  } catch {
    return { ...base, metrics: base.metrics.map(m => m[0] === '岗位缺口' ? ['岗位缺口', '未知', '', '核算暂不可用，可进入匹配页重试', '/matching'] : m), message: base.message.split('，岗位缺口')[0] + '，岗位缺口暂未知。' };
  }
}

export async function loadOverview(role: UserRole): Promise<Overview> {
  const caps = useAuthStore.getState().capabilities;
  const modern = isModernAccessCapabilities(caps);

  if (role === 'employee') {
    const [exams, plans] = await Promise.all([
      employeeTasks<AssessmentOut>('/assessments'), employeeTasks<TrainingPlanOut>('/training/plans'),
    ]);
    const pending = exams.filter((e) => displayPaper(e).status === 'assigned');
    const done = exams.filter((e) => e.status === 'completed');
    const learning = plans.filter((p) => ['active', 'overdue'].includes(p.status));
    const courses = learning.flatMap((p) => p.course_items_json);
    const completed = courses.filter((c) => c.checked_in).length;
    return {
      metrics: [
        ['待完成测评', pending.length, '份', '查看试卷和答题时限', '/assessments'],
        ['已完成测评', done.length, '份', '查看个人测评报告', '/assessments'],
        ['在学计划', learning.length, '项', '含已逾期的计划', '/training'],
        ['已打卡课程', completed, '门', '在学计划共 ' + courses.length + ' 门', '/training'],
      ],
      title: '我的学习进度', note: '按培训计划统计课程打卡情况',
      labels: learning.map((p) => p.plan_title),
      series: [
        { name: '已打卡', data: learning.map((p) => p.course_items_json.filter(c => c.checked_in).length) },
        { name: '待打卡', data: learning.map((p) => p.course_items_json.filter(c => !c.checked_in).length) },
      ],
      message: '还有 ' + pending.length + ' 份测评和 ' + learning.length + ' 项培训计划待完成。',
      tasks: [
        ...pending.map((e) => ({ title: e.paper_title, hint: '答题限时 ' + e.time_limit_minutes + ' 分钟', path: '/assessments', tag: '测评' })),
        ...learning.map((p) => ({
          title: p.plan_title, path: '/training',
          hint: p.progress_pct >= 100 ? '课程已全部打卡，请完成随堂测验' : '课程打卡进度 ' + p.progress_pct + '%',
          tag: p.status === 'overdue' ? '逾期' : p.progress_pct >= 100 ? '测验' : '学习',
        })),
      ],
    };
  }

  if (role === 'admin') {
    const canReadApprovals = !modern || hasCapabilityFeature(caps, 'nav:approvals');
    const [skills, calls, approvals] = await Promise.all([
      operations.listSkills(),
      operations.listAiCallLogs(),
      canReadApprovals
        ? operations.listApprovals({ status: 'pending' })
        : Promise.resolve({ items: [], total: 0, page: 1, page_size: 20 }),
    ]);
    const active = skills.filter(s => s.is_enabled);
    const ranked = [...skills].sort((a, b) => b.call_count - a.call_count);
    const { total_calls, error_rate, avg_latency_ms } = calls.summary;
    const errPct = error_rate > 0 && error_rate <= 1 ? error_rate * 100 : error_rate;
    const fourthMetric: Metric = canReadApprovals
      ? ['待核准', approvals.total, '项', '查看审批队列', '/approvals']
      : ['异常错误率', total_calls ? `${errPct.toFixed(1)}%` : '0.0%', '', errPct > 3 ? '超出健康阈值，建议排查' : '系统运行状态正常', '/admin'];
    const governanceTasks: Action[] = [
      ...approvals.items.map(a => ({ title: a.title, hint: '等待人工核准', path: '/approvals', tag: '审批' })),
      ...skills.filter(s => !s.is_enabled).map(s => ({ title: s.skill_name, hint: '当前已停用，查看技能配置', path: '/skills', tag: '配置' })),
    ];
    if (!canReadApprovals && total_calls > 0 && error_rate > 0.03) {
      governanceTasks.unshift({
        title: 'AI 调用异常率需复核',
        hint: `近阶段调用 ${total_calls} 次，错误率 ${(error_rate * 100).toFixed(1)}%`,
        path: '/admin?tab=ai',
        tag: '预警',
      });
    }
    return {
      metrics: [
        ['启用技能', active.length, '项', '已配置 ' + skills.length + ' 项技能', '/skills'],
        ['模型调用', total_calls, '次', '查看调用审计', '/admin?tab=ai'],
        ['平均耗时', total_calls ? (avg_latency_ms / 1000).toFixed(2) : '—', '秒', '全部模型调用', '/admin?tab=ai'],
        fourthMetric,
      ],
      title: '技能使用情况', note: '按技能累计调用次数排序',
      labels: ranked.map(s => s.skill_name), series: [{ name: '调用次数', data: ranked.map(s => s.call_count) }],
      message: '当前启用 ' + active.length + ' 项技能，' + (total_calls ? '模型调用错误率为 ' + (error_rate * 100).toFixed(1) + '%。' : '暂无模型调用记录。'),
      moreApprovals: Math.max(0, approvals.total - approvals.items.length),
      tasks: governanceTasks,
    };
  }

  // Standard 模式下管理层仅具备 analytics:read（无 talent_archive:read），直接从授权统计接口取真实数据，根治 0 人才/19 缺口分裂
  const canReadTalents = !modern || hasCapabilityFeature(caps, 'nav:talents');
  if (!canReadTalents) {
    const [activeRes, reserveRes, ladderRes, approvals, deptList] = await Promise.all([
      analyticsM8Api.getDashboardMetrics({ metric: 'structure', dimension: 'department', population: 'active' }),
      analyticsM8Api.getDashboardMetrics({ metric: 'structure', dimension: 'department', population: 'reserve' }).catch(() => null),
      analyticsM8Api.getDashboardMetrics({ metric: 'ladder', dimension: 'level', population: 'all' }).catch(() => null),
      hasCapabilityFeature(caps, 'nav:approvals')
        ? operations.listApprovals({ status: 'pending' })
        : Promise.resolve({ items: [], total: 0, page: 1, page_size: 20 }),
      authOrgApi.listDepartments().catch(() => []),
    ]);

    const deptIdByName = new Map(deptList.map((d) => [d.dept_name, d.id]));
    const activeCount = Number(activeRes.total ?? 0);
    const reserveCount = Number(reserveRes?.total ?? 0);
    const totalCount = activeCount + reserveCount;

    const deptMap = new Map<string, { in_service: number; candidate_pool: number }>();
    const extractRow = (rows: Array<Record<string, unknown>>, cols: string[], field: 'in_service' | 'candidate_pool') => {
      const nameCol = cols[0] ?? '所属部门';
      const valCol = cols[1] ?? '人数';
      for (const row of rows) {
        const name = String(row[nameCol] ?? '未分配部门');
        const val = Number(row[valCol] ?? 0);
        const cur = deptMap.get(name) ?? { in_service: 0, candidate_pool: 0 };
        cur[field] += Number.isFinite(val) ? val : 0;
        deptMap.set(name, cur);
      }
    };
    extractRow(activeRes.rows ?? [], activeRes.columns ?? [], 'in_service');
    if (reserveRes) {
      extractRow(reserveRes.rows ?? [], reserveRes.columns ?? [], 'candidate_pool');
    }

    const sortedDepts = Array.from(deptMap.entries())
      .filter(([name]) => name !== '未分配部门')
      .sort((a, b) => b[1].in_service - a[1].in_service);
    const unassigned = deptMap.get('未分配部门')
      ? (deptMap.get('未分配部门')!.in_service + deptMap.get('未分配部门')!.candidate_pool)
      : 0;

    let coreCount = 0;
    if (ladderRes?.rows?.length) {
      const lvlCol = ladderRes.columns?.[0] ?? '职级';
      const valCol = ladderRes.columns?.[1] ?? '人数';
      for (const row of ladderRes.rows) {
        const lvl = String(row[lvlCol] ?? '');
        if (/L[345]/i.test(lvl)) {
          coreCount += Number(row[valCol] ?? 0) || 0;
        }
      }
    }

    const reviews = approvals.items.map(a => ({
      title: a.title, hint: '提交于 ' + a.created_at.slice(0, 10), path: '/approvals', tag: '审批',
    }));

    const authorizedDepartments: AuthorizedDepartment[] = sortedDepts
      .map(([name]) => {
        const id = deptIdByName.get(name);
        return typeof id === 'number' ? { dept_id: id, dept_name: name } : null;
      })
      .filter((d): d is AuthorizedDepartment => d !== null);

    return {
      metrics: [
        ['在库人才', totalCount, '人', coreCount ? '其中 L3 及以上 ' + coreCount + ' 人' : '按授权范围实时汇总', '/analytics'],
        ['内部在职', activeCount, '人', '覆盖 ' + sortedDepts.filter(([, v]) => v.in_service > 0).length + ' 个部门', '/analytics'],
        ['外部储备', reserveCount, '人', '占人才总量 ' + (totalCount ? (reserveCount * 100 / totalCount).toFixed(1) + '%' : '—'), '/analytics'],
        ['岗位缺口', '核算中', '', '核心指标已就绪，岗位匹配正在后台核算', '/matching'],
      ],
      title: '各部门人才分布',
      note: unassigned ? '另有 ' + unassigned + ' 人尚未分配部门，已计入授权汇总总量。' : '按授权统计口径实时汇总（明细详情按权限隔离保护）',
      labels: sortedDepts.map(([name]) => name),
      series: [
        { name: '内部在职', data: sortedDepts.map(([, v]) => v.in_service) },
        { name: '外部储备', data: sortedDepts.map(([, v]) => v.candidate_pool) },
      ],
      moreApprovals: Math.max(0, approvals.total - approvals.items.length),
      tasks: reviews,
      departments: authorizedDepartments,
      message: (approvals.total ? '有 ' + approvals.total + ' 项审批待核准' : '待审批事项已清空') +
        '，岗位缺口正在核算，未取得结果前不代表没有缺口。',
    };
  }

  const [people, approvals] = await Promise.all([
    talentApi.summary(), operations.listApprovals({ status: 'pending' }),
  ]);
  const departments = people.departments.filter(d => d.dept_id !== null)
    .sort((a, b) => b.in_service - a.in_service);
  const unassigned = people.departments.filter(d => d.dept_id === null)
    .reduce((sum, d) => sum + d.candidate_pool + d.in_service, 0);

  const reviews = approvals.items.map(a => ({
    title: a.title, hint: '提交于 ' + a.created_at.slice(0, 10), path: '/approvals', tag: '审批',
  }));
  return {
    metrics: [
      ['在库人才', people.total, '人', '其中 L3 及以上 ' + people.core + ' 人', '/talents'],
      ['内部在职', people.in_service, '人', '覆盖 ' + departments.filter(d => d.in_service).length + ' 个部门', '/talents?status=in_service'],
      ['外部储备', people.candidate_pool, '人', '占人才总量 ' + (people.total ? (people.candidate_pool * 100 / people.total).toFixed(1) + '%' : '—'), '/talents?status=candidate_pool'],
      ['岗位缺口', '核算中', '', '核心指标已就绪，岗位匹配正在后台核算', '/matching'],
    ],
    title: '各部门人才分布',
    note: unassigned ? '另有 ' + unassigned + ' 人尚未分配部门，已计入在库总量。' : '按档案所属部门统计',
    labels: departments.map(d => d.dept_name || '未命名部门'),
    series: [
      { name: '内部在职', data: departments.map(d => d.in_service) },
      { name: '外部储备', data: departments.map(d => d.candidate_pool) },
    ],
    moreApprovals: Math.max(0, approvals.total - approvals.items.length),
    tasks: reviews,
    departments: departments
      .filter((d): d is typeof d & { dept_id: number } => typeof d.dept_id === 'number')
      .map((d) => ({ dept_id: d.dept_id, dept_name: d.dept_name || '未命名部门' })),
    message: (approvals.total ? '有 ' + approvals.total + ' 项审批待核准' : '待审批事项已清空') +
      '，岗位缺口正在核算，未取得结果前不代表没有缺口。',
  };
}
