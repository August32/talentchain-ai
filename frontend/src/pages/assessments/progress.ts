import type { AssessmentOut } from '@/types';

export function secondsLeft(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function readAnswers(paper: AssessmentOut, raw: string | null): Record<number,string> {
  const source = paper.submitted_at && paper.answers_json
    ? Object.fromEntries(paper.answers_json.map(a => [a.question_idx,a.answer]))
    : JSON.parse(raw || '{}');
  return Object.fromEntries(paper.questions_snapshot.flatMap(q =>
    typeof source?.[q.question_idx] === 'string' ? [[q.question_idx, source[q.question_idx]]] : []));
}

export function scoreSummary(rows: AssessmentOut[]) {
  const scores = rows.filter(p => p.status === 'completed' && Number.isFinite(p.total_score));
  return scores.length ? Number((scores.reduce((sum,p) => sum + p.total_score!,0) / scores.length).toFixed(1)) : null;
}

export function displayPaper(paper: AssessmentOut): AssessmentOut {
  if (paper.status !== 'assigned') return paper;
  if (paper.submitted_at) return {...paper, status:'grading'};
  if (paper.started_at && paper.remaining_seconds === 0) return {...paper, status:'expired'};
  return paper;
}
