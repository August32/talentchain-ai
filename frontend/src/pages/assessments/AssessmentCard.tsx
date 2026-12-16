import type { ReactNode } from 'react';
import { Check, Clock, FileText } from 'lucide-react';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { Badge, cn } from '@/components/ui';
import type { AssessmentOut } from '@/types';

type Props = {
  paper: AssessmentOut;
  person: {name:string;jobName:string|null;meta:string|null};
  employee: boolean;
  saved: number;
  paperVersionId?: number | null;
  status: ReactNode;
  children: ReactNode;
};

export function AssessmentCard({paper, person, employee, saved, paperVersionId, status, children}:Props) {
  const done = paper.status === 'completed';
  const submitted = done || !!paper.submitted_at || paper.status === 'grading';
  const draft = paper.status === 'draft';
  const pending = paper.status === 'assigned' && !submitted;
  const count = paper.questions_snapshot.length;
  const steps = [
    {label:employee ? '收到试卷' : '生成试卷', done:true},
    {label:employee ? '开始作答' : '审批下发', done:employee ? !!paper.started_at || submitted : !draft},
    {label:'提交答卷',done:submitted},
    {label:'生成报告',done},
  ];
  const expired = paper.status === 'expired';
  if (expired) steps[2].label = '到时未交卷';
  const finished = steps.filter(s=>s.done).length;
  const local = employee && pending;
  const progress = local ? (count ? Math.round(saved * 100 / count) : 0) : finished * 25;
  return <article className={cn('flex min-w-0 flex-col rounded-xl border bg-surface p-5 shadow-island',
    pending && employee ? 'border-border-accent' : 'border-border')}>
    <div className="flex items-start gap-3">
      <span className={cn('rounded-lg p-2', done ? 'bg-status-success-bg text-status-success' : 'bg-accent-subtle text-accent')}>
        <FileText className="h-5 w-5"/>
      </span>
      <h2 className="min-w-0 flex-1 break-words text-base font-semibold text-primary">{paper.paper_title}</h2>
      {status}
    </div>
    <div className="mt-4 flex items-center gap-2 text-sm text-secondary">
      <PersonaAvatar name={person.name} jobName={person.jobName} size="xs" showPip={false}/>
      <span className="truncate">{person.name}{person.meta && ' · ' + person.meta}</span>
      <Clock className="ml-auto h-4 w-4 shrink-0"/>
      <span className="shrink-0 tabular-nums">{count > 0 && count + ' 题 · '}{paper.time_limit_minutes} 分钟</span>
    </div>
    <div className="my-4 flex items-center gap-3 rounded-lg bg-elevated px-3 py-2.5 text-sm text-secondary tabular-nums">
      <span>{local ? (count ? '本机已答 ' + saved + ' / ' + count + ' 题' : '尚未开始') : '进度 ' + finished + ' / 4'}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle" role="progressbar" aria-label={local ? '本机答题进度' : '测评流程进度'} aria-valuenow={progress}>
        <div className={cn('h-full rounded-full motion-safe:transition-all',done ? 'bg-status-success':'bg-accent')} style={{width:progress+'%'}}/>
      </div>
      <strong>{progress}%</strong>
    </div>
    <div className="mb-4 flex flex-1 items-start gap-4">
      <ol className="min-w-0 flex-1">
        {steps.map((step,i)=><li key={step.label} className="relative flex items-center gap-3 pb-3 text-sm last:pb-0">
          {i < 3 && <span className="absolute top-3 bottom-0 left-2 border-l border-border-strong"/>}
          <span className={cn('relative grid h-4 w-4 place-items-center rounded-full border',
            step.done ? 'border-accent bg-accent text-on-accent' : 'border-border-strong bg-surface')}>
            {step.done && <Check className="h-3 w-3"/>}
          </span>
          <span className={step.done ? 'text-primary':'text-muted'}>{step.label}</span>
          {i === finished && paper.status !== 'expired' && <span className="text-xs text-accent">{draft ? '待审批' : submitted ? '待出分' : '待完成'}</span>}
        </li>)}
      </ol>
      {expired && <p className="max-w-44 rounded-lg bg-elevated p-3 text-sm text-secondary">作答时间已结束，本次未生成成绩。</p>}
      {done && paper.total_score !== null && <div className="flex flex-col items-center gap-2">
        <ScoreRing score={paper.total_score} size={68} label="总分"/>
        {paper.suggested_level && <Badge tone="accent">建议 {paper.suggested_level}</Badge>}
      </div>}
    </div>
    <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
      <span className="text-xs text-secondary tabular-nums">{paperVersionId != null && '卷版 #' + paperVersionId + ' · '}{paper.tab_switch_count > 0 && '切屏 ' + paper.tab_switch_count + ' 次 · '}
        {done ? '交卷 ' : draft ? '创建 ' : '下发 '}{(paper.submitted_at || paper.assigned_at || paper.created_at)?.slice(0,10)}
      </span>
      <div className="flex items-center gap-2">{children}</div>
    </footer>
  </article>;
}
