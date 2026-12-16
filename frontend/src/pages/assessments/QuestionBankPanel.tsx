import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  EmptyState,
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
  type QuestionWrite,
} from '@/services/assessments';
import {
  analyzeQuestionBankQuality,
  isResponseStillValid,
} from './m7Logic';

interface Props {
  onQuestionsLoaded?: (questions: QuestionOut[]) => void;
}

const QUESTION_TYPE_LABELS: Record<'single' | 'multi' | 'scenario', string> = {
  single: '单选题',
  multi: '多选题',
  scenario: '情景主观题',
};

const SOURCE_LABELS: Record<string, string> = {
  manual: '人工编制',
  ai: '智能生成',
  ai_generated: '智能生成',
};

const DIFFICULTY_LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5'] as const;

interface QuestionFormState {
  job_category: string;
  capability_dim: string;
  difficulty_level: string;
  question_type: 'single' | 'multi' | 'scenario';
  stem: string;
  optionsText: string;
  reference_answer: string;
  score_weight: string;
  knowledge_point: string;
  rubricText: string;
  source: string;
  reason: string;
}

const DEFAULT_FORM: QuestionFormState = {
  job_category: 'tech',
  capability_dim: '技术能力',
  difficulty_level: 'L3',
  question_type: 'single',
  stem: '',
  optionsText: 'A. 选项一\nB. 选项二\nC. 选项三\nD. 选项四',
  reference_answer: 'A',
  score_weight: '10',
  knowledge_point: '核心架构与工程规范',
  rubricText: '0分: 未作答或判断错误\n10分: 回答准确且理由充分',
  source: 'manual',
  reason: '补充岗位测评标准题库',
};

function rubricToText(rubric: Record<string, string>): string {
  return Object.entries(rubric)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n');
}

function parseRubricText(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const sepIndex = line.search(/[:：]/);
    if (sepIndex <= 0) continue;
    const key = line.slice(0, sepIndex).trim();
    const val = line.slice(sepIndex + 1).trim();
    if (key && val) {
      result[key] = val;
    }
  }
  return result;
}

export function QuestionBankPanel({ onQuestionsLoaded }: Props) {
  const [questions, setQuestions] = useState<QuestionOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);

  const [keyword, setKeyword] = useState('');
  const [dimFilter, setDimFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'' | 'single' | 'multi' | 'scenario'>('');
  const [requiredDimsInput, setRequiredDimsInput] = useState(
    '技术能力,工程落地,业务理解',
  );

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<QuestionOut | null>(null);
  const [form, setForm] = useState<QuestionFormState>(DEFAULT_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictDetected, setConflictDetected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadSeqRef = useRef(0);
  const revokedRef = useRef(false);

  const loadQuestions = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await assessmentM7Api.listQuestions({ page: 1, page_size: 100 });
      if (!isResponseStillValid(seq, loadSeqRef.current, 'bank', 'bank', revokedRef.current)) {
        return;
      }
      setRevoked(false);
      setQuestions(res.items);
      onQuestionsLoaded?.(res.items);
    } catch (err) {
      if (!isResponseStillValid(seq, loadSeqRef.current, 'bank', 'bank', revokedRef.current)) {
        return;
      }
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setRevoked(true);
        setQuestions([]);
        onQuestionsLoaded?.([]);
      }
      setErrorMsg(classified.message);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [onQuestionsLoaded]);

  useEffect(() => {
    revokedRef.current = false;
    void loadQuestions();
  }, [loadQuestions]);

  const requiredDims = useMemo(
    () =>
      requiredDimsInput
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter(Boolean),
    [requiredDimsInput],
  );

  const quality = useMemo(
    () => analyzeQuestionBankQuality(questions, requiredDims),
    [questions, requiredDims],
  );

  const allDimensions = useMemo(
    () => Object.keys(quality.byDimension).sort(),
    [quality.byDimension],
  );

  const filteredQuestions = useMemo(() => {
    const term = keyword.trim().toLowerCase();
    return questions.filter((q) => {
      if (dimFilter && q.capability_dim !== dimFilter) return false;
      if (levelFilter && q.difficulty_level !== levelFilter) return false;
      if (typeFilter && q.question_type !== typeFilter) return false;
      if (
        term &&
        ![q.stem, q.knowledge_point, q.capability_dim].some((v) =>
          v.toLowerCase().includes(term),
        )
      ) {
        return false;
      }
      return true;
    });
  }, [dimFilter, keyword, levelFilter, questions, typeFilter]);

  const openCreateModal = () => {
    setEditing(null);
    setForm(DEFAULT_FORM);
    setFormError(null);
    setConflictDetected(false);
    setModalOpen(true);
  };

  const openEditModal = (q: QuestionOut) => {
    setEditing(q);
    setForm({
      job_category: q.job_category,
      capability_dim: q.capability_dim,
      difficulty_level: q.difficulty_level,
      question_type: q.question_type,
      stem: q.stem,
      optionsText: (q.options_json ?? []).join('\n'),
      reference_answer: q.reference_answer,
      score_weight: String(q.score_weight ?? 10),
      knowledge_point: q.knowledge_point,
      rubricText: rubricToText(q.rubric),
      source: q.source,
      reason: q.reason,
    });
    setFormError(null);
    setConflictDetected(false);
    setModalOpen(true);
  };

  const handleSaveQuestion = async () => {
    if (saving) return;
    setFormError(null);
    setConflictDetected(false);

    const scoreWeight = Number(form.score_weight);
    if (!Number.isInteger(scoreWeight) || scoreWeight < 1 || scoreWeight > 100) {
      setFormError('分值权重须为 1～100 之间的整数。');
      return;
    }
    if (!form.stem.trim() || !form.capability_dim.trim() || !form.knowledge_point.trim()) {
      setFormError('请完整填写题干、考察维度与知识点。');
      return;
    }
    if (!form.reference_answer.trim() || !form.reason.trim()) {
      setFormError('请填写参考答案与变更说明。');
      return;
    }
    const rubric = parseRubricText(form.rubricText);
    if (Object.keys(rubric).length === 0) {
      setFormError('请按“分档: 评分标准”格式填写至少一条评分量规。');
      return;
    }

    const options =
      form.question_type === 'scenario'
        ? null
        : form.optionsText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);

    if (form.question_type !== 'scenario' && (!options || options.length < 2)) {
      setFormError('客观题请至少填写 2 个选项（每行一个）。');
      return;
    }

    const payload: QuestionWrite = {
      job_category: form.job_category.trim() || 'tech',
      capability_dim: form.capability_dim.trim(),
      difficulty_level: form.difficulty_level,
      question_type: form.question_type,
      stem: form.stem.trim(),
      options_json: options,
      reference_answer: form.reference_answer.trim(),
      score_weight: scoreWeight,
      knowledge_point: form.knowledge_point.trim(),
      rubric,
      source: form.source.trim() || 'manual',
      reason: form.reason.trim(),
    };

    setSaving(true);
    try {
      const saved = editing
        ? await assessmentM7Api.updateQuestion(
            editing.id,
            payload,
            editing.row_version,
            createAssessmentIdempotencyKey(`q-upd-${editing.id}`),
          )
        : await assessmentM7Api.createQuestion(
            payload,
            createAssessmentIdempotencyKey('q-new'),
          );

      setModalOpen(false);
      setNotice(
        editing
          ? `已更新试题「${saved.knowledge_point}」，当前版本 v${saved.row_version}（题版 #${saved.question_version_id}）。`
          : `已新增试题「${saved.knowledge_point}」（题版 #${saved.question_version_id}）。`,
      );
      await loadQuestions();
    } catch (err) {
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'conflict') {
        setConflictDetected(true);
      }
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setRevoked(true);
        setModalOpen(false);
        setErrorMsg(classified.message);
        return;
      }
      setFormError(classified.message);
    } finally {
      setSaving(false);
    }
  };

  const mascotState: LumiState = loading
    ? 'thinking'
    : errorMsg || questions.length === 0
      ? 'empty'
      : quality.qualityReady
        ? 'celebrate'
        : 'idle';

  const duplicateIdSet = useMemo(
    () => new Set(quality.duplicateQuestionIds),
    [quality.duplicateQuestionIds],
  );
  const incompleteRubricSet = useMemo(
    () => new Set(quality.incompleteRubricIds),
    [quality.incompleteRubricIds],
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* 质量总览条 */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-island">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="lumi-stage flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border">
              <LumiMascot state={mascotState} size={40} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-primary">
                  题库版本与质量巡检
                </h2>
                <Badge tone={quality.qualityReady ? 'success' : 'warning'}>
                  {quality.qualityReady ? '题库质量就绪' : '存在待核验项'}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-secondary">
                统一维护人工编制题与智能生成题，自动识别重复题干、量规缺失与目标能力维度缺口。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => {
                revokedRef.current = false;
                void loadQuestions();
              }}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新题库
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={revoked}
              onClick={openCreateModal}
            >
              <Plus className="h-3.5 w-3.5" />
              新增试题
            </Button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">题库总量</div>
            <div className="mt-1 font-mono text-xl font-bold text-primary tabular-nums">
              {quality.total}
              <span className="ml-1 font-sans text-xs font-normal text-muted">
                道
              </span>
            </div>
            <div className="mt-1 text-[11px] text-secondary tabular-nums">
              单选 {quality.byType.single} · 多选 {quality.byType.multi} · 情景{' '}
              {quality.byType.scenario}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">重复题干预警</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                quality.duplicateQuestionIds.length > 0
                  ? 'text-status-warning'
                  : 'text-status-success',
              )}
            >
              {quality.duplicateQuestionIds.length}
              <span className="ml-1 font-sans text-xs font-normal text-muted">
                道
              </span>
            </div>
            <div className="mt-1 text-[11px] text-secondary">
              {quality.duplicateGroups.length > 0
                ? `发现 ${quality.duplicateGroups.length} 组重复题干`
                : '未检测到重复题干'}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">评分量规完整度</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                quality.incompleteRubricIds.length > 0
                  ? 'text-status-danger'
                  : 'text-status-success',
              )}
            >
              {quality.total > 0
                ? Math.round(
                    ((quality.total - quality.incompleteRubricIds.length) /
                      quality.total) *
                      100,
                  )
                : 0}
              %
            </div>
            <div className="mt-1 text-[11px] text-secondary">
              {quality.incompleteRubricIds.length > 0
                ? `${quality.incompleteRubricIds.length} 道题缺少有效量规`
                : '全部试题均已绑定原量规'}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
            <div className="text-xs text-muted">目标维度覆盖</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                quality.missingDimensions.length > 0
                  ? 'text-status-warning'
                  : 'text-status-success',
              )}
            >
              {quality.coveredDimensions.length}
              <span className="ml-1 font-sans text-xs font-normal text-muted">
                维
              </span>
            </div>
            <div className="mt-1 truncate text-[11px] text-secondary">
              {quality.missingDimensions.length > 0
                ? `缺口：${quality.missingDimensions.join('、')}`
                : '目标维度已全部覆盖'}
            </div>
          </div>
        </div>

        {/* 质量告警条 */}
        {(quality.duplicateGroups.length > 0 || quality.missingDimensions.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              {quality.duplicateGroups.length > 0 &&
                `发现重复题干 ${quality.duplicateGroups.length} 组（涉及试题 #${quality.duplicateQuestionIds.join('、#')}）；`}
              {quality.missingDimensions.length > 0 &&
                `当前目标巡检维度存在缺口：${quality.missingDimensions.join('、')}。`}
            </span>
          </div>
        )}
      </section>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-border bg-status-success-bg px-4 py-3 text-xs text-status-success"
        >
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="cursor-pointer underline"
          >
            收起
          </button>
        </div>
      )}

      {/* 筛选条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="w-56"
            aria-label="搜索题库"
            value={keyword}
            placeholder="搜索题干、知识点或维度"
            onChange={(e) => setKeyword(e.target.value)}
          />
          <Select
            aria-label="按能力维度筛选"
            value={dimFilter}
            onChange={(e) => setDimFilter(e.target.value)}
          >
            <option value="">全部能力维度</option>
            {allDimensions.map((dim) => (
              <option key={dim} value={dim}>
                {dim}
              </option>
            ))}
          </Select>
          <Select
            aria-label="按难度层级筛选"
            value={levelFilter}
            onChange={(e) => setLevelFilter(e.target.value)}
          >
            <option value="">全部难度</option>
            {DIFFICULTY_LEVELS.map((lv) => (
              <option key={lv} value={lv}>
                {lv}
              </option>
            ))}
          </Select>
          <Select
            aria-label="按题型筛选"
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value as '' | 'single' | 'multi' | 'scenario')
            }
          >
            <option value="">全部题型</option>
            <option value="single">单选题</option>
            <option value="multi">多选题</option>
            <option value="scenario">情景主观题</option>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <label className="text-xs text-muted" htmlFor="bank-required-dims">
            巡检必覆维度
          </label>
          <Input
            id="bank-required-dims"
            className="w-56"
            value={requiredDimsInput}
            onChange={(e) => setRequiredDimsInput(e.target.value)}
            placeholder="逗号分隔，如：技术能力,工程落地"
          />
        </div>
      </div>

      {/* 试题列表 */}
      {loading ? (
        <div className="space-y-3">
          <SkeletonBlock className="h-24 w-full rounded-xl" />
          <SkeletonBlock className="h-24 w-full rounded-xl" />
        </div>
      ) : errorMsg ? (
        <ErrorState
          message={errorMsg}
          onRetry={() => {
            revokedRef.current = false;
            void loadQuestions();
          }}
        />
      ) : filteredQuestions.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-10 shadow-island">
          <EmptyState
            title="暂无符合条件的试题"
            description={
              questions.length === 0
                ? '点击右上角「新增试题」录入标准题目与评分量规。'
                : '请调整关键词或筛选条件。'
            }
            icon={<BookOpenCheck className="h-5 w-5" />}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {filteredQuestions.map((q) => {
            const isDup = duplicateIdSet.has(q.id);
            const hasIncompleteRubric = incompleteRubricSet.has(q.id);
            const rubricEntries = Object.entries(q.rubric ?? {});

            return (
              <article
                key={q.id}
                className={cn(
                  'rounded-xl border bg-surface p-4 shadow-island',
                  isDup ? 'border-status-warning' : 'border-border',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="accent">{q.capability_dim}</Badge>
                      <Badge tone="neutral">{q.difficulty_level}</Badge>
                      <Badge tone="neutral">
                        {QUESTION_TYPE_LABELS[q.question_type]}
                      </Badge>
                      <Badge tone="neutral">
                        {SOURCE_LABELS[q.source] ?? q.source}
                      </Badge>
                      <span className="font-mono text-xs text-muted tabular-nums">
                        版本 v{q.row_version} · 题版 #{q.question_version_id} ·{' '}
                        {q.score_weight ?? 10} 分
                      </span>
                      {isDup && <Badge tone="warning">重复题干</Badge>}
                      {hasIncompleteRubric && (
                        <Badge tone="danger">量规不完整</Badge>
                      )}
                    </div>

                    <p className="text-sm font-medium leading-relaxed text-primary">
                      {q.stem}
                    </p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-secondary">
                      <span>知识点：{q.knowledge_point}</span>
                      <span>更新说明：{q.reason}</span>
                    </div>

                    {rubricEntries.length > 0 && (
                      <details className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs">
                        <summary className="cursor-pointer font-medium text-accent">
                          查看原评分量规（{rubricEntries.length} 档）
                        </summary>
                        <ul className="mt-2 space-y-1 text-secondary">
                          {rubricEntries.map(([band, desc]) => (
                            <li key={band}>
                              <strong className="text-primary">{band}：</strong>
                              {desc}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>

                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => openEditModal(q)}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    编辑修订
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 新增 / 编辑试题弹窗 */}
      <ModalDialog
        open={modalOpen}
        onClose={() => {
          if (!saving) setModalOpen(false);
        }}
        title={editing ? `编辑试题（版本 v${editing.row_version}）` : '新增试题'}
        subtitle="每次修订都会生成新的试题版本，已冻结试卷将继续绑定原题版与原量规"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => setModalOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={() => void handleSaveQuestion()}
            >
              {editing ? '保存新版本' : '保存入库'}
            </Button>
          </>
        }
      >
        <fieldset disabled={saving} className="space-y-3">
          {formError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-status-danger-bg p-3 text-xs text-status-danger"
            >
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                {formError}
              </span>
              {conflictDetected && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setModalOpen(false);
                    void loadQuestions();
                  }}
                >
                  刷新最新题库
                </Button>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-secondary">
              岗位序列
              <Input
                className="mt-1"
                value={form.job_category}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, job_category: e.target.value }))
                }
              />
            </label>
            <label className="text-xs font-medium text-secondary">
              考察能力维度
              <Input
                className="mt-1"
                value={form.capability_dim}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    capability_dim: e.target.value,
                  }))
                }
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs font-medium text-secondary">
              难度层级
              <Select
                className="mt-1 w-full"
                value={form.difficulty_level}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    difficulty_level: e.target.value,
                  }))
                }
              >
                {DIFFICULTY_LEVELS.map((lv) => (
                  <option key={lv} value={lv}>
                    {lv}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-xs font-medium text-secondary">
              题型
              <Select
                className="mt-1 w-full"
                value={form.question_type}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    question_type: e.target.value as
                      | 'single'
                      | 'multi'
                      | 'scenario',
                  }))
                }
              >
                <option value="single">单选题</option>
                <option value="multi">多选题</option>
                <option value="scenario">情景主观题</option>
              </Select>
            </label>
            <label className="text-xs font-medium text-secondary">
              分值权重（1～100）
              <Input
                className="mt-1 tabular-nums"
                type="number"
                min={1}
                max={100}
                value={form.score_weight}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, score_weight: e.target.value }))
                }
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-secondary">
            题干内容
            <Textarea
              className="mt-1"
              rows={3}
              value={form.stem}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, stem: e.target.value }))
              }
              placeholder="请输入清晰的业务场景或问题题干…"
            />
          </label>

          {form.question_type !== 'scenario' && (
            <label className="block text-xs font-medium text-secondary">
              选项列表（每行一个）
              <Textarea
                className="mt-1"
                rows={3}
                value={form.optionsText}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, optionsText: e.target.value }))
                }
              />
            </label>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-secondary">
              参考答案（仅管理员与 HR 可见）
              <Input
                className="mt-1"
                value={form.reference_answer}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    reference_answer: e.target.value,
                  }))
                }
              />
            </label>
            <label className="text-xs font-medium text-secondary">
              知识点标签
              <Input
                className="mt-1"
                value={form.knowledge_point}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    knowledge_point: e.target.value,
                  }))
                }
              />
            </label>
          </div>

          <label className="block text-xs font-medium text-secondary">
            评分量规（每行“分档: 评分标准”）
            <Textarea
              className="mt-1"
              rows={3}
              value={form.rubricText}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, rubricText: e.target.value }))
              }
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-medium text-secondary">
              题目来源
              <Select
                className="mt-1 w-full"
                value={form.source}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, source: e.target.value }))
                }
              >
                <option value="manual">人工编制</option>
                <option value="ai">智能生成</option>
              </Select>
            </label>
            <label className="text-xs font-medium text-secondary">
              修订 / 录入说明
              <Input
                className="mt-1"
                value={form.reason}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, reason: e.target.value }))
                }
              />
            </label>
          </div>
        </fieldset>
      </ModalDialog>
    </div>
  );
}
