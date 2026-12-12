import {
  BookOpenCheck,
  FileText,
  FileUp,
  FolderLock,
  History,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  CitationCardList,
  FormattedMarkdownText,
  SlideOverDrawer,
  ThinkingStepBar,
} from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import { chatAndKbApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  ChatMessageOut,
  ChatSessionOut,
  KBDocumentOut,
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

const QUICK_POLICY_QUESTIONS = [
  {
    tag: '职级晋升',
    question: '技术序列晋升 L4 专家需要满足什么年限与测评成绩门槛？',
  },
  {
    tag: '测训规范',
    question: '在线能力测评切屏规则与培训打卡结业标准是什么？',
  },
  {
    tag: '专项激励',
    question: '高管与关键岗位核心骨干专项激励奖金标准是什么？',
  },
  {
    tag: '员工交通',
    question: '公司员工免费班车发车时间表是什么？',
  },
];

export function KnowledgePage() {
  const user = useAuthStore((s) => s.user);
  const canManageDocs = user?.role_code === 'admin' || user?.role_code === 'hr';

  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageOut[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);

  const [docs, setDocs] = useState<KBDocumentOut[]>([]);
  const [docsDrawerOpen, setDocsDrawerOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadVis, setUploadVis] = useState<VisibilityLevel>('public');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<number | null>(
    null,
  );

  const [question, setQuestion] = useState('');
  const [dockFocused, setDockFocused] = useState(false);
  const sse = useUnifiedSSE();

  useEffect(() => {
    const area = conversation.current;
    if (area && followLatest.current) area.scrollTop = area.scrollHeight;
  }, [messages, sse.streamedText, sse.currentStep, sse.citations, sse.error, loadingMsgs]);

  const loadSidebarData = useCallback(async () => {
    try {
      const [sessList, docList] = await Promise.all([
        chatAndKbApi.listSessions('policy_rag'),
        chatAndKbApi.listDocuments(),
      ]);
      setSessions(sessList);
      setDocs(docList);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSidebarData();
  }, [loadSidebarData]);

  const selectSession = useCallback(async (sessionId: number) => {
    setHistoryError(null);
    followLatest.current = true;
    setActiveSessionId(sessionId);
    setLoadingMsgs(true);
    try {
      const list = await chatAndKbApi.listMessages(sessionId);
      setMessages(list);
    } catch (err) {
      setMessages([]);
      setHistoryError(err instanceof Error ? err.message : '加载历史对话失败');
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  const handleSendQuestion = async (overrideQ?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q || sse.isStreaming || loadingMsgs) return;
    followLatest.current = true;
    setHistoryError(null);
    let sources = sse.citations;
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

    await sse.startStreaming(
      '/kb/chat/stream',
      { question: q, session_id: activeSessionId },
      {
        onCitations: (citations) => { sources = citations; },
        onMeta: (meta) => {
          setActiveSessionId(meta.session_id);
        },
        onDone: (finalState) => {
          const finalMsg: ChatMessageOut = {
            id: finalState.meta?.message_id ?? Date.now() + 1,
            session_id: finalState.meta?.session_id ?? activeSessionId ?? 0,
            sender_role: 'assistant',
            content: finalState.text,
            citations: finalState.citations,
            generated_sql: null,
            chart_payload: null,
            created_at: new Date().toISOString(),
          };
          setMessages((prev) => [...prev, finalMsg]);
          sse.resetStreamState();
          void loadSidebarData();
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
                created_at: new Date().toISOString(),
              },
            ]);
          }
          sse.resetStreamState();
        },
      },
    );
  };

  const handleUploadDoc = async () => {
    if (!uploadFile) return;
    const f = uploadFile;
    const title = uploadTitle.trim() || f.name;
    setUploadingDoc(true);
    setDocError(null);
    try {
      await chatAndKbApi.uploadDocument(f, title, uploadVis);
      setUploadFile(null);
      setUploadTitle('');
      const refreshed = await chatAndKbApi.listDocuments();
      setDocs(refreshed);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : '制度文档入库失败');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDoc = async (id: number) => {
    setDocError(null);
    try {
      await chatAndKbApi.deleteDocument(id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
      setConfirmDeleteDocId(null);
    } catch (err) {
      setDocError(err instanceof Error ? err.message : '删除制度文档失败');
    }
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

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部制度权限声明与切片运维指挥条 */}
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
          <Badge tone="accent" className="font-mono tabular-nums">
            <ShieldCheck className="h-3.5 w-3.5" />
            已授权 {docs.length} 份文档 · {totalChunks} 条条款
          </Badge>
          {canManageDocs && (
            <Button
              variant="primary"
              onClick={() => {
                setDocError(null);
                setConfirmDeleteDocId(null);
                setDocsDrawerOpen(true);
              }}
            >
              <FolderLock className="h-4 w-4" />
              分级制度文档管理
            </Button>
          )}
        </div>
      </div>

      {/* 2. 3:9 Perplexity × Hex 溯源问答工作空间 */}
      <div className="grid grid-cols-12 items-start gap-4">
        {/* 左 3 列：深曜石授权制度库锚点 + 历史会话（固定在视口内） */}
        <aside className="col-span-12 min-w-0 space-y-3.5 lg:sticky lg:top-0 lg:col-span-3">
          {/* 深曜石制度库概览卡 */}
          <div className="sidebar-obsidian rounded-xl border p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-on-inverse">
                <BookOpenCheck className="h-3.5 w-3.5 text-accent-cyan" />
                <span>授权检索制度库</span>
              </div>
              <span className="rounded-full bg-surface/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-on-inverse tabular-nums">
                {docs.length} 份
              </span>
            </div>

            <div className="mt-3 max-h-[240px] space-y-2 overflow-y-auto pr-0.5">
              {docs.length === 0 ? (
                <div className="sidebar-user-card rounded-lg p-3 text-center text-[11px] text-on-inverse/65">
                  当前角色暂无可检索制度文档
                </div>
              ) : (
                docs.map((doc) => {
                  const vm = VISIBILITY_META[doc.visibility_level];
                  return (
                    <div
                      key={doc.id}
                      className="sidebar-user-card rounded-lg p-2.5 text-xs"
                    >
                      <div className="line-clamp-2 leading-snug font-medium text-on-inverse">
                        {doc.doc_title}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <Badge tone={vm.tone} className="px-2 py-0 text-[10px]">
                          {vm.short}
                        </Badge>
                        <span className="font-mono text-[10.5px] text-on-inverse/65 tabular-nums">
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

        {/* 右 9 列：多轮溯源对话流与底部提问坞（卡片内部独立滚动，防止撑走左侧导航与中间栏） */}
        <section className="col-span-12 flex h-[calc(100vh-176px)] min-h-[500px] min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-9">
          <div
            ref={conversation}
            onScroll={({ currentTarget: area }) => {
              followLatest.current = area.scrollHeight - area.scrollTop - area.clientHeight <= 32;
            }}
            className="flex-1 space-y-4 overflow-y-auto p-5"
          >
            {loadingMsgs ? (
              <div className="space-y-3">
                <SkeletonBlock className="h-16 w-2/3 rounded-xl" />
                <SkeletonBlock className="h-32 w-full rounded-xl" />
              </div>
            ) : historyError ? (
              <ErrorState message={historyError} onRetry={() => {
                if (activeSessionId) void selectSession(activeSessionId);
              }} />
            ) : messages.length === 0 && !sse.isStreaming ? (
              <div className="mx-auto flex max-w-2xl flex-col items-center py-8 text-center">
                <div className="lumi-stage flex h-20 w-20 items-center justify-center rounded-2xl border border-border shadow-island">
                  <LumiMascot state={lumiState} size={64} />
                </div>
                <h2 className="mt-4 text-base font-semibold text-primary">
                  青脉小呱 · 企业制度问答
                </h2>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-secondary">
                  只检索你有权查看的制度。回答会附上原文出处，找不到依据时会提示你向 HR 核实。
                </p>

                <div className="mt-6 grid w-full grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {QUICK_POLICY_QUESTIONS.map((item) => (
                    <button
                      key={item.question}
                      type="button"
                      onClick={() => void handleSendQuestion(item.question)}
                      className="kpi-card-hover group flex cursor-pointer flex-col items-start rounded-xl border border-border bg-elevated p-3.5 text-left"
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
                {messages.map((msg) => (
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
                        <div className="mb-2.5 flex items-center gap-2">
                          <div className="lumi-stage flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border">
                            <LumiMascot state="idle" size={24} />
                          </div>
                          <span className="text-xs font-semibold text-primary">
                            青脉小呱 · 制度溯源研判
                          </span>
                          {msg.citations && msg.citations.length > 0 && (
                            <Badge tone="accent" className="text-[10.5px]">
                              引用 {msg.citations.length} 处原文条款
                            </Badge>
                          )}
                        </div>

                        <div className="space-y-3.5">
                          <FormattedMarkdownText text={msg.content} citations={msg.citations} />
                          {msg.citations && msg.citations.length > 0 ? (
                            <div className="border-t border-border pt-3">
                              <CitationCardList citations={msg.citations} />
                            </div>
                          ) : null}
                        </div>
                      </div>
                    )}
                  </motion.div>
                ))}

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
                    <ThinkingStepBar
                      currentStep={sse.currentStep}
                      stepHistory={sse.stepHistory}
                      isStreaming={sse.isStreaming}
                      onStop={sse.stopStreaming}
                    />
                    {sse.citations.length > 0 && (
                      <CitationCardList citations={sse.citations} />
                    )}
                    {sse.streamedText && (
                      <FormattedMarkdownText text={sse.streamedText} citations={sse.citations} />
                    )}
                  </div>
                )}

                {sse.error && <ErrorState message={sse.error.message} />}
              </>
            )}
          </div>

          {/* 底部追问输入坞 */}
          <div className="border-t border-border bg-elevated/70 p-4">
            {messages.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-1.5 text-[11px]">
                {QUICK_POLICY_QUESTIONS.map((item) => (
                  <button
                    key={item.question}
                    type="button"
                    onClick={() => void handleSendQuestion(item.question)}
                    className="cursor-pointer rounded-full border border-border bg-surface px-2.5 py-0.5 text-secondary transition-colors hover:border-border-accent hover:bg-accent-subtle hover:text-accent"
                  >
                    {item.tag}：{item.question.slice(0, 16)}…
                  </button>
                ))}
              </div>
            )}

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
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) void handleSendQuestion();
                }}
                placeholder="输入制度政策咨询问题，支持上下文多轮追问（Enter 发送）..."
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

      {/* HR / Admin 分级制度文档上传与切片管理抽屉 */}
      <SlideOverDrawer
        open={docsDrawerOpen}
        onClose={() => {
          setConfirmDeleteDocId(null);
          setDocsDrawerOpen(false);
        }}
        title="企业制度知识库与分级权限管理"
        subtitle="上传 PDF / Word / TXT / Excel 并设置可见权限级别，删除时同步移出智能检索"
        widthClass="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-3 rounded-xl border border-border bg-elevated p-4">
            <div className="text-xs font-semibold text-primary">
              上传新制度文档并解析入库
            </div>
            <Input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="制度文档标题，如：2026年数字化技术序列晋升管理办法"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <Select
                value={uploadVis}
                onChange={(e) =>
                  setUploadVis(e.target.value as VisibilityLevel)
                }
              >
                <option value="public">全员公开</option>
                <option value="hr">仅 HR 及以上可见</option>
                {user?.role_code === 'admin' && <option value="executive">管理层及管理员可见</option>}
              </Select>
              <label className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-primary transition-colors hover:border-border-accent hover:bg-accent-subtle hover:text-accent">
                <FileUp className="h-3.5 w-3.5 text-accent" />
                <span className="truncate">
                  {uploadFile ? uploadFile.name : '选择制度文件'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,.xlsx"
                  className="sr-only"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    const picked = e.target.files?.[0] ?? null;
                    e.target.value = '';
                    setUploadFile(picked);
                    if (picked && !uploadTitle) {
                      setUploadTitle(picked.name);
                    }
                  }}
                />
              </label>
            </div>
            {docError && <ErrorState message={docError} />}
            <Button
              variant="primary"
              size="sm"
              loading={uploadingDoc}
              disabled={!uploadFile}
              onClick={() => void handleUploadDoc()}
            >
              解析并写入知识库
            </Button>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-secondary">
              全量已入库制度文档（
              <span className="font-mono tabular-nums">{docs.length}</span>）
            </div>
            {docs.map((doc) => {
              const vm = VISIBILITY_META[doc.visibility_level];
              const isConfirming = confirmDeleteDocId === doc.id;
              return (
                <div
                  key={doc.id}
                  className="rounded-xl border border-border bg-surface p-3.5 text-xs transition-colors hover:border-border-strong"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-elevated text-accent">
                        <FileText className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-primary">
                          {doc.doc_title}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={vm.tone}>{vm.label}</Badge>
                          <Badge
                            tone="neutral"
                            className="font-mono tabular-nums"
                          >
                            {doc.chunk_count} 条条款
                          </Badge>
                          <Badge tone="success">索引已就绪</Badge>
                        </div>
                      </div>
                    </div>

                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`删除 ${doc.doc_title}`}
                      className="text-status-danger hover:bg-status-danger-bg"
                      onClick={() =>
                        setConfirmDeleteDocId(isConfirming ? null : doc.id)
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>

                  <AnimatePresence>
                    {isConfirming && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-xs text-status-danger">
                          <span className="font-medium">
                            确认删除该制度文档并同步移出知识库？
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setConfirmDeleteDocId(null)}
                            >
                              取消
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              onClick={() => void handleDeleteDoc(doc.id)}
                            >
                              确认删除
                            </Button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
