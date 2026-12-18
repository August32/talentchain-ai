import { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Award, Building2, BriefcaseBusiness, ChartNoAxesColumn, GitBranch, History, GraduationCap, FolderKanban, Layers } from 'lucide-react';
import { LumiMascot } from '@/components/brand/LumiMascot';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import { Badge, ErrorState, SkeletonBlock } from '@/components/ui';
import { talentApi } from '@/services/api';
import type { GrowthEventOut, TalentDetailOut } from '@/types';
import { ProfileHistoryPanel } from './ProfileHistoryDrawer';
import { TalentLocalGraphPanel } from './TalentLocalGraphPanel';
import { TalentSkillsPanel } from './TalentSkillsPanel';
import { computeAvgRadar, validScores } from './scores';

const pages = [
  ['overview', '画像概览', ChartNoAxesColumn],
  ['resume', '履历与项目', BriefcaseBusiness],
  ['skills', '技能与审核', Award],
  ['growth', '成长记录', History],
  ['history', '画像历史', Layers],
  ['graph', '局部关系图', GitBranch],
] as const;
const panel = 'rounded-xl border border-border bg-surface p-5';
const heading = 'flex items-center gap-2 text-base font-semibold text-primary';
const copy = 'text-sm leading-relaxed text-secondary break-words';

function GrowthHistory({ id, onResume }: { id: number; onResume: () => void }) {
  const [events, setEvents] = useState<GrowthEventOut[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    talentApi.getGrowthTimeline(id).then(data => {
      if (!current) return;
      if (data.talent_id !== id) throw new Error('档案不匹配');
      setEvents([...data.events].reverse());
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [id, retry]);
  if (failed) return <ErrorState message="成长记录加载失败" onRetry={() => {
    setFailed(false);
    setRetry(n => n + 1);
  }} />;
  if (!events) return <div className="space-y-3" aria-label="正在加载成长记录">
    <SkeletonBlock className="h-20 rounded-xl"/><SkeletonBlock className="h-20 rounded-xl"/>
  </div>;
  if (!events.length) return <div className="py-12 text-center">
    <History className="mx-auto mb-3 h-7 w-7 text-muted" />
    <p className="font-medium text-primary">暂无成长记录</p>
    <p className="mt-2 text-sm text-secondary">测评、调级和培训记录产生后会在这里展示。</p>
    <button type="button" onClick={onResume} className="mt-4 cursor-pointer text-sm text-accent">查看履历与项目</button>
  </div>;
  return <section className={panel}>
    <h3 className={heading}>成长时间线<Badge tone="accent">{events.length} 条</Badge></h3>
    <ol className="ml-2 mt-5">
      {events.map(event => <li key={event.id} className="relative border-l border-border pl-6 pb-5 last:border-transparent last:pb-0">
        <span className="absolute top-1 -left-1.5 h-3 w-3 rounded-full bg-accent ring-4 ring-accent-subtle" />
        <time dateTime={event.occurred_at} className="text-xs text-secondary tabular-nums">{event.occurred_at.slice(0,10)}</time>
        <h4 className="my-1 text-base font-medium text-primary">{event.event_title}</h4>
        {event.summary && <p className={copy}>{event.summary}</p>}
      </li>)}
    </ol>
  </section>;
}

function Overview({ person }: { person: TalentDetailOut }) {
  const scores = validScores(person.radar_scores).sort((a,b) => b[1] - a[1]);
  const avg = computeAvgRadar(person.radar_scores);
  const option = useMemo(() => avg === null ? null :
    buildCapabilityRadarOption(Object.fromEntries(validScores(person.radar_scores)), null, '档案评分'),
    [avg, person.radar_scores]);
  const statedLevel = person.ai_summary?.match(/(?:定级|职级|等级)\s*(?:为|是|[:：])?\s*(L[1-5])/i)?.[1]?.toUpperCase();
  const tags = person.profile_tags;
  const work = person.work_experiences[0];
  const project = person.project_experiences[0];
  return <div className="space-y-4">
    <section className={panel}>
      <div className="flex items-center justify-between">
        <h3 className={heading}>六维能力</h3>
        <span className="text-sm text-secondary">{avg === null ? '评分未齐' : <>六维均分 <strong className="ml-1 text-xl text-accent tabular-nums">{avg}</strong> / 100</>}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 items-center gap-6">
        {option ? <EChartBox height="clamp(14rem, 25vh, 17rem)" option={option}/> :
          <p className="rounded-xl bg-elevated p-6 text-center text-sm text-secondary">六项评分齐全后展示雷达图</p>}
        <div className="space-y-3">
          {scores.map(([name, value]) => <div key={name} className="flex items-center gap-3 text-sm">
            <span className="w-20 text-secondary">{name}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle">
              <div className="table-bar-grad h-full rounded-full" style={{width: value + '%'}} />
            </div>
            <strong className="w-9 text-right font-semibold text-primary tabular-nums">{value}</strong>
          </div>)}
          {!scores.length && <p className={copy}>暂无评估，可先查看履历与项目。</p>}
        </div>
      </div>
    </section>
    <div className="grid grid-cols-2 gap-4">
      <section className={panel}>
        <h3 className={heading}>履历摘要</h3>
        <div className="mt-3 space-y-3">
          <p className={copy}>{[person.school_name, person.major, person.highest_education].filter(Boolean).join(' · ') || '暂无教育信息'}</p>
          {work && <div><h4 className="text-sm font-semibold text-primary">{work.company} · {work.title}</h4>
            <p className="mt-1 line-clamp-2 text-sm text-secondary">{work.highlights || work.period}</p></div>}
          {project && <p className={copy}>代表项目 · {project.name}</p>}
          {!work && !project && <p className={copy}>暂无工作和项目经历</p>}
        </div>
      </section>
      <section className={panel}>
        <h3 className={heading}>技能与岗位</h3>
        {([['专业技能',tags?.skills,'accent'],['行业与特征',tags?.domain_tags,'neutral'],['AI 推荐岗位',tags?.fit_positions,'success']] as const)
          .map(([title, items, tone]) => <div key={title} className="mt-3 flex items-start gap-2">
            <span className="w-20 shrink-0 text-sm text-secondary">{title}</span>
            <div className="flex flex-wrap gap-1.5">{items?.length ? [...new Set(items)].map(item =>
              <Badge key={item} tone={tone} className="max-w-full whitespace-normal break-all">{item}</Badge>) : <span className="text-sm text-muted">暂无</span>}</div>
          </div>)}
      </section>
    </div>
    <section className="flex gap-3 rounded-xl border border-border-accent bg-accent-subtle/50 p-4">
      <LumiMascot state="idle" size={36} showHalo={false}/>
      <div className="min-w-0"><h3 className="mb-1 text-sm font-semibold text-accent">小呱 · AI 画像摘要</h3>
        {statedLevel && statedLevel !== person.talent_level ? (
          <details>
            <summary className="cursor-pointer text-sm text-secondary">
              当前职级为 <strong>{person.talent_level}</strong>，历史摘要中记录为 {statedLevel}。展开查看原文
            </summary>
            <p className={copy}>{person.ai_summary}</p>
          </details>
        ) : <p className={copy}>{person.ai_summary || '暂无摘要，可通过下方 AI 研判查看档案分析。'}</p>}
      </div>
    </section>
  </div>;
}

function Resume({ person }: { person: TalentDetailOut }) {
  return <div className="space-y-4">
    <section className={panel}>
      <h3 className={heading}><GraduationCap className="h-5 w-5 text-accent"/>基本信息</h3>
      <p className="my-2 text-sm text-primary">{[person.school_name,person.major,person.highest_education].filter(Boolean).join(' · ') || '暂无教育信息'}</p>
      <div className="flex flex-wrap gap-5 text-sm text-secondary">
        <span>出生年份 {person.birth_year ?? '未记录'}</span>
        <span>联系电话 {person.phone || '未记录'}</span>
      </div>
    </section>
    <section className={panel}>
      <h3 className={heading}><BriefcaseBusiness className="h-5 w-5 text-accent"/>工作经历</h3>
      {person.work_experiences.map((w,i) => <article key={i} className="mt-4 space-y-2 border-t border-border pt-3">
        <div className="flex justify-between gap-4"><strong className="text-primary">{w.company} · {w.title}</strong><span className="text-sm text-secondary">{w.period}</span></div>
        <p className={copy}>{w.highlights}</p>
      </article>)}
      {!person.work_experiences.length && <p className="mt-3 text-sm text-muted">暂无工作经历</p>}
    </section>
    <section className={panel}>
      <h3 className={heading}><FolderKanban className="h-5 w-5 text-accent"/>项目经历</h3>
      {person.project_experiences.map((p,i) => <article key={i} className="mt-4 space-y-2 border-t border-border pt-3">
        <div className="flex items-center gap-3"><strong className="text-primary">{p.name}</strong><Badge tone="neutral">{p.role}</Badge></div>
        <p className={copy}>{p.summary}</p>
        <div className="flex flex-wrap gap-2">{[...new Set(p.tech_stack)].map(s => <Badge key={s} tone="accent">{s}</Badge>)}</div>
      </article>)}
      {!person.project_experiences.length && <p className="mt-3 text-sm text-muted">暂无项目经历</p>}
    </section>
  </div>;
}

export function TalentProfile({ person }: { person: TalentDetailOut }) {
  const internal = person.person_status === 'in_service';
  const [page, setPage] = useState('overview');
  return <Tabs.Root value={page} onValueChange={setPage} className="space-y-4">
    <div className="flex items-center gap-4 rounded-xl border border-border bg-linear-to-r from-accent-subtle to-surface px-4 py-3">
      <PersonaAvatar
        name={person.full_name}
        jobName={person.job_name}
        personStatus={person.person_status}
        size="md"
        className="h-12 w-12 rounded-full text-sm"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3"><h3 className="truncate text-xl font-semibold text-primary">{person.full_name}</h3>
          <Badge tone={internal ? 'success' : 'neutral'}>{internal ? '内部在职' : '外部储备'}</Badge></div>
        <p className="mt-1 flex items-center gap-2 text-sm text-secondary">
          <Building2 className="size-4 shrink-0"/>{person.dept_name || '未分配部门'}
          <BriefcaseBusiness className="ml-1 size-4 shrink-0"/>{person.job_name || '待定岗'}
          <Badge tone="accent">{person.talent_level || '职级待定'}</Badge>
        </p>
      </div>
      {[['潜力',person.potential_grade],['工作年限',person.work_years + ' 年'],['学历',person.highest_education]].map(([key,value]) =>
        <div key={key} className="min-w-16 border-l border-border pl-4"><div className="text-xs text-secondary">{key}</div><div className="mt-1 text-base font-semibold text-primary">{value || '—'}</div></div>)}
    </div>
    <Tabs.List aria-label="人才画像" className="tabs-optical-track flex w-fit gap-1 rounded-xl p-1">
      {pages.map(([value,label,Icon]) => <Tabs.Trigger key={value} value={value}
        className="flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium text-secondary transition-colors hover:text-accent focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-surface data-[state=active]:text-accent data-[state=active]:shadow-xs">
        <Icon className="h-3.5 w-3.5"/>{label}
      </Tabs.Trigger>)}
    </Tabs.List>
    <Tabs.Content value="overview"><Overview person={person}/></Tabs.Content>
    <Tabs.Content value="resume"><Resume person={person}/></Tabs.Content>
    <Tabs.Content value="skills"><TalentSkillsPanel talentId={person.id} talentName={person.full_name}/></Tabs.Content>
    <Tabs.Content value="growth"><GrowthHistory id={person.id} onResume={() => setPage("resume")}/></Tabs.Content>
    <Tabs.Content value="history"><ProfileHistoryPanel talentId={person.id} talentName={person.full_name}/></Tabs.Content>
    <Tabs.Content value="graph"><TalentLocalGraphPanel targets={[{ id: person.id, name: person.full_name }]}/></Tabs.Content>
  </Tabs.Root>;
}
