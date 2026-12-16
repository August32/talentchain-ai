import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EChartsOption } from 'echarts';
import {
  ArrowUpRight, BookOpen, BriefcaseBusiness, CalendarDays, CheckCheck,
  ChevronRight, CircleUserRound, ClipboardCheck, Clock3, FileChartColumn,
  GraduationCap, Inbox, Layers, ListChecks, RefreshCw, ShieldCheck,
  Sparkles, UserRoundCheck, UsersRound, Workflow,
} from 'lucide-react';
import { LumiMascot } from '@/components/brand/LumiMascot';
import { EChartBox } from '@/components/charts/EChartBox';
import { Badge, ErrorState, SkeletonBlock, cn, readCssToken } from '@/components/ui';
import { APP_NAV_ITEMS, useAuthStore } from '@/stores/authStore';
import { loadOverview, loadOverviewShortages, type Overview } from './overview';
import { TalentCockpitView } from './TalentCockpitView';

const shortcuts = {
  hr: ['/talents', '/matching', '/assessments', '/approvals'],
  executive: ['/analytics', '/matching', '/talents', '/approvals'],
  employee: ['/assessments', '/training', '/knowledge'],
  admin: ['/admin', '/skills', '/knowledge', '/approvals'],
};
const shortcutsIcons: Record<string, typeof BookOpen> = {
  '/talents': UsersRound, '/matching': BriefcaseBusiness, '/assessments': ClipboardCheck,
  '/approvals': CheckCheck, '/analytics': FileChartColumn, '/training': GraduationCap,
  '/knowledge': BookOpen, '/skills': Layers, '/admin': ShieldCheck,
};
const general = [UsersRound, UserRoundCheck, CircleUserRound, BriefcaseBusiness];
const icons = {
  employee: [ClipboardCheck, CheckCheck, GraduationCap, ListChecks],
  admin: [Layers, Workflow, Clock3, Inbox], hr: general, executive: general,
};
const tones = ['bg-accent-subtle text-accent', 'bg-status-success-bg text-status-success',
  'bg-accent-cyan/10 text-accent-cyan', 'bg-status-warning-bg text-status-warning'];
const panel = 'min-w-0 rounded-xl border border-border bg-surface shadow-island';

function overviewChart(data: Overview): EChartsOption {
  const text = readCssToken('--text-secondary');
  const colors = [readCssToken('--chart-1'), readCssToken('--chart-bar-bottom')];
  return {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    color: colors,
    tooltip: { trigger: 'axis', renderMode: 'richText', axisPointer: {type: 'shadow'} },
    grid: { left: 8, top: 42, bottom: 8, right: 32, containLabel: true },
    legend: { left: 0, top: 0, icon: 'roundRect', itemWidth: 13, itemHeight: 9, itemGap: 22, textStyle: {color: text} },
    xAxis: { type: 'value', minInterval: 1, splitNumber: 5, axisLabel: { color: text },
      splitLine: {lineStyle: {type:'dashed',color:readCssToken('--chart-grid-line')}} },
    yAxis: { type: 'category', inverse: true, data: data.labels, axisTick: {show:false}, axisLine: {show:false},
      axisLabel: {color:text, interval:0, width:128, overflow:'truncate', margin:14} },
    series: data.series.map((series) => ({
      ...series, type:'bar', barMaxWidth: 16, barGap: '20%',
      itemStyle:{borderRadius:[0,4,4,0]},
      label: {show:true, position:'right', color:text, formatter: ({value}) => value ? String(value) : ''},
    })),
  };
}

export function DashboardPage() {
  const user = useAuthStore(s => s.user)!;
  const sessionNonce = useAuthStore(s => s.sessionNonce);
  const role = user.role_code;
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(true);
  const [activeView, setActiveView] = useState<'home' | 'cockpit'>('home');
  const canOpenCockpit = role === 'executive' || role === 'hr' || role === 'admin';
  useEffect(() => {
    setActiveView('home');
  }, [role, sessionNonce]);
  useEffect(() => {
    let current = true;
    setBusy(true);
    setData(null);
    setError('');
    loadOverview(role).then(value => { if (current) { setData(value); void loadOverviewShortages(value, role).then(updated => { if (current) setData(updated); }); } })
      .catch(err => { if (current) setError(err instanceof Error ? err.message : '工作台加载失败'); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [role, reload, sessionNonce]);
  const option = useMemo(() => data && overviewChart(data), [data]);
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 6 || hour >= 18 ? '晚上好' : hour < 12 ? '上午好' : '下午好';
  const ask = role === 'employee' ? '/knowledge' : '/analytics';
  const refresh = () => setReload(i => i + 1);
  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (!data || !option) return <div className="space-y-4" aria-label="正在加载工作台">
    <SkeletonBlock className="h-28 rounded-xl" /><SkeletonBlock className="h-32 rounded-xl" />
    <SkeletonBlock className="h-80 rounded-xl" /></div>;
  if (canOpenCockpit && activeView === 'cockpit') {
    return (
      <TalentCockpitView
        departments={data.departments ?? []}
        onBackHome={() => setActiveView('home')}
      />
    );
  }
  const compactTasks = data.tasks.length <= 2;
  return (
    <div className="grid grid-cols-12 gap-4 pb-3">
      <section className={cn(panel, 'relative col-span-8 flex items-center justify-between gap-3 overflow-hidden bg-linear-to-r from-surface via-accent-subtle/60 to-accent-cyan/10 px-5 py-3')}>
        <div className="relative z-10 min-w-0">
          <div className="mb-2 flex items-center gap-2 text-xs text-secondary">
            <CalendarDays className="h-4 w-4 text-accent" />
            {now.toLocaleDateString('zh-CN', {month:'long',day:'numeric',weekday:'long'})}
            <button type="button" title="刷新工作台" aria-label="刷新工作台" disabled={busy} onClick={refresh}
              className="cursor-pointer rounded-md p-1 text-muted hover:bg-surface hover:text-accent">
              <RefreshCw className={cn('h-3.5 w-3.5',busy && 'animate-spin')} />
            </button>
            {canOpenCockpit && (
              <div role="tablist" aria-label="工作台视图切换" className="ml-2 inline-flex rounded-lg border border-border bg-subtle p-0.5">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'home'}
                  onClick={() => setActiveView('home')}
                  className="cursor-pointer rounded-sm bg-surface px-2.5 py-0.5 text-xs font-medium text-accent shadow-xs"
                >
                  工作台首页
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeView === 'cockpit'}
                  onClick={() => setActiveView('cockpit')}
                  className="cursor-pointer rounded-sm px-2.5 py-0.5 text-xs font-medium text-secondary hover:text-primary"
                >
                  人才驾驶舱
                </button>
              </div>
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-primary">{greeting}，{user.display_name.split('·').at(-1)}</h1>
          <p className="mt-1.5 text-sm text-secondary">{data.message}</p>
        </div>
        <div className="relative flex shrink-0 items-center gap-3">
          <LumiMascot state={busy ? 'thinking' : 'idle'} size={76} />
          <Link to={ask} className="btn-optical-primary inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-on-accent">
            <Sparkles className="h-4 w-4" />{role === 'employee' ? '向小呱问制度' : '向小呱问数'}<ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </section>
      <div className="col-span-8 grid grid-cols-4 gap-3">
        {data.metrics.map(([label,value,unit,detail,path], i) => {
          const Icon = icons[role][i];
          return <Link key={label} to={path} className={cn(panel,'kpi-card-hover group relative min-w-0 px-3 py-3')}>
            <div className="flex items-center gap-1.5 text-sm font-medium text-secondary">
              <span className={cn('rounded-lg p-1.5',tones[i])}><Icon className="h-4 w-4" /></span>{label}
              <ArrowUpRight className="ml-auto hidden size-4 text-muted xl:block group-hover:text-accent" />
            </div>
            <div className="my-1 flex items-baseline gap-2">
              <span className="text-3xl font-semibold tracking-tight text-primary tabular-nums">{value}</span>
              <span className="text-sm text-secondary">{unit}</span>
            </div>
            <p className="text-xs leading-5 text-secondary">{detail}</p>
          </Link>;
        })}
      </div>
        <section className={cn(panel,'col-span-8 p-5')}>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-primary">{data.title}</h2>
            <Link className="inline-flex items-center gap-1 text-xs font-medium text-accent" to={role==='employee'?'/training':role==='admin'?'/skills':'/talents'}>查看明细<ChevronRight className="h-4 w-4" /></Link>
          </div>
          <div className="mt-3 h-[clamp(13rem,calc(100vh-35rem),30rem)] overflow-y-auto">
            {data.labels.length ? <EChartBox option={option} height={`max(100%, ${data.labels.length * (data.series.length > 1 ? 32 : 21) + 60}px)`} /> :
              <div className="flex h-full items-center justify-center text-sm text-muted">暂无可展示的记录</div>}
          </div>
          <p className="mt-2 border-t border-border pt-3 text-sm text-secondary">{data.note}</p>
        </section>
        <section className={cn(panel,'col-span-4 col-start-9 row-start-1 flex flex-col border-t-2 border-t-accent p-4',
          compactTasks ? 'row-span-2' : 'row-span-3')}>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-primary">{role==='employee'?'学习待办':role==='admin'?'审批与配置':'待办与岗位预警'}</h2>
            <Badge tone="accent">{data.tasks.length + (data.moreApprovals ?? 0)}</Badge>
            {role !== 'employee' && <Link to="/approvals" className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent">审批中心<ChevronRight className="h-4 w-4" /></Link>}
          </div>
          <div className="mt-4 min-h-0 flex-1 basis-0 divide-y divide-border overflow-y-auto">
            {data.tasks.length === 0 && <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted">
              <CheckCheck className="h-8 w-8 text-status-success" />当前没有待办事项</div>}
            {data.tasks.map((task, index) => <Link key={index} to={task.path} className={cn('group flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-elevated', index === 0 && 'bg-accent-subtle')}>
              <div className="min-w-0 flex-1">
                <div title={task.title} className="truncate text-base font-medium text-primary group-hover:text-accent">{task.title}</div>
                <div className="mt-1 text-sm text-secondary">{task.hint}</div>
              </div>
              <Badge tone={task.tag.startsWith('缺') || task.tag==='逾期' ? 'warning' : 'accent'}>{task.tag}</Badge>
              <ChevronRight className="h-4 w-4 text-muted group-hover:text-accent"/>
            </Link>)}
            {Boolean(data.moreApprovals) && <Link className="block py-3 text-sm text-accent" to="/approvals">
              另有 {data.moreApprovals} 项审批，查看全部
            </Link>}
          </div>
        </section>
      <nav aria-label="常用操作" className={cn(panel,'flex gap-4', compactTasks ? 'col-span-4 flex-col p-4' : 'col-span-12 items-center px-5 py-2')}>
        <h2 className={cn("font-semibold text-primary", compactTasks ? "text-lg" : "text-sm")}>常用操作</h2>
        {shortcuts[role].map(path => {
          const Icon = shortcutsIcons[path];
          return <Link key={path} to={path} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-elevated px-3 py-2.5 text-base font-medium text-secondary hover:bg-accent-subtle hover:text-accent">
            <Icon className="h-4 w-4 text-accent" />{APP_NAV_ITEMS.find(n => n.path === path)?.label}
          </Link>;
        })}
      </nav>
    </div>
  );
}
