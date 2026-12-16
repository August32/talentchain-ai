import { displayPaper } from '../assessments/progress';
import { employeeTasks, matchingApi, skillsHitlAdminApi as operations, talentApi } from '@/services/api';
import type { AssessmentOut, TrainingPlanOut, UserRole } from '@/types';
import { useAuthStore } from '@/stores/authStore';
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
    const needs = gaps.map(g => ({ title: g.job_name, hint: g.dept_name + ' · 达标 ' + g.current_qualified_count + ' / ' + g.target_headcount + ' 人', path: '/matching?job=' + g.job_id, tag: '缺 ' + g.shortage_gap + ' 人' }));
    return { ...base, metrics: base.metrics.map(m => m[0] === '岗位缺口' ? ['岗位缺口', gaps.reduce((sum,g) => sum+g.shortage_gap,0), '人', '涉及 ' + gaps.length + ' 个岗位', '/matching'] : m), tasks: role === 'hr' ? [...base.tasks, ...needs] : [...needs, ...base.tasks], message: base.message.split('，岗位缺口')[0] + (gaps.length ? `，${gaps.length} 个岗位需要补充人员。` : '，暂无岗位缺口。') };
  } catch {
    return { ...base, metrics: base.metrics.map(m => m[0] === '岗位缺口' ? ['岗位缺口', '未知', '', '核算暂不可用，可进入匹配页重试', '/matching'] : m), message: base.message.split('，岗位缺口')[0] + '，岗位缺口暂未知。' };
  }
}

export async function loadOverview(role: UserRole): Promise<Overview> {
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
    const [skills, calls, approvals] = await Promise.all([
      operations.listSkills(), operations.listAiCallLogs(), operations.listApprovals({ status: 'pending' }),
    ]);
    const active = skills.filter(s => s.is_enabled);
    const ranked = [...skills].sort((a,b) => b.call_count - a.call_count);
    const { total_calls, error_rate, avg_latency_ms } = calls.summary;
    return {
      metrics: [
        ['启用技能', active.length, '项', '已配置 ' + skills.length + ' 项技能', '/skills'],
        ['模型调用', total_calls, '次', '查看调用审计', '/admin'],
        ['平均耗时', total_calls ? (avg_latency_ms / 1000).toFixed(2) : '—', '秒', '全部模型调用', '/admin'],
        ['待核准', approvals.total, '项', '查看审批队列', '/approvals'],
      ],
      title: '技能使用情况', note: '按技能累计调用次数排序',
      labels: ranked.map(s => s.skill_name), series: [{ name: '调用次数', data: ranked.map(s => s.call_count) }],
      message: '当前启用 ' + active.length + ' 项技能，' + (total_calls ? '模型调用错误率为 ' + (error_rate * 100).toFixed(1) + '%。' : '暂无模型调用记录。'),
      moreApprovals: approvals.total - approvals.items.length,
      tasks: [
        ...approvals.items.map(a => ({ title: a.title, hint: '等待人工核准', path: '/approvals', tag: '审批' })),
        ...skills.filter(s => !s.is_enabled).map(s => ({ title: s.skill_name, hint: '当前已停用，查看技能配置', path: '/skills', tag: '配置' })),
      ],
    };
  }
  const [people, approvals] = await Promise.all([
    talentApi.summary(), operations.listApprovals({status: 'pending'}),
  ]);
  const departments = people.departments.filter(d => d.dept_id !== null)
    .sort((a, b) => b.in_service - a.in_service);
  const unassigned = people.departments.filter(d => d.dept_id === null)
    .reduce((sum,d) => sum + d.candidate_pool + d.in_service, 0);

  const reviews = approvals.items.map(a => ({
    title: a.title, hint: '提交于 ' + a.created_at.slice(0,10), path: '/approvals', tag: '审批',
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
    moreApprovals: approvals.total - approvals.items.length,
    tasks: reviews,
    departments: departments
      .filter((d): d is typeof d & { dept_id: number } => typeof d.dept_id === 'number')
      .map((d) => ({ dept_id: d.dept_id, dept_name: d.dept_name || '未命名部门' })),
    message: (approvals.total ? '有 ' + approvals.total + ' 项审批待核准' : '待审批事项已清空') +
      '，岗位缺口正在核算，未取得结果前不代表没有缺口。',
  };
}
