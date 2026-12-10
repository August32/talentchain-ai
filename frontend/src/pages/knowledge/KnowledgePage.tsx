import {
  BookOpenCheck,
  FileUp,
  FolderLock,
  Plus,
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
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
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
  { label: string; code: string; tone: 'success' | 'accent' | 'warning' }
> = {
  public: { label: '全员公开', code: 'PUBLIC', tone: 'success' },
  hr: { label: 'HR 业务级', code: 'HR_SCOPE', tone: 'accent' },
  executive: { label: '管理决策级', code: 'EXEC_ONLY', tone: 'warning' },
};

const ROLE_SCOPE_LABEL: Record<UserRole, string> = {
  employee: '当前仅检索【全员公开】制度切片（自动物理隔离 HR 与决策层机密条款）',
  hr: '当前授权检索【全员公开 + HR 业务级】制度切片',
  executive: '当前授权检索【全员公开 + HR 业务级 + 管理决策级】全量制度切片',
  admin: '当前拥有全密级制度向量切片运维与检索权限',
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
    <div className="space-y-6">
      <PageHeader
        trace="agent :: policy_rag · milvus/col_policy_chunks · gte-rerank-v2 (>=0.35)"
        title="分级企业人才制度知识库问答"
        subtitle={
          user
            ? ROLE_SCOPE_LABEL[user.role_code]
            : '基于 Milvus 标量权限过滤与 gte-rerank-v2 零幻觉溯源问答'
        }
        actions={
          <>
            <Badge tone="spectrum-read" className="tabular-nums">
              <ShieldCheck className="h-3 w-3" />
              AUTHORIZED · {docs.length} 份制度
            </Badge>
            {canManageDocs && (
              <Button
                variant="secondary"
                onClick={() => {
                  setDocError(null);
                  setDocsDrawerOpen(true);
                }}
              >
                <FolderLock className="h-3.5 w-3.5" />
                分级制度与切片运维
              </Button>
            )}
          </>
        }
      />

      {/* 一体化贴边分栏 IDE 制度检索工作纸页（零卡片套娃） */}
      <section className="grid min-h-[640px] grid-cols-12 overflow-hidden rounded-lg border border-border bg-surface">
        {/* 左侧 3 列：历史会话与当前授权制度清单（合并进同一软纸侧栏） */}
        <aside className="col-span-12 flex flex-col border-b border-border bg-elevated lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
            <span className="font-mono text-[11px] font-medium tracking-[0.04em] text-muted">
              SESSIONS · 问答记录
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
              <Plus className="h-3.5 w-3.5" />
              新对话
            </Button>
          </div>

          <div className="max-h-56 divide-y divide-border-soft overflow-y-auto">
            {sessions.length === 0 ? (
              <div className="p-4 text-xs text-muted">暂无历史制度咨询会话</div>
            ) : (
              sessions.map((s) => {
                const isActive = activeSessionId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => void selectSession(s.id)}
                    className={cn(
                      'w-full cursor-pointer border-l-2 px-3.5 py-2.5 text-left text-xs transition-colors',
                      isActive
                        ? 'border-l-accent bg-surface font-semibold text-primary'
                        : 'border-l-transparent text-secondary hover:bg-subtle/60 hover:text-primary',
                    )}
                  >
                    <div className="line-clamp-2 leading-snug">{s.title}</div>
                  </button>
                );
              })
            )}
          </div>

          {/* 下半区：当前角色可见制度目录（贴边 1px 细线，无嵌套盒） */}
          <div className="border-y border-border px-4 py-2.5 font-mono text-[11px] font-medium tracking-[0.04em] text-muted">
            CORPUS · 可检索制度清单 ({docs.length})
          </div>
          <div className="flex-1 divide-y divide-border-soft overflow-y-auto">
            {docs.map((doc) => {
              const vm = VISIBILITY_META[doc.visibility_level];
              return (
                <div key={doc.id} className="px-4 py-3 text-xs">
                  <div className="font-medium leading-snug text-primary">
                    {doc.doc_title}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between gap-2">
                    <Badge tone={vm.tone}>{vm.label}</Badge>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {doc.chunk_count} chunks
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* 右侧 9 列：多轮溯源对话流 + 底部输入坞 */}
        <div className="col-span-12 flex flex-col bg-surface lg:col-span-9">
          <div className="flex-1 space-y-6 overflow-y-auto p-6">
            {loadingMsgs ? (
              <div className="space-y-3">
                <SkeletonBlock className="h-14 w-2/3" />
                <SkeletonBlock className="h-32 w-full" />
              </div>
            ) : messages.length === 0 && !sse.isStreaming ? (
              <div className="py-12">
                <EmptyState
                  title="零幻觉企业制度溯源问答已就绪"
                  description="AI 严格基于 Milvus 授权制度切片作答并强制附带原文条款出处；重排得分低于 0.35 时触发护栏严格拒答。"
                  icon={<BookOpenCheck className="h-4 w-4" />}
                />
                <div className="mx-auto mt-6 flex max-w-2xl flex-wrap justify-center gap-2">
                  {QUICK_POLICY_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void handleSendQuestion(q)}
                      className="cursor-pointer rounded-sm border border-border bg-elevated px-3 py-1.5 text-xs text-secondary transition-colors hover:border-border-strong hover:text-primary"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) =>
                  msg.sender_role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-2xl rounded-sm bg-ink-solid px-4 py-2.5 text-[13px] leading-relaxed text-canvas">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <article
                      key={msg.id}
                      className="space-y-3.5 border-l-2 border-border-strong pl-4"
                    >
                      <div className="flex items-center gap-2 font-mono text-[11px] text-muted">
                        <span className="h-1.5 w-1.5 rounded-full bg-spectrum-read" />
                        <span>POLICY_RAG :: VERIFIED_RESPONSE</span>
                      </div>
                      <FormattedMarkdownText text={msg.content} />
                      {msg.citations && msg.citations.length > 0 ? (
                        <div className="pt-1">
                          <CitationCardList citations={msg.citations} />
                        </div>
                      ) : (
                        <div className="rounded-xs border border-border bg-status-warning-bg px-3 py-2 font-mono text-xs text-status-warning">
                          GUARDRAIL :: 未召回达标制度条款（rerank &lt; 0.35，零幻觉拒答生效）
                        </div>
                      )}
                    </article>
                  ),
                )}

                {/* 正在流式输出中的 AI 回答流 */}
                {sse.isStreaming && (
                  <div className="space-y-3.5 border border-border bg-elevated/40">
                    <ThinkingStepBar
                      currentStep={sse.currentStep}
                      stepHistory={sse.stepHistory}
                      isStreaming={sse.isStreaming}
                      onStop={sse.stopStreaming}
                    />
                    <div className="space-y-3.5 px-4 pb-4">
                      {sse.citations.length > 0 && (
                        <CitationCardList citations={sse.citations} />
                      )}
                      {sse.streamedText && (
                        <FormattedMarkdownText text={sse.streamedText} />
                      )}
                    </div>
                  </div>
                )}

                {sse.error && <ErrorState message={sse.error.message} />}
              </>
            )}
          </div>

          {/* 底部追问输入坞 */}
          <div className="border-t border-border bg-elevated px-5 py-3.5">
            <div className="mb-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-mono text-muted">PROMPTS ::</span>
              {QUICK_POLICY_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleSendQuestion(q)}
                  className="cursor-pointer rounded-xs border border-border bg-surface px-2 py-0.5 text-secondary transition-colors hover:border-border-strong hover:text-primary"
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
                <Send className="h-3.5 w-3.5" />
                发送提问
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* HR / Admin 分级制度文档上传与切片管理抽屉 */}
      <SlideOverDrawer
        open={docsDrawerOpen}
        onClose={() => setDocsDrawerOpen(false)}
        title="私有制度知识库与分级切片运维"
        subtitle="上传 PDF / Word / TXT / Excel 并绑定可见权限级别，删除时同步清理 Milvus 对应切片向量"
        widthClass="max-w-xl"
      >
        <div className="space-y-6">
          <div className="space-y-3 rounded-md border border-border bg-elevated p-4">
            <div className="font-mono text-[11px] font-medium tracking-[0.03em] text-muted">
              INGEST_PIPELINE :: 上传新制度文档并向量切片入库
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
              <label className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-border-strong bg-surface px-3 text-xs font-medium text-primary transition-colors hover:bg-subtle">
                <FileUp className="h-3.5 w-3.5 text-secondary" />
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
              variant="ink"
              size="sm"
              loading={uploadingDoc}
              onClick={() => void handleUploadDoc()}
            >
              解析切片并写入 Milvus
            </Button>
          </div>

          <div>
            <div className="mb-2.5 font-mono text-[11px] font-medium tracking-[0.03em] text-muted">
              INDEXED_DOCUMENTS :: 全量已入库制度文档（{docs.length}）
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-md border border-border bg-surface">
              {docs.map((doc) => {
                const vm = VISIBILITY_META[doc.visibility_level];
                return (
                  <div
                    key={doc.id}
                    className="flex items-start justify-between gap-3 px-4 py-3.5 text-xs transition-colors hover:bg-elevated"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-primary">
                        {doc.doc_title}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2">
                        <Badge tone={vm.tone}>
                          {vm.label} ({vm.code})
                        </Badge>
                        <Badge tone="spectrum-read" className="tabular-nums">
                          {doc.chunk_count} CHUNKS
                        </Badge>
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
        </div>
      </SlideOverDrawer>
    </div>
  );
}
