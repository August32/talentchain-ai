import { useEffect, useMemo, useState, type ReactNode } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import type { EChartsOption } from 'echarts';
import { EChartBox } from '@/components/charts/EChartBox';
import { Badge, ErrorState, SkeletonBlock, readCssToken } from '@/components/ui';
import { talentApi } from '@/services/api';
import type { TalentDetailOut } from '@/types';
import { alignScores, canCompare, computeAvgRadar } from './scores';

const colors = ['--chart-1', '--chart-4', '--chart-3'];
const tabClass = 'cursor-pointer rounded-md px-4 py-2 text-sm font-medium text-secondary hover:text-accent focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-surface data-[state=active]:text-accent data-[state=active]:shadow-xs';
const panel = 'min-w-0 rounded-xl border border-border bg-surface p-4';
const heading = 'text-base font-semibold text-primary';
const dash = '—';

function radar(view: ReturnType<typeof alignScores>, names: string[]): EChartsOption {
  const line = readCssToken('--chart-grid-line');
  return {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 400,
    tooltip: {trigger: 'item', renderMode: 'richText', confine: true},
    legend: {bottom: 0, type: 'scroll'},
    radar: {
      indicator: view.dimensions.map(name => ({name, max:100})),
      radius: '65%', center: ['50%', '45%'],
      axisName: {color: readCssToken('--text-secondary')},
      splitLine: {lineStyle: {color:line}}, axisLine: {lineStyle: {color:line}},
      splitArea: {areaStyle: {color:[readCssToken('--bg-surface'),readCssToken('--bg-elevated')]}},
    },
    series: [{
      type: 'radar',
      data: names.flatMap((name,i) => view.complete[i] ? [{
        name, value: view.rows.map(row => row.values[i]!),
        symbol: ['circle','diamond','rect'][i], symbolSize: 6,
        itemStyle: {color:readCssToken(colors[i])},
        lineStyle: {width:2, type: i === 1 ? 'dashed' as const : 'solid' as const},
        areaStyle: {opacity:0.10},
      }] : []),
    }],
  };
}

function Skills({ items }: { items?: string[] }) {
  return items?.length ? <div className="flex flex-wrap gap-1.5">
    {[...new Set(items)].map(item => <Badge key={item} tone="accent" className="max-w-full whitespace-normal break-all">{item}</Badge>)}
  </div> : <>暂无记录</>;
}

const fields: [string, (p:TalentDetailOut) => ReactNode][] = [
  ['岗位', p => <>{p.job_name || '待定岗'}<div className="mt-1 text-xs text-secondary">{p.dept_name || '未分配部门'}</div></>],
  ['职级与经验', p => [p.talent_level, p.work_years + ' 年', p.highest_education].join(' · ')],
  ['专业技能', p => <Skills items={p.profile_tags?.skills}/>],
  ['工作经历', p => p.work_experiences.length ? p.work_experiences.map((w,i) =>
    <div key={i} className="mb-2 last:mb-0">{w.company} · {w.title}
      <div className="text-xs text-secondary">{w.period}</div>
      {w.highlights && <p className="mt-1 text-secondary">{w.highlights}</p>}</div>) : '暂无记录'],
  ['项目经历', p => p.project_experiences.length ? p.project_experiences.map((project,i) =>
    <div key={i} className="mb-2 last:mb-0">{project.name} · {project.role}
      <p className="mt-1 text-secondary">{project.summary}</p></div>) : '暂无记录'],
  ['推荐岗位', p => <Skills items={p.profile_tags?.fit_positions}/>],
];

function Comparison({ people }: { people: TalentDetailOut[] }) {
  const {names,view,option} = useMemo(() => {
    const names = people.map(p => people.some(other => other.id !== p.id && other.full_name === p.full_name)
      ? p.full_name + ' #' + p.id : p.full_name);
    const view = alignScores(people.map(p => p.radar_scores));
    return {names,view,option:radar(view,names)};
  }, [people]);
  const canPlot = view.complete.filter(Boolean).length >= 2;
  const namesRow = names.map((name,i) => <th key={people[i].id} scope="col" className="break-all px-2 py-2 text-left font-semibold text-primary">
    <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{backgroundColor:'var(' + colors[i] + ')'}}/>{name}
  </th>);
  return <div className="space-y-4">
    <div className="grid grid-cols-5 gap-4">
      <section className={panel + ' col-span-2 flex flex-col'}>
        <h3 className={heading}>六维能力对比</h3>
        {canPlot ? <EChartBox option={option} height="21rem"/> :
          <p className="my-auto py-8 text-center text-sm text-secondary">至少两份档案具备相同的六维评分后可叠加展示。</p>}
        {canPlot && !view.complete.every(Boolean) && <p className="mt-2 text-xs text-secondary">雷达图仅展示评分完整的档案。</p>}
      </section>
      <section className={panel + ' col-span-3'}>
        <div className="mb-2 flex items-center justify-between">
          <h3 className={heading}>分项评分</h3><span className="text-xs text-secondary">满分 100 · 蓝底标出有差异项的最高分</span>
        </div>
        <table className="w-full table-fixed text-left text-sm tabular-nums">
          <thead className="sticky top-0 z-10 bg-elevated text-secondary"><tr><th className="w-24 px-2">能力维度</th>{namesRow}<th className="w-14">差值</th></tr></thead>
          <tbody>{view.rows.map(row => <tr key={row.name} className="border-b border-border">
            <th scope="row" className="break-all px-2 py-2.5 font-medium text-secondary">{row.name}</th>
            {row.values.map((value,i) => <td key={people[i].id} className={row.difference && value === Math.max(...row.values.map(v => v ?? 0))
              ? 'bg-accent-subtle px-2 font-bold text-accent' : 'px-2 font-semibold text-primary'}>{value ?? dash}</td>)}
            <td className={row.difference ? 'font-semibold text-accent' : 'text-secondary'}>{row.difference ?? dash}</td>
          </tr>)}</tbody>
          <tfoot className="bg-accent-subtle text-accent"><tr><th className="px-2 py-2.5">六维均分</th>
            {people.map(p => <td key={p.id} className="px-2 font-semibold">{computeAvgRadar(p.radar_scores) ?? dash}</td>)}<td/></tr></tfoot>
        </table>
        {!view.complete.every(Boolean) && <p className="mt-3 text-xs text-secondary">缺失评分以「—」显示，该项不计算差值。</p>}
      </section>
    </div>
    <section className={panel}>
      <h3 className={heading}>履历与技能</h3>
      <table className="mt-3 w-full table-fixed text-sm leading-relaxed">
        <thead className="sticky top-0 z-10 bg-elevated shadow-xs"><tr><th className="w-28 px-2 text-left text-secondary">档案信息</th>{namesRow}</tr></thead>
        <tbody>{fields.map(([title,render]) => <tr key={title} className="border-t border-border align-top">
          <th scope="row" className="px-2 py-3 text-left font-medium text-secondary">{title}</th>
          {people.map(p => <td key={p.id} className="break-words px-2 py-3 text-primary">{render(p)}</td>)}
        </tr>)}</tbody>
      </table>
    </section>
  </div>;
}

function ComparisonTabs({ids,children}: {ids:number[];children:ReactNode}) {
  const [people, setPeople] = useState<TalentDetailOut[]>([]);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    Promise.all(ids.map(id => talentApi.getDetail(id))).then(records => {
      if (!current) return;
      if (records.some((record,i) => record.id !== ids[i])) throw new Error('档案不匹配');
      setPeople(records);
    }).catch(() => {if (current) setFailed(true);});
    return () => {current = false;};
  },[ids,retry]);
  return <Tabs.Root defaultValue="compare" className="space-y-4">
    <Tabs.List aria-label="多人画像" className="flex w-fit gap-1 rounded-lg bg-elevated p-1">
      <Tabs.Trigger className={tabClass} value="compare">画像对比</Tabs.Trigger>
      <Tabs.Trigger className={tabClass} value="analysis">AI 对比研判</Tabs.Trigger>
    </Tabs.List>
    <Tabs.Content value="compare">
      {failed ? <ErrorState message="部分档案无法读取，请重试或重新勾选人才" onRetry={() => {setFailed(false);setRetry(n => n+1);}}/>
        : people.length ? <Comparison people={people}/> :
          <div aria-label="正在加载对比档案" className="space-y-4"><SkeletonBlock className="h-72 rounded-xl"/><SkeletonBlock className="h-40 rounded-xl"/></div>}
    </Tabs.Content>
    <Tabs.Content value="analysis">{children}</Tabs.Content>
  </Tabs.Root>;
}

export function TalentComparison({ids,children}: {ids:number[];children:ReactNode}) {
  return canCompare(ids.length) ? <ComparisonTabs key={ids.join('-')} ids={ids}>{children}</ComparisonTabs> : children;
}
