import { ChevronRight } from 'lucide-react';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import { Badge, cn } from '@/components/ui';
import type { JobMatchResultOut, PositionOut, TalentListItemOut } from '@/types';
import { abilityGaps, skillEvidence } from './evidence';

export function RankedMatch({ match, rank, job, person, reverse, onOpen }: {
  match: JobMatchResultOut;
  rank: number;
  job?: PositionOut;
  person?: TalentListItemOut;
  reverse: boolean;
  onOpen: () => void;
}) {
  const name = reverse ? match.job_name : person?.full_name ?? match.talent_name ?? '候选人';
  const dept = reverse ? job?.dept_name : person?.dept_name ?? match.dept_name ?? '未分配部门';
  const details = reverse
    ? [dept, job?.min_education, job && job.min_work_years + ' 年以上']
    : [dept, person?.talent_level ?? match.talent_level, person?.highest_education ?? match.highest_education, person && person.work_years + ' 年经验'];
  const skills = person ? skillEvidence(job?.required_skills_json,person.profile_tags?.skills) : [];
  const hits = skills.filter(s=>s.matched).map(s=>s.skill);
  const missing = skills.filter(s=>!s.matched).map(s=>s.skill);
  const strength = hits.length ? hits.join('、') : match.explanation_json.advantages[0] || '暂无记录';
  const check = missing.length ? missing.join('、') : match.explanation_json.shortcomings[0] || '暂无记录';
  const status = person?.person_status ?? match.person_status;
  return <button type="button" onClick={onOpen}
    aria-label={name + '，综合匹配分 ' + match.total_score + '，查看匹配依据'}
    className="group flex w-full cursor-pointer items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-accent-subtle/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
    <span className={cn('grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sm font-semibold tabular-nums',
      rank === 1 ? 'bg-accent text-on-accent' : rank <= 3 ? 'bg-accent-subtle text-accent' : 'bg-elevated text-secondary')}>
      {String(rank).padStart(2,'0')}
    </span>
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-2">
        <strong className="truncate text-base text-primary group-hover:text-accent">{name}</strong>
        {!reverse && status && <Badge tone={status === 'in_service' ? 'success' : 'neutral'}>
          {status === 'in_service' ? '内部在职' : '外部储备'}
        </Badge>}
        <span className="truncate text-xs text-secondary">{details.filter(Boolean).join(' · ')}</span>
      </span>
      <span className="mt-2 grid grid-cols-2 gap-3 text-sm text-secondary">
        <span className="truncate" title={strength}><span className="mr-2 font-medium text-status-success">{hits.length ? '技能匹配' : '优势'}</span>{strength}</span>
        <span className="truncate" title={check}><span className="mr-2 font-medium text-status-warning">待核实</span>{check}</span>
      </span>
    </span>
    <ScoreRing score={match.total_score} size={56} strokeWidth={5}/>
    <ChevronRight className="h-5 w-5 shrink-0 text-muted group-hover:text-accent"/>
  </button>;
}

export function AbilityComparison({job, person}: {job: PositionOut; person: TalentListItemOut}) {
  const gaps = abilityGaps(person.radar_scores, job.standard_radar_json);
  const complete = gaps.length === 6 && gaps.every(g => g.delta !== null);
  const below = gaps.filter(g => g.delta !== null && g.delta < 0);
  return <section className="rounded-xl border border-border bg-surface p-4">
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-base font-semibold text-primary">能力差距</h3>
      <span className="text-xs text-secondary">差值为个人分减岗位标准</span>
    </div>
    <div className={cn('mt-3 items-center gap-4',complete && 'grid grid-cols-2')}>
      {complete && <EChartBox height="19rem" option={buildCapabilityRadarOption(
        person.radar_scores,job.standard_radar_json,'档案评分','岗位标准',
      )}/>}
      {gaps.length > 0 && <table className="w-full text-right text-sm tabular-nums">
        <thead className="bg-elevated text-secondary"><tr><th className="p-2 text-left">维度</th><th>个人</th><th>标准</th><th className="pr-2">差值</th></tr></thead>
        <tbody>{gaps.map(g => <tr key={g.name} className="border-b border-border text-primary">
          <th className="p-2 text-left font-medium">{g.name}</th><td>{g.value ?? '—'}</td><td>{g.target ?? '—'}</td>
          <td className={cn('pr-2 font-semibold',g.delta === null ? 'text-muted' : g.delta < 0 ? 'text-status-warning' : 'text-status-success')}>
            {g.delta === null ? '—' : g.delta > 0 ? '+' + g.delta : g.delta}
          </td>
        </tr>)}</tbody>
      </table>}
    </div>
    {!complete && <p className="mt-2 text-sm text-secondary">双方六维评分不完整，暂不叠加雷达。缺项不计算差值。</p>}
    {below.length > 0 && <p className="mt-2 rounded-lg bg-status-warning-bg p-3 text-sm text-status-warning">
      低于岗位标准的维度 · {below.map(g => g.name + '（差 ' + Math.abs(g.delta!) + ' 分）').join('、')}
    </p>}
  </section>;
}
