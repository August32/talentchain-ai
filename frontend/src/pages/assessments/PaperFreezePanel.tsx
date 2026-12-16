import {
  AlertTriangle,
  CheckCircle2,
  FileLock2,
  Hash,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { LumiMascot } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  cn,
} from '@/components/ui';
import {
  assessmentM7Api,
  classifyAssessmentError,
  createAssessmentIdempotencyKey,
  type PaperOut,
  type QuestionOut,
} from '@/services/assessments';
import { isResponseStillValid, validatePaperFreezeSelection } from './m7Logic';

interface Props {
  questions: QuestionOut[];
  onRefreshQuestions?: () => void;
}

export function PaperFreezePanel({ questions, onRefreshQuestions }: Props) {
  const [title, setTitle] = useState('');
  const [requiredDimsInput, setRequiredDimsInput] = useState(
    '技术能力,工程落地',
  );
  const [selectedVersionIds, setSelectedVersionIds] = useState<number[]>([]);
  const [freezing, setFreezing] = useState(false);
  const [freezeError, setFreezeError] = useState<string | null>(null);
  const [freezeNotice, setFreezeNotice] = useState<string | null>(null);

  const [frozenPapers, setFrozenPapers] = useState<PaperOut[]>([]);
  const [lookupId, setLookupId] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [activePaper, setActivePaper] = useState<PaperOut | null>(null);

  const lookupSeqRef = useRef(0);

  const requiredDimensions = useMemo(
    () =>
      requiredDimsInput
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean),
    [requiredDimsInput],
  );

  const validation = useMemo(
    () =>
      validatePaperFreezeSelection(
        selectedVersionIds,
        requiredDimensions,
        questions,
      ),
    [questions, requiredDimensions, selectedVersionIds],
  );

  const toggleQuestionVersion = (versionId: number) => {
    setFreezeError(null);
    setSelectedVersionIds((prev) =>
      prev.includes(versionId)
        ? prev.filter((id) => id !== versionId)
        : [...prev, versionId],
    );
  };

  const handleFreezePaper = async () => {
    if (freezing) return;
    setFreezeError(null);
    setFreezeNotice(null);

    if (!title.trim()) {
      setFreezeError('请填写待冻结的试卷名称。');
      return;
    }
    if (!validation.valid) {
      if (validation.duplicateVersionIds.length > 0 || validation.duplicateQuestionIds.length > 0) {
        setFreezeError('所选试题存在重复题目，去重后才可冻结试卷版本。');
      } else if (validation.missingDimensions.length > 0) {
        setFreezeError(
          `所选试题尚未覆盖全部必考维度：${validation.missingDimensions.join('、')}。`,
        );
      } else {
        setFreezeError('请至少选择 1 道试题并填写必考维度。');
      }
      return;
    }

    setFreezing(true);
    try {
      const created = await assessmentM7Api.createPaper(
        {
          title: title.trim(),
          question_version_ids: selectedVersionIds,
          required_dimensions: requiredDimensions,
        },
        createAssessmentIdempotencyKey('paper-freeze'),
      );
      setActivePaper(created);
      setFrozenPapers((prev) => [
        created,
        ...prev.filter((item) => item.paper_version_id !== created.paper_version_id),
      ]);
      setFreezeNotice(
        `试卷「${created.title}」已冻结为版本 #${created.paper_version_id}。`,
      );
      setTitle('');
      setSelectedVersionIds([]);
    } catch (err) {
      const classified = classifyAssessmentError(err);
      setFreezeError(classified.message);
    } finally {
      setFreezing(false);
    }
  };

  const handleLookupPaper = async () => {
    const parsedId = Number(lookupId.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setLookupError('请输入有效的正整数试卷编号。');
      return;
    }
    const seq = ++lookupSeqRef.current;
    setLookingUp(true);
    setLookupError(null);
    try {
      const paper = await assessmentM7Api.getPaper(parsedId);
      if (!isResponseStillValid(seq, lookupSeqRef.current, parsedId, parsedId, false)) {
        return;
      }
      setActivePaper(paper);
      setFrozenPapers((prev) => [
        paper,
        ...prev.filter((item) => item.paper_version_id !== paper.paper_version_id),
      ]);
    } catch (err) {
      if (seq !== lookupSeqRef.current) return;
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        setActivePaper(null);
      }
      setLookupError(classified.message);
    } finally {
      if (seq === lookupSeqRef.current) {
        setLookingUp(false);
      }
    }
  };

  return (
    <div className="grid min-w-0 grid-cols-12 items-start gap-4">
      {/* 左 7 列：去重组卷与冻结 */}
      <section className="col-span-12 min-w-0 space-y-4 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-7">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
          <div className="flex items-center gap-3">
            <div className="lumi-stage flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border">
              <LumiMascot state={freezing ? 'thinking' : 'idle'} size={34} />
            </div>
            <div>
              <h2 className="text-base font-semibold text-primary">
                去重组卷与冻结试卷版本
              </h2>
              <p className="text-xs text-secondary">
                冻结后的试卷版本绑定不可变题版与原量规，保障同卷复测与复核可追溯。
              </p>
            </div>
          </div>
          {onRefreshQuestions && (
            <Button variant="secondary" size="sm" onClick={onRefreshQuestions}>
              同步题库
            </Button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs font-medium text-secondary">
            冻结试卷名称
            <Input
              className="mt-1"
              value={title}
              placeholder="如：2026 后端架构师 L3 标准卷"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium text-secondary">
            必考能力维度（逗号分隔）
            <Input
              className="mt-1"
              value={requiredDimsInput}
              onChange={(e) => setRequiredDimsInput(e.target.value)}
            />
          </label>
        </div>

        {/* 预检状态条 */}
        <div className="rounded-lg border border-border bg-elevated p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-primary tabular-nums">
              已选题版：{selectedVersionIds.length} 道 · 已覆盖维度：
              {validation.coveredDimensions.length > 0
                ? validation.coveredDimensions.join('、')
                : '暂未选择'}
            </span>
            <Badge tone={validation.valid ? 'success' : 'warning'}>
              {validation.valid ? '满足冻结条件' : '待补齐维度或去重'}
            </Badge>
          </div>
          {validation.missingDimensions.length > 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-status-warning">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              仍缺必考维度：{validation.missingDimensions.join('、')}
            </p>
          )}
          {validation.duplicateQuestionIds.length > 0 && (
            <p className="mt-1.5 flex items-center gap-1.5 text-status-danger">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              检测到重复原题（#{validation.duplicateQuestionIds.join('、#')}），请取消重复选择。
            </p>
          )}
        </div>

        {freezeError && (
          <div
            role="alert"
            className="rounded-lg bg-status-danger-bg px-3.5 py-2.5 text-xs text-status-danger"
          >
            {freezeError}
          </div>
        )}

        {freezeNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg bg-status-success-bg px-3.5 py-2.5 text-xs text-status-success"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{freezeNotice}</span>
          </div>
        )}

        {/* 题库勾选区 */}
        {questions.length === 0 ? (
          <EmptyState
            title="暂无可选试题"
            description="请先在「题库与质量」中加载或新增试题后再冻结试卷版本。"
            icon={<FileLock2 className="h-5 w-5" />}
          />
        ) : (
          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {questions.map((q) => {
              const checked = selectedVersionIds.includes(q.question_version_id);
              return (
                <button
                  key={q.question_version_id}
                  type="button"
                  aria-pressed={checked}
                  onClick={() => toggleQuestionVersion(q.question_version_id)}
                  className={cn(
                    'flex w-full cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors',
                    checked
                      ? 'border-accent bg-accent-subtle'
                      : 'border-border bg-elevated hover:border-border-strong hover:bg-surface',
                  )}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border text-[10px] font-bold',
                      checked
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-border-strong bg-surface text-transparent',
                    )}
                  >
                    ✓
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="accent">{q.capability_dim}</Badge>
                      <Badge tone="neutral">{q.difficulty_level}</Badge>
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        题版 #{q.question_version_id} · {q.score_weight ?? 10} 分
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-primary">
                      {q.stem}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-border pt-3">
          <span className="text-xs text-muted">
            冻结后将生成内容摘要与不可变版本编号，支持后续复测与复核对照。
          </span>
          <Button
            variant="primary"
            size="sm"
            loading={freezing}
            disabled={!validation.valid || !title.trim()}
            onClick={() => void handleFreezePaper()}
          >
            <FileLock2 className="h-3.5 w-3.5" />
            冻结试卷版本
          </Button>
        </div>
      </section>

      {/* 右 5 列：按编号回读与冻结快照详情 */}
      <aside className="col-span-12 min-w-0 space-y-4 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-5">
        <div>
          <h3 className="text-base font-semibold text-primary">
            已冻结试卷快照查验
          </h3>
          <p className="mt-1 text-xs text-secondary">
            按试卷编号回读服务端不可变快照、内容指纹与质量检查结果。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Input
            aria-label="查询冻结试卷编号"
            value={lookupId}
            placeholder="输入试卷编号，如 101"
            onChange={(e) => setLookupId(e.target.value)}
            className="flex-1 tabular-nums"
          />
          <Button
            variant="secondary"
            size="sm"
            loading={lookingUp}
            onClick={() => void handleLookupPaper()}
          >
            <Search className="h-3.5 w-3.5" />
            查验版本
          </Button>
        </div>

        {lookupError && (
          <ErrorState
            message={lookupError}
            onRetry={() => void handleLookupPaper()}
          />
        )}

        {activePaper ? (
          <div className="space-y-3 rounded-xl border border-border-accent bg-elevated p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-semibold text-primary">
                  {activePaper.title}
                </h4>
                <p className="mt-0.5 font-mono text-xs text-muted tabular-nums">
                  试卷 #{activePaper.id} · 冻结版本 #{activePaper.paper_version_id}
                </p>
              </div>
              <Badge
                tone={
                  activePaper.duplicate_question_ids.length === 0 &&
                  activePaper.missing_dimensions.length === 0
                    ? 'success'
                    : 'warning'
                }
              >
                {activePaper.duplicate_question_ids.length === 0 &&
                activePaper.missing_dimensions.length === 0
                  ? '已冻结合格'
                  : '含质量提示'}
              </Badge>
            </div>

            <div className="flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs">
              <Hash className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span className="text-muted">内容指纹：</span>
              <span className="truncate font-mono text-primary">
                {activePaper.content_hash}
              </span>
            </div>

            <div>
              <div className="text-xs font-medium text-secondary">
                绑定题版列表（{activePaper.question_version_ids.length} 题）
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {activePaper.question_version_ids.map((vid) => (
                  <Badge key={vid} tone="neutral" className="font-mono tabular-nums">
                    题版 #{vid}
                  </Badge>
                ))}
              </div>
            </div>

            {activePaper.duplicate_question_ids.length > 0 && (
              <div className="rounded-lg bg-status-warning-bg px-3 py-2 text-xs text-status-warning">
                检测到重复原题：#{activePaper.duplicate_question_ids.join('、#')}
              </div>
            )}

            {activePaper.missing_dimensions.length > 0 && (
              <div className="rounded-lg bg-status-warning-bg px-3 py-2 text-xs text-status-warning">
                缺少必考维度：{activePaper.missing_dimensions.join('、')}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-elevated p-6">
            <EmptyState
              title="尚未选定冻结快照"
              description="在左侧冻结新试卷，或输入已有试卷编号进行快照回读。"
              icon={<FileLock2 className="h-5 w-5" />}
            />
          </div>
        )}

        {frozenPapers.length > 0 && (
          <div className="space-y-2 border-t border-border pt-3">
            <div className="text-xs font-medium text-secondary">
              本次会话已查验 / 冻结记录
            </div>
            <div className="space-y-1.5">
              {frozenPapers.map((item) => (
                <button
                  key={item.paper_version_id}
                  type="button"
                  onClick={() => setActivePaper(item)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                    activePaper?.paper_version_id === item.paper_version_id
                      ? 'border-accent bg-accent-subtle text-primary'
                      : 'border-border bg-elevated text-secondary hover:bg-surface',
                  )}
                >
                  <span className="truncate font-medium">{item.title}</span>
                  <span className="shrink-0 font-mono text-muted tabular-nums">
                    版本 #{item.paper_version_id}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-start gap-2 rounded-lg border border-border-accent bg-accent-subtle px-3 py-2.5 text-xs text-accent">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            派发测评仍须走审批中心核准；在出卷请求中直接绑定指定冻结版本将随共享协议同步后自动启用。
          </span>
        </div>
      </aside>
    </div>
  );
}
