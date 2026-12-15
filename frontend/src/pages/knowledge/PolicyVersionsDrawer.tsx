import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  FileText,
  FileUp,
  GitBranch,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
} from '@/components/ui';
import {
  classifyKnowledgeError,
  createIdempotencyKey,
  formatPolicyDate,
  knowledgeApi,
  type KnowledgeDocumentItem,
} from '@/services/knowledge';
import type { UserRole, VisibilityLevel } from '@/types';
import type { PolicyVersionView } from '@/types/knowledge';

const VISIBILITY_META: Record<
  VisibilityLevel,
  { label: string; tone: 'success' | 'accent' | 'warning' }
> = {
  public: { label: '全员公开', tone: 'success' },
  hr: { label: 'HR 业务级', tone: 'accent' },
  executive: { label: '管理决策级', tone: 'warning' },
};

const VERSION_STATUS_META: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }
> = {
  active: { label: '当前生效', tone: 'success' },
  effective: { label: '当前生效', tone: 'success' },
  scheduled: { label: '待生效', tone: 'warning' },
  draft: { label: '草稿', tone: 'neutral' },
  retired: { label: '已废止', tone: 'danger' },
  repealed: { label: '已废止', tone: 'danger' },
  superseded: { label: '已被替代', tone: 'neutral' },
};

function resolveVersionStatus(status: string) {
  if (Object.hasOwn(VERSION_STATUS_META, status)) {
    return VERSION_STATUS_META[status];
  }
  return { label: status, tone: 'neutral' as const };
}

function resolveVisibilityMeta(vis: string) {
  if (Object.hasOwn(VISIBILITY_META, vis)) {
    return VISIBILITY_META[vis as VisibilityLevel];
  }
  return { label: vis, tone: 'neutral' as const };
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function PolicyVersionsDrawer({
  open,
  onClose,
  userRole,
  docs,
  onDocsUpdated,
}: {
  open: boolean;
  onClose: () => void;
  userRole: UserRole | undefined;
  docs: KnowledgeDocumentItem[];
  onDocsUpdated: (nextDocs: KnowledgeDocumentItem[]) => void;
}) {
  // Upload new document state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadVis, setUploadVis] = useState<VisibilityLevel>('public');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [docNotice, setDocNotice] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<number | null>(
    null,
  );

  // Version management state
  const [selectedDocId, setSelectedDocId] = useState<number | null>(null);
  const [versions, setVersions] = useState<PolicyVersionView[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);

  // Create new version form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [validFrom, setValidFrom] = useState(todayDateString());
  const [validTo, setValidTo] = useState('');
  const [versionVis, setVersionVis] = useState<VisibilityLevel>('public');
  const [versionScopeType, setVersionScopeType] = useState<'all' | 'dept'>('all');
  const [replacesId, setReplacesId] = useState<string>('');
  const [versionFileId, setVersionFileId] = useState<string>('');
  const [creatingVersion, setCreatingVersion] = useState(false);
  const [createKey, setCreateKey] = useState<string | null>(null);
  const [versionActionError, setVersionActionError] = useState<string | null>(null);
  const [versionConflictNotice, setVersionConflictNotice] = useState<string | null>(
    null,
  );
  const [versionSuccessNotice, setVersionSuccessNotice] = useState<string | null>(
    null,
  );

  // Retire version inline confirmation state
  const [retiringVersionId, setRetiringVersionId] = useState<number | null>(null);
  const [retireReason, setRetireReason] = useState('');
  const [submittingRetire, setSubmittingRetire] = useState(false);
  const [retireKey, setRetireKey] = useState<string | null>(null);

  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? null;

  const refreshDocuments = useCallback(async () => {
    const refreshed = await knowledgeApi.listDocuments();
    onDocsUpdated(refreshed);
    return refreshed;
  }, [onDocsUpdated]);

  const loadVersions = useCallback(async (docId: number) => {
    setLoadingVersions(true);
    setVersionsError(null);
    try {
      const list = await knowledgeApi.listVersions(docId);
      setVersions(list);
    } catch (err) {
      const classified = classifyKnowledgeError(err);
      setVersions([]);
      setVersionsError(classified.message);
    } finally {
      setLoadingVersions(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteDocId(null);
      setSelectedDocId(null);
      setVersions([]);
      setVersionsError(null);
      setShowCreateForm(false);
      setRetiringVersionId(null);
      setRetireReason('');
      setVersionActionError(null);
      setVersionConflictNotice(null);
      setVersionSuccessNotice(null);
      setDocError(null);
      setDocNotice(null);
    }
  }, [open]);

  const handleSelectDocForVersions = (doc: KnowledgeDocumentItem) => {
    if (selectedDocId === doc.id) {
      setSelectedDocId(null);
      setShowCreateForm(false);
      setRetiringVersionId(null);
      return;
    }
    setSelectedDocId(doc.id);
    setShowCreateForm(false);
    setRetiringVersionId(null);
    setRetireReason('');
    setVersionActionError(null);
    setVersionConflictNotice(null);
    setVersionSuccessNotice(null);
    setVersionVis(doc.visibility_level);
    setVersionFileId(doc.file_id ? String(doc.file_id) : '');
    setReplacesId(doc.current_version_id ? String(doc.current_version_id) : '');
    setCreateKey(null);
    setRetireKey(null);
    void loadVersions(doc.id);
  };

  const handleUploadDoc = async () => {
    if (!uploadFile) return;
    const f = uploadFile;
    const title = uploadTitle.trim() || f.name;
    setUploadingDoc(true);
    setDocError(null);
    setDocNotice(null);
    try {
      const res = await knowledgeApi.uploadDocument(f, title, uploadVis);
      setUploadFile(null);
      setUploadTitle('');
      const refreshed = await refreshDocuments();
      const uploaded = refreshed.find((d) => d.id === res.id);
      if (uploaded?.current_version_id && uploaded.row_version && uploaded.index_status !== 'ready') {
        await knowledgeApi.rebuildIndex(uploaded.current_version_id, uploaded.row_version);
        await refreshDocuments();
      }
      if (res.file_id && selectedDocId === res.id) {
        setVersionFileId(String(res.file_id));
      } else if (refreshed.length > 0 && selectedDocId !== null) {
        const matched = refreshed.find((d) => d.id === selectedDocId);
        if (matched?.file_id) {
          setVersionFileId(String(matched.file_id));
        }
      }
      setDocNotice(`已入库制度文档「${title}」，当前共生成 ${res.chunk_count} 条可检索条款。`);
    } catch (err) {
      setDocError(classifyKnowledgeError(err).message);
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDoc = async (id: number) => {
    setDocError(null);
    setDocNotice(null);
    try {
      await knowledgeApi.deleteDocument(id);
      onDocsUpdated(docs.filter((d) => d.id !== id));
      setConfirmDeleteDocId(null);
      if (selectedDocId === id) {
        setSelectedDocId(null);
        setVersions([]);
      }
    } catch (err) {
      setDocError(classifyKnowledgeError(err).message);
    }
  };

  const handleCreateVersion = async () => {
    if (!selectedDoc) return;
    setVersionActionError(null);
    setVersionConflictNotice(null);
    setVersionSuccessNotice(null);

    const parsedFileId = Number(versionFileId || selectedDoc.file_id || 0);
    if (!Number.isSafeInteger(parsedFileId) || parsedFileId <= 0) {
      setVersionActionError(
        '缺少服务端已登记的制度原件编号，请先上传制度原件后再发布新版本。',
      );
      return;
    }
    if (!validFrom) {
      setVersionActionError('请指定新版本的生效开始日期。');
      return;
    }
    if (validTo && validTo <= validFrom) {
      setVersionActionError('失效日期必须晚于生效开始日期。');
      return;
    }

    const expectedVersion = selectedDoc.row_version ?? 1;
    const key = createKey ?? createIdempotencyKey('policy-ver');
    if (!createKey) setCreateKey(key);

    setCreatingVersion(true);
    try {
      const created = await knowledgeApi.createVersion(
        selectedDoc.id,
        {
          file_id: parsedFileId,
          expected_version: expectedVersion,
          valid_from: `${validFrom}T00:00:00+08:00`,
          valid_to: validTo ? `${validTo}T23:59:59+08:00` : null,
          visibility: versionVis,
          scope: { type: versionScopeType },
          replaces_id: replacesId ? Number(replacesId) : null,
        },
        key,
      );
      setCreateKey(null);
      setShowCreateForm(false);
      setVersionSuccessNotice(
        `已发布新版本 v${created.version_no}（生效区间：${formatPolicyDate(created.valid_from)} 至 ${formatPolicyDate(created.valid_to)}）。`,
      );
      const [updated] = await Promise.all([refreshDocuments(), loadVersions(selectedDoc.id)]);
      const latest = updated.find((d) => d.id === selectedDoc.id);
      if (latest?.row_version && latest.index_status !== 'ready') {
        await knowledgeApi.rebuildIndex(created.id, latest.row_version);
        await refreshDocuments();
      }
    } catch (err) {
      const classified = classifyKnowledgeError(err);
      if (classified.kind === 'conflict') {
        setCreateKey(null);
        setVersionConflictNotice(classified.message);
        await Promise.all([refreshDocuments(), loadVersions(selectedDoc.id)]);
      } else {
        setVersionActionError(classified.message);
      }
    } finally {
      setCreatingVersion(false);
    }
  };

  const handleRetireVersion = async (version: PolicyVersionView) => {
    if (!selectedDoc) return;
    const trimmedReason = retireReason.trim();
    if (!trimmedReason) {
      setVersionActionError('请填写废止原因后再确认。');
      return;
    }

    setVersionActionError(null);
    setVersionConflictNotice(null);
    setVersionSuccessNotice(null);

    const expectedVersion = selectedDoc.row_version ?? 1;
    const key = retireKey ?? createIdempotencyKey('policy-retire');
    if (!retireKey) setRetireKey(key);

    setSubmittingRetire(true);
    try {
      await knowledgeApi.retireVersion(
        version.id,
        {
          expected_version: expectedVersion,
          reason: trimmedReason,
        },
        key,
      );
      setRetireKey(null);
      setRetiringVersionId(null);
      setRetireReason('');
      setVersionSuccessNotice(`已废止版本 v${version.version_no}，该版本将不再作为当前生效条款命中。`);
      await Promise.all([refreshDocuments(), loadVersions(selectedDoc.id)]);
    } catch (err) {
      const classified = classifyKnowledgeError(err);
      if (classified.kind === 'conflict') {
        setRetireKey(null);
        setVersionConflictNotice(classified.message);
        await Promise.all([refreshDocuments(), loadVersions(selectedDoc.id)]);
      } else {
        setVersionActionError(classified.message);
      }
    } finally {
      setSubmittingRetire(false);
    }
  };

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="企业制度知识库与版本维护"
      subtitle="上传制度原件、维护生效区间与替代关系，或废止失效版本"
      widthClass="max-w-2xl"
    >
      <div className="space-y-5">
        {/* 1. 上传新制度文档 */}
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
              aria-label="上传制度可见范围"
              value={uploadVis}
              onChange={(e) => setUploadVis(e.target.value as VisibilityLevel)}
            >
              <option value="public">全员公开</option>
              <option value="hr">仅 HR 及以上可见</option>
              {userRole === 'admin' && (
                <option value="executive">管理层及管理员可见</option>
              )}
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
          {docNotice && (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-xs text-status-success">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              <span>{docNotice}</span>
            </div>
          )}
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

        {/* 2. 已入库制度文档与版本维护列表 */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold text-secondary">
            <span>
              已入库制度文档（
              <span className="font-mono tabular-nums">{docs.length}</span>）
            </span>
            <span className="font-normal text-muted">
              点击“版本维护”可查看历史生效区间、发布新版本或废止旧版本
            </span>
          </div>

          {docs.length === 0 ? (
            <div className="rounded-xl border border-border bg-surface p-6 text-center text-xs text-muted">
              当前暂无已入库制度文档，请先在上方上传制度原件。
            </div>
          ) : (
            docs.map((doc) => {
              const vm = VISIBILITY_META[doc.visibility_level];
              const isConfirmingDelete = confirmDeleteDocId === doc.id;
              const isSelectedForVersions = selectedDocId === doc.id;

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
                          <Badge tone={doc.index_status === 'ready' ? 'success' : 'warning'}>
                            {doc.index_status === 'ready' ? '可检索' : doc.index_status === 'failed'
                              ? '检索准备失败' : '等待检索准备'}
                          </Badge>
                          {doc.row_version !== undefined && (
                            <Badge
                              tone="neutral"
                              className="font-mono tabular-nums"
                            >
                              修订号 {doc.row_version}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {doc.index_status !== 'ready' && doc.current_version_id && doc.row_version && (
                        <Button variant="secondary" size="sm" onClick={async () => {
                          setDocError(null);
                          try {
                            await knowledgeApi.rebuildIndex(doc.current_version_id!, doc.row_version!);
                            await refreshDocuments();
                          } catch (err) { setDocError(classifyKnowledgeError(err).message); }
                        }}>重新准备检索</Button>
                      )}
                      <Button
                        variant={isSelectedForVersions ? 'primary' : 'secondary'}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => handleSelectDocForVersions(doc)}
                      >
                        <GitBranch className="h-3.5 w-3.5" />
                        版本维护
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`删除 ${doc.doc_title}`}
                        className="h-7 px-2 text-status-danger hover:bg-status-danger-bg"
                        onClick={() =>
                          setConfirmDeleteDocId(
                            isConfirmingDelete ? null : doc.id,
                          )
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* 内联删除确认条 */}
                  <AnimatePresence>
                    {isConfirmingDelete && (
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

                  {/* 版本维护展开工作区 */}
                  <AnimatePresence>
                    {isSelectedForVersions && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        className="overflow-hidden"
                      >
                        <div className="mt-3.5 space-y-3 border-t border-border pt-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 font-semibold text-primary">
                              <CalendarClock className="h-3.5 w-3.5 text-accent" />
                              <span>版本生效记录</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                onClick={() => void loadVersions(doc.id)}
                              >
                                <RefreshCw className="h-3 w-3" />
                                刷新
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                className="h-7 px-2.5 text-xs"
                                onClick={() => {
                                  setVersionActionError(null);
                                  setVersionConflictNotice(null);
                                  setCreateKey(null);
                                  setShowCreateForm((prev) => !prev);
                                }}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                {showCreateForm ? '收起新建表单' : '发布新版本'}
                              </Button>
                            </div>
                          </div>

                          {versionConflictNotice && (
                            <div
                              role="alert"
                              className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning"
                            >
                              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>
                                {versionConflictNotice}（已自动刷新服务端最新记录，未覆盖原数据）
                              </span>
                            </div>
                          )}

                          {versionActionError && (
                            <ErrorState message={versionActionError} />
                          )}

                          {versionSuccessNotice && (
                            <div
                              role="status"
                              className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-xs text-status-success"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              <span>{versionSuccessNotice}</span>
                            </div>
                          )}

                          {/* 发布新版本表单 */}
                          {showCreateForm && (
                            <div className="space-y-3 rounded-lg border border-border-accent bg-elevated p-3.5">
                              <div className="font-semibold text-primary">
                                发布制度新版本
                              </div>
                              <div className="grid grid-cols-2 gap-2.5">
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    生效开始日期
                                  </span>
                                  <Input
                                    type="date"
                                    aria-label="生效开始日期"
                                    value={validFrom}
                                    onChange={(e) => {
                                      setValidFrom(e.target.value);
                                      setCreateKey(null);
                                    }}
                                  />
                                </label>
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    失效结束日期（留空表示长期有效）
                                  </span>
                                  <Input
                                    type="date"
                                    aria-label="失效结束日期"
                                    value={validTo}
                                    onChange={(e) => {
                                      setValidTo(e.target.value);
                                      setCreateKey(null);
                                    }}
                                  />
                                </label>
                              </div>

                              <div className="grid grid-cols-2 gap-2.5">
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    可见权限级别
                                  </span>
                                  <Select
                                    aria-label="新版本可见权限级别"
                                    value={versionVis}
                                    onChange={(e) => {
                                      setVersionVis(
                                        e.target.value as VisibilityLevel,
                                      );
                                      setCreateKey(null);
                                    }}
                                  >
                                    <option value="public">全员公开</option>
                                    <option value="hr">HR 业务级</option>
                                    {userRole === 'admin' && (
                                      <option value="executive">管理决策级</option>
                                    )}
                                  </Select>
                                </label>
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    适用范围
                                  </span>
                                  <Select
                                    aria-label="新版本适用范围"
                                    value={versionScopeType}
                                    onChange={(e) => {
                                      setVersionScopeType(
                                        e.target.value as 'all' | 'dept',
                                      );
                                      setCreateKey(null);
                                    }}
                                  >
                                    <option value="all">全单位通用</option>
                                    <option value="dept">按部门口径适用</option>
                                  </Select>
                                </label>
                              </div>

                              <div className="grid grid-cols-2 gap-2.5">
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    替代旧版本（可选）
                                  </span>
                                  <Select
                                    aria-label="替代旧版本"
                                    value={replacesId}
                                    onChange={(e) => {
                                      setReplacesId(e.target.value);
                                      setCreateKey(null);
                                    }}
                                  >
                                    <option value="">不替代历史版本</option>
                                    {versions.map((v) => (
                                      <option key={v.id} value={String(v.id)}>
                                        v{v.version_no}（{formatPolicyDate(v.valid_from)} 起）
                                      </option>
                                    ))}
                                  </Select>
                                </label>
                                <label className="space-y-1">
                                  <span className="block text-[11px] font-medium text-secondary">
                                    服务端受控原件编号
                                  </span>
                                  <Input
                                    type="number"
                                    min={1}
                                    aria-label="服务端受控原件编号"
                                    value={versionFileId}
                                    placeholder="由服务端上传自动登记"
                                    onChange={(e) => {
                                      setVersionFileId(e.target.value);
                                      setCreateKey(null);
                                    }}
                                  />
                                </label>
                              </div>

                              <div className="flex items-center justify-end gap-2 pt-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setShowCreateForm(false)}
                                >
                                  取消
                                </Button>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={creatingVersion}
                                  onClick={() => void handleCreateVersion()}
                                >
                                  确认发布新版本
                                </Button>
                              </div>
                            </div>
                          )}

                          {/* 版本列表：Loading / Error / Empty / Data */}
                          {loadingVersions ? (
                            <div
                              aria-label="正在加载制度版本列表"
                              className="space-y-2"
                            >
                              <SkeletonBlock className="h-12 w-full rounded-lg" />
                              <SkeletonBlock className="h-12 w-full rounded-lg" />
                            </div>
                          ) : versionsError ? (
                            <ErrorState
                              message={versionsError}
                              onRetry={() => void loadVersions(doc.id)}
                            />
                          ) : versions.length === 0 ? (
                            <div className="rounded-lg border border-border bg-elevated/60 p-4 text-center text-xs text-muted">
                              该制度暂无版本记录，点击“发布新版本”即可登记生效区间。
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {versions.map((ver) => {
                                const st = resolveVersionStatus(ver.status);
                                const vis = resolveVisibilityMeta(ver.visibility);
                                const isRetired =
                                  ver.status === 'retired' ||
                                  ver.status === 'repealed';
                                const isConfirmingRetire =
                                  retiringVersionId === ver.id;

                                return (
                                  <div
                                    key={ver.id}
                                    className="rounded-lg border border-border bg-elevated/60 p-3"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="font-mono font-semibold text-primary tabular-nums">
                                          v{ver.version_no}
                                        </span>
                                        <Badge tone={st.tone}>{st.label}</Badge>
                                        <Badge tone={vis.tone}>{vis.label}</Badge>
                                        <span className="font-mono text-[11px] text-secondary tabular-nums">
                                          {formatPolicyDate(ver.valid_from)} ~{' '}
                                          {formatPolicyDate(ver.valid_to)}
                                        </span>
                                        {ver.replaces_id && (
                                          <span className="text-[11px] text-muted">
                                            替代旧版
                                          </span>
                                        )}
                                      </div>

                                      {!isRetired && (
                                        <Button
                                          variant="ghost"
                                          size="sm"
                                          className="h-7 px-2 text-xs text-status-danger hover:bg-status-danger-bg"
                                          onClick={() => {
                                            setVersionActionError(null);
                                            setRetireKey(null);
                                            setRetiringVersionId(
                                              isConfirmingRetire ? null : ver.id,
                                            );
                                          }}
                                        >
                                          <Archive className="h-3.5 w-3.5" />
                                          废止版本
                                        </Button>
                                      )}
                                    </div>

                                    {/* 内联废止确认条 */}
                                    <AnimatePresence>
                                      {isConfirmingRetire && (
                                        <motion.div
                                          initial={{ height: 0, opacity: 0 }}
                                          animate={{ height: 'auto', opacity: 1 }}
                                          exit={{ height: 0, opacity: 0 }}
                                          className="overflow-hidden"
                                        >
                                          <div className="mt-2.5 space-y-2 rounded-lg border border-border bg-status-danger-bg p-2.5 text-xs text-status-danger">
                                            <div className="font-medium">
                                              确认废止版本 v{ver.version_no}？废止后该版本不再作为当前有效制度参与问答。
                                            </div>
                                            <Input
                                              aria-label="废止原因"
                                              value={retireReason}
                                              onChange={(e) => {
                                                setRetireReason(e.target.value);
                                                setRetireKey(null);
                                              }}
                                              placeholder="请填写废止原因，如：已由 2026 年新版管理办法替代"
                                            />
                                            <div className="flex items-center justify-end gap-1.5">
                                              <Button
                                                variant="ghost"
                                                size="sm"
                                                onClick={() => {
                                                  setRetiringVersionId(null);
                                                  setRetireReason('');
                                                }}
                                              >
                                                取消
                                              </Button>
                                              <Button
                                                variant="destructive"
                                                size="sm"
                                                loading={submittingRetire}
                                                onClick={() =>
                                                  void handleRetireVersion(ver)
                                                }
                                              >
                                                确认废止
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
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })
          )}
        </div>
      </div>
    </SlideOverDrawer>
  );
}
