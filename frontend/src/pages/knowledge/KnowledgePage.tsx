import {
  BookOpenCheck,
  FileUp,
  FolderLock,
  History,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  CitationCardList,
  FormattedMarkdownText,
  SlideOverDrawer,
  ThinkingStepBar,
} from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import {
  Badge,
  Button,
  Card,
  EmptyState,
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
  { label: string; tone: 'success' | 'accent' | 'warning' }
> = {
  public: { label: '全员公开 (public)', tone: 'success' },
  hr: { label: 'HR 业务级 (hr)', tone: 'accent' },
  executive: { label: '管理决策级 (executive)', tone: 'warning' },
};

const ROLE_SCOPE_LABEL: Record<UserRole, string> = {
  employee: '当前仅检索【全员公开】制度切片（自动隔离 HR/决策机密条款）',
  hr: '当前授权检索【全员公开 + HR 业务级】制度切片',
  executive: '当前授权检索【全员公开 + HR 业务级 + 管理决策级】全量制度切片',
  admin: '当前拥有全密级制度运维与检索权限',
};

const QUICK_POLICY_QUESTIONS = [
  '技术序列晋升 L4 专家需要满足什么年限与测评成绩门槛？',
  '在线能力测评切屏规则与培训打卡结业标准是什么？',
  '高管与关键岗位核心骨干专项激励奖金标准是什么？',
  '公司员工免费班车发车时间表是什么？（测试零幻觉拒答）',
];

export function KnowledgePage() {
  const user = useAuthStore((s) => s.user);
  const canManageDocs = user?.role_code === 'admin' || user?.role_code === 'hr';

  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageOut[]>([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [docs, setDocs] = useState<KBDocumentOut[]>([]);
  const [docsDrawerOpen, setDocsDrawerOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadVis, setUploadVis] = useState<VisibilityLevel>('public');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);

  const [question, setQuestion] = useState('');
  const sse = useUnifiedSSE();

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
    setActiveSessionId(sessionId);
    setLoadingMsgs(true);
    try {
      const list = await chatAndKbApi.listMessages(sessionId);
      setMessages(list);
    } catch {
      setMessages([]);
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  const handleSendQuestion = async (overrideQ?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q || sse.isStreaming) return;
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
                content: `${partial}\n\n[用户已中止生成]`,
                citations: sse.citations,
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
    const f =
      uploadFile ??
      new File(
        ['2026政企数字化人才专项制度规范'],
        uploadTitle.trim() ? `${uploadTitle.trim()}.pdf` : '2026数字化人才培养办法.pdf',
        { type: 'application/pdf' },
      );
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
      setDocError(err instanceof Error ? err.message : '文档切片入库失败');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDoc = async (id: number) => {
    try {
      await chatAndKbApi.deleteDocument(id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            分级企业人才制度知识库问答
          </h1>
          <p className="mt-1 text-sm text-secondary">
            {user ? ROLE_SCOPE_LABEL[user.role_code] : '基于 Milvus 标量过滤与 gte-rerank-v2 零幻觉溯源问答'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Badge tone="accent" className="tabular-nums">
            <ShieldCheck className="h-3.5 w-3.5" />
            已授权制度文档 {docs.length} 份
          </Badge>
          {canManageDocs && (
            <Button
              variant="primary"
              onClick={() => {
                setDocError(null);
                setDocsDrawerOpen(true);
              }}
            >
              <FolderLock className="h-4 w-4" />
              分级制度文档与切片运维
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-12 gap-5">
        {/* 左侧 3 列：历史会话与已授权文档速览 */}
        <div className="col-span-12 space-y-4 lg:col-span-3">
          <Card className="p-0 overflow-hidden">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary">
                <History className="h-3.5 w-3.5 text-accent" />
                制度问答历史
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  sse.stopStreaming();
                  sse.resetStreamState();
                  setActiveSessionId(null);
                  setMessages([]);
                }}
              >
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
                    onClick={() => void selectSession(s.id)}
                    className={cn(
                      'w-full cursor-pointer px-3.5 py-2.5 text-left text-xs transition-colors',
                      activeSessionId === s.id
                        ? 'bg-accent-subtle font-medium text-accent'
                        : 'bg-surface text-primary hover:bg-elevated',
                    )}
                  >
                    <div className="line-clamp-2">{s.title}</div>
                  </button>
                ))
              )}
            </div>
          </Card>

          <Card className="p-4">
            <div className="text-xs font-semibold text-primary">
              当前角色可检索制度清单
            </div>
            <div className="mt-2.5 space-y-2">
              {docs.map((doc) => {
                const vm = VISIBILITY_META[doc.visibility_level];
                return (
                  <div
                    key={doc.id}
                    className="rounded-md border border-border bg-elevated p-2.5 text-xs"
                  >
                    <div className="font-medium text-primary">{doc.doc_title}</div>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <Badge tone={vm.tone}>{vm.label}</Badge>
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        {doc.chunk_count} 切片
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        {/* 右侧 9 列：多轮溯源对话流 */}
        <Card className="col-span-12 flex min-h-[600px] flex-col p-0 overflow-hidden lg:col-span-9">
          <div className="flex-1 space-y-4 overflow-y-auto p-5">
            {loadingMsgs ? (
              <div className="space-y-3">
                <SkeletonBlock className="h-16 w-2/3" />
                <SkeletonBlock className="h-32 w-full" />
              </div>
            ) : messages.length === 0 && !sse.isStreaming ? (
              <div className="py-10">
                <EmptyState
                  title="零幻觉企业制度溯源问答已就绪"
                  description="AI 严格基于 Milvus 授权制度切片作答并附带原文条款出处，重排得分低于 0.35 严格拒答不编造。"
                  icon={<BookOpenCheck className="h-5 w-5" />}
                />
                <div className="mx-auto mt-5 flex max-w-2xl flex-wrap justify-center gap-2">
                  {QUICK_POLICY_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleSendQuestion(q)}
                      className="cursor-pointer rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-secondary transition-colors hover:border-accent hover:bg-accent-subtle hover:text-accent"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex flex-col gap-2',
                      msg.sender_role === 'user' ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-3xl rounded-lg border px-4 py-3.5',
                        msg.sender_role === 'user'
                          ? 'border-accent bg-accent text-sm text-on-accent'
                          : 'w-full border-border bg-surface',
                      )}
                    >
                      {msg.sender_role === 'user' ? (
                        <div>{msg.content}</div>
                      ) : (
                        <div className="space-y-4">
                          <FormattedMarkdownText text={msg.content} />
                          {msg.citations && msg.citations.length > 0 ? (
                            <div className="border-t border-border pt-3">
                              <CitationCardList citations={msg.citations} />
                            </div>
                          ) : (
                            <div className="rounded-md border border-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning">
                              未召回达标制度条款（零幻觉拒答护栏生效，citations: []）
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {/* 正在流式输出中的 AI 回答气泡 */}
                {sse.isStreaming && (
                  <div className="space-y-3 rounded-lg border border-border bg-surface p-4">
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
                      <FormattedMarkdownText text={sse.streamedText} />
                    )}
                  </div>
                )}

                {sse.error && (
                  <ErrorState message={sse.error.message} />
                )}
              </>
            )}
          </div>

          {/* 底部追问输入坞 */}
          <div className="border-t border-border bg-elevated p-4">
            <div className="mb-2 flex flex-wrap gap-1.5 text-[11px]">
              {QUICK_POLICY_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendQuestion(q)}
                  className="cursor-pointer rounded-sm border border-border bg-surface px-2 py-0.5 text-secondary hover:border-accent hover:text-accent"
                >
                  {q}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2.5">
              <Input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSendQuestion();
                }}
                placeholder="输入制度政策咨询问题，支持上下文多轮追问..."
                disabled={sse.isStreaming}
              />
              <Button
                variant="primary"
                className="shrink-0 whitespace-nowrap"
                loading={sse.isStreaming}
                onClick={() => void handleSendQuestion()}
              >
                <Send className="h-4 w-4" />
                发送提问
              </Button>
            </div>
          </div>
        </Card>
      </div>

      {/* HR / Admin 分级制度文档上传与切片管理抽屉 */}
      <SlideOverDrawer
        open={docsDrawerOpen}
        onClose={() => setDocsDrawerOpen(false)}
        title="私有制度知识库与分级切片运维"
        subtitle="上传 PDF / Word / TXT / Excel 并绑定可见权限级别，删除时同步清理 Milvus 对应切片向量"
        widthClass="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-3 rounded-lg border border-border bg-elevated p-4">
            <div className="text-xs font-semibold text-primary">
              上传新制度文档并向量切片入库
            </div>
            <Input
              value={uploadTitle}
              onChange={(e) => setUploadTitle(e.target.value)}
              placeholder="制度文档标题，如：2026年数字化技术序列晋升管理办法"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <Select
                value={uploadVis}
                onChange={(e) => setUploadVis(e.target.value as VisibilityLevel)}
              >
                <option value="public">全员公开（public）</option>
                <option value="hr">仅 HR 及以上可见（hr）</option>
                <option value="executive">仅管理决策层可见（executive）</option>
              </Select>
              <label className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs font-medium text-primary hover:bg-subtle">
                <FileUp className="h-3.5 w-3.5 text-accent" />
                <span className="truncate">
                  {uploadFile ? uploadFile.name : '选择文件（可选）'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,.xlsx"
                  className="sr-only"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    const picked = e.target.files?.[0] ?? null;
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
              onClick={() => void handleUploadDoc()}
            >
              解析切片并写入 Milvus
            </Button>
          </div>

          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-secondary">
              全量已入库制度文档（<span className="font-mono tabular-nums">{docs.length}</span>）
            </div>
            {docs.map((doc) => {
              const vm = VISIBILITY_META[doc.visibility_level];
              return (
                <div
                  key={doc.id}
                  className="flex items-start justify-between gap-3 rounded-md border border-border bg-surface p-3.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-primary">
                      {doc.doc_title}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      <Badge tone={vm.tone}>{vm.label}</Badge>
                      <Badge tone="neutral" className="font-mono tabular-nums">
                        {doc.chunk_count} 向量切片
                      </Badge>
                      <Badge tone="success">索引已就绪</Badge>
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-status-danger hover:bg-status-danger-bg"
                    onClick={() => void handleDeleteDoc(doc.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
