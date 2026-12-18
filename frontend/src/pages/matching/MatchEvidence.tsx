import { AlertTriangle, BookOpen, ChevronRight, ShieldCheck } from 'lucide-react';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import { Badge, cn } from '@/components/ui';
import {
  MATCH_FACTOR_LABELS,
  filterCandidateEvidence,
  formatConditionValue,
  formatHardConditionField,
  formatHardStatus,
  type MatchCandidate,
  type MatchPair,
} from '@/services/matching';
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

export function M6RankedMatch({
  pair,
  rank,
  job,
  person,
  reverse,
  onOpen,
}: {
  pair: MatchPair;
  rank: number;
  job?: PositionOut;
  person?: TalentListItemOut;
  reverse: boolean;
  onOpen: () => void;
}) {
  const { candidate } = pair;
  const score = candidate.official_score!;
  const name = reverse ? pair.job_name : candidate.talent_name;
  const dept = reverse
    ? job?.dept_name
    : person?.dept_name ?? '未分配部门';
  const details = reverse
    ? [dept, job?.min_education, job && `${job.min_work_years} 年以上`]
    : [
        dept,
        person?.talent_level,
        person?.highest_education,
        person ? `${person.work_years} 年经验` : undefined,
      ];
  const strength =
    candidate.advantages?.[0] ||
    candidate.factors.find((f) => f.score !== null && f.score !== undefined)
      ?.explanation ||
    '点击查看逐项匹配依据';
  const check =
    candidate.shortcomings?.[0] ||
    candidate.uncertainty?.[0] ||
    '硬性条件已核验通过';

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${name}，综合匹配分 ${score}，查看匹配依据`}
      className="group flex w-full cursor-pointer items-center gap-4 px-5 py-4 text-left transition-colors hover:bg-accent-subtle/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
    >
      <span
        className={cn(
          'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sm font-semibold tabular-nums',
          rank === 1
            ? 'bg-accent text-on-accent'
            : rank <= 3
              ? 'bg-accent-subtle text-accent'
              : 'bg-elevated text-secondary',
        )}
      >
        {String(rank).padStart(2, '0')}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <strong className="truncate text-base text-primary group-hover:text-accent">
            {name}
          </strong>
          {!reverse && (
            <Badge
              tone={
                candidate.person_status === 'in_service' ? 'success' : 'neutral'
              }
            >
              {candidate.person_status === 'in_service'
                ? '内部在职'
                : '外部储备'}
            </Badge>
          )}
          <span className="truncate text-xs text-secondary">
            {details.filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="mt-2 grid grid-cols-2 gap-3 text-sm text-secondary">
          <span className="truncate" title={strength}>
            <span className="mr-2 font-medium text-status-success">优势</span>
            {strength}
          </span>
          <span className="truncate" title={check}>
            <span className="mr-2 font-medium text-status-warning">关注</span>
            {check}
          </span>
        </span>
      </span>
      <ScoreRing score={score} size={56} strokeWidth={5} />
      <ChevronRight className="h-5 w-5 shrink-0 text-muted group-hover:text-accent" />
    </button>
  );
}

export function M6UnrankedRow({
  pair,
  reverse,
  onOpen,
}: {
  pair: MatchPair;
  reverse: boolean;
  onOpen: () => void;
}) {
  const { candidate } = pair;
  const hard = formatHardStatus(candidate.hard_filter_status);
  const name = reverse ? pair.job_name : candidate.talent_name;
  const issueConditions = candidate.hard_conditions.filter(
    (c) => c.status !== 'passed',
  );
  const summary = issueConditions.length
    ? issueConditions
        .map(
          (c) =>
            `${formatHardConditionField(c.field)}（${formatHardStatus(c.status).label}）`,
        )
        .join('；')
    : candidate.uncertainty?.[0] || '缺少有效评分依据，暂不进入正式排名';

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-surface px-4 py-3 text-left text-xs transition-colors hover:border-border-accent hover:bg-elevated"
    >
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-primary">{name}</span>
          <Badge tone={hard.tone}>{hard.label}</Badge>
          {!reverse && (
            <Badge tone="neutral">
              {candidate.person_status === 'in_service'
                ? '内部在职'
                : '外部储备'}
            </Badge>
          )}
        </div>
        <p className="truncate text-secondary">{summary}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="rounded-md bg-elevated px-2.5 py-1 font-medium text-secondary">
          {candidate.hard_filter_status === 'failed'
            ? '不进入排名'
            : '待核实 · 未评分'}
        </span>
        <ChevronRight className="h-4 w-4 text-muted" />
      </div>
    </button>
  );
}

const EVIDENCE_FIELD_LABELS: Record<string, string> = {
  work_years: '工作年限',
  highest_education: '最高学历',
  skills: '核心技能标签',
  qualifications: '职业资质证书',
  dimension_scores: '能力测评维度',
  radar_scores: '六维能力评估',
  project_experiences: '项目实战经历',
  work_experiences: '工作履历',
  talent_level: '当前职级',
};

function formatEvidenceFieldLabel(field: string): string {
  if (Object.hasOwn(EVIDENCE_FIELD_LABELS, field)) {
    return EVIDENCE_FIELD_LABELS[field];
  }
  if (field.startsWith('dimension_scores.')) {
    return `测评维度 · ${field.slice('dimension_scores.'.length)}`;
  }
  if (field.startsWith('radar_scores.')) {
    return `画像维度 · ${field.slice('radar_scores.'.length)}`;
  }
  return field;
}

export function M6FactorEvidencePanel({
  candidate,
}: {
  candidate: MatchCandidate;
}) {
  return (
    <div className="space-y-4 text-xs">
      {/* 1. 四项分项得分与逐项依据（保留真实 0，null 显示暂无依据） */}
      <section className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <BookOpen className="h-4 w-4 text-accent" />
            四项分项评分与逐项依据
          </h3>
          <span className="text-muted">实测 0 分按实显示，缺依据标「暂无依据」</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {candidate.factors.map((factor) => {
            const ownEv = filterCandidateEvidence(
              candidate.talent_id,
              factor.evidence,
            );
            const hasScore =
              typeof factor.score === 'number' && Number.isFinite(factor.score);
            return (
              <div
                key={factor.key}
                className="space-y-2 rounded-xl border border-border bg-elevated p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-primary">
                    {MATCH_FACTOR_LABELS[factor.key]}
                  </span>
                  {hasScore ? (
                    <span className="inline-flex items-center gap-1 font-mono text-sm font-bold text-accent tabular-nums">
                      <ShieldCheck className="h-3.5 w-3.5 text-status-success" />
                      {factor.score} 分
                    </span>
                  ) : (
                    <Badge tone="neutral">暂无依据</Badge>
                  )}
                </div>
                <p className="leading-relaxed text-secondary">
                  {factor.explanation}
                </p>
                {ownEv.length > 0 && (
                  <div className="space-y-1 border-t border-border pt-1.5 text-[11px] text-secondary">
                    {ownEv.map((ev, idx) => (
                      <div key={idx}>
                        • {formatEvidenceFieldLabel(ev.field)}
                        {ev.quote ? `：${ev.quote}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. 硬性条件逐项核验表 */}
      <section className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <AlertTriangle className="h-4 w-4 text-status-warning" />
            硬性门槛逐项核验
          </h3>
          <span className="text-muted">未提供证书档案标「待核实」，不直接推断未持证</span>
        </div>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-elevated text-secondary">
              <tr>
                <th className="px-3 py-2 font-semibold">硬性条件</th>
                <th className="px-3 py-2 font-semibold">岗位要求</th>
                <th className="px-3 py-2 font-semibold">档案实况</th>
                <th className="px-3 py-2 font-semibold">核验结论</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {candidate.hard_conditions.map((cond, idx) => {
                const st = formatHardStatus(cond.status);
                return (
                  <tr key={`${cond.field}-${idx}`}>
                    <td className="px-3 py-2 font-medium text-primary">
                      {formatHardConditionField(cond.field)}
                    </td>
                    <td className="px-3 py-2 text-secondary">
                      {formatConditionValue(cond.required)}
                    </td>
                    <td className="px-3 py-2 text-primary">
                      {formatConditionValue(cond.actual)}
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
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
