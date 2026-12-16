import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Building2,
  CalendarRange,
  ChevronRight,
  Clock3,
  Compass,
  FileOutput,
  HelpCircle,
  LineChart,
  PieChart,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LumiMascot } from '@/components/brand/LumiMascot';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildAskDataChartOption } from '@/components/charts/chartOptions';
import { Badge, Button, SkeletonBlock, cn } from '@/components/ui';
import {
  DEFAULT_DASHBOARD_SCOPE,
  DIMENSION_OPTIONS,
  METRIC_LABELS,
  METRIC_OPTIONS,
  POPULATION_OPTIONS,
  analyticsResultToChartPayload,
  describeAnalyticsScope,
  formatDataAsOf,
  formatMetricCell,
  isAuthRevokedCode,
  recommendChartForAnalytics,
  serializeScopeToSearchParams,
  validateAnalyticsScope,
} from '@/pages/analytics/m8Helpers';
import { presentReport } from '@/pages/analytics/presentation';
import { analyticsM8Api } from '@/services/analytics';
import { ApiBusinessError } from '@/services/mockServer';
import type { RecommendedChartType } from '@/types';
import type { AnalyticsResult, AnalyticsScope } from '@/types/analyticsM8';
import type { AuthorizedDepartment } from './overview';

const CHART_TABS: Array<{
  type: RecommendedChartType;
  label: string;
  icon: typeof BarChart3;
}> = [
  { type: 'bar', label: '柱状图', icon: BarChart3 },
  { type: 'pie', label: '饼图', icon: PieChart },
  { type: 'line', label: '折线图', icon: LineChart },
  { type: 'radar', label: '雷达图', icon: Radar },
  { type: 'table', label: '明细表', icon: Table2 },
];

const panel = 'min-w-0 rounded-xl border border-border bg-surface shadow-island';

interface TalentCockpitViewProps {
  departments: AuthorizedDepartment[];
  onBackHome: () => void;
}

export function TalentCockpitView({
  departments,
  onBackHome,
}: TalentCockpitViewProps) {
  const [scope, setScope] = useState<AnalyticsScope>(DEFAULT_DASHBOARD_SCOPE);
  const [draftStartDate, setDraftStartDate] = useState('');
  const [draftEndDate, setDraftEndDate] = useState('');
  const [validationError, setValidationError] = useState('');

  const [result, setResult] = useState<AnalyticsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: number; message: string } | null>(null);
  const [chartType, setChartType] = useState<RecommendedChartType>('bar');
  const [reloadNonce, setReloadNonce] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  const selectedDeptName = useMemo(() => {
    if (!scope.department_id) return null;
    return departments.find((d) => d.dept_id === scope.department_id)?.dept_name ?? null;
  }, [departments, scope.department_id]);

  const fetchMetrics = useCallback((targetScope: AnalyticsScope) => {
    const scopeErr = validateAnalyticsScope(targetScope);
    if (scopeErr) {
      setValidationError(scopeErr);
      return;
    }
    setValidationError('');
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError(null);

    analyticsM8Api
      .getDashboardMetrics(targetScope, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setResult(res);
        setChartType(recommendChartForAnalytics(res));
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        const code = err instanceof ApiBusinessError ? err.code : 50302;
        const message =
          err instanceof ApiBusinessError
            ? err.message
            : '驾驶舱统计服务暂不可用，请稍后重试';
        if (isAuthRevokedCode(code)) {
          // 失权立即清空旧统计、图表与明细
          setResult(null);
        } else if (code === 50302) {
          setResult(null);
        }
        setError({ code, message });
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    fetchMetrics(scope);
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchMetrics, scope, reloadNonce]);

  const applyDateRange = () => {
    const next: AnalyticsScope = {
      ...scope,
      start_date: draftStartDate || null,
      end_date: draftEndDate || null,
    };
    const err = validateAnalyticsScope(next);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError('');
    setScope(next);
  };

  const resetFilters = () => {
    setDraftStartDate('');
    setDraftEndDate('');
    setValidationError('');
    setScope(DEFAULT_DASHBOARD_SCOPE);
  };

  const handleDrillDownDepartment = (deptId: number) => {
    setScope((prev) => ({
      ...prev,
      department_id: deptId,
      dimension: prev.dimension === 'department' ? 'level' : prev.dimension,
    }));
  };

  const handleStepBackDepartment = () => {
    setScope((prev) => ({
      ...prev,
      department_id: null,
      dimension: 'department',
    }));
  };

  const presented = useMemo(() => {
    if (!result || result.status !== 'ready') return null;
    const rawPayload = analyticsResultToChartPayload(result);
    return presentReport(rawPayload);
  }, [result]);

  const chartOption = useMemo(() => {
    if (!presented || chartType === 'table' || presented.payload.rows.length === 0) {
      return null;
    }
    return buildAskDataChartOption(presented.payload, chartType);
  }, [presented, chartType]);

  const activeScope = result?.scope ?? scope;
  const scopeChips = useMemo(
    () => describeAnalyticsScope(activeScope, selectedDeptName),
    [activeScope, selectedDeptName],
  );

  const analyticsLink = useMemo(
    () => `/analytics?${serializeScopeToSearchParams(activeScope)}`,
    [activeScope],
  );

  const totalCell = formatMetricCell(result?.total);
  const denomCell = formatMetricCell(result?.denominator_value);

  return (
    <div className="space-y-4 pb-3" aria-label="人才驾驶舱视图">
      {/* 顶部标题与口径筛选栏 */}
      <section className={cn(panel, 'p-4')}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-secondary hover:bg-accent-subtle hover:text-accent"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回工作台首页
            </button>
            <div>
              <h2 className="text-lg font-semibold text-primary">人才驾驶舱</h2>
              <p className="text-xs text-secondary">
                按授权部门与时间区间下钻六大核心指标，口径、分母与数据时间保持一致
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
              刷新统计
            </Button>
            <Button variant="secondary" size="sm" onClick={resetFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              重置筛选
            </Button>
            <Link
              to={analyticsLink}
              className="btn-optical-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-on-accent"
            >
              <FileOutput className="h-3.5 w-3.5" />
              按当前口径分析并导出
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        {/* 六大统计指标切换 */}
        <div
          role="tablist"
          aria-label="驾驶舱指标选择"
          className="mt-3 flex flex-wrap items-center gap-2"
        >
          {METRIC_OPTIONS.map((item) => {
            const active = scope.metric === item.value;
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setScope((prev) => ({ ...prev, metric: item.value }))}
                className={cn(
                  'cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                  active
                    ? 'border-border-accent bg-accent-subtle text-accent'
                    : 'border-border bg-elevated text-secondary hover:bg-surface hover:text-primary',
                )}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        {/* 部门 / 维度 / 对象 / 时间区间下钻控制 */}
        <div className="mt-3 grid grid-cols-12 gap-3 rounded-lg border border-border bg-elevated p-3">
          <label className="col-span-3 flex flex-col gap-1 text-xs text-secondary">
            <span className="inline-flex items-center gap-1 font-medium">
              <Building2 className="h-3.5 w-3.5 text-accent" />
              授权部门
            </span>
            <select
              aria-label="授权部门筛选"
              value={scope.department_id ?? ''}
              onChange={(e) => {
                const val = e.target.value ? Number(e.target.value) : null;
                setScope((prev) => ({ ...prev, department_id: val }));
              }}
              className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-primary"
            >
              <option value="">全部授权部门</option>
              {departments.map((d) => (
                <option key={d.dept_id} value={d.dept_id}>
                  {d.dept_name}
                </option>
              ))}
            </select>
          </label>

          <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary">
            <span className="font-medium">统计对象</span>
            <select
              aria-label="统计对象筛选"
              value={scope.population ?? 'active'}
              onChange={(e) =>
                setScope((prev) => ({
                  ...prev,
                  population: e.target.value as AnalyticsScope['population'],
                }))
              }
              className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-primary"
            >
              {POPULATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary">
            <span className="font-medium">分组维度</span>
            <select
              aria-label="分组维度筛选"
              value={scope.dimension ?? 'department'}
              onChange={(e) =>
                setScope((prev) => ({
                  ...prev,
                  dimension: e.target.value as AnalyticsScope['dimension'],
                }))
              }
              className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-primary"
            >
              {DIMENSION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <div className="col-span-5 flex items-end gap-2">
            <label className="flex flex-1 flex-col gap-1 text-xs text-secondary">
              <span className="inline-flex items-center gap-1 font-medium">
                <CalendarRange className="h-3.5 w-3.5 text-accent" />
                起始日期
              </span>
              <input
                type="date"
                aria-label="起始日期"
                value={draftStartDate}
                onChange={(e) => setDraftStartDate(e.target.value)}
                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-primary tabular-nums"
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-xs text-secondary">
              <span className="font-medium">结束日期</span>
              <input
                type="date"
                aria-label="结束日期"
                value={draftEndDate}
                onChange={(e) => setDraftEndDate(e.target.value)}
                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-primary tabular-nums"
              />
            </label>
            <Button variant="secondary" size="sm" onClick={applyDateRange}>
              应用时间
            </Button>
          </div>
        </div>

        {validationError && (
          <div
            role="alert"
            className="mt-2.5 flex items-center gap-2 rounded-lg bg-status-danger-bg px-3 py-2 text-xs font-medium text-status-danger"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{validationError}</span>
          </div>
        )}

        {/* 当前下钻面包屑与口径胶囊 */}
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {scope.department_id && (
            <button
              type="button"
              onClick={handleStepBackDepartment}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-accent bg-accent-subtle px-2.5 py-0.5 font-medium text-accent"
            >
              <ArrowLeft className="h-3 w-3" />
              返回全部授权部门
            </button>
          )}
          {scopeChips.map((chip) => (
            <Badge key={chip} tone="neutral">
              {chip}
            </Badge>
          ))}
          {result?.data_as_of && (
            <span className="ml-auto inline-flex items-center gap-1 font-mono text-xs text-muted tabular-nums">
              <Clock3 className="h-3.5 w-3.5" />
              数据截至：{formatDataAsOf(result.data_as_of)}
            </span>
          )}
        </div>
      </section>

      {/* 主体状态区：加载 / 失权 / 不可用 / 澄清 / 空态 / 就绪 */}
      {loading ? (
        <section className={cn(panel, 'p-5')} aria-label="正在加载驾驶舱统计">
          <div className="mb-4 flex items-center gap-3">
            <LumiMascot state="thinking" size={48} showHalo={false} />
            <div>
              <div className="text-sm font-semibold text-primary">
                正在按授权范围汇总「{METRIC_LABELS[scope.metric]}」
              </div>
              <div className="text-xs text-secondary">
                系统正在核验部门范围与统计口径，请稍候…
              </div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <SkeletonBlock className="h-20 rounded-xl" />
            <SkeletonBlock className="h-20 rounded-xl" />
            <SkeletonBlock className="h-20 rounded-xl" />
          </div>
          <SkeletonBlock className="mt-4 h-72 rounded-xl" />
        </section>
      ) : error ? (
        <section
          role="alert"
          className={cn(
            panel,
            'flex flex-wrap items-center gap-4 p-5',
            isAuthRevokedCode(error.code) ? 'bg-status-danger-bg' : 'bg-surface',
          )}
        >
          <LumiMascot state="empty" size={64} showHalo={false} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-status-danger">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                {isAuthRevokedCode(error.code)
                  ? '当前授权范围已变更或权限已失效'
                  : '驾驶舱统计服务暂不可用'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-secondary">
              {error.message}
              {isAuthRevokedCode(error.code)
                ? ' 已自动清空旧统计结果与图表，避免展示越权数据。'
                : ' 后端统计接口接入后将自动展示真实汇总结果，当前不以示例数据替代。'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新获取
            </Button>
            <Link
              to={analyticsLink}
              className="inline-flex items-center gap-1 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent-subtle"
            >
              前往智能分析
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </section>
      ) : !result || result.status === 'unavailable' ? (
        <section className={cn(panel, 'flex flex-col items-center justify-center p-10 text-center')}>
          <LumiMascot state="empty" size={64} showHalo={false} />
          <h3 className="mt-3 text-base font-semibold text-primary">
            当前指标统计暂不可用
          </h3>
          <p className="mt-1 max-w-md text-xs text-secondary">
            所选口径缺少可核验的数据源或统计服务尚未就绪。此状态代表统计不可用，而非数值为 0。
          </p>
          {result?.limitations && result.limitations.length > 0 && (
            <ul className="mt-3 space-y-1 text-xs text-muted">
              {result.limitations.map((item) => (
                <li key={item}>· {item}</li>
              ))}
            </ul>
          )}
        </section>
      ) : result.status === 'clarification_required' ? (
        <section className={cn(panel, 'flex items-start gap-4 bg-status-warning-bg p-5')}>
          <HelpCircle className="mt-0.5 h-5 w-5 shrink-0 text-status-warning" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-status-warning">
              需要补充明确统计口径
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-primary">
              {result.clarification || '当前筛选条件存在歧义，请明确部门、时间范围或统计对象后重试。'}
            </p>
          </div>
        </section>
      ) : result.status === 'empty' ? (
        <section className={cn(panel, 'flex flex-col items-center justify-center p-10 text-center')}>
          <Compass className="h-8 w-8 text-muted" />
          <h3 className="mt-3 text-base font-semibold text-primary">
            当前筛选条件下暂无符合记录
          </h3>
          <p className="mt-1 max-w-md text-xs text-secondary">
            已按您的授权范围完成核验，所选部门与时间段内无匹配记录。可调整时间范围或切换部门重新查询。
          </p>
        </section>
      ) : (
        <>
          {/* 核心统计汇总卡（严格区分未知与 0） */}
          <div className="grid grid-cols-12 gap-3">
            <div className={cn(panel, 'col-span-4 px-4 py-3')}>
              <div className="text-xs text-secondary">统计合计</div>
              <div
                className={cn(
                  'mt-1 font-mono text-2xl font-semibold tabular-nums',
                  totalCell.isUnknown ? 'text-muted' : 'text-primary',
                )}
                title={totalCell.isUnknown ? '数据缺失或未知，非数值 0' : undefined}
              >
                {totalCell.text}
              </div>
              <div className="mt-1 text-xs text-muted">
                {totalCell.isUnknown ? '暂无可用合计值（非 0）' : METRIC_LABELS[activeScope.metric]}
              </div>
            </div>
            <div className={cn(panel, 'col-span-4 px-4 py-3')}>
              <div className="text-xs text-secondary">统计分母</div>
              <div
                className={cn(
                  'mt-1 font-mono text-2xl font-semibold tabular-nums',
                  denomCell.isUnknown ? 'text-muted' : 'text-primary',
                )}
                title={denomCell.isUnknown ? '数据缺失或未知，非数值 0' : undefined}
              >
                {denomCell.text}
              </div>
              <div className="mt-1 text-xs text-muted">
                {activeScope.denominator || '按当前授权范围分母计算'}
              </div>
            </div>
            <div className={cn(panel, 'col-span-4 px-4 py-3')}>
              <div className="text-xs text-secondary">分组条目数</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-primary tabular-nums">
                {presented?.payload.rows.length ?? 0}
              </div>
              <div className="mt-1 text-xs text-muted">
                切换图表类型在本地即时重绘，不触发额外计算
              </div>
            </div>
          </div>

          {/* 图表与明细主浮岛 */}
          <section className={cn(panel, 'p-5')}>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-primary">
                  {METRIC_LABELS[activeScope.metric]} · 统计可视化
                </h3>
                <Badge tone="success">口径一致</Badge>
              </div>
              <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
                {CHART_TABS.map((tab) => {
                  const Icon = tab.icon;
                  const active = chartType === tab.type;
                  return (
                    <button
                      key={tab.type}
                      type="button"
                      onClick={() => setChartType(tab.type)}
                      className={cn(
                        'inline-flex cursor-pointer items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors',
                        active
                          ? 'bg-surface text-accent shadow-xs'
                          : 'text-secondary hover:text-primary',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {chartType !== 'table' && chartOption ? (
              <EChartBox
                key={`cockpit-${chartType}-${result.query_id}`}
                height="20rem"
                option={chartOption}
              />
            ) : null}

            {/* 明细表：明确区分未知与 0，并支持部门行下钻 */}
            {presented && presented.payload.rows.length > 0 && (
              <div className="mt-4 overflow-x-auto rounded-lg border border-border">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated font-semibold text-secondary">
                      {presented.payload.columns.map((col) => (
                        <th key={col} className="px-3 py-2.5">
                          {col}
                        </th>
                      ))}
                      {activeScope.dimension === 'department' && !activeScope.department_id && (
                        <th className="px-3 py-2.5 text-right">下钻操作</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {presented.payload.rows.map((row, idx) => {
                      const rowRecord = row as Record<string, unknown>;
                      const labelVal = String(rowRecord[presented.payload.columns[0]] ?? '');
                      const matchedDept = departments.find((d) => d.dept_name === labelVal);
                      return (
                        <tr key={idx} className="hover:bg-elevated/60">
                          {presented.payload.columns.map((col, colIdx) => {
                            const isPct = /pct|ratio|rate|占比|率/i.test(col);
                            const cell = formatMetricCell(rowRecord[col], isPct);
                            return (
                              <td
                                key={col}
                                className={cn(
                                  'px-3 py-2.5',
                                  colIdx === 0 ? 'font-medium text-primary' : 'font-mono tabular-nums',
                                  cell.isUnknown ? 'text-muted italic' : 'text-primary',
                                )}
                                title={cell.isUnknown ? '数据缺失或未知，非数值 0' : undefined}
                              >
                                {cell.text}
                              </td>
                            );
                          })}
                          {activeScope.dimension === 'department' && !activeScope.department_id && (
                            <td className="px-3 py-2.5 text-right">
                              {matchedDept ? (
                                <button
                                  type="button"
                                  onClick={() => handleDrillDownDepartment(matchedDept.dept_id)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-accent-subtle px-2 py-1 text-xs font-medium text-accent hover:bg-accent hover:text-on-accent"
                                >
                                  下钻部门
                                  <ChevronRight className="h-3 w-3" />
                                </button>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 统计限制与口径说明 */}
            {result.limitations && result.limitations.length > 0 && (
              <div className="mt-3 rounded-lg border border-border bg-elevated px-3.5 py-2.5 text-xs text-secondary">
                <span className="font-semibold text-primary">口径与局限说明：</span>
                {result.limitations.join('；')}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
