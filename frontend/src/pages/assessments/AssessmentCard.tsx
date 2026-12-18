import type { ReactNode } from 'react';
import { Check, Clock, FileText } from 'lucide-react';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { Badge, cn } from '@/components/ui';
import type { AssessmentOut } from '@/types';

type Props = {
  paper: AssessmentOut;
  person: { name: string; jobName: string | null; meta: string | null };
  employee: boolean;
  saved: number;
  paperVersionId?: number | null;
  status: ReactNode;
  children: ReactNode;
};

export function AssessmentCard({
  paper,
  person,
  employee,
  saved,
  paperVersionId,
  status,
  children,
}: Props) {
  const done = paper.status === 'completed';
  const submitted = done || !!paper.submitted_at || paper.status === 'grading';
  const draft = paper.status === 'draft';
  const pending = paper.status === 'assigned' && !submitted;
  const count = paper.questions_snapshot.length;
  const steps = [
    { label: employee ? '收到试卷' : '生成试卷', done: true },
    {
      label: employee ? '开始作答' : '审批下发',
      done: employee ? !!paper.started_at || submitted : !draft,
    },
    { label: '提交答卷', done: submitted },
    { label: '生成报告', done },
  ];
  const expired = paper.status === 'expired';
  if (expired) steps[2].label = '到时未交卷';
  const finished = steps.filter((s) => s.done).length;
  const local = employee && pending;
  const progress = local
    ? count
      ? Math.round((saved * 100) / count)
      : 0
    : finished * 25;
  const dateLabel = (paper.submitted_at || paper.assigned_at || paper.created_at)?.slice(0, 10);

  return (
    <article
      className={cn(
        'bento-optical-card flex h-full min-w-0 flex-col rounded-xl border bg-surface p-5 shadow-island',
        pending && employee ? 'border-border-accent' : 'border-border',
      )}
    >
      <div className="flex items-start gap-3">
        <span
          className={cn(
            'shrink-0 rounded-lg p-2',
            done
              ? 'bg-status-success-bg text-status-success'
              : 'bg-accent-subtle text-accent',
          )}
        >
          <FileText className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-primary">
            {paper.paper_title}
          </h2>
          <div className="mt-1 flex items-center gap-2 text-xs text-secondary">
            <PersonaAvatar
              name={person.name}
              jobName={person.jobName}
              size="xs"
              showPip={false}
              className="rounded-full"
            />
            <span className="truncate">
              {person.name}
              {person.meta ? ` · ${person.meta}` : ''}
            </span>
          </div>
        </div>
        <div className="shrink-0">{status}</div>
      </div>

      {/* 精简指标与 4 步微进度轨 */}
      <div className="my-3.5 flex flex-1 items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs text-secondary tabular-nums">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 text-muted" />
              {count > 0 ? `${count} 题 · ` : ''}
              {paper.time_limit_minutes} 分钟
            </span>
            <span className="font-mono font-semibold text-primary">
              {local
                ? count
                  ? `已答 ${saved}/${count}`
                  : '尚未开始'
                : `${finished}/4 阶段`}
            </span>
          </div>

          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-subtle"
            role="progressbar"
            aria-label={local ? '本机答题进度' : '测评流程进度'}
            aria-valuenow={progress}
          >
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                done ? 'bg-status-success' : 'bg-accent',
              )}
              style={{ width: `${progress}%` }}
            />
          </div>

          <ol className="grid grid-cols-4 gap-1 pt-0.5">
            {steps.map((step, i) => (
              <li
                key={step.label}
                className="flex items-center gap-1 truncate text-[11px]"
              >
                <span
                  className={cn(
                    'grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border',
                    step.done
                      ? 'border-accent bg-accent text-on-accent'
                      : i === finished && !expired
                        ? 'border-border-accent bg-accent-subtle text-accent'
                        : 'border-border-strong bg-surface',
                  )}
                >
                  {step.done && <Check className="h-2.5 w-2.5" />}
                </span>
                <span
                  className={cn(
                    'truncate',
                    step.done ? 'font-medium text-primary' : 'text-muted',
                  )}
                >
                  {step.label}
                </span>
              </li>
            ))}
          </ol>

          {expired && (
            <p className="rounded-lg bg-elevated px-2.5 py-1.5 text-xs text-secondary">
              作答时间已结束，本次未生成成绩。
            </p>
          )}
        </div>

        {done && paper.total_score !== null && (
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            <ScoreRing score={paper.total_score} size={62} strokeWidth={5} label="总分" />
            {paper.suggested_level && (
              <Badge tone="accent" className="text-[10.5px]">
                建议 {paper.suggested_level}
              </Badge>
            )}
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <span className="text-xs text-muted tabular-nums">
          {paperVersionId != null && `卷版 #${paperVersionId} · `}
          {paper.tab_switch_count > 0 && `切屏 ${paper.tab_switch_count} 次 · `}
          {done ? '交卷 ' : draft ? '创建 ' : '下发 '}
          {dateLabel}
        </span>
        <div className="flex items-center gap-2">{children}</div>
      </footer>
    </article>
  );
}
