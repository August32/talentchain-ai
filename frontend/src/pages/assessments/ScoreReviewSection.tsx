import {
  CheckCircle2,
  ClipboardList,
  History,
  RefreshCw,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import {
  assessmentM7Api,
  classifyAssessmentError,
  createAssessmentIdempotencyKey,
  type QuestionOut,
  type ScoreReportOut,
} from '@/services/assessments';
import type { AssessmentOut } from '@/types';
import {
  extractRubricEntries,
  isResponseStillValid,
  resolvePaperVersionId,
  summarizeReviewHistory,
} from './m7Logic';

interface Props {
  paper: AssessmentOut;
  canReview: boolean;
  bankQuestions?: QuestionOut[];
  onReviewCreated?: (review: ScoreReportOut) => void;
}

export function ScoreReviewSection({
  paper,
  canReview,
  bankQuestions = [],
  onReviewCreated,
}: Props) {
  const [reviews, setReviews] = useState<ScoreReportOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [revoked, setRevoked] = useState(false);

  // Review submission form
  const [selectedQuestionIdx, setSelectedQuestionIdx] = useState<string>(
    String(paper.questions_snapshot.find(q => q.question_type === 'scenario')?.question_idx ?? 0),
  );
  const [newScore, setNewScore] = useState<string>(
    '',
  );
  const [basis, setBasis] = useState('');
  const [evidenceQuote, setEvidenceQuote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const seqRef = useRef(0);
  const activeIdRef = useRef<number>(paper.id);
  const revokedRef = useRef(false);

  useEffect(() => {
    setSubmitSuccess(null);
  }, [paper.id]);

  useEffect(() => {
    activeIdRef.current = paper.id;
    revokedRef.current = false;
    setRevoked(false);
    setSubmitError(null);
    setConflictDetected(false);
    setSelectedQuestionIdx(
      String(paper.questions_snapshot.find(q => q.question_type === 'scenario')?.question_idx ?? 0),
    );
    setNewScore('');
  }, [paper.id, paper.questions_snapshot, paper.total_score]);

  const loadReviews = useCallback(async () => {
    const seq = ++seqRef.current;
    const targetId = paper.id;
    setLoading(true);
    setErrorMsg(null);
    setUnavailable(false);
    try {
      const items = await assessmentM7Api.listReviews(targetId);
      if (
        !isResponseStillValid(
          seq,
          seqRef.current,
          targetId,
          activeIdRef.current,
          revokedRef.current,
        )
      ) {
        return;
      }
      setReviews(items);
    } catch (err) {
      if (
        !isResponseStillValid(
          seq,
          seqRef.current,
          targetId,
          activeIdRef.current,
          revokedRef.current,
        )
      ) {
        return;
      }
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setRevoked(true);
        setReviews([]);
        setErrorMsg(classified.message);
      } else if (classified.kind === 'not_found') {
        setReviews([]);
        setUnavailable(true);
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [paper.id]);

  useEffect(() => {
    void loadReviews();
  }, [loadReviews]);

  const summary = useMemo(
    () => summarizeReviewHistory(paper, reviews),
    [paper, reviews],
  );

  const paperVersionId = useMemo(
    () => resolvePaperVersionId(paper, null, reviews),
    [paper, reviews],
  );

  const handleSubmitReview = async () => {
    if (submitting || revoked) return;
    setSubmitError(null);
    setSubmitSuccess(null);
    setConflictDetected(false);

    const parsedScore = Number(newScore);
    const parsedIdx = Number(selectedQuestionIdx);
    if (!newScore.trim() || !Number.isFinite(parsedScore) || parsedScore < 0 || parsedScore > 100) {
      setSubmitError('复核后分数须在 0～100 之间。');
      return;
    }
    if (!Number.isInteger(parsedIdx) || parsedIdx < 0) {
      setSubmitError('请选择有效的复核题目。');
      return;
    }
    if (!basis.trim() || !evidenceQuote.trim()) {
      setSubmitError('请完整填写复核依据与作答引文，确保每次调分可追溯。');
      return;
    }

    setSubmitting(true);
    const targetId = paper.id;
    try {
      const created = await assessmentM7Api.createReview(
        targetId,
        {
          expected_report_version: summary.nextExpectedReportVersion,
          question_idx: parsedIdx,
          new_score: parsedScore,
          basis: basis.trim(),
          evidence_quote: evidenceQuote.trim(),
        },
        createAssessmentIdempotencyKey(`review-${targetId}`),
      );
      if (targetId !== activeIdRef.current || revokedRef.current) {
        return;
      }
      setReviews((prev) => [...prev, created]);
      setBasis('');
      setEvidenceQuote('');
      setSubmitSuccess(
        `已生成复核报告 v${created.report_version}（${created.original_score} → ${created.new_score} 分），原版记录已完整保留。`,
      );
      onReviewCreated?.(created);
    } catch (err) {
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'conflict') {
        setConflictDetected(true);
      }
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setRevoked(true);
      }
      setSubmitError(classified.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 复核前后对照与历史记录 */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-accent" />
            <h3 className="text-base font-semibold text-primary">
              评分复核前后对照与报告历史
            </h3>
            <Badge tone="neutral" className="font-mono tabular-nums">
              报告 v{summary.latestReportVersion}
            </Badge>
            {paperVersionId !== null && (
              <Badge tone="accent" className="font-mono tabular-nums">
                冻结试卷 #{paperVersionId}
              </Badge>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => {
              revokedRef.current = false;
              setRevoked(false);
              void loadReviews();
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            同步复核历史
          </Button>
        </div>

        {/* 复核前后对比指标卡 */}
        <div className="mt-3 grid grid-cols-3 gap-3">
          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">复核前原评总分</div>
            <div className="mt-1 font-mono text-xl font-bold text-primary tabular-nums">
              {summary.baselineScore !== null ? `${summary.baselineScore} 分` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">当前最新总分</div>
            <div className="mt-1 font-mono text-xl font-bold text-accent tabular-nums">
              {summary.currentScore !== null ? `${summary.currentScore} 分` : '—'}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">复核净变化</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                summary.delta === null || summary.delta === 0
                  ? 'text-secondary'
                  : summary.delta > 0
                    ? 'text-status-success'
                    : 'text-status-danger',
              )}
            >
              {summary.delta === null
                ? '—'
                : summary.delta > 0
                  ? `+${summary.delta} 分`
                  : `${summary.delta} 分`}
            </div>
          </div>
        </div>

        <div className="mt-3">
          {loading ? (
            <SkeletonBlock className="h-16 w-full rounded-lg" />
          ) : errorMsg ? (
            <ErrorState
              message={errorMsg}
              onRetry={() => {
                revokedRef.current = false;
                setRevoked(false);
                void loadReviews();
              }}
            />
          ) : unavailable ? (
            <p className="rounded-lg border border-border bg-elevated px-3.5 py-2.5 text-xs text-secondary">
              当前为原始成绩报告；评分复核历史接口待服务端联调就绪后自动展示历次修订记录。
            </p>
          ) : summary.history.length === 0 ? (
            <p className="rounded-lg border border-border bg-elevated px-3.5 py-2.5 text-xs text-secondary">
              当前为原始评分报告，尚无人工复核调整记录。
            </p>
          ) : (
            <ol className="space-y-2.5">
              {summary.history.map((item) => {
                const diff = Number((item.new_score - item.original_score).toFixed(1));
                return (
                  <li
                    key={item.report_version}
                    className="rounded-lg border border-border bg-elevated p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="accent" className="font-mono tabular-nums">
                          报告 v{item.report_version}
                        </Badge>
                        <span className="font-mono font-semibold text-primary tabular-nums">
                          {item.original_score} 分 → {item.new_score} 分
                        </span>
                        <Badge tone={diff >= 0 ? 'success' : 'warning'}>
                          {diff > 0 ? `+${diff}` : String(diff)} 分
                        </Badge>
                      </div>
                      <span className="font-mono text-muted tabular-nums">
                        试卷版 #{item.paper_version_id} ·{' '}
                        {item.created_at.slice(0, 16).replace('T', ' ')}
                      </span>
                    </div>
                    <p className="mt-2 text-secondary">
                      <strong className="text-primary">复核依据：</strong>
                      {item.basis}
                    </p>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        {/* 获授权 HR / 管理员复核提交表单 */}
        {canReview && !revoked && paper.status === 'completed' && paper.questions_snapshot.some(q => q.question_type === 'scenario') && (
          <div className="mt-4 space-y-3 rounded-xl border border-border-accent bg-elevated p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Scale className="h-4 w-4 text-accent" />
                提交人工评分复核（追加新版本，不覆盖原报告）
              </div>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                基于报告 v{summary.nextExpectedReportVersion}
              </span>
            </div>

            {submitError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-status-danger-bg px-3 py-2 text-xs text-status-danger"
              >
                <span>{submitError}</span>
                {conflictDetected && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void loadReviews()}
                  >
                    刷新最新复核记录
                  </Button>
                )}
              </div>
            )}

            {submitSuccess && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg bg-status-success-bg px-3 py-2 text-xs text-status-success"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{submitSuccess}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-medium text-secondary">
                复核对应题目
                <Select
                  className="mt-1 w-full"
                  value={selectedQuestionIdx}
                  onChange={(e) => setSelectedQuestionIdx(e.target.value)}
                >
                  {paper.questions_snapshot.filter(q => q.question_type === 'scenario').map((q) => (
                    <option key={q.question_idx} value={q.question_idx}>
                      第 {q.question_idx + 1} 题 · {q.capability_dim}（权重 {q.score_weight}）
                    </option>
                  ))}
                </Select>
              </label>
              <label className="text-xs font-medium text-secondary">
                本题复核分数（0～100）
                <Input
                  className="mt-1 tabular-nums"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={newScore}
                  onChange={(e) => setNewScore(e.target.value)}
                />
              </label>
            </div>

            <label className="block text-xs font-medium text-secondary">
              复核理由与原量规对照依据
              <Textarea
                className="mt-1"
                rows={2}
                value={basis}
                onChange={(e) => setBasis(e.target.value)}
                placeholder="请说明参照原评分量规调整分数的客观依据…"
              />
            </label>

            <label className="block text-xs font-medium text-secondary">
              员工原答卷关键引文
              <Textarea
                className="mt-1"
                rows={2}
                value={evidenceQuote}
                onChange={(e) => setEvidenceQuote(e.target.value)}
                placeholder="请摘录员工答卷中的关键表述作为评分证据…"
              />
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] text-muted">
                <ShieldAlert className="h-3.5 w-3.5 text-accent" />
                评分复核不会自动调整正式职级，职级调整仍须独立审批。
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={unavailable}
                onClick={() => void handleSubmitReview()}
              >
                提交复核并生成新版报告
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* 原量规与冻结题目快照 */}
      <section className="rounded-xl border border-border bg-surface p-5">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-accent" />
          <h3 className="text-base font-semibold text-primary">
            原量规与题目快照
          </h3>
          <span className="text-xs text-muted">
            （复核须严格依据出卷时冻结的原评分量规）
          </span>
        </div>

        <div className="mt-3 space-y-2.5">
          {paper.questions_snapshot.map((q, idx) => {
            const rubricEntries = extractRubricEntries(q, bankQuestions);
            const answerItem = paper.answers_json?.find(
              (a) => a.question_idx === q.question_idx,
            );
            return (
              <article
                key={q.question_idx}
                className="rounded-lg border border-border bg-elevated p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-accent tabular-nums">
                      Q{String(idx + 1).padStart(2, '0')}
                    </span>
                    <Badge tone="accent">{q.capability_dim}</Badge>
                    <span className="text-muted tabular-nums">
                      分值 {q.score_weight} 分
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-sm text-primary">{q.stem}</p>
                {answerItem && (
                  <p className="mt-2 rounded-md border border-border bg-surface px-3 py-2 text-xs text-secondary">
                    <strong className="text-primary">作答记录：</strong>
                    {answerItem.answer || '（未作答）'}
                  </p>
                )}
                {rubricEntries.length > 0 ? (
                  <div className="mt-2 rounded-md border border-border bg-surface px-3 py-2">
                    <div className="font-medium text-primary">原评分量规：</div>
                    <ul className="mt-1 space-y-1 text-secondary">
                      {rubricEntries.map(([band, desc]) => (
                        <li key={band}>
                          <strong className="text-primary">{band}：</strong>
                          {desc}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-muted">
                    原量规随冻结试卷版本保存，当前快照未附带分档明细。
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
