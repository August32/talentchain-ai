import {
  AlertTriangle,
  ArrowUpRight,
  Clock3,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { RunChecksPanel } from '@/pages/skills/RunChecksPanel';
import { Badge, Button, EmptyState, Input, SkeletonBlock } from '@/components/ui';
import { assistant } from '@/services/assistant';
import { ApiBusinessError } from '@/services/errors';
import { BUSINESS_ERROR_CODES } from '@/types';
import {
  canAccessRouteWithCapabilities,
  useAuthStore,
} from '@/stores/authStore';
import type {
  AssistantBriefing,
  AssistantRunView,
  AssistantStart,
  MemoryView,
} from '@/types/assistant';
import {
  PAGE_DISPLAY_LABELS,
  deduplicateBriefings,
  formatBriefingEvidence,
  formatBriefingTime,
  resolveRegisteredPageKey,
  sanitizeBriefingActionPath,
} from './assistantHelpers';

const modules = [
  ['archive', '档案解析'],
  ['assessment', '测评核验'],
  ['matching', '岗位匹配'],
  ['training', '培养预览'],
  ['analytics', '授权统计'],
] as const;

const layerNames = {
  work: '工作记忆',
  session: '会话记忆',
  preference: '表达偏好',
  task: '任务记忆',
};

const runNames = {
  paused: '已暂停',
  running: '进行中',
  completed: '已完成',
  cancelled: '已停止',
  interrupted: '已中断',
};

const fieldNames: Record<string, string> = {
  profile: '档案',
  basic_info: '基础信息',
  full_name: '姓名',
  phone: '电话',
  email: '邮箱',
  birth_year: '出生年份',
  highest_education: '最高学历',
  work_years: '工作年限',
  work_experiences: '工作经历',
  project_experiences: '项目经历',
  profile_tags: '能力标签',
  skills: '技能',
  domain_tags: '行业',
  suggested_level: '建议等级',
  fit_positions: '适配岗位',
  potential_grade: '潜力建议',
  duplicate_id: '疑似重复对象',
  total_score: '综合得分',
  dimension_scores: '分项得分',
  advantages: '优势',
  shortcomings: '差距',
  recommendation: '建议',
  explanation: '依据说明',
  plan_title: '培养计划',
  weaknesses: '能力差距',
  course_items: '建议课程',
  dimension: '能力维度',
  standard_score: '岗位标准',
  actual_score: '当前水平',
  gap: '差距',
  course_title: '课程',
  course_id: '课程编号',
  report: '核验说明',
  talent_id: '人才编号',
  status: '状态',
  missing_assessment: '缺少已完成测评',
  metric: '统计口径',
  value: '数量',
  talent_ids: '授权对象',
  selected_authorized_talents: '本次选定的授权人才',
};

function formatBusiness(value: unknown, depth = 0): string {
  if (depth > 6) return '详见来源记录';
  if (value === null || value === undefined) return '未提供';
  if (Array.isArray(value)) {
    return value.length
      ? value.map((item) => formatBusiness(item, depth + 1)).join('\n')
      : '无';
  }
  if (typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => `${fieldNames[key] ?? key}：${formatBusiness(item, depth + 1)}`)
      .join('\n');
  }
  return fieldNames[String(value)] ?? String(value);
}

export interface AssistantPanelProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideFloatingTrigger?: boolean;
}

export function AssistantPanel({
  open: controlledOpen,
  onOpenChange,
  hideFloatingTrigger = false,
}: AssistantPanelProps = {}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, capabilities, capabilitiesStatus, backendMode, sessionNonce } =
    useAuthStore();

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const pageKey = resolveRegisteredPageKey(location.pathname);

  // 页面提醒与摘要状态（严禁跨账号/跨页缓存）
  const [briefings, setBriefings] = useState<AssistantBriefing[]>([]);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const [briefingError, setBriefingError] = useState<{
    code: number;
    message: string;
  } | null>(null);

  // M4 运行与记忆状态
  const [question, setQuestion] = useState('');
  const [tags, setTags] = useState<number[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [selected, setSelected] =
    useState<NonNullable<AssistantStart['modules']>>(['archive']);
  const [run, setRun] = useState<AssistantRunView | null>(null);
  const [memory, setMemory] = useState<MemoryView | null>(null);
  const [detail, setDetail] = useState<'brief' | 'detailed'>('brief');
  const [language, setLanguage] = useState<'zh' | 'en'>('zh');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDraft, setConfirmDraft] = useState(false);

  const state = useUnifiedSSE();
  const { startStreaming, stopStreaming, resetStreamState } = state;

  const epoch = useRef(0);
  const pageEpoch = useRef(0);
  const runRevision = useRef(0);
  const memoryLoadedRef = useRef(false);
  const briefingAbortRef = useRef<AbortController | null>(null);
  const intent = useRef({ signature: '', key: '' });
  const lastSessionKeyRef = useRef(`${sessionNonce}:${user?.id ?? ''}`);

  const allowed =
    capabilitiesStatus === 'ready' &&
    Boolean(capabilities?.features.includes('assistant:v1'));

  const loadBriefings = useCallback(
    async (targetPage: string) => {
      if (!allowed) return;
      briefingAbortRef.current?.abort();
      const ctrl = new AbortController();
      briefingAbortRef.current = ctrl;
      const accountEpoch = epoch.current;
      const currentPageEpoch = pageEpoch.current;
      setBriefingLoading(true);
      setBriefingError(null);
      try {
        const res = await assistant.briefings(targetPage, ctrl.signal);
        if (
          ctrl.signal.aborted ||
          accountEpoch !== epoch.current ||
          currentPageEpoch !== pageEpoch.current
        ) {
          return;
        }
        setBriefings(deduplicateBriefings(res));
      } catch (err) {
        if (
          ctrl.signal.aborted ||
          accountEpoch !== epoch.current ||
          currentPageEpoch !== pageEpoch.current
        ) {
          return;
        }
        const code =
          err instanceof ApiBusinessError
            ? err.code
            : BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE;
        const message =
          err instanceof ApiBusinessError
            ? err.message
            : '页面提醒与摘要暂不可用，请稍后重试';
        setBriefings([]);
        setBriefingError({ code, message });
      } finally {
        if (
          !ctrl.signal.aborted &&
          accountEpoch === epoch.current &&
          currentPageEpoch === pageEpoch.current
        ) {
          setBriefingLoading(false);
        }
      }
    },
    [allowed],
  );

  const loadMemory = useCallback(async () => {
    if (!allowed) return;
    const revision = epoch.current;
    memoryLoadedRef.current = true;
    try {
      const value = await assistant.memory();
      if (revision === epoch.current) {
        setMemory(value);
      }
    } catch (err) {
      if (revision === epoch.current) {
        memoryLoadedRef.current = false;
        setError(err instanceof Error ? err.message : '记忆加载失败，请重试');
      }
    }
  }, [allowed]);

  // 切号或会话变更：立即中止全部请求并清空摘要、会话、正文、图表、对象标签与记忆
  useEffect(() => {
    const nextKey = `${sessionNonce}:${user?.id ?? ''}`;
    const sessionChanged = lastSessionKeyRef.current !== nextKey;
    lastSessionKeyRef.current = nextKey;
    epoch.current += 1;
    pageEpoch.current += 1;
    runRevision.current += 1;
    memoryLoadedRef.current = false;
    briefingAbortRef.current?.abort();
    briefingAbortRef.current = null;
    stopStreaming();
    resetStreamState();
    if (sessionChanged) {
      setOpen(false);
    }
    setBriefings([]);
    setBriefingError(null);
    setBriefingLoading(false);
    setRun(null);
    setMemory(null);
    setTags([]);
    setTagInput('');
    setQuestion('');
    setError('');
    setBusy(false);
    setConfirmDraft(false);
    intent.current = { signature: '', key: '' };
    return () => {
      epoch.current += 1;
      pageEpoch.current += 1;
      briefingAbortRef.current?.abort();
      stopStreaming();
    };
  }, [sessionNonce, user?.id, setOpen, stopStreaming, resetStreamState]);

  // 权限关闭或失权时清理全部状态
  useEffect(() => {
    if (!allowed) {
      epoch.current += 1;
      pageEpoch.current += 1;
      runRevision.current += 1;
      memoryLoadedRef.current = false;
      briefingAbortRef.current?.abort();
      stopStreaming();
      resetStreamState();
      setBriefings([]);
      setBriefingError(null);
      setRun(null);
      setMemory(null);
      setTags([]);
    }
  }, [allowed, stopStreaming, resetStreamState]);

  // 切页隔离：立即取消旧页请求并清空旧页提醒与流状态，绝不允许晚到响应回填新页
  useEffect(() => {
    pageEpoch.current += 1;
    runRevision.current += 1;
    briefingAbortRef.current?.abort();
    briefingAbortRef.current = null;
    stopStreaming();
    resetStreamState();
    setBriefings([]);
    setBriefingError(null);
    setBriefingLoading(false);
    setRun(null);
    setConfirmDraft(false);
  }, [pageKey, stopStreaming, resetStreamState]);

  // 仅在抽屉展开或展开态切页时单次拉取当前页摘要与四层记忆
  useEffect(() => {
    if (!allowed || !open) return;
    void loadBriefings(pageKey);
    if (!memoryLoadedRef.current) {
      void loadMemory();
    }
  }, [allowed, open, pageKey, loadBriefings, loadMemory]);

  async function perform(action: () => Promise<void>) {
    const revision = epoch.current;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      if (revision === epoch.current) {
        if (
          e instanceof ApiBusinessError &&
          (e.code === BUSINESS_ERROR_CODES.UNAUTHORIZED ||
            e.code === BUSINESS_ERROR_CODES.FORBIDDEN)
        ) {
          setRun(null);
          setBriefings([]);
          resetStreamState();
        }
        setError(e instanceof Error ? e.message : '助手请求失败，请重试');
      }
    } finally {
      if (revision === epoch.current) setBusy(false);
    }
  }

  async function refresh(id: number) {
    const revision = epoch.current;
    const generation = runRevision.current;
    const [next, mem] = await Promise.all([assistant.read(id), assistant.memory()]);
    if (revision === epoch.current && generation === runRevision.current) {
      setRun(next);
      setMemory(mem);
      if (next.status === 'completed') intent.current = { signature: '', key: '' };
    }
  }

  async function execute(next: AssistantRunView) {
    const revision = epoch.current;
    const generation = runRevision.current;
    setRun(next);
    await startStreaming(`/assistant/runs/${next.id}/stream`, {});
    if (revision === epoch.current && generation === runRevision.current) {
      await refresh(next.id);
    }
  }

  function addTag(value: string) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || tags.length >= 5) {
      setError('请输入有效人才编号，最多添加五个对象');
      return;
    }
    setError('');
    setTags((current) => [...new Set([...current, Number(value)])]);
    setTagInput('');
  }

  function addBriefingTags(ids: number[]) {
    if (!ids.length) return;
    setError('');
    setTags((current) => [...new Set([...current, ...ids])].slice(0, 5));
  }

  async function removeTag(id: number) {
    const revision = epoch.current;
    runRevision.current += 1;
    const generation = runRevision.current;
    stopStreaming();
    resetStreamState();
    setTags((current) => current.filter((tag) => tag !== id));
    if (run) {
      // 立即隐藏旧结果，避免移除标签后残影回填
      setRun((prev) =>
        prev
          ? {
              ...prev,
              tags: prev.tags.filter((t) => t !== id),
              results: [],
              checks: [],
              status: 'interrupted',
              stop_reason: '对象标签已移除，正在同步运行状态',
            }
          : null,
      );
      const current = await assistant.read(run.id);
      if (revision !== epoch.current || generation !== runRevision.current) return;
      const next = await assistant.action(
        run.id,
        { action: 'remove_tags', talent_ids: [id] },
        current.row_version,
      );
      if (revision === epoch.current && generation === runRevision.current) {
        setRun(next);
        resetStreamState();
      }
    }
  }

  async function stop() {
    const revision = epoch.current;
    runRevision.current += 1;
    const generation = runRevision.current;
    stopStreaming();
    if (run) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await assistant.read(run.id);
        if (revision !== epoch.current || generation !== runRevision.current) return;
        try {
          const next = await assistant.action(
            run.id,
            { action: 'stop' },
            current.row_version,
          );
          if (revision === epoch.current && generation === runRevision.current) {
            setRun(next);
          }
          return;
        } catch (err) {
          if (
            !(err instanceof ApiBusinessError) ||
            err.code !== BUSINESS_ERROR_CODES.VERSION_CONFLICT ||
            attempt === 2
          ) {
            throw err;
          }
        }
      }
    }
  }

  const handleCloseDrawer = () => {
    if (state.isStreaming) {
      void perform(stop);
    }
    setOpen(false);
  };

  if (!allowed) return null;

  const pageTalent = new URLSearchParams(location.search).get('talent_id');
  const lumiState: LumiState =
    briefingError || error || state.error
      ? 'empty'
      : state.isStreaming
        ? state.streamedText
          ? 'streaming'
          : 'thinking'
        : briefingLoading || busy
          ? 'thinking'
          : 'idle';

  return (
    <>
      {!hideFloatingTrigger && (
        <div className="fixed bottom-6 right-6 z-40">
          <Button
            variant="primary"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Sparkles className="h-4 w-4" aria-hidden="true" />
            {open ? '收起助手' : '全局助手'}
          </Button>
        </div>
      )}

      <SlideOverDrawer
        open={open}
        onClose={handleCloseDrawer}
        title="青脉全局助手 · 提醒与协作"
        subtitle={`当前页面：${PAGE_DISPLAY_LABELS[pageKey]} · 仅按当前授权只读检索，任何敏感业务变更均须人工审批。`}
      >
        <div className="space-y-4">
          {/* 顶部小呱状态提示条 */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-elevated px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <LumiMascot state={lumiState} size={36} showHalo={false} />
              <div className="text-xs">
                <div className="font-semibold text-primary">
                  青脉小呱 · 页面协同助手
                </div>
                <div className="text-secondary">
                  切页与切换账号自动隔离上下文，旧对象移除或取消后不会回填。
                </div>
              </div>
            </div>
            <Badge tone="success">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              只读核验
            </Badge>
          </div>

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-status-danger-bg p-3 text-sm text-status-danger"
            >
              <span>{error}</span>
              {run && (
                <Button size="sm" variant="secondary" onClick={() => void perform(() => refresh(run.id))}>
                  重新核验
                </Button>
              )}
            </div>
          )}

          {/* 1. 当前页面主动提醒与带依据摘要（GET /api/v1/assistant/briefings?page=...） */}
          <section
            aria-label="当前页面提醒与摘要"
            className="space-y-3 rounded-xl border border-border bg-surface p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-primary">
                  页面提醒与摘要
                </h3>
                <Badge tone="neutral">{PAGE_DISPLAY_LABELS[pageKey]}</Badge>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={briefingLoading}
                onClick={() => void loadBriefings(pageKey)}
              >
                <RefreshCw
                  className={briefingLoading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                  aria-hidden="true"
                />
                刷新摘要
              </Button>
            </div>

            {briefingLoading ? (
              <div className="space-y-2" aria-label="正在加载页面提醒">
                <SkeletonBlock className="h-16 w-full rounded-lg" />
                <SkeletonBlock className="h-16 w-full rounded-lg" />
              </div>
            ) : briefingError ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-status-danger-bg p-3 text-xs text-status-danger"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <div className="font-semibold">页面提醒与摘要暂不可用</div>
                    <p className="mt-0.5 text-secondary">
                      {briefingError.message}（不以模拟内容替代）
                    </p>
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void loadBriefings(pageKey)}
                >
                  重新获取
                </Button>
              </div>
            ) : briefings.length === 0 ? (
              <p className="rounded-lg bg-elevated px-3 py-3 text-xs text-secondary">
                当前页面暂无需要处理的授权提醒与摘要。
              </p>
            ) : (
              <div className="space-y-2.5">
                {briefings.map((item) => {
                  const evidenceLines = formatBriefingEvidence(item.evidence);
                  const safeActionPath = sanitizeBriefingActionPath(item.action_path);
                  const isActionAuthorized = Boolean(
                    safeActionPath &&
                      user &&
                      canAccessRouteWithCapabilities(
                        user,
                        capabilities,
                        safeActionPath,
                        capabilitiesStatus,
                        backendMode,
                      ),
                  );
                  return (
                    <article
                      key={item.key}
                      className="space-y-2 rounded-lg border border-border bg-elevated p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-sm font-semibold text-primary">
                          {item.title}
                        </h4>
                        <span className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-muted tabular-nums">
                          <Clock3 className="h-3 w-3" aria-hidden="true" />
                          {formatBriefingTime(item.data_as_of)}
                        </span>
                      </div>
                      {item.summary && (
                        <p className="text-xs leading-relaxed text-secondary">
                          {item.summary}
                        </p>
                      )}
                      {evidenceLines.length > 0 && (
                        <div className="rounded-md bg-surface px-2.5 py-2 text-xs text-secondary">
                          <div className="font-medium text-primary">提醒依据：</div>
                          <ul className="mt-1 space-y-0.5">
                            {evidenceLines.map((line, idx) => (
                              <li key={idx}>· {line}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {isActionAuthorized && safeActionPath ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              navigate(safeActionPath);
                            }}
                          >
                            前往查看
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        ) : item.action_path ? (
                          <Badge tone="neutral">当前账号无该入口权限</Badge>
                        ) : null}

                        {item.talent_ids && item.talent_ids.length > 0 && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => addBriefingTags(item.talent_ids ?? [])}
                          >
                            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
                            带入对象标签（仅预览）
                          </Button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. 对象标签与跨模块任务运行（复用 M4 运行/停止/恢复/记忆栅栏） */}
          <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold text-primary">本次对象标签</h3>
            <div className="flex flex-wrap gap-2">
              {tags.map((id) => (
                <Button
                  key={id}
                  size="sm"
                  variant="secondary"
                  onClick={() => void perform(() => removeTag(id))}
                >
                  人才 #{id} · 移除
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                className="min-w-0 flex-1"
                aria-label="人才编号"
                placeholder="输入授权人才编号"
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value)}
              />
              <Button
                className="shrink-0 whitespace-nowrap"
                variant="secondary"
                onClick={() => addTag(tagInput)}
              >
                添加对象
              </Button>
            </div>
            {pageTalent && (
              <Button size="sm" variant="secondary" onClick={() => addTag(pageTalent)}>
                添加当前页面对象
              </Button>
            )}
            <p className="text-xs text-secondary">
              移除标签会中断旧运行并清空旧结果；切换页面不会自动添加对象。
            </p>
          </section>

          <label className="block text-sm text-primary">
            任务问题
            <Input
              aria-label="助手任务问题"
              placeholder="输入跨模块查询或预览需求（正式变更仍需审批）"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </label>

          <div className="flex flex-wrap gap-3">
            {modules.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm text-secondary">
                <input
                  type="checkbox"
                  checked={selected.includes(key)}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, key]
                        : current.filter((item) => item !== key),
                    )
                  }
                />
                {label}
              </label>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={
                busy ||
                state.isStreaming ||
                !question.trim() ||
                !tags.length ||
                !selected.length
              }
              onClick={() =>
                void perform(async () => {
                  const body = { question, talent_ids: tags, modules: selected };
                  const signature = JSON.stringify(body);
                  if (intent.current.signature !== signature) {
                    intent.current = { signature, key: crypto.randomUUID() };
                  }
                  const revision = epoch.current;
                  const next = await assistant.start(body, intent.current.key);
                  if (revision === epoch.current) await execute(next);
                })
              }
            >
              开始运行
            </Button>
            {state.isStreaming && (
              <Button variant="secondary" onClick={() => void perform(stop)}>
                停止生成
              </Button>
            )}
            {run?.status === 'paused' && !run.stop_reason && (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    const fresh = await assistant.read(run.id);
                    await execute(fresh);
                  })
                }
              >
                从检查点继续
              </Button>
            )}
          </div>

          {state.isStreaming && (
            <p role="status" className="text-sm text-accent">
              {state.currentStep?.label ?? '正在执行授权步骤…'}
            </p>
          )}
          {(state.wasAborted || state.error) && (
            <p className="text-sm text-status-warning">
              生成未完成，已保留检查点。{state.error?.message}
            </p>
          )}
          {state.streamedText && (
            <pre className="whitespace-pre-wrap rounded-lg bg-elevated p-3 text-sm text-primary">
              {state.streamedText}
            </pre>
          )}

          {!run ? (
            <EmptyState
              title="尚无助手运行"
              description="添加授权对象后选择任务，结果会附运行编号和来源依据。"
            />
          ) : (
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h3 className="font-semibold text-primary">
                运行 #{run.id} · {run.cursor}/{run.plan.length} · {runNames[run.status]}
              </h3>
              <p className="text-sm text-secondary">
                {run.stop_reason ?? '结果为预览，请人工核对后提交业务审批。'}
              </p>
              {run.results.map((result, index) => (
                <div key={index} className="space-y-2 rounded-lg bg-elevated p-3">
                  <Badge tone="warning">
                    {String(result.model_mode) === 'simulated'
                      ? '模型模拟 · 数据按权限读取'
                      : result.model_mode === 'deterministic'
                        ? '程序核验 · 未调用模型'
                        : '受控模型结果'}{' '}
                    · 待人工核对
                  </Badge>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs text-primary">
                    {formatBusiness(result.rows)}
                  </pre>
                  <p className="text-xs text-secondary">
                    来源：{formatBusiness(result.evidence)}
                  </p>
                  {result.module === 'training' && (
                    <div className="space-y-2 text-sm text-secondary">
                      {typeof result.approval_id === 'number' ? (
                        <p>待审批草稿 #{result.approval_id}，尚未派发。</p>
                      ) : (
                        <>
                          <p>培养草稿待确认；提交后需经业务审批，尚未派发。</p>
                          {run.tags.length === 1 && (
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={busy}
                              onClick={() => setConfirmDraft(true)}
                            >
                              提交培养审批草稿
                            </Button>
                          )}
                          {confirmDraft && (
                            <div className="space-y-2 rounded-md border border-border bg-surface p-2.5">
                              <p className="text-xs">
                                请核对人才、课程和差距后确认提交。此操作仅创建待审批草稿，不会直接派发。
                              </p>
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={busy}
                                onClick={() =>
                                  void perform(async () => {
                                    const revision = epoch.current;
                                    const next = await assistant.submit(
                                      run.id,
                                      run.row_version,
                                      `assistant-draft-${run.id}`,
                                    );
                                    if (revision === epoch.current) {
                                      setRun(next);
                                      setConfirmDraft(false);
                                    }
                                  })
                                }
                              >
                                确认提交审批草稿
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
              <Button size="sm" variant="secondary" onClick={() => void perform(() => refresh(run.id))}>
                刷新运行与证据
              </Button>
              <RunChecksPanel
                enabled
                runId={run.id}
                sessionKey={String(sessionNonce)}
                initialView={{
                  run_id: run.id,
                  status: run.checks.length ? 'needs_human_review' : 'pending',
                  items: run.checks,
                }}
              />
            </section>
          )}

          {/* 3. 四层记忆管理（复用 M4 记忆关闭、纠正、删除栅栏） */}
          <section className="space-y-3 rounded-xl border border-border p-4">
            <h3 className="text-sm font-semibold text-primary">四层记忆</h3>
            {!memory ? (
              <p className="text-sm text-secondary">正在核验记忆…</p>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const revision = epoch.current;
                      const value = await assistant.settings(
                        { enabled: !memory.enabled },
                        memory.row_version,
                      );
                      if (revision === epoch.current) setMemory(value);
                    })
                  }
                >
                  {memory.enabled ? '关闭助手记忆' : '开启助手记忆'}
                </Button>
                <p className="text-xs text-secondary">
                  删除会失效相关摘要与检查点，旧历史不会重新回填；必要业务审批仍按规则留存。
                </p>
                <div className="flex flex-wrap items-center gap-3 text-sm text-primary">
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    表达详略
                    <select
                      aria-label="表达详略"
                      value={detail}
                      onChange={(event) =>
                        setDetail(event.target.value as 'brief' | 'detailed')
                      }
                      className="rounded-md border border-border bg-elevated px-2 py-1 text-xs"
                    >
                      <option value="brief">简洁</option>
                      <option value="detailed">详细</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-xs">
                    表达语言
                    <select
                      aria-label="表达语言"
                      value={language}
                      onChange={(event) =>
                        setLanguage(event.target.value as 'zh' | 'en')
                      }
                      className="rounded-md border border-border bg-elevated px-2 py-1 text-xs"
                    >
                      <option value="zh">中文</option>
                      <option value="en">英文</option>
                    </select>
                  </label>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const revision = epoch.current;
                        const value = await assistant.settings(
                          { enabled: memory.enabled, detail, language },
                          memory.row_version,
                        );
                        if (revision === epoch.current) setMemory(value);
                      })
                    }
                  >
                    保存或纠正偏好
                  </Button>
                </div>
                {memory.items.length === 0 && (
                  <p className="text-sm text-secondary">暂无可用记忆</p>
                )}
                {memory.items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-lg bg-elevated p-3"
                  >
                    <span className="min-w-0 break-all text-xs text-primary">
                      {layerNames[item.layer]} · {item.content}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void perform(async () => {
                          const revision = epoch.current;
                          const value = await assistant.forget(
                            item.id,
                            item.row_version,
                          );
                          if (revision === epoch.current) setMemory(value);
                        })
                      }
                    >
                      删除记忆
                    </Button>
                  </div>
                ))}
              </>
            )}
          </section>
        </div>
      </SlideOverDrawer>
    </>
  );
}
