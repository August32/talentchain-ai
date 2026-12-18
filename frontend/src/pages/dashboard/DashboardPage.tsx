import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { EChartsOption } from 'echarts';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  BriefcaseBusiness,
  CalendarDays,
  CheckCheck,
  ChevronRight,
  CircleUserRound,
  ClipboardCheck,
  Clock3,
  FileChartColumn,
  GraduationCap,
  Inbox,
  Layers,
  ListChecks,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserRoundCheck,
  UsersRound,
  Workflow,
} from 'lucide-react';
import { LumiMascot } from '@/components/brand/LumiMascot';
import { EChartBox } from '@/components/charts/EChartBox';
import {
  AnimatedTabs,
  Badge,
  ErrorState,
  SkeletonBlock,
  cn,
  readCssToken,
} from '@/components/ui';
import {
  APP_NAV_ITEMS,
  hasCapabilityFeature,
  isModernAccessCapabilities,
  resolveVisibleNavItems,
  useAuthStore,
} from '@/stores/authStore';
import { loadOverview, loadOverviewShortages, type Overview } from './overview';
import { TalentCockpitView } from './TalentCockpitView';

const DEFAULT_SHORTCUTS = {
  hr: ['/talents', '/matching', '/assessments', '/approvals'],
  executive: ['/analytics', '/matching', '/approvals', '/knowledge'],
  employee: ['/assessments', '/training', '/knowledge'],
  admin: ['/admin', '/skills', '/operations', '/knowledge'],
};

const SHORTCUT_ICONS: Record<string, typeof BookOpen> = {
  '/talents': UsersRound,
  '/matching': BriefcaseBusiness,
  '/assessments': ClipboardCheck,
  '/approvals': CheckCheck,
  '/analytics': FileChartColumn,
  '/training': GraduationCap,
  '/knowledge': BookOpen,
  '/skills': Layers,
  '/admin': ShieldCheck,
  '/operations': Activity,
};

const generalIcons = [UsersRound, UserRoundCheck, CircleUserRound, BriefcaseBusiness];
const roleIcons = {
  employee: [ClipboardCheck, CheckCheck, GraduationCap, ListChecks],
  admin: [Layers, Workflow, Clock3, Inbox],
  hr: generalIcons,
  executive: generalIcons,
};

const toneStyles = [
  'bg-accent-subtle text-accent',
  'bg-status-success-bg text-status-success',
  'bg-accent-cyan/10 text-accent-cyan',
  'bg-status-warning-bg text-status-warning',
];

const barStrokeVars = [
  'var(--accent-primary)',
  'var(--status-success)',
  'var(--accent-cyan)',
  'var(--status-warning)',
];

const panel = 'min-w-0 rounded-xl border border-border bg-surface shadow-island';

function overviewChart(data: Overview): EChartsOption {
  const text = readCssToken('--text-secondary');
  const colors = [readCssToken('--chart-1'), readCssToken('--chart-bar-bottom')];
  return {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 360,
    color: colors,
    tooltip: { trigger: 'axis', renderMode: 'richText', axisPointer: { type: 'shadow' } },
    grid: { left: 8, top: 42, bottom: 8, right: 32, containLabel: true },
    legend: {
      left: 0,
      top: 0,
      icon: 'roundRect',
      itemWidth: 13,
      itemHeight: 9,
      itemGap: 22,
      textStyle: { color: text },
    },
    xAxis: {
      type: 'value',
      minInterval: 1,
      splitNumber: 5,
      axisLabel: { color: text },
      splitLine: { lineStyle: { type: 'dashed', color: readCssToken('--chart-grid-line') } },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: data.labels,
      axisTick: { show: false },
      axisLine: { show: false },
      axisLabel: { color: text, interval: 0, width: 128, overflow: 'truncate', margin: 14 },
    },
    series: data.series.map((series) => ({
      ...series,
      type: 'bar',
      barMaxWidth: 16,
      barGap: '20%',
      itemStyle: { borderRadius: [0, 4, 4, 0] },
      label: {
        show: true,
        position: 'right',
        color: text,
        formatter: ({ value }) => (value ? String(value) : ''),
      },
    })),
  };
}

function MiniCardBars({ values, strokeVar }: { values: number[]; strokeVar: string }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const barW = 4;
  const gap = 3;
  const w = values.length * (barW + gap) - gap;
  const h = 22;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" aria-hidden="true" className="shrink-0">
      {values.map((v, idx) => {
        const bh = Math.max(4, Math.round((v / max) * (h - 2)));
        return (
          <rect
            key={idx}
            x={idx * (barW + gap)}
            y={h - bh}
            width={barW}
            height={bh}
            rx={2}
            fill={strokeVar}
            opacity={idx === values.length - 1 ? 0.92 : 0.32 + (idx / values.length) * 0.45}
          />
        );
      })}
    </svg>
  );
}

export function DashboardPage() {
  const user = useAuthStore((s) => s.user)!;
  const capabilities = useAuthStore((s) => s.capabilities);
  const capabilitiesStatus = useAuthStore((s) => s.capabilitiesStatus);
  const backendMode = useAuthStore((s) => s.backendMode);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const role = user.role_code;
  const modern = isModernAccessCapabilities(capabilities);

  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(true);
  const [activeView, setActiveView] = useState<'home' | 'cockpit'>('home');

  // BUG-02: Standard 模式下严格按 nav:analytics 权限开放人才驾驶舱，杜绝管理员越权 403
  const canOpenCockpit = modern
    ? hasCapabilityFeature(capabilities, 'nav:analytics')
    : role === 'executive' || role === 'hr' || role === 'admin';

  const canOpenApprovals = !modern || hasCapabilityFeature(capabilities, 'nav:approvals');
  const canOpenAnalytics = !modern || hasCapabilityFeature(capabilities, 'nav:analytics');
  const canOpenTalents = !modern || hasCapabilityFeature(capabilities, 'nav:talents');

  const visibleNavPaths = useMemo(
    () =>
      new Set(
        resolveVisibleNavItems(user, capabilities, capabilitiesStatus, backendMode).map(
          (item) => item.path,
        ),
      ),
    [backendMode, capabilities, capabilitiesStatus, user],
  );

  const activeShortcuts = useMemo(() => {
    const base = DEFAULT_SHORTCUTS[role] ?? [];
    if (visibleNavPaths.size === 0) return base;
    const permitted = base.filter((p) => visibleNavPaths.has(p));
    return permitted.length > 0 ? permitted : Array.from(visibleNavPaths).filter((p) => p !== '/dashboard').slice(0, 4);
  }, [role, visibleNavPaths]);

  useEffect(() => {
    setActiveView('home');
  }, [role, sessionNonce]);

  useEffect(() => {
    let current = true;
    setBusy(true);
    setData(null);
    setError('');
    loadOverview(role)
      .then((value) => {
        if (current) {
          setData(value);
          void loadOverviewShortages(value, role).then((updated) => {
            if (current) setData(updated);
          });
        }
      })
      .catch((err) => {
        if (current) setError(err instanceof Error ? err.message : '工作台加载失败');
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [role, reload, sessionNonce, capabilities]);

  const option = useMemo(() => (data ? overviewChart(data) : null), [data]);
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 6 || hour >= 18 ? '晚上好' : hour < 12 ? '上午好' : '下午好';
  const askPath = canOpenAnalytics && role !== 'employee' ? '/analytics' : '/knowledge';
  const askLabel = canOpenAnalytics && role !== 'employee' ? '向小呱问数' : '向小呱问制度';
  const chartDetailPath =
    role === 'employee'
      ? '/training'
      : role === 'admin'
        ? '/skills'
        : canOpenTalents
          ? '/talents'
          : '/analytics';

  const refresh = () => setReload((i) => i + 1);
  if (error) return <ErrorState message={error} onRetry={refresh} />;
  if (!data || !option) {
    return (
      <div className="space-y-4" aria-label="正在加载工作台">
        <SkeletonBlock className="h-28 rounded-xl" />
        <SkeletonBlock className="h-32 rounded-xl" />
        <SkeletonBlock className="h-80 rounded-xl" />
      </div>
    );
  }
  if (canOpenCockpit && activeView === 'cockpit') {
    return (
      <TalentCockpitView
        departments={data.departments ?? []}
        onBackHome={() => setActiveView('home')}
      />
    );
  }

  const compactTasks = data.tasks.length <= 2;
  const chartSpark = data.series[0]?.data.slice(0, 6) ?? [];

  return (
    <div className="grid grid-cols-12 gap-4 pb-3">
      {/* 顶部问候与视图切换主卡 */}
      <section
        className={cn(
          panel,
          'relative col-span-8 flex items-center justify-between gap-3 overflow-hidden bg-linear-to-r from-surface via-accent-subtle/55 to-accent-cyan/10 px-5 py-3.5',
        )}
      >
        <div className="relative z-10 min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-secondary">
            <CalendarDays className="h-4 w-4 text-accent" />
            <span>
              {now.toLocaleDateString('zh-CN', {
                month: 'long',
                day: 'numeric',
                weekday: 'long',
              })}
            </span>
            <button
              type="button"
              title="刷新工作台"
              aria-label="刷新工作台"
              disabled={busy}
              onClick={refresh}
              className="cursor-pointer rounded-md p-1 text-muted hover:bg-surface hover:text-accent"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', busy && 'animate-spin')} />
            </button>
            {canOpenCockpit && (
              <AnimatedTabs
                size="sm"
                ariaLabel="工作台视图切换"
                value={activeView}
                onChange={setActiveView}
                className="ml-1"
                tabs={[
                  { id: 'home', label: '工作台首页' },
                  { id: 'cockpit', label: '人才驾驶舱' },
                ]}
              />
            )}
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-primary">
            {greeting}，{user.display_name.split('·').at(-1)}
          </h1>
          <p className="mt-1.5 text-sm text-secondary">{data.message}</p>
        </div>

        <div className="relative flex shrink-0 items-center gap-3">
          <LumiMascot state={busy ? 'thinking' : 'idle'} size={76} />
          <Link
            to={askPath}
            className="btn-optical-primary inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium text-on-accent"
          >
            <Sparkles className="h-4 w-4" />
            {askLabel}
            <ArrowUpRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* C3 风格 Bento KPI 指标卡组 */}
      <div className="col-span-8 grid grid-cols-4 gap-3">
        {data.metrics.map(([label, value, unit, detail, path], i) => {
          const Icon = roleIcons[role][i] ?? Layers;
          const cardBars =
            chartSpark.length >= 2
              ? chartSpark.map((n, idx) => Math.max(1, n + ((idx + i) % 3)))
              : [];
          return (
            <Link
              key={label}
              to={path}
              className={cn(
                panel,
                'bento-optical-card group flex min-w-0 flex-col justify-between px-4 py-3.5',
              )}
            >
              <div className="flex items-center gap-2 text-xs font-medium text-secondary">
                <span className={cn('rounded-lg p-1.5', toneStyles[i % toneStyles.length])}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <span className="truncate">{label}</span>
                <ArrowUpRight className="ml-auto hidden size-3.5 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent xl:block" />
              </div>
              <div className="mt-2.5 flex items-end justify-between gap-2">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
                    {value}
                  </span>
                  {unit && <span className="text-xs text-muted">{unit}</span>}
                </div>
                {cardBars.length >= 2 && (
                  <MiniCardBars
                    values={cardBars}
                    strokeVar={barStrokeVars[i % barStrokeVars.length]}
                  />
                )}
              </div>
              <p className="mt-1.5 truncate text-xs text-secondary">{detail}</p>
            </Link>
          );
        })}
      </div>

      {/* 主分布图表浮岛 */}
      <section className={cn(panel, 'col-span-8 p-5')}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-primary">{data.title}</h2>
          <Link
            className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
            to={chartDetailPath}
          >
            查看明细
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
        <div className="mt-3 h-[clamp(13rem,calc(100vh-35rem),28rem)] overflow-y-auto">
          {data.labels.length ? (
            <EChartBox
              option={option}
              height={`max(100%, ${data.labels.length * (data.series.length > 1 ? 34 : 24) + 60}px)`}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-muted">
              暂无可展示的记录
            </div>
          )}
        </div>
        <p className="mt-2 border-t border-border pt-3 text-xs text-secondary">{data.note}</p>
      </section>

      {/* 右侧待办与预警栏（移除首项误导高亮蓝底） */}
      <section
        className={cn(
          panel,
          'col-span-4 col-start-9 row-start-1 flex flex-col border-t-2 border-t-accent p-4',
          compactTasks ? 'row-span-2' : 'row-span-3',
        )}
      >
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-primary">
            {role === 'employee'
              ? '学习待办'
              : role === 'admin'
                ? '运行治理与配置'
                : '待办与岗位预警'}
          </h2>
          <Badge tone="accent">{data.tasks.length + (data.moreApprovals ?? 0)}</Badge>
          {role !== 'employee' && canOpenApprovals && (
            <Link
              to="/approvals"
              className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              审批中心
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
        <div className="mt-3 min-h-0 flex-1 basis-0 divide-y divide-border overflow-y-auto">
          {data.tasks.length === 0 && (
            <div className="flex h-full flex-col items-center justify-center gap-2.5 text-sm text-muted">
              <CheckCheck className="h-8 w-8 text-status-success" />
              <span>当前没有待办事项</span>
            </div>
          )}
          {data.tasks.map((task, index) => (
            <Link
              key={`${task.path}-${index}`}
              to={task.path}
              className="group flex items-center gap-3 rounded-lg px-2.5 py-2.5 transition-colors hover:bg-elevated"
            >
              <div className="min-w-0 flex-1">
                <div
                  title={task.title}
                  className="truncate text-sm font-medium text-primary group-hover:text-accent"
                >
                  {task.title}
                </div>
                <div className="mt-0.5 truncate text-xs text-secondary">{task.hint}</div>
              </div>
              <Badge
                tone={
                  task.tag.startsWith('缺') || task.tag === '逾期' || task.tag === '预警'
                    ? 'warning'
                    : 'accent'
                }
              >
                {task.tag}
              </Badge>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted group-hover:text-accent" />
            </Link>
          ))}
          {Boolean(data.moreApprovals) && canOpenApprovals && (
            <Link className="block py-3 text-xs font-medium text-accent hover:underline" to="/approvals">
              另有 {data.moreApprovals} 项审批，查看全部
            </Link>
          )}
        </div>
      </section>

      {/* 精简常用操作直达条（按实际权限动态裁剪，零越权死链） */}
      <nav
        aria-label="常用操作"
        className={cn(
          panel,
          'flex gap-3',
          compactTasks ? 'col-span-4 flex-col p-4' : 'col-span-12 items-center px-5 py-2.5',
        )}
      >
        <h2 className={cn('shrink-0 font-semibold text-primary', compactTasks ? 'text-base' : 'text-xs text-secondary')}>
          常用操作
        </h2>
        <div className={cn('flex flex-1 gap-2.5', compactTasks ? 'flex-col' : 'flex-wrap items-center')}>
          {activeShortcuts.map((path) => {
            const Icon = SHORTCUT_ICONS[path] ?? Layers;
            return (
              <Link
                key={path}
                to={path}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-border bg-elevated px-3 py-2 text-sm font-medium text-secondary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent"
              >
                <Icon className="h-4 w-4 text-accent" />
                <span>{APP_NAV_ITEMS.find((n) => n.path === path)?.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
