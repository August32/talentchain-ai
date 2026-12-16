import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import type { EChartsOption } from 'echarts';
import { BookOpen, ShieldAlert, ShieldCheck } from 'lucide-react';
import { EChartBox } from '@/components/charts/EChartBox';
import { Badge, ErrorState, SkeletonBlock, readCssToken } from '@/components/ui';
import { talentApi } from '@/services/api';
import {
  alignComparisonWithEvidence,
  classifyTalentError,
  formatEvidenceSourceLabel,
  talentsM6Api,
  type AlignedComparisonView,
  type VerifiedProfileSnapshot,
} from '@/services/talents';
import type { TalentDetailOut } from '@/types';
import { TalentLocalGraphPanel } from './TalentLocalGraphPanel';
import { canCompare } from './scores';

const colors = ['--chart-1', '--chart-4', '--chart-3'];
const tabClass = 'cursor-pointer rounded-md px-4 py-2 text-sm font-medium text-secondary hover:text-accent focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-surface data-[state=active]:text-accent data-[state=active]:shadow-xs';
const panel = 'min-w-0 rounded-xl border border-border bg-surface p-4';
const heading = 'text-base font-semibold text-primary';
const dash = '—';

function radar(view: AlignedComparisonView, names: string[]): EChartsOption {
  const line = readCssToken('--chart-grid-line');
  return {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 400,
    tooltip: { trigger: 'item', renderMode: 'richText', confine: true },
    legend: { bottom: 0, type: 'scroll' },
    radar: {
      indicator: view.dimensions.map((name) => ({ name, max: 100 })),
      radius: '65%',
      center: ['50%', '45%'],
      axisName: { color: readCssToken('--text-secondary') },
      splitLine: { lineStyle: { color: line } },
      axisLine: { lineStyle: { color: line } },
      splitArea: {
        areaStyle: {
          color: [readCssToken('--bg-surface'), readCssToken('--bg-elevated')],
        },
      },
    },
    series: [
      {
        type: 'radar',
        data: names.flatMap((name, i) =>
          view.complete[i]
            ? [
                {
                  name,
                  value: view.rows.map((row) => row.cells[i].score!),
                  symbol: ['circle', 'diamond', 'rect'][i],
                  symbolSize: 6,
                  itemStyle: { color: readCssToken(colors[i]) },
                  lineStyle: {
                    width: 2,
                    type: i === 1 ? ('dashed' as const) : ('solid' as const),
                  },
                  areaStyle: { opacity: 0.1 },
                },
              ]
            : [],
        ),
      },
    ],
  };
}

function Skills({ items }: { items?: string[] }) {
  return items?.length ? (
    <div className="flex flex-wrap gap-1.5">
      {[...new Set(items)].map((item) => (
        <Badge
          key={item}
          tone="accent"
          className="max-w-full whitespace-normal break-all"
        >
          {item}
        </Badge>
      ))}
    </div>
  ) : (
    <>暂无记录</>
  );
}

const fields: [string, (p: TalentDetailOut) => ReactNode][] = [
  [
    '岗位',
    (p) => (
      <>
        {p.job_name || '待定岗'}
        <div className="mt-1 text-xs text-secondary">
          {p.dept_name || '未分配部门'}
        </div>
      </>
    ),
  ],
  [
    '职级与经验',
    (p) => [p.talent_level, p.work_years + ' 年', p.highest_education].join(' · '),
  ],
  ['专业技能', (p) => <Skills items={p.profile_tags?.skills} />],
  [
    '工作经历',
    (p) =>
      p.work_experiences.length
        ? p.work_experiences.map((w, i) => (
            <div key={i} className="mb-2 last:mb-0">
              {w.company} · {w.title}
              <div className="text-xs text-secondary">{w.period}</div>
              {w.highlights && <p className="mt-1 text-secondary">{w.highlights}</p>}
            </div>
          ))
        : '暂无记录',
  ],
  [
    '项目经历',
    (p) =>
      p.project_experiences.length
        ? p.project_experiences.map((project, i) => (
            <div key={i} className="mb-2 last:mb-0">
              {project.name} · {project.role}
              <p className="mt-1 text-secondary">{project.summary}</p>
            </div>
          ))
        : '暂无记录',
  ],
  ['推荐岗位', (p) => <Skills items={p.profile_tags?.fit_positions} />],
];

function Comparison({
  people,
  snapshotsById,
  historyStatusNote,
}: {
  people: TalentDetailOut[];
  snapshotsById: Record<number, VerifiedProfileSnapshot | null>;
  historyStatusNote: string | null;
}) {
  const [selectedDimension, setSelectedDimension] = useState<string | null>(null);

  const { names, view, option } = useMemo(() => {
    const names = people.map((p) =>
      people.some((other) => other.id !== p.id && other.full_name === p.full_name)
        ? p.full_name + ' #' + p.id
        : p.full_name,
    );
    const view = alignComparisonWithEvidence(
      people.map((p, idx) => ({
        id: p.id,
        name: names[idx],
        radarScores: p.radar_scores,
        latestSnapshot: snapshotsById[p.id] ?? null,
      })),
    );
    return { names, view, option: radar(view, names) };
  }, [people, snapshotsById]);

  const activeDimRow = useMemo(() => {
    if (!view.rows.length) return null;
    if (selectedDimension) {
      return (
        view.rows.find((r) => r.dimension === selectedDimension) ?? view.rows[0]
      );
    }
    return view.rows[0];
  }, [selectedDimension, view.rows]);

  const canPlot = view.complete.filter(Boolean).length >= 2;
  const namesRow = names.map((name, i) => (
    <th
      key={people[i].id}
      scope="col"
      className="break-all px-2 py-2 text-left font-semibold text-primary"
    >
      <span
        className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
        style={{ backgroundColor: 'var(' + colors[i] + ')' }}
      />
      {name}
    </th>
  ));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-5 gap-4">
        <section className={panel + ' col-span-2 flex flex-col'}>
          <h3 className={heading}>六维能力对比</h3>
          {canPlot ? (
            <EChartBox option={option} height="21rem" />
          ) : (
            <p className="my-auto py-8 text-center text-sm text-secondary">
              至少两份档案具备相同的六维评分后可叠加展示。
            </p>
          )}
          {canPlot && !view.complete.every(Boolean) && (
            <p className="mt-2 text-xs text-secondary">
              雷达图仅展示评分完整的档案，未评分维度保持留空。
            </p>
          )}
        </section>

        <section className={panel + ' col-span-3'}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className={heading}>分项评分与逐人依据</h3>
            <span className="text-xs text-secondary">
              满分 100 · 点击维度行核对逐人来源证据
            </span>
          </div>

          {historyStatusNote && (
            <p className="mb-2.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs text-secondary">
              {historyStatusNote}
            </p>
          )}

          <table className="w-full table-fixed text-left text-sm tabular-nums">
            <thead className="sticky top-0 z-10 bg-elevated text-secondary">
              <tr>
                <th className="w-24 px-2">能力维度</th>
                {namesRow}
                <th className="w-14">差值</th>
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => {
                const isSelected = activeDimRow?.dimension === row.dimension;
                return (
                  <tr
                    key={row.dimension}
                    onClick={() => setSelectedDimension(row.dimension)}
                    className={
                      isSelected
                        ? 'cursor-pointer border-b border-border bg-accent-subtle/40'
                        : 'cursor-pointer border-b border-border hover:bg-elevated/60'
                    }
                  >
                    <th
                      scope="row"
                      className="break-all px-2 py-2.5 font-medium text-secondary"
                    >
                      {row.dimension}
                    </th>
                    {row.cells.map((cell) => {
                      const isMax =
                        Boolean(row.difference) &&
                        cell.score !== null &&
                        cell.score === row.maxScore;
                      return (
                        <td
                          key={cell.talentId}
                          className={
                            isMax
                              ? 'bg-accent-subtle px-2 font-bold text-accent'
                              : 'px-2 font-semibold text-primary'
                          }
                        >
                          <div className="flex items-center gap-1.5">
                            <span>{cell.score ?? dash}</span>
                            {cell.evidence.length > 0 && (
                              <span
                                title={`已核验 ${cell.evidence.length} 条同人证据`}
                                className="inline-flex items-center rounded-sm bg-status-success-bg px-1 py-0.5 text-[10px] font-medium text-status-success"
                              >
                                {cell.evidence.length}据
                              </span>
                            )}
                          </div>
                        </td>
                      );
                    })}
                    <td
                      className={
                        row.difference
                          ? 'font-semibold text-accent'
                          : 'text-secondary'
                      }
                    >
                      {row.difference ?? dash}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-accent-subtle text-accent">
              <tr>
                <th className="px-2 py-2.5">六维均分</th>
                {view.averages.map((avg, idx) => (
                  <td key={people[idx].id} className="px-2 font-semibold">
                    {avg ?? dash}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>

          {!view.complete.every(Boolean) && (
            <p className="mt-3 text-xs text-secondary">
              缺失评分或缺少同人来源依据的维度以「—」留空，该项不计算差值。
            </p>
          )}
        </section>
      </div>

      {/* 逐人对齐的分数来源核验区 */}
      {activeDimRow && (
        <section className={panel}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-accent" />
              <h3 className={heading}>
                「{activeDimRow.dimension}」分数来源逐人核验
              </h3>
            </div>
            <span className="text-xs text-secondary">
              严格按本人档案、测评与培养来源一一对应，禁止跨人混用
            </span>
          </div>

          <div
            className={
              people.length === 3
                ? 'grid grid-cols-3 gap-3'
                : 'grid grid-cols-2 gap-3'
            }
          >
            {activeDimRow.cells.map((cell, idx) => {
              const person = people[idx];
              const snapshot = snapshotsById[person.id];
              return (
                <div
                  key={person.id}
                  className="space-y-2 rounded-xl border border-border bg-elevated p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: 'var(' + colors[idx] + ')' }}
                      />
                      {names[idx]}
                    </span>
                    {cell.score !== null ? (
                      <span className="inline-flex items-center gap-1 font-mono font-bold text-accent tabular-nums">
                        {cell.evidence.length > 0 && (
                          <ShieldCheck className="h-3.5 w-3.5 text-status-success" />
                        )}
                        {cell.score} 分
                      </span>
                    ) : (
                      <Badge tone="neutral">未评分</Badge>
                    )}
                  </div>

                  {snapshot && (
                    <div className="font-mono text-[11px] text-muted tabular-nums">
                      画像快照 v{snapshot.version_no}
                    </div>
                  )}

                  {cell.unverifiedReason && (
                    <p className="rounded-md bg-status-warning-bg px-2 py-1 text-[11px] text-status-warning">
                      {cell.unverifiedReason}
                    </p>
                  )}

                  {cell.evidence.length > 0 ? (
                    <div className="space-y-1.5">
                      {cell.evidence.map((ev, evIdx) => (
                        <div
                          key={`${ev.source_type}-${ev.source_id}-${ev.source_version}-${evIdx}`}
                          className="rounded-lg border border-border bg-surface p-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="accent">
                              {formatEvidenceSourceLabel(ev.source_type)}
                            </Badge>
                            <span className="font-medium text-primary">
                              {ev.label}
                            </span>
                            <Badge
                              tone="neutral"
                              className="font-mono tabular-nums"
                            >
                              v{ev.source_version}
                            </Badge>
                            {ev.page !== null && ev.page !== undefined && (
                              <span className="text-[11px] text-muted">
                                第 {ev.page} 页
                              </span>
                            )}
                          </div>
                          <p className="mt-1 leading-relaxed text-secondary">
                            {ev.excerpt}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted">
                      {cell.fromSnapshot
                        ? '该维度暂无同人来源证据，未填写分值。'
                        : '当前展示基础画像分值，逐维来源证据待画像历史接口联调后补充。'}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className={panel}>
        <h3 className={heading}>履历与技能</h3>
        <table className="mt-3 w-full table-fixed text-sm leading-relaxed">
          <thead className="sticky top-0 z-10 bg-elevated shadow-xs">
            <tr>
              <th className="w-28 px-2 text-left text-secondary">档案信息</th>
              {namesRow}
            </tr>
          </thead>
          <tbody>
            {fields.map(([title, render]) => (
              <tr key={title} className="border-t border-border align-top">
                <th
                  scope="row"
                  className="px-2 py-3 text-left font-medium text-secondary"
                >
                  {title}
                </th>
                {people.map((p) => (
                  <td
                    key={p.id}
                    className="break-words px-2 py-3 text-primary"
                  >
                    {render(p)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function ComparisonTabs({
  ids,
  children,
}: {
  ids: number[];
  children: ReactNode;
}) {
  const [people, setPeople] = useState<TalentDetailOut[]>([]);
  const [snapshotsById, setSnapshotsById] = useState<
    Record<number, VerifiedProfileSnapshot | null>
  >({});
  const [historyStatusNote, setHistoryStatusNote] = useState<string | null>(
    null,
  );
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setAuthRevokedMsg(null);
    setHistoryStatusNote(null);

    Promise.all(ids.map((id) => talentApi.getDetail(id)))
      .then(async (records) => {
        if (!current) return;
        if (records.some((record, i) => record.id !== ids[i])) {
          throw new Error('档案不匹配');
        }
        setPeople(records);

        const histResults = await Promise.allSettled(
          records.map((rec) => talentsM6Api.getProfileHistory(rec.id)),
        );
        if (!current) return;

        const nextMap: Record<number, VerifiedProfileSnapshot | null> = {};
        let anyNotConnected = false;
        let revoked: string | null = null;

        histResults.forEach((res, idx) => {
          const id = records[idx].id;
          if (res.status === 'fulfilled') {
            nextMap[id] = res.value[0] ?? null;
          } else {
            nextMap[id] = null;
            const classified = classifyTalentError(res.reason);
            if (
              classified.kind === 'forbidden' ||
              classified.kind === 'unauthorized'
            ) {
              revoked = revoked ?? classified.message;
            } else if (classified.kind === 'not_found') {
              anyNotConnected = true;
            }
          }
        });

        if (revoked) {
          setPeople([]);
          setSnapshotsById({});
          setAuthRevokedMsg(revoked);
          return;
        }

        setSnapshotsById(nextMap);
        if (anyNotConnected) {
          setHistoryStatusNote(
            '画像历史证据接口尚未全部接通，当前先展示已同步的基础评分，联调后自动展示逐项来源证据。',
          );
        }
      })
      .catch((err) => {
        if (!current) return;
        const classified = classifyTalentError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          setPeople([]);
          setSnapshotsById({});
          setAuthRevokedMsg(classified.message);
        } else {
          setFailed(true);
        }
      });
    return () => {
      current = false;
    };
  }, [ids, retry]);

  const graphTargets = useMemo(
    () => people.map((p) => ({ id: p.id, name: p.full_name })),
    [people],
  );

  return (
    <Tabs.Root defaultValue="compare" className="space-y-4">
      <Tabs.List
        aria-label="多人画像"
        className="flex w-fit gap-1 rounded-lg bg-elevated p-1"
      >
        <Tabs.Trigger className={tabClass} value="compare">
          画像对比
        </Tabs.Trigger>
        <Tabs.Trigger className={tabClass} value="graph">
          局部关系图
        </Tabs.Trigger>
        <Tabs.Trigger className={tabClass} value="analysis">
          AI 对比研判
        </Tabs.Trigger>
      </Tabs.List>

      <Tabs.Content value="compare">
        {authRevokedMsg ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">权限重验未通过 · 对比档案已隐藏</div>
              <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
            </div>
          </div>
        ) : failed ? (
          <ErrorState
            message="部分档案无法读取，请重试或重新勾选人才"
            onRetry={() => {
              setFailed(false);
              setRetry((n) => n + 1);
            }}
          />
        ) : people.length ? (
          <Comparison
            people={people}
            snapshotsById={snapshotsById}
            historyStatusNote={historyStatusNote}
          />
        ) : (
          <div aria-label="正在加载对比档案" className="space-y-4">
            <SkeletonBlock className="h-72 rounded-xl" />
            <SkeletonBlock className="h-40 rounded-xl" />
          </div>
        )}
      </Tabs.Content>

      <Tabs.Content value="graph">
        {authRevokedMsg ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">权限重验未通过 · 局部图已隐藏</div>
              <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
            </div>
          </div>
        ) : people.length ? (
          <TalentLocalGraphPanel targets={graphTargets} />
        ) : (
          <div aria-label="正在加载对比图谱" className="space-y-4">
            <SkeletonBlock className="h-72 rounded-xl" />
          </div>
        )}
      </Tabs.Content>

      <Tabs.Content value="analysis">{children}</Tabs.Content>
    </Tabs.Root>
  );
}

export function TalentComparison({
  ids,
  children,
}: {
  ids: number[];
  children: ReactNode;
}) {
  return canCompare(ids.length) ? (
    <ComparisonTabs key={ids.join('-')} ids={ids}>
      {children}
    </ComparisonTabs>
  ) : (
    children
  );
}
