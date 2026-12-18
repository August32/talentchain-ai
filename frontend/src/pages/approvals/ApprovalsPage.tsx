import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Edit3,
  GitCompareArrows,
  GitMerge,
  Inbox,
  Layers,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import {
  hasCapabilityAction,
  hasCapabilityFeature,
  useAuthStore,
} from '@/stores/authStore';
import type {
  ApprovalStatus,
  ApprovalType,
  HITLApprovalOut,
  TalentLevel,
  UserProfileOut,
} from '@/types';

const TYPE_META: Record<
  ApprovalType,
  {
    label: string;
    short: string;
    tone: 'warning' | 'accent' | 'neutral';
    icon: typeof GitMerge;
  }
> = {
  archive_merge: {
    label: '重复档案合并',
    short: '档案合并',
    tone: 'warning',
    icon: GitMerge,
  },
  level_change: {
    label: '能力等级调整',
    short: '职级调整',
    tone: 'accent',
    icon: Layers,
  },
  task_dispatch: {
    label: '测评/培训派发',
    short: '任务派发',
    tone: 'neutral',
    icon: ClipboardList,
  },
};

const STATUS_META: Record<
  ApprovalStatus,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  pending: { label: '待核准', tone: 'warning' },
  approved: { label: '已批准生效', tone: 'success' },
  rejected: { label: '已驳回取消', tone: 'danger' },
  superseded: { label: '已替代作废', tone: 'neutral' },
};

const STATUS_TABS: Array<{ value: ApprovalStatus | ''; label: string }> = [
  { value: 'pending', label: '待核准' },
  { value: 'approved', label: '已批准' },
  { value: 'rejected', label: '已驳回' },
  { value: 'superseded', label: '已作废' },
  { value: '', label: '全部记录' },
];

const TYPE_PILLS: Array<{ value: ApprovalType | ''; label: string }> = [
  { value: '', label: '全部三类' },
  { value: 'level_change', label: '职级调整' },
  { value: 'archive_merge', label: '档案合并' },
  { value: 'task_dispatch', label: '测评/培训派发' },
];

const FIELD_LABELS: Record<string, string> = {
  talent_id: '人才档案编号',
  primary_talent_id: '主档案编号',
  duplicate_talent_id: '疑似重复档案编号',
  assessment_id: '关联测评单号',
  source_assessment_id: '来源测评单号',
  plan_id: '培训计划编号',
  dispatch_kind: '派发任务类型',
  full_name: '人才姓名',
  phone: '联系电话',
  email: '电子邮箱',
  birth_year: '出生年份',
  person_status: '人员状态',
  dept_name: '所属部门',
  job_name: '在岗/拟定岗位',
  old_level: '调整前职级',
  current_level: '当前职级',
  new_level: '拟调整职级',
  talent_level: '能力职级',
  potential_grade: '潜力分级',
  highest_education: '最高学历',
  work_years: '工作年限',
  skills: '核心技能标签',
  profile_tags: '人才画像标签',
  work_experiences: '工作经历',
  project_experiences: '项目经历',
  ai_summary: 'AI 综合履历摘要',
  paper_title: '测评试卷名称',
  plan_title: '培训计划名称',
  time_limit_minutes: '作答限时',
  course_ids: '配置课程编号',
  recommended_course_ids: '配置课程编号',
  course_titles: '配置课程清单',
  recommended_courses: '配置课程清单',
  due_date: '要求完成日期',
  due_days: '要求完成周期',
  similarity_score: '档案相似度',
  reason: '变更事由',
};

const HIDDEN_DIFF_KEYS = new Set(['resume_file_path', 'dept_id', 'job_id']);

const DIFF_FIELD_ORDER = [
  'full_name',
  'phone',
  'email',
  'birth_year',
  'highest_education',
  'work_years',
  'person_status',
  'dept_name',
  'job_name',
  'talent_level',
  'potential_grade',
  'skills',
  'profile_tags',
  'work_experiences',
  'project_experiences',
  'ai_summary',
];

const IMMUTABLE_DRAFT_KEYS = new Set([
  'talent_id',
  'primary_talent_id',
  'duplicate_talent_id',
  'assessment_id',
  'plan_id',
  'dispatch_kind',
  'source_assessment_id',
]);

function filterVisibleDiff(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!HIDDEN_DIFF_KEYS.has(k)) {
      out[k] = v;
    }
  }
  return out;
}

function isEmptyDiffValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') {
    const entries = Object.values(v as Record<string, unknown>);
    return entries.length === 0 || entries.every((el) => isEmptyDiffValue(el));
  }
  return false;
}

function normalizeForCompare(v: unknown): unknown {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number(v);
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return v.map(normalizeForCompare);
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, val]) => !isEmptyDiffValue(val))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, val]) => [k, normalizeForCompare(val)]);
    return Object.fromEntries(entries);
  }
  return v;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(normalizeForCompare(a)) === JSON.stringify(normalizeForCompare(b));
}

function extractApprovalDiff(item: HITLApprovalOut | null): {
  beforeObj: Record<string, unknown>;
  afterObj: Record<string, unknown>;
  rawAfterObj: Record<string, unknown>;
} {
  if (!item) {
    return { beforeObj: {}, afterObj: {}, rawAfterObj: {} };
  }
  const dp = item.draft_payload ?? {};
  if (
    item.approval_type === 'archive_merge' ||
    ('after' in dp && typeof dp.after === 'object' && dp.after !== null)
  ) {
    const rawBefore = (dp.before ?? {}) as Record<string, unknown>;
    const rawAfter = (dp.after ?? {}) as Record<string, unknown>;
    return {
      beforeObj: filterVisibleDiff(rawBefore),
      afterObj: filterVisibleDiff(rawAfter),
      rawAfterObj: rawAfter,
    };
  }
  const beforeObj: Record<string, unknown> = {};
  const afterObj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dp)) {
    if (IMMUTABLE_DRAFT_KEYS.has(k)) {
      beforeObj[k] = v;
    } else if (v !== null && v !== undefined) {
      afterObj[k] = v;
    }
  }
  return { beforeObj, afterObj, rawAfterObj: afterObj };
}

function renderFieldValue(key: string, v: unknown) {
  if (isEmptyDiffValue(v)) {
    return <span className="font-normal text-muted">未填写</span>;
  }

  if (key === 'person_status') {
    return (
      <span>
        {v === 'in_service'
          ? '在职员工'
          : v === 'candidate_pool'
            ? '外部储备候选人'
            : String(v)}
      </span>
    );
  }

  if (key === 'dispatch_kind') {
    return (
      <span>
        {v === 'assessment'
          ? '在线能力测评'
          : v === 'training_plan'
            ? '个性化培训计划'
            : String(v)}
      </span>
    );
  }

  if (key === 'work_years') {
    return <span>{String(v)} 年</span>;
  }

  if (key === 'birth_year') {
    return <span>{String(v)} 年</span>;
  }

  if (key === 'time_limit_minutes') {
    return <span>{String(v)} 分钟</span>;
  }

  if (key === 'due_days') {
    return <span>{String(v)} 天内完成</span>;
  }

  if (key === 'profile_tags' && typeof v === 'object' && !Array.isArray(v)) {
    const tags = v as Record<string, unknown>;
    const sections: Array<{ label: string; value: unknown }> = [
      { label: '核心技能', value: tags.skills },
      { label: '业务领域', value: tags.domain_tags },
      { label: '适配岗位', value: tags.fit_positions },
      { label: '建议职级', value: tags.suggested_level },
      { label: '潜力分级', value: tags.potential_grade },
    ].filter((s) => !isEmptyDiffValue(s.value));

    if (sections.length === 0) {
      return <span className="font-normal text-muted">暂无画像标签</span>;
    }

    return (
      <div className="space-y-2">
        {sections.map((sec) => (
          <div key={sec.label} className="space-y-1">
            <div className="text-[11px] font-medium text-muted">{sec.label}</div>
            {Array.isArray(sec.value) ? (
              <div className="flex flex-wrap gap-1">
                {Array.from(new Set(sec.value.map((el) => String(el)))).map(
                  (text) => (
                    <span
                      key={text}
                      className="rounded-sm bg-elevated px-2 py-0.5 text-[11px] font-medium text-primary"
                    >
                      {text}
                    </span>
                  ),
                )}
              </div>
            ) : (
              <Badge tone="accent" className="text-[11px]">
                {String(sec.value)}
              </Badge>
            )}
          </div>
        ))}
      </div>
    );
  }

  if (key === 'work_experiences' && Array.isArray(v)) {
    return (
      <div className="space-y-2">
        {v.map((item, idx) => {
          const exp = (item ?? {}) as Record<string, unknown>;
          const company = String(exp.company ?? '').trim();
          const title = String(exp.title ?? '').trim();
          const period = String(exp.period ?? '').trim();
          const highlights = String(exp.highlights ?? '').trim();
          return (
            <div
              key={idx}
              className="rounded-md border border-border bg-elevated/70 px-2.5 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-semibold text-primary">
                  {[company, title].filter(Boolean).join(' · ') || '未注明单位/职位'}
                </span>
                {period && (
                  <span className="text-[11px] font-normal text-muted">
                    {period}
                  </span>
                )}
              </div>
              {highlights && (
                <p className="mt-1 text-[11.5px] leading-relaxed font-normal text-secondary">
                  {highlights}
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (key === 'project_experiences' && Array.isArray(v)) {
    return (
      <div className="space-y-2">
        {v.map((item, idx) => {
          const proj = (item ?? {}) as Record<string, unknown>;
          const name = String(proj.name ?? '').trim();
          const role = String(proj.role ?? '').trim();
          const summary = String(proj.summary ?? '').trim();
          const stack = Array.isArray(proj.tech_stack) ? proj.tech_stack : [];
          return (
            <div
              key={idx}
              className="rounded-md border border-border bg-elevated/70 px-2.5 py-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-semibold text-primary">
                  {name || '未命名项目'}
                </span>
                {role && (
                  <span className="text-[11px] font-normal text-muted">
                    {role}
                  </span>
                )}
              </div>
              {stack.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {stack.map((el, sIdx) => (
                    <span
                      key={sIdx}
                      className="rounded-sm bg-surface px-1.5 py-0.5 text-[10.5px] font-medium text-secondary"
                    >
                      {String(el)}
                    </span>
                  ))}
                </div>
              )}
              {summary && (
                <p className="mt-1 text-[11.5px] leading-relaxed font-normal text-secondary">
                  {summary}
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (Array.isArray(v)) {
    return (
      <div className="mt-0.5 flex flex-wrap gap-1">
        {v.map((el, idx) => (
          <span
            key={idx}
            className="rounded-sm bg-elevated px-2 py-0.5 text-[11px] font-medium text-primary"
          >
            {typeof el === 'object' && el !== null
              ? Object.values(el as Record<string, unknown>)
                  .filter(Boolean)
                  .join(' · ')
              : String(el)}
          </span>
        ))}
      </div>
    );
  }

  if (typeof v === 'object' && v !== null) {
    return (
      <div className="space-y-1">
        {Object.entries(v as Record<string, unknown>).map(([subK, subV]) => (
          <div key={subK} className="text-[11.5px] font-normal text-secondary">
            <span className="font-medium text-primary">
              {FIELD_LABELS[subK] ?? subK}：
            </span>
            <span>{Array.isArray(subV) ? subV.join('、') : String(subV ?? '-')}</span>
          </div>
        ))}
      </div>
    );
  }

  return <span className="break-words whitespace-pre-wrap">{String(v)}</span>;
}

function renderKVEntries(
  obj: Record<string, unknown> | undefined,
  highlightKeys?: Set<string>,
  emptyMessage = '暂无前置快照字段',
) {
  if (!obj || Object.keys(obj).length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-surface/60 px-3 py-4 text-center text-xs text-muted">
        {emptyMessage}
      </div>
    );
  }
  return (
    <dl className="space-y-2.5 text-xs">
      {Object.entries(obj).map(([k, v]) => {
        const label = FIELD_LABELS[k];
        const isChanged = highlightKeys?.has(k);
        return (
          <div
            key={k}
            className={cn(
              'rounded-lg border px-3 py-2',
              isChanged
                ? 'border-border-accent bg-surface shadow-xs'
                : 'border-border bg-surface/75',
            )}
          >
            <dt className="flex items-center justify-between gap-2">
              <span className="font-medium text-secondary">
                {label ?? k}
              </span>
              {isChanged && (
                <Badge tone="accent" className="px-1.5 py-0 text-[10px]">
                  拟变更
                </Badge>
              )}
            </dt>
            <dd className="mt-1 leading-relaxed font-semibold text-primary">
              {renderFieldValue(k, v)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function checkManualSeparationLock(
  item: HITLApprovalOut | null,
  currentUser: UserProfileOut | null,
): { isManualLevel: boolean; blockedReason: string | null } {
  if (!item) {
    return { isManualLevel: false, blockedReason: null };
  }
  const reason = item.ai_reason ?? '';
  const isManualLevel =
    item.approval_type === 'level_change' &&
    (/uid=\d+/.test(reason) ||
      reason.includes('人工修订等级') ||
      reason.includes('人工发起职级'));
  if (!isManualLevel || item.status !== 'pending' || !currentUser) {
    return { isManualLevel, blockedReason: null };
  }
  const uidMatch = reason.match(/uid=(\d+)/);
  if (uidMatch && Number(uidMatch[1]) === currentUser.id) {
    return {
      isManualLevel: true,
      blockedReason:
        '经办复核分离限制：该职级调整单由当前账号发起，禁止自审自批；请点击右上角「切换账号」使用【管理层领导】或另一复核权限账号完成终审。',
    };
  }
  if (
    currentUser.role_code !== 'executive' &&
    currentUser.role_code !== 'admin'
  ) {
    return {
      isManualLevel: true,
      blockedReason:
        '政企内控分权规范：人工发起的职级晋升/调整须由【管理决策层】或【系统管理员】复核审批，HR 专员仅可跟进进度。',
    };
  }
  return { isManualLevel: true, blockedReason: null };
}

export function ApprovalsPage() {
  const currentUser = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const canApproveLegacy =
    !hasCapabilityFeature(capabilities, 'access:v1') ||
    hasCapabilityAction(capabilities, 'approval:approve');
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);
  const setUnreadCount = useAuthStore((s) => s.setUnreadCount);

  const [allItems, setAllItems] = useState<HITLApprovalOut[]>([]);
  const [statusFilter, setStatusFilter] = useState<ApprovalStatus | ''>('pending');
  const [typeFilter, setTypeFilter] = useState<ApprovalType | ''>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Selected inbox item for right-side split triage canvas
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [enableInlineEdit, setEnableInlineEdit] = useState(false);
  const [diffOnlyChanges, setDiffOnlyChanges] = useState(false);
  const [editedAfter, setEditedAfter] = useState<Record<string, unknown>>({});
  const [reviewComment, setReviewComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimerRef = useRef<number | null>(null);

  const triggerCelebrate = useCallback(() => {
    setCelebrating(true);
    if (celebrateTimerRef.current) {
      window.clearTimeout(celebrateTimerRef.current);
    }
    celebrateTimerRef.current = window.setTimeout(() => {
      setCelebrating(false);
    }, 1900);
  }, []);

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  const loadApprovals = useCallback(async () => {
    if (!hasLoadedRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setErrorMsg(null);
    try {
      const records = new Map<number, HITLApprovalOut>();
      for (let page = 1; ; page++) {
        const result = await skillsHitlAdminApi.listApprovals({ page, page_size: 100 });
        for (const item of result.items) records.set(item.id, item);
        if (!result.items.length || page * result.page_size >= result.total) break;
      }
      const approvals = Array.from(records.values());
      setAllItems(approvals);
      hasLoadedRef.current = true;

      const pendingCnt = approvals.filter((it) => it.status === 'pending').length;
      setPendingApprovalCount(pendingCnt);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载待办审批列表失败',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [setPendingApprovalCount]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {
      '': allItems.length,
      pending: 0,
      approved: 0,
      rejected: 0,
      superseded: 0,
    };
    allItems.forEach((it) => {
      counts[it.status] = (counts[it.status] ?? 0) + 1;
    });
    return counts;
  }, [allItems]);

  const items = useMemo(() => {
    return allItems.filter((it) => {
      if (statusFilter && it.status !== statusFilter) return false;
      if (typeFilter && it.approval_type !== typeFilter) return false;
      return true;
    });
  }, [allItems, statusFilter, typeFilter]);

  const activeItem = useMemo(() => {
    return items.find((it) => it.id === selectedId) ?? items[0] ?? null;
  }, [items, selectedId]);

  useEffect(() => {
    if (!activeItem) return;
    setEnableInlineEdit(false);
    setDiffOnlyChanges(false);
    setActionError(null);
    setReviewComment('');
    const { rawAfterObj } = extractApprovalDiff(activeItem);
    setEditedAfter(structuredClone(rawAfterObj));
  }, [activeItem]);

  // E3 SplitInbox keyboard stepping: J / K moves through triage queue
  useEffect(() => {
    if (items.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      e.preventDefault();
      const idx = items.findIndex((it) => it.id === activeItem?.id);
      const nextIdx =
        key === 'j'
          ? Math.min(items.length - 1, Math.max(0, idx) + 1)
          : Math.max(0, (idx < 0 ? 0 : idx) - 1);
      setSelectedId(items[nextIdx].id);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeItem?.id, items]);

  const syncNotificationsAfterAction = useCallback(async () => {
    try {
      const notifRes = await authOrgApi.listNotifications(true);
      setUnreadCount(notifRes.unread_count);
    } catch {
      // ignore
    }
  }, [setUnreadCount]);

  const handleApprove = async () => {
    if (!activeItem) return;
    setSubmitting(true);
    setActionError(null);
    try {
      let modifiedPayload: Record<string, unknown> | null = null;
      if (enableInlineEdit) {
        if (activeItem.approval_type === 'archive_merge') {
          modifiedPayload = {
            ...activeItem.draft_payload,
            after: editedAfter,
          };
        } else if (activeItem.approval_type === 'level_change') {
          const nextLvl =
            editedAfter.new_level ??
            editedAfter.talent_level ??
            activeItem.draft_payload.new_level;
          modifiedPayload = {
            ...activeItem.draft_payload,
            ...(typeof nextLvl === 'string' ? { new_level: nextLvl } : {}),
          };
        } else {
          modifiedPayload = {
            ...activeItem.draft_payload,
            ...editedAfter,
          };
        }
      }

      await skillsHitlAdminApi.approveHitl(activeItem.id, {
        modified_payload: modifiedPayload,
        review_comment: reviewComment.trim() || '同意执行',
      });
      setToastMsg(
        `已批准「${activeItem.title}」${
          modifiedPayload ? '（含人工微调内容）' : ''
        }，审批结果已正式生效并推送站内通知。`,
      );
      triggerCelebrate();
      await Promise.all([loadApprovals(), syncNotificationsAfterAction()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '审批操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!activeItem) return;
    if (!reviewComment.trim()) {
      setActionError('驳回取消时请填写具体复核意见');
      return;
    }
    setSubmitting(true);
    setActionError(null);
    try {
      await skillsHitlAdminApi.rejectHitl(activeItem.id, {
        review_comment: reviewComment.trim(),
      });
      setToastMsg(`已驳回「${activeItem.title}」，目标原数据保持不变。`);
      await Promise.all([loadApprovals(), syncNotificationsAfterAction()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '驳回操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const { beforeObj: activeBefore, afterObj: activeAfter } = useMemo(
    () => extractApprovalDiff(activeItem),
    [activeItem],
  );
  const changedKeys = useMemo(() => {
    const keys = new Set<string>();
    Object.entries(activeAfter).forEach(([k, v]) => {
      if (!valuesEqual(activeBefore[k], v)) {
        keys.add(k);
      }
    });
    return keys;
  }, [activeAfter, activeBefore]);

  const alignedMergeRows = useMemo(() => {
    if (activeItem?.approval_type !== 'archive_merge') {
      return [];
    }
    const keySet = new Set([
      ...Object.keys(activeBefore),
      ...Object.keys(activeAfter),
    ]);
    const orderedKeys = Array.from(keySet).sort((a, b) => {
      const ia = DIFF_FIELD_ORDER.indexOf(a);
      const ib = DIFF_FIELD_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
    return orderedKeys.map((key) => {
      const beforeVal = activeBefore[key];
      const afterVal = activeAfter[key];
      const same = valuesEqual(beforeVal, afterVal);
      const isAdded = isEmptyDiffValue(beforeVal) && !isEmptyDiffValue(afterVal);
      const status: 'added' | 'changed' | 'same' = same
        ? 'same'
        : isAdded
          ? 'added'
          : 'changed';
      return {
        key,
        label: FIELD_LABELS[key] ?? key,
        beforeVal,
        afterVal,
        status,
      };
    });
  }, [activeAfter, activeBefore, activeItem?.approval_type]);

  const visibleMergeRows = useMemo(() => {
    if (!diffOnlyChanges) return alignedMergeRows;
    return alignedMergeRows.filter((row) => row.status !== 'same');
  }, [alignedMergeRows, diffOnlyChanges]);

  const mergeDiffCount = useMemo(
    () => alignedMergeRows.filter((row) => row.status !== 'same').length,
    [alignedMergeRows],
  );

  const activeSeparation = useMemo(
    () => checkManualSeparationLock(activeItem, currentUser),
    [activeItem, currentUser],
  );

  const lumiState: LumiState = useMemo(() => {
    if (celebrating) return 'celebrate';
    if (submitting) return 'thinking';
    if (!activeItem) return 'empty';
    if (activeItem.status === 'pending') return 'thinking';
    if (activeItem.status === 'approved') return 'celebrate';
    return 'idle';
  }, [activeItem, celebrating, submitting]);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部极速分诊控制带（状态弹簧滑块 + 三类事项快捷胶囊） */}
      <div className="rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[18px] font-semibold tracking-tight text-primary">
                人机协同与经办复核审批台
              </h1>
              {refreshing && (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin text-accent"
                  aria-label="刷新审批队列"
                />
              )}
            </div>
            <p className="mt-0.5 text-xs text-secondary">
              AI 敏感写操作挂起把关与人工职级「经办复核分离」，左侧快速点选、右侧差异核对与原位边改边批。
            </p>
          </div>

          <LayoutGroup id="approval-status-tabs">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1">
              {STATUS_TABS.map((tab) => {
                const active = statusFilter === tab.value;
                const cnt = statusCounts[tab.value] ?? 0;
                return (
                  <button
                    key={tab.value || 'all'}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={cn(
                      'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'text-on-accent'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="approval-status-pill"
                        transition={{
                          type: 'spring',
                          stiffness: 480,
                          damping: 36,
                          mass: 0.7,
                        }}
                        aria-hidden="true"
                        className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 font-mono text-[10.5px] tabular-nums',
                        active
                          ? 'bg-surface/20 text-on-accent'
                          : 'bg-surface/80 text-muted',
                      )}
                    >
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11.5px] font-medium text-muted">
              事项类型：
            </span>
            {TYPE_PILLS.map((pill) => {
              const active = typeFilter === pill.value;
              return (
                <button
                  key={pill.value || 'all-types'}
                  type="button"
                  onClick={() => setTypeFilter(pill.value)}
                  className={cn(
                    'cursor-pointer rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-all duration-150 active:scale-95',
                    active
                      ? 'border-border-accent bg-accent-subtle text-accent'
                      : 'border-border bg-elevated text-secondary hover:border-border-strong hover:text-primary',
                  )}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[11.5px] text-muted tabular-nums">
            当前视图 {items.length} 条 · 全站待核准 {statusCounts.pending ?? 0} 条
          </span>
        </div>
      </div>

      {/* 操作反馈横幅 */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-status-success-bg px-4 py-3 text-xs font-medium text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{toastMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMsg(null)}
              className="cursor-pointer text-[11px] underline opacity-80 hover:opacity-100"
            >
              关闭
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 2. Linear 风格 4:8 分屏收件箱与差异审批工作台 */}
      {loading ? (
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-12 space-y-2.5 lg:col-span-4">
            <SkeletonBlock className="h-24 w-full rounded-xl" />
            <SkeletonBlock className="h-24 w-full rounded-xl" />
            <SkeletonBlock className="h-24 w-full rounded-xl" />
          </div>
          <div className="col-span-12 lg:col-span-8">
            <SkeletonBlock className="h-[460px] w-full rounded-xl" />
          </div>
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadApprovals()} />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-10 shadow-island">
          <EmptyState
            title="当前筛选条件下暂无审批事项"
            description="当智能体检测到疑似重复简历、测评达标调级或生成定制培训计划时，将自动挂起并推送至此处等待把关。"
            icon={<ShieldCheck className="h-5 w-5" />}
          />
        </div>
      ) : (
        <div className="grid grid-cols-12 items-start gap-4">
          {/* 左 4 列：待办分诊队列（右侧审批详情滚动时保持常驻可视） */}
          <aside className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:sticky lg:top-0 lg:col-span-4">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Inbox className="h-3.5 w-3.5 text-accent" />
                <span>审批收件箱</span>
              </div>
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {items.length} 项 · J/K 切换
              </span>
            </div>

            <div className="max-h-[680px] divide-y divide-border overflow-y-auto">
              <LayoutGroup id="approval-inbox-list">
                {items.map((item) => {
                  const tm = TYPE_META[item.approval_type];
                  const sm = STATUS_META[item.status];
                  const Icon = tm.icon;
                  const sep = checkManualSeparationLock(item, currentUser);
                  const isSelected = activeItem?.id === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn(
                        'relative block w-full cursor-pointer px-4 py-3.5 text-left transition-colors duration-150',
                        isSelected
                          ? 'bg-accent-subtle/75'
                          : 'bg-surface hover:bg-elevated',
                      )}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="approval-inbox-rail"
                          transition={{
                            type: 'spring',
                            stiffness: 380,
                            damping: 30,
                          }}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-y-2 left-0 w-1 rounded-r-full bg-accent"
                        />
                      )}

                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                            tm.tone === 'accent' && 'bg-accent-subtle text-accent',
                            tm.tone === 'warning' &&
                              'bg-status-warning-bg text-status-warning',
                            tm.tone === 'neutral' && 'bg-subtle text-secondary',
                          )}
                        >
                          <Icon className="h-4 w-4" aria-hidden="true" />
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="text-[11px] font-medium text-muted">
                              {tm.short}
                            </span>
                            <Badge
                              tone={sm.tone}
                              className="px-2 py-0 text-[10.5px]"
                            >
                              {sm.label}
                            </Badge>
                          </div>

                          <div
                            className={cn(
                              'mt-1 line-clamp-2 text-[13.5px] leading-snug font-semibold',
                              isSelected ? 'text-accent' : 'text-primary',
                            )}
                          >
                            {item.title}
                          </div>

                          <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-secondary">
                            {item.ai_reason}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {sep.isManualLevel && (
                              <Badge
                                tone="warning"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                经办复核分离
                              </Badge>
                            )}
                            {(() => {
                              const p = (item.draft_payload ?? {}) as Record<string, unknown>;
                              const targetName =
                                typeof p.full_name === 'string' && p.full_name.trim()
                                  ? p.full_name.trim()
                                  : typeof p.plan_title === 'string' && p.plan_title.trim()
                                    ? p.plan_title.trim()
                                    : null;
                              return targetName ? (
                                <span className="max-w-[140px] truncate rounded bg-elevated px-1.5 py-0.5 text-[10.5px] font-medium text-secondary">
                                  {targetName}
                                </span>
                              ) : null;
                            })()}
                            <span className="truncate font-mono text-[10.5px] text-muted">
                              单号 #{item.id}
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </LayoutGroup>
            </div>
          </aside>

          {/* 右 8 列：深曜石研判顶栏 + 前后差异比对 + 边改边批工作台 */}
          <section className="col-span-12 min-w-0 lg:col-span-8">
            {activeItem && (
              <motion.div
                key={activeItem.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden rounded-xl border border-border bg-surface shadow-island"
              >
                {/* 清透瓷白研判锚点头 */}
                <div className="border-b border-border bg-elevated/80 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={TYPE_META[activeItem.approval_type].tone}>
                          {TYPE_META[activeItem.approval_type].label}
                        </Badge>
                        <Badge tone={STATUS_META[activeItem.status].tone}>
                          {STATUS_META[activeItem.status].label}
                        </Badge>
                        {activeSeparation.isManualLevel && (
                          <Badge tone="warning">人工提报 · 异人高阶复核</Badge>
                        )}
                      </div>

                      <h2 className="mt-2 text-lg font-semibold tracking-tight text-primary">
                        {activeItem.title}
                      </h2>

                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <span className="font-mono tabular-nums">单号 #{activeItem.id}</span>
                        <span>·</span>
                        <span>
                          {activeItem.status === 'pending'
                            ? '等待人工核对确认'
                            : '已完成审批归档'}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-2 shadow-xs">
                      <LumiMascot state={lumiState} size={34} />
                      <div className="text-[11px] leading-snug">
                        <div className="font-semibold text-primary">
                          人工把关护栏
                        </div>
                        <div className="text-muted">
                          {activeItem.status === 'pending'
                            ? '流程暂停待确认'
                            : '已完成归档留痕'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* AI 推理说明 / 提报说明 */}
                  <div className="mt-3.5 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
                    <span className="font-semibold text-primary">
                      {activeSeparation.isManualLevel
                        ? '提报与内控说明：'
                        : 'AI 研判依据：'}
                    </span>
                    {activeItem.ai_reason}
                  </div>
                </div>

                {/* 主体核对与原位微调区 */}
                <div className="space-y-4 p-5">
                  {activeSeparation.blockedReason && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs leading-relaxed font-medium text-status-warning">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{activeSeparation.blockedReason}</span>
                    </div>
                  )}

                  {/* 边改边批开关条 */}
                  {activeItem.status === 'pending' &&
                    canApproveLegacy &&
                    !activeSeparation.blockedReason && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-elevated px-4 py-2.5">
                        <div className="flex items-center gap-2 text-xs font-medium text-primary">
                          <Edit3 className="h-3.5 w-3.5 text-accent" />
                          <span>
                            边改边批模式（开启后可直接修改 AI 建议内容再确认生效）
                          </span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enableInlineEdit}
                          onClick={() => setEnableInlineEdit((v) => !v)}
                          className={cn(
                            'inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-all duration-150',
                            enableInlineEdit
                              ? 'border-accent bg-accent text-on-accent shadow-xs'
                              : 'border-border-strong bg-surface text-secondary hover:border-border-accent hover:text-accent',
                          )}
                        >
                          <span>
                            {enableInlineEdit ? '已开启原位微调' : '开启原位微调'}
                          </span>
                        </button>
                      </div>
                    )}

                  {/* 左右双栏可视化 Diff 比对 */}
                  {activeItem.approval_type === 'archive_merge' && !enableInlineEdit ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 text-secondary">
                          <GitCompareArrows className="h-3.5 w-3.5 text-accent" />
                          <span className="font-semibold text-primary">
                            档案字段逐项对照
                          </span>
                          <span>
                            共 {alignedMergeRows.length} 项字段，其中{' '}
                            <strong className="text-accent">{mergeDiffCount}</strong>{' '}
                            项有变更或新增
                          </span>
                        </div>
                        {mergeDiffCount > 0 &&
                          mergeDiffCount < alignedMergeRows.length && (
                            <div className="inline-flex items-center gap-1 rounded-md border border-border bg-surface p-0.5">
                              <button
                                type="button"
                                onClick={() => setDiffOnlyChanges(false)}
                                className={cn(
                                  'cursor-pointer rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors',
                                  !diffOnlyChanges
                                    ? 'bg-accent text-on-accent'
                                    : 'text-secondary hover:text-primary',
                                )}
                              >
                                全部 ({alignedMergeRows.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => setDiffOnlyChanges(true)}
                                className={cn(
                                  'cursor-pointer rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors',
                                  diffOnlyChanges
                                    ? 'bg-accent text-on-accent'
                                    : 'text-secondary hover:text-primary',
                                )}
                              >
                                仅看差异 ({mergeDiffCount})
                              </button>
                            </div>
                          )}
                      </div>

                      {Object.keys(activeBefore).length === 0 && (
                        <div className="rounded-lg border border-dashed border-border bg-elevated/60 px-3.5 py-2.5 text-xs text-secondary">
                          {activeItem.status === 'approved'
                            ? '该历史已批单据未留存合并前快照，当前仅展示已生效内容；后续新建及待核准单据均会自动留存变更前基线。'
                            : '未匹配到原档案前置字段，右侧展示本次新解析出的全部内容。'}
                        </div>
                      )}

                      <div className="hidden grid-cols-2 gap-3 px-1 text-[11.5px] font-semibold md:grid">
                        <div className="flex items-center justify-between text-secondary">
                          <span>变更前（当前在库档案）</span>
                          <Badge tone="neutral" className="text-[10px]">
                            在库基线
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between text-accent">
                          <span>变更后（新简历拟合并内容）</span>
                          <Badge tone="accent" className="text-[10px]">
                            拟生效草稿
                          </Badge>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        {visibleMergeRows.map((row) => (
                          <div
                            key={row.key}
                            className={cn(
                              'overflow-hidden rounded-lg border',
                              row.status === 'same'
                                ? 'border-border bg-surface'
                                : 'border-border-accent bg-surface shadow-xs',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 border-b border-border bg-elevated/70 px-3.5 py-1.5 text-xs">
                              <span className="font-semibold text-primary">
                                {row.label}
                              </span>
                              <Badge
                                tone={
                                  row.status === 'added'
                                    ? 'success'
                                    : row.status === 'changed'
                                      ? 'warning'
                                      : 'neutral'
                                }
                                className="px-2 py-0 text-[10px]"
                              >
                                {row.status === 'added'
                                  ? '新增内容'
                                  : row.status === 'changed'
                                    ? '有变更'
                                    : '无变化'}
                              </Badge>
                            </div>
                            <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
                              <div className="bg-elevated/35 px-3.5 py-2.5 text-xs leading-relaxed text-primary">
                                <div className="mb-1 text-[10.5px] font-medium text-muted md:hidden">
                                  变更前（在库档案）
                                </div>
                                {renderFieldValue(row.key, row.beforeVal)}
                              </div>
                              <div
                                className={cn(
                                  'px-3.5 py-2.5 text-xs leading-relaxed text-primary',
                                  row.status !== 'same'
                                    ? 'bg-accent-subtle/45 font-medium'
                                    : 'bg-surface',
                                )}
                              >
                                <div className="mb-1 text-[10.5px] font-medium text-accent md:hidden">
                                  变更后（拟合并内容）
                                </div>
                                {renderFieldValue(row.key, row.afterVal)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="rounded-xl border border-border bg-elevated p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <span className="text-xs font-semibold text-secondary">
                          变更前（当前在库基线）
                        </span>
                        <Badge tone="neutral" className="text-[10.5px]">
                          只读快照
                        </Badge>
                      </div>
                      {renderKVEntries(
                        activeBefore,
                        undefined,
                        !canApproveLegacy
                          ? '依据当前角色脱敏策略，前置基线详情仅对复核审批权限账号可见'
                          : '暂无前置快照字段',
                      )}
                    </div>

                    <div
                      className={cn(
                        'rounded-xl border p-4 transition-colors duration-150',
                        enableInlineEdit
                          ? 'border-accent bg-surface shadow-dock'
                          : 'border-border-accent bg-accent-subtle/60',
                      )}
                    >
                      <div className="mb-3 flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-accent">
                          <GitCompareArrows className="h-3.5 w-3.5" />
                          {enableInlineEdit
                            ? '变更后（原位微调态）'
                            : '变更后（AI 提议生效草稿）'}
                        </span>
                        <Badge tone="accent" className="text-[10.5px]">
                          {enableInlineEdit ? '可编辑' : `${Object.keys(activeAfter).length} 项字段`}
                        </Badge>
                      </div>

                      {!enableInlineEdit ? (
                        renderKVEntries(
                          activeAfter,
                          changedKeys,
                          !canApproveLegacy
                            ? '依据当前角色脱敏策略，变更后草案详情仅对复核审批权限账号可见'
                            : '暂无变更后快照字段',
                        )
                      ) : (
                        <div className="space-y-3">
                          {Object.entries(editedAfter)
                            .filter(([k]) => !HIDDEN_DIFF_KEYS.has(k))
                            .map(([k, v]) => {
                              const label = FIELD_LABELS[k] ?? k;
                              if (k === 'talent_level' || k === 'new_level') {
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}（目标职级微调）
                                    </label>
                                    <Select
                                      className="w-full"
                                      value={String(v)}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value as TalentLevel,
                                        }))
                                      }
                                    >
                                      {(
                                        ['L1', 'L2', 'L3', 'L4', 'L5'] as TalentLevel[]
                                      ).map((lvl) => (
                                        <option key={lvl} value={lvl}>
                                          {lvl}
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                );
                              }

                              if (k === 'highest_education') {
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}
                                    </label>
                                    <Select
                                      className="w-full"
                                      value={String(v ?? '本科')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value,
                                        }))
                                      }
                                    >
                                      {['博士', '硕士', '本科', '大专', '其他'].map(
                                        (edu) => (
                                          <option key={edu} value={edu}>
                                            {edu}
                                          </option>
                                        ),
                                      )}
                                    </Select>
                                  </div>
                                );
                              }

                              if (k === 'person_status') {
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}
                                    </label>
                                    <Select
                                      className="w-full"
                                      value={String(v ?? 'candidate_pool')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value,
                                        }))
                                      }
                                    >
                                      <option value="in_service">在职员工</option>
                                      <option value="candidate_pool">
                                        外部储备候选人
                                      </option>
                                    </Select>
                                  </div>
                                );
                              }

                              if (k === 'potential_grade') {
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}
                                    </label>
                                    <Select
                                      className="w-full"
                                      value={String(v ?? 'B')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value,
                                        }))
                                      }
                                    >
                                      {['A', 'B', 'C'].map((g) => (
                                        <option key={g} value={g}>
                                          {g}
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                );
                              }

                              if (k === 'ai_summary') {
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}
                                    </label>
                                    <Textarea
                                      rows={3}
                                      value={String(v ?? '')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value,
                                        }))
                                      }
                                    />
                                  </div>
                                );
                              }

                              if (
                                k === 'profile_tags' &&
                                typeof v === 'object' &&
                                v !== null &&
                                !Array.isArray(v)
                              ) {
                                const tagsObj = v as Record<string, unknown>;
                                const skillsList = Array.isArray(tagsObj.skills)
                                  ? tagsObj.skills.map(String)
                                  : [];
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      核心技能标签（逗号分隔）
                                    </label>
                                    <Textarea
                                      rows={2}
                                      value={skillsList.join('，')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          profile_tags: {
                                            ...tagsObj,
                                            skills: e.target.value
                                              .split(/[，,]/)
                                              .map((s) => s.trim())
                                              .filter(Boolean),
                                          },
                                        }))
                                      }
                                    />
                                  </div>
                                );
                              }

                              if (
                                k === 'work_experiences' ||
                                k === 'project_experiences'
                              ) {
                                const count = Array.isArray(v) ? v.length : 0;
                                return (
                                  <div
                                    key={k}
                                    className="rounded-lg border border-border bg-elevated/60 px-3 py-2 text-[11.5px] text-secondary"
                                  >
                                    <span className="font-medium text-primary">
                                      {label}：
                                    </span>
                                    共 {count} 条结构化履历记录，将随本次合并自动同步。
                                  </div>
                                );
                              }

                              if (Array.isArray(v)) {
                                const isNumericArr = v.every(
                                  (el) => typeof el === 'number',
                                );
                                return (
                                  <div key={k}>
                                    <label className="mb-1 block text-[11px] font-medium text-secondary">
                                      {label}（逗号分隔列表）
                                    </label>
                                    <Textarea
                                      rows={2}
                                      value={v.join('，')}
                                      onChange={(e) =>
                                        setEditedAfter((prev) => ({
                                          ...prev,
                                          [k]: e.target.value
                                            .split(/[，,]/)
                                            .map((s) => s.trim())
                                            .filter(Boolean)
                                            .map((s) =>
                                              isNumericArr ? Number(s) : s,
                                            )
                                            .filter((el) =>
                                              isNumericArr
                                                ? !Number.isNaN(el as number)
                                                : true,
                                            ),
                                        }))
                                      }
                                    />
                                  </div>
                                );
                              }

                              return (
                                <div key={k}>
                                  <label className="mb-1 block text-[11px] font-medium text-secondary">
                                    {label}
                                  </label>
                                  <Input
                                    value={String(v ?? '')}
                                    onChange={(e) =>
                                      setEditedAfter((prev) => ({
                                        ...prev,
                                        [k]:
                                          typeof v === 'number'
                                            ? Number(e.target.value) || 0
                                            : e.target.value,
                                      }))
                                    }
                                  />
                                </div>
                              );
                            })}
                        </div>
                      )}
                    </div>
                  </div>
                  )}

                  {/* 已归档单据的复核意见回显 */}
                  {activeItem.status !== 'pending' && activeItem.review_comment && (
                    <div className="rounded-xl border border-border bg-elevated px-4 py-3 text-xs text-secondary">
                      <span className="font-semibold text-primary">
                        终审复核留痕：
                      </span>
                      {activeItem.review_comment}
                    </div>
                  )}

                  {actionError && <ErrorState message={actionError} />}

                  {/* 待核准单据的底栏审批操作坞 */}
                  {activeItem.status === 'pending' && !canApproveLegacy && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-4 py-3 text-xs leading-relaxed text-secondary">
                      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                      <span>
                        当前账号仅具审批进度只读查看权限，无法执行批准或驳回操作；具体复核生效由授权审批角色完成。
                      </span>
                    </div>
                  )}
                  {activeItem.status === 'pending' && canApproveLegacy && (
                    <div className="space-y-3 rounded-xl border border-border bg-elevated p-4">
                      <div>
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-secondary">
                            复核意见（批准或驳回均实时写入安全审计日志）
                          </label>
                          {!activeSeparation.blockedReason && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {['核对无误，同意正式生效', '信息完整，准予执行'].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setReviewComment(preset)}
                                  className="cursor-pointer rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] text-secondary transition-colors hover:border-border-accent hover:text-accent"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        <Input
                          value={reviewComment}
                          disabled={Boolean(activeSeparation.blockedReason)}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="请核对上方字段后填写复核依据，或点击右侧快捷意见..."
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <Button
                          variant="destructive"
                          size="sm"
                          loading={submitting}
                          disabled={Boolean(activeSeparation.blockedReason)}
                          onClick={() => void handleReject()}
                        >
                          <XCircle className="h-4 w-4" />
                          驳回并取消变更
                        </Button>

                        <div className="flex items-center gap-2">
                          {activeSeparation.blockedReason && (
                            <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-status-warning">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              需异人高阶复核
                            </span>
                          )}
                          <Button
                            variant="primary"
                            loading={submitting}
                            disabled={Boolean(activeSeparation.blockedReason)}
                            onClick={() => void handleApprove()}
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              {enableInlineEdit
                                ? '保存微调并批准生效'
                                : '一键批准并生效'}
                            </span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
