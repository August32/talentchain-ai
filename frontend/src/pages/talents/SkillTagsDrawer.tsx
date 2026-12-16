import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  GitBranch,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
} from '@/components/ui';
import {
  canReviewSubmittedRecord,
  classifyTalentError,
  createTalentIdempotencyKey,
  formatSnapshotDate,
  isValidSkillNodeKey,
  normalizeAliases,
  pickApprovedGraphMapping,
  resolveMappingIfMatchVersion,
  talentsM6Api,
  type SkillTagOut,
  type TagGraphMappingOut,
} from '@/services/talents';
import { useAuthStore } from '@/stores/authStore';

const DEFAULT_CATEGORIES = [
  '专业技能',
  '行业领域',
  '工程架构',
  '管理能力',
  '资质认证',
];

function formatMappingStatus(status: TagGraphMappingOut['review_status']): {
  label: string;
  tone: 'warning' | 'success' | 'danger';
} {
  switch (status) {
    case 'approved':
      return { label: '已批准采用', tone: 'success' };
    case 'rejected':
      return { label: '已驳回', tone: 'danger' };
    default:
      return { label: '待复核（未采用）', tone: 'warning' };
  }
}

export function SkillTagsDrawer({
  open,
  canManage,
  onClose,
}: {
  open: boolean;
  canManage: boolean;
  onClose: () => void;
}) {
  const user = useAuthStore((s) => s.user);

  const [tags, setTags] = useState<SkillTagOut[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState('');
  const [searchKeyword, setSearchKeyword] = useState('');

  // Tag create/edit form state
  const [editingTag, setEditingTag] = useState<SkillTagOut | null>(null);
  const [category, setCategory] = useState(DEFAULT_CATEGORIES[0]);
  const [canonicalName, setCanonicalName] = useState('');
  const [aliasesInput, setAliasesInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);

  // Tag graph mapping governance state
  const [mappingTagId, setMappingTagId] = useState<number | null>(null);
  const [mappings, setMappings] = useState<TagGraphMappingOut[]>([]);
  const [mappingLoading, setMappingLoading] = useState(false);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [mappingNotConnected, setMappingNotConnected] = useState(false);
  const [mappingNodeKey, setMappingNodeKey] = useState('skill:');
  const [mappingReason, setMappingReason] = useState('');
  const [mappingKey, setMappingKey] = useState<string | null>(null);
  const [mappingSubmitting, setMappingSubmitting] = useState(false);
  const [mappingReviewNotes, setMappingReviewNotes] = useState<
    Record<number, string>
  >({});
  const [mappingReviewKeys, setMappingReviewKeys] = useState<
    Record<number, string>
  >({});
  const [mappingReviewingId, setMappingReviewingId] = useState<number | null>(
    null,
  );
  const [mappingSuccess, setMappingSuccess] = useState<string | null>(null);
  const [mappingConflict, setMappingConflict] = useState<string | null>(null);

  const clearRestrictedState = useCallback((message: string) => {
    setTags([]);
    setMappings([]);
    setMappingTagId(null);
    setAuthRevokedMsg(message);
  }, []);

  const loadTags = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setNotConnected(false);
    setAuthRevokedMsg(null);
    try {
      const list = await talentsM6Api.listSkillTags();
      setTags(list);
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
      } else if (classified.kind === 'not_found') {
        setTags([]);
        setNotConnected(true);
        setErrorMsg('标签治理接口尚未接通联调，待后端开放后即可读取和维护正式标签。');
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      setLoading(false);
    }
  }, [clearRestrictedState]);

  const loadMappings = useCallback(
    async (tagId: number) => {
      setMappingLoading(true);
      setMappingError(null);
      setMappingNotConnected(false);
      try {
        const list = await talentsM6Api.listTagGraphMappings(tagId);
        setMappings(list);
      } catch (err) {
        const classified = classifyTalentError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          clearRestrictedState(classified.message);
        } else if (classified.kind === 'not_found') {
          setMappings([]);
          setMappingNotConnected(true);
          setMappingError('标签图谱映射接口尚未接通联调，待后端开放后即可维护。');
        } else {
          setMappings([]);
          setMappingError(classified.message);
        }
      } finally {
        setMappingLoading(false);
      }
    },
    [clearRestrictedState],
  );

  // 打开抽屉或切换登录账号时重置受限数据并重新鉴权加载
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setConflictNotice(null);
    setSuccessNotice(null);
    setMappingTagId(null);
    setMappings([]);
    setMappingError(null);
    setMappingConflict(null);
    setMappingSuccess(null);
    void loadTags();
  }, [loadTags, open, user?.id]);

  const selectedMappingTag = useMemo(
    () => tags.find((t) => t.id === mappingTagId) ?? null,
    [mappingTagId, tags],
  );

  const approvedMapping = useMemo(
    () => pickApprovedGraphMapping(mappings),
    [mappings],
  );

  const handleSelectMappingTag = (tag: SkillTagOut) => {
    if (mappingTagId === tag.id) {
      setMappingTagId(null);
      setMappings([]);
      return;
    }
    setMappingTagId(tag.id);
    setMappingNodeKey('skill:');
    setMappingReason('');
    setMappingKey(null);
    setMappingError(null);
    setMappingConflict(null);
    setMappingSuccess(null);
    void loadMappings(tag.id);
  };

  const resetForm = () => {
    setEditingTag(null);
    setCategory(DEFAULT_CATEGORIES[0]);
    setCanonicalName('');
    setAliasesInput('');
    setFormError(null);
    setConflictNotice(null);
    setIdempotencyKey(null);
  };

  const startEdit = (tag: SkillTagOut) => {
    setEditingTag(tag);
    setCategory(tag.category || DEFAULT_CATEGORIES[0]);
    setCanonicalName(tag.canonical_name);
    setAliasesInput((tag.aliases ?? []).join('、'));
    setFormError(null);
    setConflictNotice(null);
    setSuccessNotice(null);
    setIdempotencyKey(null);
  };

  const handleSubmit = async () => {
    if (!canManage) return;
    setFormError(null);
    setConflictNotice(null);
    setSuccessNotice(null);

    const trimmedCategory = category.trim();
    const trimmedName = canonicalName.trim();
    if (!trimmedCategory || !trimmedName) {
      setFormError('请完整填写标签分类和标准名称。');
      return;
    }

    const aliases = normalizeAliases(aliasesInput).filter(
      (a) => a.toLowerCase() !== trimmedName.toLowerCase(),
    );
    const key =
      idempotencyKey ??
      createTalentIdempotencyKey(
        editingTag ? `tag-upd-${editingTag.id}` : 'tag-add',
      );
    if (!idempotencyKey) setIdempotencyKey(key);

    setSubmitting(true);
    try {
      if (editingTag) {
        const updated = await talentsM6Api.updateSkillTag(
          editingTag.id,
          {
            category: trimmedCategory,
            canonical_name: trimmedName,
            aliases,
          },
          editingTag.row_version,
          key,
        );
        setTags((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        setSuccessNotice(
          `已更新标准标签「${updated.canonical_name}」（当前版本 v${updated.row_version}）。`,
        );
        resetForm();
      } else {
        const created = await talentsM6Api.createSkillTag(
          {
            category: trimmedCategory,
            canonical_name: trimmedName,
            aliases,
          },
          key,
        );
        setTags((prev) => [created, ...prev]);
        setSuccessNotice(`已新增标准标签「${created.canonical_name}」。`);
        resetForm();
      }
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setIdempotencyKey(null);
        setConflictNotice(
          '该标签已被他人更新，已为您刷新最新标签列表，请核对后再提交修改。',
        );
        void loadTags();
        return;
      }
      if (classified.kind === 'not_found') {
        setFormError('标签写入接口尚未接通联调，当前无法保存。');
        return;
      }
      setFormError(classified.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitMapping = async () => {
    if (!canManage || !selectedMappingTag) return;
    setMappingError(null);
    setMappingConflict(null);
    setMappingSuccess(null);

    const trimmedKey = mappingNodeKey.trim();
    const trimmedReason = mappingReason.trim();
    if (!isValidSkillNodeKey(trimmedKey)) {
      setMappingError('图谱技能节点标识必须以 skill: 开头并填写具体技能标识。');
      return;
    }
    if (!trimmedReason) {
      setMappingError('请填写建立或变更该图谱映射的业务依据说明。');
      return;
    }

    const ifMatchVersion = resolveMappingIfMatchVersion(
      selectedMappingTag.row_version,
      mappings,
    );
    const key =
      mappingKey ?? createTalentIdempotencyKey(`tag-map-${selectedMappingTag.id}`);
    if (!mappingKey) setMappingKey(key);

    setMappingSubmitting(true);
    try {
      const created = await talentsM6Api.upsertTagGraphMapping(
        selectedMappingTag.id,
        {
          node_key: trimmedKey,
          reason: trimmedReason,
        },
        ifMatchVersion,
        key,
      );
      setMappingKey(null);
      setMappingNodeKey('skill:');
      setMappingReason('');
      setMappingSuccess(
        `已提交图谱映射新版本 v${created.version_no}（${created.node_key}），旧版本保留可追溯，须经异人复核批准后方可采用。`,
      );
      await loadMappings(selectedMappingTag.id);
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setMappingKey(null);
        setMappingConflict(
          '该标签或最新映射版本已被他人更新，已为您刷新最新历史，请核对后再提交。',
        );
        await Promise.all([loadTags(), loadMappings(selectedMappingTag.id)]);
        return;
      }
      setMappingError(classified.message);
    } finally {
      setMappingSubmitting(false);
    }
  };

  const handleReviewMapping = async (
    mapping: TagGraphMappingOut,
    status: 'approved' | 'rejected',
  ) => {
    if (!selectedMappingTag) return;
    setMappingError(null);
    setMappingConflict(null);
    setMappingSuccess(null);

    const guard = canReviewSubmittedRecord(
      mapping.submitted_by,
      user?.id,
      canManage,
    );
    if (!guard.allowed) {
      setMappingError(guard.reason ?? '无权复核该映射版本');
      return;
    }

    const note = (mappingReviewNotes[mapping.id] ?? '').trim();
    if (!note) {
      setMappingError('请填写复核原因说明后再批准或驳回。');
      return;
    }

    const key =
      mappingReviewKeys[mapping.id] ??
      createTalentIdempotencyKey(`map-rev-${mapping.id}-${status}`);
    if (!mappingReviewKeys[mapping.id]) {
      setMappingReviewKeys((prev) => ({ ...prev, [mapping.id]: key }));
    }

    setMappingReviewingId(mapping.id);
    try {
      await talentsM6Api.reviewTagGraphMapping(
        selectedMappingTag.id,
        mapping.id,
        { status, note },
        mapping.row_version,
        key,
      );
      setMappingReviewNotes((prev) => ({ ...prev, [mapping.id]: '' }));
      setMappingReviewKeys((prev) => {
        const next = { ...prev };
        delete next[mapping.id];
        return next;
      });
      setMappingSuccess(
        status === 'approved'
          ? `已批准映射版本 v${mapping.version_no}（${mapping.node_key}），现作为该标签的正式采用映射。`
          : `已驳回映射版本 v${mapping.version_no}，该版本不会被采用。`,
      );
      await loadMappings(selectedMappingTag.id);
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setMappingReviewKeys((prev) => {
          const next = { ...prev };
          delete next[mapping.id];
          return next;
        });
        setMappingConflict(
          '该映射版本状态已更新，已为您刷新最新映射历史，请核对后再操作。',
        );
        await loadMappings(selectedMappingTag.id);
        return;
      }
      setMappingError(classified.message);
    } finally {
      setMappingReviewingId(null);
    }
  };

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const tag of tags) {
      if (tag.category) set.add(tag.category);
    }
    return Array.from(set);
  }, [tags]);

  const filteredTags = useMemo(() => {
    const kw = searchKeyword.trim().toLowerCase();
    return tags.filter((tag) => {
      if (categoryFilter && tag.category !== categoryFilter) return false;
      if (!kw) return true;
      if (tag.canonical_name.toLowerCase().includes(kw)) return true;
      if (tag.category.toLowerCase().includes(kw)) return true;
      return (tag.aliases ?? []).some((a) => a.toLowerCase().includes(kw));
    });
  }, [categoryFilter, searchKeyword, tags]);

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="人才技能标签治理"
      subtitle="在人才档案二级入口统一维护标准技能分类、同义词与图谱映射版本，确保检索与画像口径一致"
      widthClass="max-w-3xl"
      footer={
        <div className="flex w-full items-center justify-between gap-2 text-xs">
          <span className="text-muted">
            标准标签、同义词与图谱映射均支持版本留痕与异人复核，仅已批准映射对外采用
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            关闭
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {authRevokedMsg && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-status-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">访问权限已变更</div>
              <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
            </div>
          </div>
        )}

        {/* 维护表单（仅 HR / 管理员可编辑，其他角色清晰展示只读态） */}
        {canManage ? (
          <section className="space-y-3 rounded-xl border border-border bg-elevated p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-primary">
                <Tag className="h-3.5 w-3.5 text-accent" />
                <span>
                  {editingTag
                    ? `编辑标准标签 · ${editingTag.canonical_name}（v${editingTag.row_version}）`
                    : '新增标准技能标签'}
                </span>
              </div>
              {editingTag && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="inline-flex cursor-pointer items-center gap-1 text-secondary hover:text-primary"
                >
                  <X className="h-3.5 w-3.5" />
                  取消编辑
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  标签分类
                </label>
                <Select
                  aria-label="标签分类"
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setIdempotencyKey(null);
                  }}
                  className="w-full text-xs"
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  标准名称
                </label>
                <Input
                  aria-label="标签标准名称"
                  value={canonicalName}
                  onChange={(e) => {
                    setCanonicalName(e.target.value);
                    setIdempotencyKey(null);
                  }}
                  placeholder="例如：分布式架构"
                  className="w-full text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-secondary">
                同义词 / 别名（可用顿号、逗号或换行分隔）
              </label>
              <Input
                aria-label="同义词列表"
                value={aliasesInput}
                onChange={(e) => {
                  setAliasesInput(e.target.value);
                  setIdempotencyKey(null);
                }}
                placeholder="例如：微服务架构、分布式系统设计、高可用架构"
                className="w-full text-xs"
              />
            </div>

            {conflictNotice && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{conflictNotice}</span>
              </div>
            )}

            {formError && <ErrorState message={formError} />}

            {successNotice && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{successNotice}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              {editingTag && (
                <Button variant="ghost" size="sm" onClick={resetForm}>
                  重置
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                loading={submitting}
                disabled={notConnected || Boolean(authRevokedMsg)}
                onClick={() => void handleSubmit()}
              >
                <Plus className="h-3.5 w-3.5" />
                {editingTag ? '保存标签修改' : '新增标准标签'}
              </Button>
            </div>
          </section>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-elevated px-4 py-3 text-secondary">
            <span>
              当前账号为只读查看模式，标准标签分类、同义词与图谱映射由人事专员或管理员维护。
            </span>
            <Badge tone="neutral">只读权限</Badge>
          </div>
        )}

        {/* 筛选条 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="检索标签或同义词"
              value={searchKeyword}
              onChange={(e) => setSearchKeyword(e.target.value)}
              placeholder="搜索标准名或同义词…"
              className="h-8 w-48 text-xs"
            />
            <Select
              aria-label="按分类筛选标签"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="">全部分类</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-muted tabular-nums">
              共 {filteredTags.length} 项
            </span>
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() => void loadTags()}
            >
              <RefreshCw className="h-3 w-3" />
              刷新
            </Button>
          </div>
        </div>

        {/* 标签列表 */}
        {loading ? (
          <div className="space-y-2.5" aria-label="正在加载技能标签">
            <SkeletonBlock className="h-16 w-full rounded-xl" />
            <SkeletonBlock className="h-16 w-full rounded-xl" />
            <SkeletonBlock className="h-16 w-full rounded-xl" />
          </div>
        ) : errorMsg ? (
          <ErrorState
            title={notConnected ? '接口待联调' : '加载标签列表失败'}
            message={errorMsg}
            onRetry={() => void loadTags()}
          />
        ) : authRevokedMsg ? null : filteredTags.length === 0 ? (
          <EmptyState
            title={
              tags.length === 0 ? '暂无标准技能标签' : '未匹配到符合条件的标签'
            }
            description={
              tags.length === 0
                ? '可先在上方维护常用技能分类与同义词，统一人才检索口径。'
                : '请尝试清空搜索词或切换标签分类筛选。'
            }
          />
        ) : (
          <div className="space-y-2.5">
            {filteredTags.map((tag) => {
              const isMappingOpen = mappingTagId === tag.id;
              return (
                <div
                  key={tag.id}
                  className="space-y-3 rounded-xl border border-border bg-surface p-3.5 transition-colors hover:border-border-strong"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-primary">
                          {tag.canonical_name}
                        </span>
                        <Badge tone="accent">{tag.category}</Badge>
                        <Badge tone="neutral" className="font-mono tabular-nums">
                          v{tag.row_version}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-secondary">
                        <span className="text-muted">同义词：</span>
                        {(tag.aliases ?? []).length > 0 ? (
                          (tag.aliases ?? []).map((alias) => (
                            <Badge key={alias} tone="neutral">
                              {alias}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-muted">暂无同义词</span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        variant={isMappingOpen ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => handleSelectMappingTag(tag)}
                      >
                        <GitBranch className="h-3 w-3" />
                        图谱映射
                      </Button>
                      {canManage && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => startEdit(tag)}
                        >
                          <Edit3 className="h-3 w-3" />
                          编辑
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* 展开的标签图谱映射历史与复核面板 */}
                  {isMappingOpen && (
                    <div className="space-y-3 rounded-xl border border-border bg-elevated p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 font-semibold text-primary">
                          <GitBranch className="h-3.5 w-3.5 text-accent" />
                          <span>「{tag.canonical_name}」图谱节点映射与版本历史</span>
                        </div>
                        {approvedMapping ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-status-success-bg px-2.5 py-0.5 font-mono text-[11px] font-semibold text-status-success tabular-nums">
                            <ShieldCheck className="h-3 w-3" />
                            当前采用：{approvedMapping.node_key}（v
                            {approvedMapping.version_no}）
                          </span>
                        ) : (
                          <Badge tone="warning">
                            暂无已批准采用映射（待复核）
                          </Badge>
                        )}
                      </div>

                      {mappingConflict && (
                        <div
                          role="alert"
                          className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning"
                        >
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>{mappingConflict}</span>
                        </div>
                      )}

                      {mappingError && (
                        <ErrorState
                          title={
                            mappingNotConnected ? '映射接口待联调' : '图谱映射操作异常'
                          }
                          message={mappingError}
                          onRetry={() => void loadMappings(tag.id)}
                        />
                      )}

                      {mappingSuccess && (
                        <div
                          role="status"
                          className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>{mappingSuccess}</span>
                        </div>
                      )}

                      {/* 提交新版本映射表单（不覆盖旧版本） */}
                      {canManage && !mappingNotConnected && (
                        <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
                          <div className="font-medium text-primary">
                            提交新映射版本（保留历史版本，须经异人复核批准后采用）
                          </div>
                          <div className="grid grid-cols-2 gap-2.5">
                            <Input
                              aria-label="图谱技能节点标识"
                              value={mappingNodeKey}
                              onChange={(e) => {
                                setMappingNodeKey(e.target.value);
                                setMappingKey(null);
                              }}
                              placeholder="必须以 skill: 开头，例如 skill:distributed_arch"
                              className="h-8 font-mono text-xs"
                            />
                            <Input
                              aria-label="映射依据说明"
                              value={mappingReason}
                              onChange={(e) => {
                                setMappingReason(e.target.value);
                                setMappingKey(null);
                              }}
                              placeholder="填写映射原因与口径说明"
                              className="h-8 text-xs"
                            />
                          </div>
                          <div className="flex justify-end">
                            <Button
                              variant="primary"
                              size="sm"
                              loading={mappingSubmitting}
                              onClick={() => void handleSubmitMapping()}
                            >
                              <Plus className="h-3 w-3" />
                              提交新映射版本
                            </Button>
                          </div>
                        </div>
                      )}

                      {/* 映射历史列表 */}
                      {mappingLoading ? (
                        <SkeletonBlock className="h-16 w-full rounded-lg" />
                      ) : mappings.length === 0 ? (
                        <p className="text-secondary">
                          暂无历史映射版本，提交首版映射并通过异人复核后生效。
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {mappings.map((item) => {
                            const statusInfo = formatMappingStatus(
                              item.review_status,
                            );
                            const guard = canReviewSubmittedRecord(
                              item.submitted_by,
                              user?.id,
                              canManage,
                            );
                            return (
                              <div
                                key={item.id}
                                className="space-y-2 rounded-lg border border-border bg-surface p-2.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Badge
                                      tone="neutral"
                                      className="font-mono tabular-nums"
                                    >
                                      v{item.version_no}
                                    </Badge>
                                    <span className="font-mono font-semibold text-primary">
                                      {item.node_key}
                                    </span>
                                    <Badge tone={statusInfo.tone}>
                                      {statusInfo.label}
                                    </Badge>
                                  </div>
                                  {item.reviewed_at && (
                                    <span className="font-mono text-[11px] text-muted tabular-nums">
                                      复核于 {formatSnapshotDate(item.reviewed_at)}
                                    </span>
                                  )}
                                </div>

                                <p className="text-secondary">
                                  提交说明：{item.reason}
                                </p>
                                {item.review_note && (
                                  <p className="text-secondary">
                                    复核意见：{item.review_note}
                                  </p>
                                )}

                                {item.review_status === 'pending' && (
                                  <div className="border-t border-border pt-2">
                                    {guard.allowed ? (
                                      <div className="flex flex-wrap items-center gap-2">
                                        <Input
                                          aria-label={`映射 v${item.version_no} 复核意见`}
                                          value={mappingReviewNotes[item.id] ?? ''}
                                          onChange={(e) => {
                                            const val = e.target.value;
                                            setMappingReviewNotes((prev) => ({
                                              ...prev,
                                              [item.id]: val,
                                            }));
                                            setMappingReviewKeys((prev) => {
                                              const next = { ...prev };
                                              delete next[item.id];
                                              return next;
                                            });
                                          }}
                                          placeholder="填写复核意见"
                                          className="h-8 flex-1 text-xs"
                                        />
                                        <Button
                                          variant="primary"
                                          size="sm"
                                          loading={mappingReviewingId === item.id}
                                          onClick={() =>
                                            void handleReviewMapping(
                                              item,
                                              'approved',
                                            )
                                          }
                                        >
                                          <CheckCircle2 className="h-3 w-3" />
                                          批准采用
                                        </Button>
                                        <Button
                                          variant="secondary"
                                          size="sm"
                                          loading={mappingReviewingId === item.id}
                                          onClick={() =>
                                            void handleReviewMapping(
                                              item,
                                              'rejected',
                                            )
                                          }
                                        >
                                          <XCircle className="h-3 w-3 text-status-danger" />
                                          驳回
                                        </Button>
                                      </div>
                                    ) : (
                                      <div className="flex items-center justify-between gap-2 text-[11px] text-secondary">
                                        <span>{guard.reason}</span>
                                        <Badge tone="neutral">禁止自审</Badge>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SlideOverDrawer>
  );
}
