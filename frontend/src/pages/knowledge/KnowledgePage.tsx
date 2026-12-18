import {
  BookOpenCheck,
  Calendar,
  Compass,
  FolderLock,
  History,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { GraphPage } from '@/pages/graph/GraphPage';
import { AiStepLoader } from '@/components/ai/AiComposerDock';
import { FormattedMarkdownText } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  ErrorState,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  PolicyEvidencePanel,
  type MessageSourceRecord,
} from '@/pages/knowledge/PolicyEvidencePanel';
import { PolicyVersionsDrawer } from '@/pages/knowledge/PolicyVersionsDrawer';
import {
  buildPolicyQuestion,
  classifyKnowledgeError,
  isAuthRevokedCode,
  isServiceUnavailableCode,
  knowledgeApi,
  toDisplayCitation,
  type KnowledgeDocumentItem,
} from '@/services/knowledge';
import { hasCapabilityAction, hasCapabilityFeature, useAuthStore } from '@/stores/authStore';
import type {
  ChatMessageOut,
  ChatSessionOut,
  CitationItem,
  UserRole,
  VisibilityLevel,
} from '@/types';

const VISIBILITY_META: Record<
  VisibilityLevel,
  { label: string; short: string; tone: 'success' | 'accent' | 'warning' }
> = {
  public: { label: '全员公开', short: '全员公开', tone: 'success' },
  hr: { label: 'HR 业务级', short: 'HR 业务级', tone: 'accent' },
  executive: {
    label: '管理决策级',
    short: '管理决策级',
    tone: 'warning',
  },
};

const ROLE_SCOPE_LABEL: Record<UserRole, string> = {
  employee: '当前仅检索【全员公开】制度条款（自动隔离 HR/决策机密内容）',
  hr: '当前授权检索【全员公开 + HR 业务级】制度条款',
  executive: '当前授权检索【全员公开 + HR 业务级 + 管理决策级】全量制度条款',
  admin: '当前拥有全密级制度运维与检索权限',
};

interface QuickPolicyItem {
  tag: string;
  question: string;
  roles: UserRole[];
}

const QUICK_POLICY_QUESTIONS: QuickPolicyItem[] = [
  {
    tag: '职级晋升',
    question: '技术序列晋升 L4 专家需要满足什么年限与测评成绩门槛？',
    roles: ['employee', 'hr', 'executive', 'admin'],
  },
  {
    tag: '测训规范',
    question: '在线能力测评切屏规则与培训打卡结业标准是什么？',
    roles: ['employee', 'hr', 'executive', 'admin'],
  },
  {
    tag: '学时考核',
    question: '数字化人才培养年度学时要求与结业考核通过标准是什么？',
    roles: ['employee', 'hr'],
  },
  {
    tag: '岗位竞聘',
    question: '内部岗位轮岗与晋升评审需要满足哪些基本申报条件？',
    roles: ['employee', 'hr'],
  },
  {
    tag: '专项激励',
    question: '高管与关键岗位核心骨干专项激励奖金标准是什么？',
    roles: ['executive', 'admin'],
  },
  {
    tag: '制度治理',
    question: '制度修订与废止版本的生效日期口径如何界定？',
    roles: ['executive', 'admin'],
  },
];

function formatPolicyDocTitle(title: string): string {
  return title.replace(/\.(txt|pdf|docx|doc|md)$/i, '');
}

export function KnowledgePage() {
  const [searchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'graph' ? 'graph' : 'policy';
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);

  const visibleQuickQuestions = useMemo(() => {
    const role = user?.role_code ?? 'employee';
    return QUICK_POLICY_QUESTIONS.filter((item) => item.roles.includes(role)).slice(0, 4);
  }, [user?.role_code]);

  const canAccessGraph =
    !hasCapabilityFeature(capabilities, 'access:v1') ||
    hasCapabilityFeature(capabilities, 'nav:graph');

  const canManageDocs =
    hasCapabilityAction(capabilities, 'policy:manage') ||
    (!hasCapabilityFeature(capabilities, 'access:v1') &&
      (user?.role_code === 'admin' || user?.role_code === 'hr'));

  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageOut[]>([]);
  const [loadingSidebar, setLoadingSidebar] = useState(true);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [sourceRecords, setSourceRecords] = useState<
    Record<number, MessageSourceRecord>
  >({});

  const conversation = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const activeNonceRef = useRef(sessionNonce);
  const lastQuestionRef = useRef<string>('');

  const [docs, setDocs] = useState<KnowledgeDocumentItem[]>([]);
  const [docsDrawerOpen, setDocsDrawerOpen] = useState(false);

  const [question, setQuestion] = useState('');
  const [asOfDate, setAsOfDate] = useState('');
  const [dockFocused, setDockFocused] = useState(false);
  const sse = useUnifiedSSE();

  useEffect(() => {
    const q = searchParams.get('q')?.trim();
    if (q) setQuestion(q);
  }, [searchParams]);

  useEffect(() => {
    const area = conversation.current;
    if (area && followLatest.current) area.scrollTop = area.scrollHeight;
  }, [
    messages,
    sse.streamedText,
    sse.currentStep,
    sse.citations,
    sse.error,
    loadingMsgs,
    sourceRecords,
  ]);

  const loadSidebarData = useCallback(async () => {
    const nonce = activeNonceRef.current;
    setLoadingSidebar(true);
    setSidebarError(null);
    try {
      const [sessList, docList] = await Promise.all([
        knowledgeApi.listSessions(),
        knowledgeApi.listDocuments(),
      ]);
      if (activeNonceRef.current !== nonce) return;
      setSessions(sessList);
      setDocs(docList);
    } catch (err) {
      if (activeNonceRef.current !== nonce) return;
      setSidebarError(classifyKnowledgeError(err).message);
    } finally {
      if (activeNonceRef.current === nonce) {
        setLoadingSidebar(false);
      }
    }
  }, []);

  // Reset all session-scoped state immediately when switching accounts
  useEffect(() => {
    activeNonceRef.current = sessionNonce;
    sse.stopStreaming();
    sse.resetStreamState();
    setSessions([]);
    setDocs([]);
    setActiveSessionId(null);
    setMessages([]);
    setSourceRecords({});
    setHistoryError(null);
    setAsOfDate('');
    setDocsDrawerOpen(false);
    void loadSidebarData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionNonce]);

  const verifyMessageSources = useCallback(async (messageId: number) => {
    const nonce = activeNonceRef.current;
    setSourceRecords((prev) => ({
      ...prev,
      [messageId]: { status: 'loading', result: prev[messageId]?.result ?? null },
    }));
    try {
      const result = await knowledgeApi.getMessageSources(messageId);
      if (activeNonceRef.current !== nonce) return;
      if (result.outcome === 'service_unavailable') {
        setSourceRecords((prev) => ({
          ...prev,
          [messageId]: { status: 'verified', result },
        }));
        return;
      }
      setSourceRecords((prev) => ({
        ...prev,
        [messageId]: { status: 'verified', result },
      }));
      setMessages((prev) => prev.map((m) => m.id === messageId
        ? { ...m, content: result.answer, citations: result.sources.map(toDisplayCitation) }
        : m));
    } catch (err) {
      if (activeNonceRef.current !== nonce) return;
      const classified = classifyKnowledgeError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setDocs([]);
        // The answer can quote the same source; erase both body and citations.
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, content: '', citations: null } : m)),
        );
        setSourceRecords((prev) => ({
          ...prev,
          [messageId]: {
            status: 'revoked',
            result: null,
            errorMessage: classified.message,
          },
        }));
      } else {
        setSourceRecords((prev) => ({
          ...prev,
          [messageId]: {
            status: 'service_error',
            result: null,
            errorMessage: classified.message,
          },
        }));
      }
    }
  }, []);

  const selectSession = useCallback(
    async (sessionId: number) => {
      const nonce = activeNonceRef.current;
      setHistoryError(null);
      followLatest.current = true;
      setActiveSessionId(sessionId);
      setLoadingMsgs(true);
      setSourceRecords({});
      try {
        const list = await knowledgeApi.listMessages(sessionId);
        if (activeNonceRef.current !== nonce) return;
        setMessages(list);
        // Re-authorize every assistant message's sources from server immediately
        const assistantMsgs = list.filter((m) => m.sender_role === 'assistant');
        await Promise.all(
          assistantMsgs.map((m) => verifyMessageSources(m.id)),
        );
      } catch (err) {
        if (activeNonceRef.current !== nonce) return;
        setMessages([]);
        setHistoryError(classifyKnowledgeError(err).message);
      } finally {
        if (activeNonceRef.current === nonce) {
          setLoadingMsgs(false);
        }
      }
    },
    [verifyMessageSources],
  );

  const handleSendQuestion = async (overrideQ?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q || sse.isStreaming || loadingMsgs) return;
    followLatest.current = true;
    setHistoryError(null);
    lastQuestionRef.current = q;
    let sources: CitationItem[] = [];
    setQuestion('');

    const optimisticUser: ChatMessageOut = {
      id: Date.now(),
      session_id: activeSessionId ?? 0,
      sender_role: 'user',
      content: q,
      citations: null,
      generated_sql: null,
      chart_payload: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    const payload = buildPolicyQuestion({
      question: q,
      sessionId: activeSessionId,
      asOfDate: asOfDate || null,
      bounded: hasCapabilityFeature(capabilities, 'policy:bounded'),
    });

    await sse.startStreaming('/policy/stream', payload, {
      onCitations: (citations) => {
        sources = citations;
      },
      onMeta: (meta) => {
        setActiveSessionId(meta.session_id);
      },
      onDone: (finalState) => {
        const msgId = finalState.meta?.message_id ?? Date.now() + 1;
        const hasServerMsgId = Boolean(finalState.meta?.message_id);
        const finalMsg: ChatMessageOut = {
          id: msgId,
          session_id: finalState.meta?.session_id ?? activeSessionId ?? 0,
          sender_role: 'assistant',
          content: finalState.text,
          citations: finalState.citations,
          generated_sql: null,
          chart_payload: null,
          generation_status: 'completed',
          created_at: new Date().toISOString(),
        };
        setMessages((prev) => [...prev, finalMsg]);
        sse.resetStreamState();
        void loadSidebarData();
        if (hasServerMsgId) {
          void verifyMessageSources(msgId);
        }
      },
      onAborted: (partial) => {
        if (partial) {
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + 2,
              session_id: activeSessionId ?? 0,
              sender_role: 'assistant',
              content: partial,
              citations: sources,
              generated_sql: null,
              chart_payload: null,
              generation_status: 'interrupted',
              created_at: new Date().toISOString(),
            },
          ]);
        }
        sse.resetStreamState();
      },
    });
  };

  const totalChunks = useMemo(
    () => docs.reduce((acc, d) => acc + d.chunk_count, 0),
    [docs],
  );

  const lumiState: LumiState = useMemo(() => {
    if (sse.error) return 'empty';
    if (sse.isStreaming) {
      return sse.streamedText ? 'streaming' : 'thinking';
    }
    if (messages.length > 0) return 'celebrate';
    return 'idle';
  }, [messages.length, sse.error, sse.isStreaming, sse.streamedText]);

  const sseErrorInfo = useMemo(() => {
    if (!sse.error) return null;
    if (isAuthRevokedCode(sse.error.code)) {
      return {
        title: '当前权限无法访问相关制度内容',
        message: sse.error.message || '当前账号无权查看该制度条款，已自动拦截。',
        retryable: false,
      };
    }
    if (isServiceUnavailableCode(sse.error.code)) {
      return {
        title: '制度检索服务暂不可用',
        message:
          sse.error.message ||
          '当前无法完成制度检索，请勿视为无有效依据，请稍后重试。',
        retryable: true,
      };
    }
    return {
      title: '制度问答未能完成',
      message: sse.error.message || '连接异常，本次回答未完成，请稍后重试。',
      retryable: true,
    };
  }, [sse.error]);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部制度权限声明与版本维护指挥条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-primary">
            分级企业人才制度知识库问答
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            {user
              ? ROLE_SCOPE_LABEL[user.role_code]
              : '按角色权限精准隔离，结合企业制度原文有据溯源问答'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {activeTab === 'policy' && (
            <Badge tone="accent" className="font-mono tabular-nums">
              <ShieldCheck className="h-3.5 w-3.5" />
              已授权 {docs.length} 份文档 · {totalChunks} 条条款
            </Badge>
          )}
          {activeTab === 'policy' && canAccessGraph && (
            <Link
              to="/graph"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 text-xs font-medium text-secondary transition-colors hover:border-border-accent hover:bg-accent-subtle hover:text-accent"
            >
              <Compass className="h-3.5 w-3.5 text-accent" />
              关系图谱探索
            </Link>
          )}
          {activeTab === 'policy' && canManageDocs && (
            <Button
              variant="primary"
              onClick={() => setDocsDrawerOpen(true)}
            >
              <FolderLock className="h-4 w-4" />
              分级制度与版本管理
            </Button>
          )}
        </div>
      </div>

      {activeTab === 'graph' ? (
        <GraphPage embedded />
      ) : (
      /* 2. 3:9 瓷白浮岛制度溯源问答工作空间（消除双深蓝夹击） */
      <div className="grid grid-cols-12 items-start gap-4">
        {/* 左 3 列：瓷白光学授权制度库 + 历史会话 */}
        <aside className="col-span-12 min-w-0 space-y-3.5 lg:sticky lg:top-0 lg:col-span-3">
          {/* 瓷白制度库概览卡 */}
          <div className="rounded-xl border border-border border-t-2 border-t-accent bg-surface p-4 shadow-island">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <BookOpenCheck className="h-3.5 w-3.5 text-accent" />
                <span>授权检索制度库</span>
              </div>
              <Badge tone="accent" className="font-mono text-[10.5px] tabular-nums">
                {docs.length} 份
              </Badge>
            </div>

            <div className="mt-3 max-h-[260px] space-y-2 overflow-y-auto pr-0.5">
              {loadingSidebar ? (
                <div className="space-y-2" aria-label="正在加载授权制度库">
                  <SkeletonBlock className="h-12 w-full rounded-lg" />
                  <SkeletonBlock className="h-12 w-full rounded-lg" />
                </div>
              ) : sidebarError ? (
                <div className="space-y-2 rounded-lg border border-border bg-elevated p-3 text-xs text-secondary">
                  <div className="leading-snug">{sidebarError}</div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => void loadSidebarData()}
                  >
                    <RefreshCw className="h-3 w-3" />
                    重新加载
                  </Button>
                </div>
              ) : docs.length === 0 ? (
                <div className="rounded-lg border border-border bg-elevated p-3 text-center text-[11px] text-muted">
                  当前角色暂无可检索制度文档
                </div>
              ) : (
                docs.map((doc) => {
                  const vm = VISIBILITY_META[doc.visibility_level];
                  return (
                    <div
                      key={doc.id}
                      className="rounded-lg border border-border bg-elevated/70 p-2.5 text-xs transition-colors hover:border-border-accent"
                    >
                      <div className="line-clamp-2 leading-snug font-medium text-primary">
                        {formatPolicyDocTitle(doc.doc_title)}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <Badge tone={vm.tone} className="px-2 py-0 text-[10px]">
                          {vm.short}
                        </Badge>
                        <span className="font-mono text-[10.5px] text-muted tabular-nums">
                          {doc.chunk_count} 条条款
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 历史会话列表 */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-3.5 py-2.5">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <History className="h-3.5 w-3.5 text-accent" />
                制度咨询历史
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                disabled={loadingMsgs}
                onClick={() => {
                  if (sse.isStreaming) sse.stopStreaming();
                  sse.resetStreamState();
                  setHistoryError(null);
                  setActiveSessionId(null);
                  setMessages([]);
                  setSourceRecords({});
                }}
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                新对话
              </Button>
            </div>
            <div className="max-h-64 divide-y divide-border overflow-y-auto">
              {sessions.length === 0 ? (
                <div className="p-4 text-center text-xs text-muted">
                  暂无历史制度咨询会话
                </div>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={loadingMsgs || sse.isStreaming}
                    onClick={() => {
                      sse.resetStreamState();
                      void selectSession(s.id);
                    }}
                    className={cn(
                      'w-full cursor-pointer px-3.5 py-2.5 text-left text-xs transition-colors',
                      activeSessionId === s.id
                        ? 'bg-accent-subtle font-semibold text-accent'
                        : 'bg-surface text-primary hover:bg-elevated',
                    )}
                  >
                    <div className="line-clamp-2 leading-snug">{s.title}</div>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        {/* 右 9 列：多轮溯源对话流与底部提问坞 */}
        <section className="col-span-12 flex h-[calc(100vh-176px)] min-h-[500px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-9">
          <div
            ref={conversation}
            onScroll={({ currentTarget: area }) => {
              followLatest.current =
                area.scrollHeight - area.scrollTop - area.clientHeight <= 32;
            }}
            className="flex-1 space-y-4 overflow-y-auto p-5"
          >
            {loadingMsgs ? (
              <div className="space-y-3" aria-label="正在加载历史制度对话">
                <SkeletonBlock className="h-16 w-2/3 rounded-xl" />
                <SkeletonBlock className="h-32 w-full rounded-xl" />
              </div>
            ) : historyError ? (
              <ErrorState
                message={historyError}
                onRetry={() => {
                  if (activeSessionId) void selectSession(activeSessionId);
                }}
              />
            ) : messages.length === 0 && !sse.isStreaming ? (
              <div className="mx-auto flex max-w-2xl flex-col items-center py-8 text-center">
                <div className="lumi-stage flex h-20 w-20 items-center justify-center rounded-2xl border border-border shadow-island">
                  <LumiMascot state={lumiState} size={64} />
                </div>
                <h2 className="mt-4 text-base font-semibold text-primary">
                  青脉小呱 · 企业制度问答
                </h2>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-secondary">
                  按当前授权与生效日期精准检索制度原文。每条结论附版本与条款定位，无有效依据时如实说明原因，不编造口径。
                </p>

                <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {visibleQuickQuestions.map((item) => (
                    <button
                      key={item.question}
                      type="button"
                      onClick={() => void handleSendQuestion(item.question)}
                      className="bento-optical-card group flex cursor-pointer flex-col items-start rounded-xl border border-border bg-elevated p-3.5 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="h-3 w-3 text-accent" />
                        <span className="text-[11px] font-semibold text-accent">
                          {item.tag}
                        </span>
                      </div>
                      <span className="mt-1.5 text-xs leading-relaxed font-medium text-primary group-hover:text-accent">
                        {item.question}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => {
                  const rec = sourceRecords[msg.id];
                  const isRevoked = rec?.status === 'revoked';
                  const verifiedDisplayCitations =
                    rec?.status === 'verified' && rec.result
                      ? rec.result.sources.map(toDisplayCitation)
                      : null;
                  // Never pass stale citations into FormattedMarkdownText once revoked
                  const inlineCitations = isRevoked
                    ? null
                    : verifiedDisplayCitations ?? msg.citations;
                  const visibleCitationCount = inlineCitations?.length ?? 0;

                  return (
                    <motion.div
                      key={msg.id}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.22 }}
                      className={cn(
                        'flex flex-col gap-2',
                        msg.sender_role === 'user' ? 'items-end' : 'items-start',
                      )}
                    >
                      {msg.sender_role === 'user' ? (
                        <div className="btn-optical-primary max-w-2xl rounded-2xl rounded-tr-sm px-4 py-3 text-sm font-medium text-on-accent">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full rounded-xl border border-border bg-elevated/60 p-4">
                          <div className="mb-2.5 flex flex-wrap items-center gap-2">
                            <div className="lumi-stage flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border">
                              <LumiMascot state="idle" size={24} />
                            </div>
                            <span className="text-xs font-semibold text-primary">
                              青脉小呱 · 制度溯源研判
                            </span>
                            {msg.generation_status === 'interrupted' && (
                              <Badge tone="warning" className="text-[10.5px]">
                                已停止生成
                              </Badge>
                            )}
                            {!isRevoked && visibleCitationCount > 0 && (
                              <Badge tone="accent" className="text-[10.5px]">
                                引用 {visibleCitationCount} 处原文条款
                              </Badge>
                            )}
                          </div>

                          <div className="space-y-3.5">
                            <FormattedMarkdownText
                              text={msg.content}
                              citations={inlineCitations}
                            />
                            <div className="border-t border-border pt-3">
                              <PolicyEvidencePanel
                                record={rec}
                                fallbackCitations={
                                  isRevoked ? null : msg.citations
                                }
                                canVerify={msg.generation_status !== 'interrupted'}
                                onVerify={() => void verifyMessageSources(msg.id)}
                                onRetryQuestion={
                                  lastQuestionRef.current
                                    ? () =>
                                        void handleSendQuestion(
                                          lastQuestionRef.current,
                                        )
                                    : undefined
                                }
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  );
                })}

                {/* 正在流式输出中的 AI 回答气泡 */}
                {sse.isStreaming && (
                  <div className="space-y-3 rounded-xl border border-border-accent bg-elevated/60 p-4 shadow-xs">
                    <div className="flex items-center gap-2">
                      <div className="lumi-stage flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border">
                        <LumiMascot state={lumiState} size={24} />
                      </div>
                      <span className="text-xs font-semibold text-accent">
                        青脉小呱正在检索授权制度原文并生成溯源结论...
                      </span>
                    </div>
                    <AiStepLoader
                      currentStep={sse.currentStep}
                      stepHistory={sse.stepHistory}
                      isStreaming={sse.isStreaming}
                      onStop={sse.stopStreaming}
                    />
                    {sse.citations.length > 0 && (
                      <PolicyEvidencePanel
                        fallbackCitations={sse.citations}
                        canVerify={false}
                      />
                    )}
                    {sse.streamedText && (
                      <FormattedMarkdownText
                        text={sse.streamedText}
                        citations={sse.citations}
                      />
                    )}
                  </div>
                )}

                {sseErrorInfo && (
                  <ErrorState
                    title={sseErrorInfo.title}
                    message={sseErrorInfo.message}
                    onRetry={
                      sseErrorInfo.retryable && lastQuestionRef.current
                        ? () => {
                            sse.resetStreamState();
                            void handleSendQuestion(lastQuestionRef.current);
                          }
                        : undefined
                    }
                  />
                )}
              </>
            )}
          </div>

          {/* 底部追问输入坞（含适用日期筛选） */}
          <div className="border-t border-border bg-elevated/70 p-4">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-secondary">
                  <Calendar className="h-3.5 w-3.5 text-accent" />
                  <span className="font-medium">适用日期</span>
                  <input
                    type="date"
                    aria-label="指定制度适用日期"
                    value={asOfDate}
                    disabled={sse.isStreaming}
                    onChange={(e) => setAsOfDate(e.target.value)}
                    className="bg-transparent font-mono text-xs text-primary focus:outline-none"
                  />
                </label>
                {asOfDate ? (
                  <button
                    type="button"
                    onClick={() => setAsOfDate('')}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-accent bg-accent-subtle px-2.5 py-0.5 font-medium text-accent hover:opacity-85"
                  >
                    <span>按 {asOfDate} 历史生效口径检索</span>
                    <X className="h-3 w-3" />
                  </button>
                ) : (
                  <span className="text-muted">默认检索当前生效制度版本</span>
                )}
              </div>

              {messages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {visibleQuickQuestions.slice(0, 2).map((item) => (
                    <button
                      key={item.question}
                      type="button"
                      onClick={() => void handleSendQuestion(item.question)}
                      className="cursor-pointer rounded-full border border-border bg-surface px-2.5 py-0.5 text-secondary transition-colors hover:border-border-accent hover:bg-accent-subtle hover:text-accent"
                    >
                      {item.tag}：{item.question.slice(0, 14)}…
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div
              className={cn(
                'flex items-center gap-2.5 rounded-xl border bg-surface p-2 transition-all duration-200',
                dockFocused
                  ? 'border-border-accent shadow-dock'
                  : 'border-border shadow-xs',
              )}
            >
              <input
                type="text"
                value={question}
                onFocus={() => setDockFocused(true)}
                onBlur={() => setDockFocused(false)}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing)
                    void handleSendQuestion();
                }}
                placeholder="输入制度政策咨询问题，支持按生效日期追溯与多轮追问（Enter 发送）..."
                disabled={sse.isStreaming || loadingMsgs}
                className="min-w-0 flex-1 bg-transparent px-2 text-sm text-primary placeholder:text-muted focus:outline-none disabled:opacity-50"
              />
              <Button
                variant="primary"
                className="shrink-0 rounded-lg whitespace-nowrap"
                loading={sse.isStreaming}
                onClick={() => void handleSendQuestion()}
              >
                <Send className="h-3.5 w-3.5" />
                发送提问
              </Button>
            </div>
          </div>
        </section>
      </div>
      )}

      {/* HR / Admin 分级制度与版本维护抽屉 */}
      <PolicyVersionsDrawer
        open={docsDrawerOpen}
        onClose={() => setDocsDrawerOpen(false)}
        userRole={user?.role_code}
        docs={docs}
        onDocsUpdated={setDocs}
      />
    </div>
  );
}
