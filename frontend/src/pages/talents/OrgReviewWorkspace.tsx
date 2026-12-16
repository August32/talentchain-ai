import * as Tabs from '@radix-ui/react-tabs';
import {
  AlertTriangle,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronRight,
  Grid3x3,
  History,
  Info,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReviewSuggestion } from '@/types/orgReviews';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  NINE_BOX_CELL_META,
  NINE_BOX_GRID_ROWS,
  buildCalibrationPreview,
  buildOrgTree,
  classifyOrgReviewError,
  collectDepartmentPositions,
  createOrgReviewIdempotencyKey,
  formatEvidenceRecordEntries,
  formatReviewTimestamp,
  orgReviewsApi,
  partitionNineBoxTalents,
  sumPositions,
  type OrgTreeNode,
  type ReviewCycleDetail,
  type ReviewCycleSummary,
  type ReviewTalent,
} from '@/services/orgReviews';
import { useAuthStore } from '@/stores/authStore';

const tabTriggerClass =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium text-secondary hover:text-accent focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-surface data-[state=active]:text-accent data-[state=active]:shadow-xs';

function OrgTreeBranch({
  node,
  depth,
  selectedDeptId,
  onSelect,
}: {
  node: OrgTreeNode;
  depth: number;
  selectedDeptId: number | null;
  onSelect: (deptId: number) => void;
}) {
  const active = selectedDeptId === node.department.dept_id;
  const indentClass =
    depth === 0 ? 'pl-3' : depth === 1 ? 'pl-6' : depth === 2 ? 'pl-9' : 'pl-12';
  return (
    <div>
      <button
        type="button"
        onClick={() => onSelect(node.department.dept_id)}
        className={cn(
          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg py-2 pr-3 text-left text-xs transition-colors',
          indentClass,
          active
            ? 'border border-border-accent bg-accent-subtle text-accent'
            : 'border border-transparent text-primary hover:bg-elevated',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5 font-medium">
          <ChevronRight
            className={cn(
              'h-3.5 w-3.5 shrink-0 text-muted transition-transform',
              node.children.length > 0 && 'rotate-90',
            )}
          />
          <span className="truncate">{node.department.dept_name}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] tabular-nums">
          <span className="text-secondary">
            在职 {node.totals.in_service}/{node.totals.target}
          </span>
          {node.totals.overstaffed > 0 && (
            <Badge tone="danger">超 {node.totals.overstaffed}</Badge>
          )}
          {node.totals.vacant > 0 && (
            <Badge tone="warning">缺 {node.totals.vacant}</Badge>
          )}
        </span>
      </button>
      {node.children.length > 0 && (
        <div className="mt-1 space-y-1">
          {node.children.map((child) => (
            <OrgTreeBranch
              key={child.department.dept_id}
              node={child}
              depth={depth + 1}
              selectedDeptId={selectedDeptId}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function OrgReviewWorkspace({
  initialSubTab = 'org_headcount',
}: {
  initialSubTab?: 'org_headcount' | 'nine_box';
}) {
  const user = useAuthStore((s) => s.user);
  const canCalibrate = user?.role_code === 'hr';

  const [cycles, setCycles] = useState<ReviewCycleSummary[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ReviewCycleDetail | null>(null);
  const [suggestions, setSuggestions] = useState<ReviewSuggestion[]>([]);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const suggestionRequest = useRef(0);

  useEffect(() => {
    suggestionRequest.current += 1;
    setSuggestions([]);
    setSuggestionError(null);
    setSuggesting(false);
  }, [detail, user?.id]);

  const requestSuggestion = async (talent: ReviewTalent) => {
    if (!detail) return;
    const request = ++suggestionRequest.current;
    setSuggesting(true);
    setSuggestions([]);
    setSuggestionError(null);
    try {
      const result = await orgReviewsApi.suggest(detail.id, [talent.talent_id]);
      if (request !== suggestionRequest.current) return;
      setSuggestions((result.items ?? []).filter(item => item.talent_id === talent.talent_id
        && item.calibration_version === talent.calibration_version));
    } catch (err) {
      if (request !== suggestionRequest.current) return;
      const error = classifyOrgReviewError(err);
      setSuggestionError(error.message);
      if (error.kind === 'forbidden' || error.kind === 'unauthorized') {
        setDetail(null);
        setAuthRevokedMsg(error.message);
      }
    } finally {
      if (request === suggestionRequest.current) setSuggesting(false);
    }
  };
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<'org_headcount' | 'nine_box'>(
    initialSubTab,
  );
  const [selectedDeptId, setSelectedDeptId] = useState<number | null>(null);

  // Create new cycle form
  const [createOpen, setCreateOpen] = useState(false);
  const [newPeriod, setNewPeriod] = useState('2026-Q4');
  const [newReason, setNewReason] = useState('');
  const [newLow, setNewLow] = useState('40');
  const [newHigh, setNewHigh] = useState('70');
  const [createKey, setCreateKey] = useState<string | null>(null);
  const [creatingCycle, setCreatingCycle] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [cycleNotice, setCycleNotice] = useState<string | null>(null);

  // Selected talent for drilldown & calibration
  const [activeTalentId, setActiveTalentId] = useState<number | null>(null);
  const [draftPerf, setDraftPerf] = useState('');
  const [draftPot, setDraftPot] = useState('');
  const [draftReason, setDraftReason] = useState('');
  const [draftEvidenceNote, setDraftEvidenceNote] = useState('');
  const [calKey, setCalKey] = useState<string | null>(null);
  const [submittingCal, setSubmittingCal] = useState(false);
  const [calError, setCalError] = useState<string | null>(null);
  const [calConflictMsg, setCalConflictMsg] = useState<string | null>(null);
  const [calSuccessMsg, setCalSuccessMsg] = useState<string | null>(null);

  const clearRestrictedState = useCallback((message: string) => {
    setCycles([]);
    setSelectedCycleId(null);
    setDetail(null);
    setSelectedDeptId(null);
    setActiveTalentId(null);
    setDraftPerf('');
    setDraftPot('');
    setDraftReason('');
    setDraftEvidenceNote('');
    setAuthRevokedMsg(message);
  }, []);

  const loadCycleDetail = useCallback(
    async (cycleId: number) => {
      setLoadingDetail(true);
      setErrorMsg(null);
      setNotConnected(false);
      try {
        const res = await orgReviewsApi.getCycle(cycleId);
        setDetail(res);
        setSelectedDeptId((prev) =>
          prev !== null && res.departments.some((d) => d.dept_id === prev)
            ? prev
            : null,
        );
      } catch (err) {
        const classified = classifyOrgReviewError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          clearRestrictedState(classified.message);
        } else if (classified.kind === 'not_found') {
          setDetail(null);
          setNotConnected(true);
          setErrorMsg(
            '周期盘点详情接口尚未接通联调，待后端开放后即可查看历史组织与九宫格快照。',
          );
        } else {
          setDetail(null);
          setErrorMsg(classified.message);
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [clearRestrictedState],
  );

  const loadCycles = useCallback(async () => {
    setLoadingList(true);
    setErrorMsg(null);
    setNotConnected(false);
    setAuthRevokedMsg(null);
    try {
      const list = await orgReviewsApi.listCycles();
      setCycles(list);
      if (list.length > 0) {
        const targetId =
          selectedCycleId && list.some((c) => c.id === selectedCycleId)
            ? selectedCycleId
            : list[0].id;
        setSelectedCycleId(targetId);
        await loadCycleDetail(targetId);
      } else {
        setSelectedCycleId(null);
        setDetail(null);
      }
    } catch (err) {
      const classified = classifyOrgReviewError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
      } else if (classified.kind === 'not_found') {
        setCycles([]);
        setDetail(null);
        setNotConnected(true);
        setErrorMsg(
          '组织编制与周期盘点接口尚未接通联调，待后端开放后即可查看历史快照与九宫格。',
        );
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      setLoadingList(false);
    }
  }, [clearRestrictedState, loadCycleDetail, selectedCycleId]);

  // 切号或初次挂载时重置受限状态并重新鉴权加载
  useEffect(() => {
    setCycles([]);
    setDetail(null);
    setActiveTalentId(null);
    setCycleNotice(null);
    setCalConflictMsg(null);
    setCalSuccessMsg(null);
    void loadCycles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleSelectCycle = (cycleId: number) => {
    setSelectedCycleId(cycleId);
    setActiveTalentId(null);
    setCalConflictMsg(null);
    setCalSuccessMsg(null);
    setCalError(null);
    void loadCycleDetail(cycleId);
  };

  const handleCreateCycle = async () => {
    if (!canCalibrate) return;
    setCreateError(null);
    setCycleNotice(null);

    const period = newPeriod.trim();
    const reason = newReason.trim();
    const low = Number(newLow);
    const high = Number(newHigh);
    if (!period || !reason) {
      setCreateError('请填写盘点周期标识（例如 2026-Q4）及创建原因说明。');
      return;
    }
    if (
      !Number.isFinite(low) ||
      !Number.isFinite(high) ||
      low < 0 ||
      high > 100 ||
      low >= high
    ) {
      setCreateError('分界阈值须满足 0 ≤ 低档上限 < 高档下限 ≤ 100。');
      return;
    }

    const key = createKey ?? createOrgReviewIdempotencyKey(`cycle-${period}`);
    if (!createKey) setCreateKey(key);

    setCreatingCycle(true);
    try {
      const created = await orgReviewsApi.createCycle(
        {
          period,
          reason,
          low_threshold: low,
          high_threshold: high,
        },
        key,
      );
      setCreateKey(null);
      setCreateOpen(false);
      setNewReason('');
      setDetail(created);
      setSelectedCycleId(created.id);
      setCycles((prev) => [
        {
          id: created.id,
          period: created.period,
          version_no: created.version_no,
          created_at: created.created_at,
          created_by: created.created_by,
          reason: created.reason,
        },
        ...prev.filter((item) => item.id !== created.id),
      ]);
      setCycleNotice(
        `已生成「${created.period} · v${created.version_no}」周期盘点新版本，历史版本快照保留不变。`,
      );
    } catch (err) {
      const classified = classifyOrgReviewError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
        return;
      }
      setCreateError(classified.message);
    } finally {
      setCreatingCycle(false);
    }
  };

  const activeTalent: ReviewTalent | null = useMemo(() => {
    if (!detail || activeTalentId === null) return null;
    return detail.talents.find((t) => t.talent_id === activeTalentId) ?? null;
  }, [activeTalentId, detail]);

  const openTalentDrilldown = (talent: ReviewTalent) => {
    setActiveTalentId(talent.talent_id);
    setDraftPerf(
      talent.performance !== null && talent.performance !== undefined
        ? String(talent.performance)
        : '',
    );
    setDraftPot(
      talent.potential !== null && talent.potential !== undefined
        ? String(talent.potential)
        : '',
    );
    setDraftReason('');
    setDraftEvidenceNote('');
    setCalKey(null);
    setCalError(null);
    setCalConflictMsg(null);
    setCalSuccessMsg(null);
  };

  const calibrationPreview = useMemo(() => {
    if (!activeTalent || !detail) return null;
    if (draftPerf.trim() === '' || draftPot.trim() === '') return null;
    const perf = Number(draftPerf);
    const pot = Number(draftPot);
    if (!Number.isFinite(perf) || !Number.isFinite(pot)) return null;
    return buildCalibrationPreview(
      activeTalent,
      perf,
      pot,
      detail.low_threshold,
      detail.high_threshold,
    );
  }, [activeTalent, detail, draftPerf, draftPot]);

  const handleSubmitCalibration = async () => {
    if (!canCalibrate || !detail || !activeTalent) return;
    setCalError(null);
    setCalConflictMsg(null);
    setCalSuccessMsg(null);

    const perf = Number(draftPerf);
    const pot = Number(draftPot);
    if (
      draftPerf.trim() === '' ||
      draftPot.trim() === '' ||
      !Number.isFinite(perf) ||
      !Number.isFinite(pot) ||
      perf < 0 ||
      perf > 100 ||
      pot < 0 ||
      pot > 100
    ) {
      setCalError('请输入 0～100 范围内的绩效分与潜力分。');
      return;
    }
    if (!draftReason.trim()) {
      setCalError('请填写人工校准原因说明。');
      return;
    }
    if (!draftEvidenceNote.trim()) {
      setCalError('请填写可核验的校准依据说明。');
      return;
    }

    const key =
      calKey ??
      createOrgReviewIdempotencyKey(
        `cal-${detail.id}-${activeTalent.talent_id}`,
      );
    if (!calKey) setCalKey(key);

    setSubmittingCal(true);
    try {
      const updated = await orgReviewsApi.submitCalibration(
        detail.id,
        activeTalent.talent_id,
        {
          performance: perf,
          potential: pot,
          reason: draftReason.trim(),
          evidence: {
            ...activeTalent.evidence,
            note: draftEvidenceNote.trim(),
          },
        },
        activeTalent.calibration_version,
        key,
      );
      setDetail(updated);
      setCalKey(null);
      setDraftReason('');
      setDraftEvidenceNote('');
      setCalSuccessMsg(
        `已完成「${activeTalent.full_name}」本周期盘点校准，校准历史已追加留痕，正式职级保持不变。`,
      );
    } catch (err) {
      const classified = classifyOrgReviewError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestrictedState(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        // 409 刷新最新盘点详情，不覆盖用户待提交草稿！
        setCalKey(null);
        setCalConflictMsg(classified.message);
        await loadCycleDetail(detail.id);
        return;
      }
      setCalError(classified.message);
    } finally {
      setSubmittingCal(false);
    }
  };

  const orgTree = useMemo(
    () => (detail ? buildOrgTree(detail.departments) : []),
    [detail],
  );
  const visiblePositions = useMemo(
    () =>
      detail
        ? collectDepartmentPositions(detail.departments, selectedDeptId)
        : [],
    [detail, selectedDeptId],
  );
  const visibleTotals = useMemo(
    () => sumPositions(visiblePositions),
    [visiblePositions],
  );
  const nineBox = useMemo(
    () => (detail ? partitionNineBoxTalents(detail) : null),
    [detail],
  );

  if (authRevokedMsg) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <div className="font-semibold">权限重验未通过 · 盘点内容已隐藏</div>
          <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 1. 周期版本选择与新建周期顶栏 */}
      <section className="space-y-3 rounded-xl border border-border bg-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-primary">盘点周期与历史版本</span>
            <Select
              aria-label="选择盘点周期版本"
              value={selectedCycleId ?? ''}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (val) handleSelectCycle(val);
              }}
              disabled={loadingList || cycles.length === 0}
              className="h-8 min-w-52 text-xs"
            >
              {cycles.length === 0 ? (
                <option value="">暂无盘点周期</option>
              ) : (
                cycles.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.period} · v{c.version_no}（{c.reason || '周期快照'}）
                  </option>
                ))
              )}
            </Select>
            {!canCalibrate && <Badge tone="neutral">只读查看模式</Badge>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={loadingList || loadingDetail}
              onClick={() => void loadCycles()}
            >
              <RefreshCw className="h-3 w-3" />
              刷新快照
            </Button>
            {canCalibrate && (
              <Button
                variant="primary"
                size="sm"
                disabled={notConnected}
                onClick={() => {
                  setCreateOpen((prev) => !prev);
                  setCreateError(null);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                {createOpen ? '收起新建' : '新建周期盘点'}
              </Button>
            )}
          </div>
        </div>

        {/* 新建周期盘点表单 */}
        {createOpen && canCalibrate && (
          <div className="space-y-3 rounded-xl border border-border bg-surface p-3.5">
            <div className="font-semibold text-primary">
              生成本周期新版本快照（历史周期与旧版本保留不覆盖）
            </div>
            <div className="grid grid-cols-4 gap-2.5">
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  盘点周期
                </label>
                <Input
                  aria-label="新建盘点周期"
                  value={newPeriod}
                  onChange={(e) => {
                    setNewPeriod(e.target.value);
                    setCreateKey(null);
                  }}
                  placeholder="例如：2026-Q4"
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  低/中分界阈值
                </label>
                <Input
                  aria-label="低中分界阈值"
                  value={newLow}
                  onChange={(e) => {
                    setNewLow(e.target.value);
                    setCreateKey(null);
                  }}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  中/高分界阈值
                </label>
                <Input
                  aria-label="中高分界阈值"
                  value={newHigh}
                  onChange={(e) => {
                    setNewHigh(e.target.value);
                    setCreateKey(null);
                  }}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-secondary">
                  创建原因
                </label>
                <Input
                  aria-label="新建周期原因"
                  value={newReason}
                  onChange={(e) => {
                    setNewReason(e.target.value);
                    setCreateKey(null);
                  }}
                  placeholder="例如：四季度组织盘点初版"
                  className="h-8 text-xs"
                />
              </div>
            </div>
            {createError && <ErrorState message={createError} />}
            <div className="flex justify-end gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={creatingCycle}
                onClick={() => void handleCreateCycle()}
              >
                确认生成快照
              </Button>
            </div>
          </div>
        )}

        {cycleNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{cycleNotice}</span>
          </div>
        )}
      </section>

      {/* 2. 主体内容 */}
      {loadingList || loadingDetail ? (
        <div className="space-y-3" aria-label="正在加载组织编制与周期盘点">
          <SkeletonBlock className="h-12 w-full rounded-xl" />
          <SkeletonBlock className="h-64 w-full rounded-xl" />
        </div>
      ) : errorMsg ? (
        <ErrorState
          title={notConnected ? '接口待联调' : '加载周期盘点失败'}
          message={errorMsg}
          onRetry={() => void loadCycles()}
        />
      ) : !detail ? (
        <EmptyState
          title="暂无周期盘点快照"
          description="尚未创建任何周期盘点记录，可由人事专员新建本周期组织与九宫格盘点快照。"
        />
      ) : (
        <div className="space-y-4">
          {/* 当前授权可见口径提示（scope_note） */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-accent bg-accent-subtle/50 px-4 py-2.5 text-secondary">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-accent" />
              <span>
                <strong className="text-primary">当前授权可见口径：</strong>
                {detail.scope_note || '仅展示当前账号授权范围内的部门与人员快照'}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <Badge tone="accent">
                {detail.period} · v{detail.version_no}
              </Badge>
              <span className="text-muted">
                快照生成于 {formatReviewTimestamp(detail.created_at)}
              </span>
            </div>
          </div>

          <Tabs.Root
            value={subTab}
            onValueChange={(val) =>
              setSubTab(val as 'org_headcount' | 'nine_box')
            }
            className="space-y-4"
          >
            <Tabs.List
              aria-label="组织编制与周期盘点视图"
              className="flex w-fit gap-1 rounded-lg bg-elevated p-1"
            >
              <Tabs.Trigger value="org_headcount" className={tabTriggerClass}>
                <Building2 className="h-3.5 w-3.5" />
                组织树与编制下钻
              </Tabs.Trigger>
              <Tabs.Trigger value="nine_box" className={tabTriggerClass}>
                <Grid3x3 className="h-3.5 w-3.5" />
                周期盘点九宫格与校准
              </Tabs.Trigger>
            </Tabs.List>

            {/* 子页签 1：组织树与编制下钻 */}
            <Tabs.Content value="org_headcount" className="space-y-4">
              <div className="grid grid-cols-12 items-start gap-4">
                {/* 左侧组织树（严格展示历史快照部门名） */}
                <section className="col-span-4 min-w-0 space-y-2 rounded-xl border border-border bg-surface p-3.5">
                  <div className="flex items-center justify-between border-b border-border pb-2">
                    <span className="font-semibold text-primary">
                      历史组织树（快照固化）
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDeptId(null)}
                      className={cn(
                        'cursor-pointer rounded-md px-2 py-0.5 text-[11px]',
                        selectedDeptId === null
                          ? 'bg-accent-subtle font-semibold text-accent'
                          : 'text-secondary hover:text-primary',
                      )}
                    >
                      全部可见部门
                    </button>
                  </div>
                  {orgTree.length === 0 ? (
                    <p className="py-4 text-center text-secondary">
                      当前授权范围内暂无可见部门快照。
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {orgTree.map((node) => (
                        <OrgTreeBranch
                          key={node.department.dept_id}
                          node={node}
                          depth={0}
                          selectedDeptId={selectedDeptId}
                          onSelect={setSelectedDeptId}
                        />
                      ))}
                    </div>
                  )}
                </section>

                {/* 右侧岗位编制指标与明细表 */}
                <section className="col-span-8 min-w-0 space-y-3 rounded-xl border border-border bg-surface p-4">
                  <div className="grid grid-cols-6 gap-2.5 tabular-nums">
                    <div className="rounded-lg border border-border bg-elevated p-2.5">
                      <div className="text-[11px] text-muted">目标编制</div>
                      <div className="mt-1 font-mono text-lg font-bold text-primary">
                        {visibleTotals.target}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated p-2.5">
                      <div className="text-[11px] text-muted">在职占编</div>
                      <div className="mt-1 font-mono text-lg font-bold text-accent">
                        {visibleTotals.in_service}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated p-2.5">
                      <div className="text-[11px] text-muted">外部储备</div>
                      <div className="mt-1 font-mono text-lg font-bold text-secondary">
                        {visibleTotals.candidate_pool}
                      </div>
                      <div className="text-[10px] text-muted">不计入在职</div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated p-2.5">
                      <div className="text-[11px] text-muted">岗位空缺</div>
                      <div className="mt-1 font-mono text-lg font-bold text-status-warning">
                        {visibleTotals.vacant}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated p-2.5">
                      <div className="text-[11px] text-muted">超编人数</div>
                      <div className="mt-1 font-mono text-lg font-bold text-status-danger">
                        {visibleTotals.overstaffed}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-accent bg-accent-subtle/40 p-2.5">
                      <div className="text-[11px] text-accent">无岗位在职</div>
                      <div className="mt-1 font-mono text-lg font-bold text-accent">
                        {detail.unassigned_in_service}
                      </div>
                      <div className="text-[10px] text-secondary">单独列示</div>
                    </div>
                  </div>

                  {visiblePositions.length === 0 ? (
                    <EmptyState
                      title="当前部门暂无岗位编制明细"
                      description="可切换左侧其他可见部门，或查看全部可见部门编制汇总。"
                    />
                  ) : (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full border-collapse text-left text-xs tabular-nums">
                        <thead className="bg-elevated text-secondary">
                          <tr>
                            <th className="px-3 py-2 font-semibold">岗位名称</th>
                            <th className="px-3 py-2 font-semibold">快照部门</th>
                            <th className="px-3 py-2 font-semibold">目标编制</th>
                            <th className="px-3 py-2 font-semibold">在职人数</th>
                            <th className="px-3 py-2 font-semibold">
                              外部储备（独立）
                            </th>
                            <th className="px-3 py-2 font-semibold">空缺</th>
                            <th className="px-3 py-2 font-semibold">超编</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {visiblePositions.map((pos) => (
                            <tr
                              key={`${pos.dept_id}-${pos.job_id}`}
                              className="hover:bg-elevated/60"
                            >
                              <td className="px-3 py-2 font-medium text-primary">
                                {pos.job_name}
                              </td>
                              <td className="px-3 py-2 text-secondary">
                                {pos.dept_name}
                              </td>
                              <td className="px-3 py-2 font-mono">
                                {pos.target}
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold text-accent">
                                {pos.in_service}
                              </td>
                              <td className="px-3 py-2 font-mono text-secondary">
                                {pos.candidate_pool}
                              </td>
                              <td className="px-3 py-2 font-mono">
                                {pos.vacant > 0 ? (
                                  <Badge tone="warning">{pos.vacant}</Badge>
                                ) : (
                                  '0'
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono">
                                {pos.overstaffed > 0 ? (
                                  <Badge tone="danger">{pos.overstaffed}</Badge>
                                ) : (
                                  '0'
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              </div>
            </Tabs.Content>

            {/* 子页签 2：周期盘点九宫格与校准 */}
            <Tabs.Content value="nine_box" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-elevated px-4 py-2.5 text-secondary">
                <span>
                  <strong className="text-primary">九宫格分档规则：</strong>
                  横轴绩效、纵轴潜力 · 低 &lt; {detail.low_threshold} · 中{' '}
                  {detail.low_threshold}～{detail.high_threshold - 1} · 高 ≥{' '}
                  {detail.high_threshold}
                </span>
                <Badge tone="neutral">
                  正式职级不随盘点与校准自动改变
                </Badge>
              </div>

              {nineBox && (
                <>
                  {/* 3x3 九宫格矩阵 */}
                  <div className="space-y-2.5">
                    {NINE_BOX_GRID_ROWS.map((row) => (
                      <div
                        key={row.join('-')}
                        className="grid grid-cols-3 gap-3"
                      >
                        {row.map((pos) => {
                          const meta = NINE_BOX_CELL_META[pos];
                          const items = nineBox.cells[pos] ?? [];
                          return (
                            <div
                              key={pos}
                              className="min-w-0 space-y-2 rounded-xl border border-border bg-surface p-3"
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-sm bg-accent-subtle font-mono text-[11px] font-bold text-accent tabular-nums">
                                    {pos}
                                  </span>
                                  <span className="font-semibold text-primary">
                                    {meta.title}
                                  </span>
                                </div>
                                <Badge
                                  tone="neutral"
                                  className="font-mono tabular-nums"
                                >
                                  {items.length} 人
                                </Badge>
                              </div>

                              {items.length === 0 ? (
                                <p className="py-3 text-center text-[11px] text-muted">
                                  暂无落位人员
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-1.5">
                                  {items.map((t) => (
                                    <button
                                      key={t.talent_id}
                                      type="button"
                                      onClick={() => openTalentDrilldown(t)}
                                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-left transition-colors hover:border-border-accent hover:bg-accent-subtle/50"
                                    >
                                      <span className="font-medium text-primary">
                                        {t.full_name}
                                      </span>
                                      {t.dept_name && (
                                        <span className="text-[10.5px] text-muted">
                                          {t.dept_name}
                                        </span>
                                      )}
                                      {t.status === 'calibrated' && (
                                        <Badge tone="accent">已校准</Badge>
                                      )}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>

                  {/* 待补充依据区（缺依据不补0、不从AI潜力评级推分） */}
                  <section className="space-y-2.5 rounded-xl border border-border bg-elevated p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-primary">
                        <AlertTriangle className="h-4 w-4 text-status-warning" />
                        <span>
                          待补充依据区（共{' '}
                          <span className="font-mono tabular-nums">
                            {nineBox.missingEvidence.length}
                          </span>{' '}
                          人）
                        </span>
                      </div>
                      <span className="text-[11px] text-secondary">
                        缺少绩效或潜力实证依据，未补零、未从历史潜力评级推分
                      </span>
                    </div>

                    {nineBox.missingEvidence.length === 0 ? (
                      <p className="text-secondary">
                        当前授权范围内所有人员均具备完整盘点依据。
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {nineBox.missingEvidence.map((t) => (
                          <button
                            key={t.talent_id}
                            type="button"
                            onClick={() => openTalentDrilldown(t)}
                            className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-left transition-colors hover:border-border-accent"
                          >
                            <Users className="h-3.5 w-3.5 text-status-warning" />
                            <div>
                              <div className="font-semibold text-primary">
                                {t.full_name}
                              </div>
                              <div className="text-[11px] text-secondary">
                                {t.dept_name ?? '未分配部门'} ·{' '}
                                {t.job_name ?? '待定岗'} · 缺依据未落位
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </Tabs.Content>
          </Tabs.Root>
        </div>
      )}

      {/* 3. 人员盘点下钻与人工校准抽屉 */}
      <SlideOverDrawer
        open={Boolean(activeTalent && detail)}
        onClose={() => setActiveTalentId(null)}
        title={
          activeTalent
            ? `盘点依据核验与校准 · ${activeTalent.full_name}`
            : '盘点依据核验'
        }
        subtitle={
          activeTalent && detail
            ? `${detail.period} · v${detail.version_no} · 快照归属：${activeTalent.dept_name ?? '未分配部门'} / ${activeTalent.job_name ?? '待定岗'}`
            : undefined
        }
        widthClass="max-w-2xl"
        footer={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setActiveTalentId(null)}
          >
            关闭
          </Button>
        }
      >
        {activeTalent && detail && (
          <div className="space-y-4 text-xs">
            <section className="space-y-2 rounded-xl border border-border bg-surface p-3.5">
              <Button variant="secondary" size="sm" loading={suggesting}
                onClick={() => void requestSuggestion(activeTalent)}>AI盘点建议</Button>
              <p className="text-muted">按本周期证据提供核验与草稿建议，由人员复核后决定，不自动校准或派发。</p>
              {suggestionError && <p role="alert" className="text-status-danger">{suggestionError}</p>}
              {suggestions.filter(item => item.talent_id === activeTalent.talent_id).map(item =>
                <p key={item.signal} className="text-primary">{item.explanation}</p>)}
            </section>
            {/* 当前盘点状态与来源依据 */}
            <section className="space-y-2.5 rounded-xl border border-border bg-elevated p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold text-primary">
                  <BookOpen className="h-3.5 w-3.5 text-accent" />
                  <span>当前盘点结果与可核验依据</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono tabular-nums">
                  {activeTalent.source_version !== null &&
                    activeTalent.source_version !== undefined && (
                      <Badge tone="neutral">
                        来源版本 v{activeTalent.source_version}
                      </Badge>
                    )}
                  <Badge tone="neutral">
                    校准版本 v{activeTalent.calibration_version}
                  </Badge>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5 tabular-nums">
                <div className="rounded-lg border border-border bg-surface p-2.5">
                  <div className="text-[11px] text-muted">绩效分（横轴）</div>
                  <div className="mt-1 font-mono text-base font-bold text-primary">
                    {activeTalent.performance ?? '缺依据'}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2.5">
                  <div className="text-[11px] text-muted">潜力分（纵轴）</div>
                  <div className="mt-1 font-mono text-base font-bold text-primary">
                    {activeTalent.potential ?? '缺依据'}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-surface p-2.5">
                  <div className="text-[11px] text-muted">九宫格落位</div>
                  <div className="mt-1 font-mono text-base font-bold text-accent">
                    {activeTalent.position
                      ? `第 ${activeTalent.position} 格 · ${NINE_BOX_CELL_META[activeTalent.position]?.title ?? ''}`
                      : '待补充依据'}
                  </div>
                </div>
              </div>

              {/* 依据明细 */}
              <div className="space-y-1.5 rounded-lg border border-border bg-surface p-3">
                <div className="font-medium text-secondary">来源与规则说明</div>
                {formatEvidenceRecordEntries(activeTalent.evidence).length >
                0 ? (
                  <div className="space-y-1">
                    {formatEvidenceRecordEntries(activeTalent.evidence).map(
                      (entry) => (
                        <div key={entry.label} className="text-secondary">
                          <span className="font-medium text-primary">
                            {entry.label}：
                          </span>
                          <span>{entry.value}</span>
                        </div>
                      ),
                    )}
                  </div>
                ) : (
                  <p className="text-muted">
                    暂无结构化实证依据，系统未补零、未虚构建议，请补充真实依据后再校准落位。
                  </p>
                )}
              </div>
            </section>

            {/* 人工校准表单（仅 HR/管理员，管理层只读） */}
            {canCalibrate ? (
              <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex items-center gap-1.5 font-semibold text-primary">
                  <SlidersHorizontal className="h-3.5 w-3.5 text-accent" />
                  <span>人工盘点校准（历史只追加，不改变正式职级）</span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block font-medium text-secondary">
                      校准后绩效分（0～100）
                    </label>
                    <Input
                      aria-label="校准绩效分"
                      value={draftPerf}
                      onChange={(e) => {
                        setDraftPerf(e.target.value);
                        setCalKey(null);
                      }}
                      placeholder="输入 0～100 数值"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-secondary">
                      校准后潜力分（0～100）
                    </label>
                    <Input
                      aria-label="校准潜力分"
                      value={draftPot}
                      onChange={(e) => {
                        setDraftPot(e.target.value);
                        setCalKey(null);
                      }}
                      placeholder="输入 0～100 数值"
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-secondary">
                    校准原因说明
                  </label>
                  <Input
                    aria-label="校准原因说明"
                    value={draftReason}
                    onChange={(e) => {
                      setDraftReason(e.target.value);
                      setCalKey(null);
                    }}
                    placeholder="例如：结合四季度核心项目验收结果与复测表现微调落位"
                    className="h-8 text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-medium text-secondary">
                    校准依据（来源与核验说明）
                  </label>
                  <Input
                    aria-label="校准依据说明"
                    value={draftEvidenceNote}
                    onChange={(e) => {
                      setDraftEvidenceNote(e.target.value);
                      setCalKey(null);
                    }}
                    placeholder="例如：2026Q4 重点项目验收纪要及综合测评 v2"
                    className="h-8 text-xs"
                  />
                </div>

                {/* 校准前差异预览 */}
                {calibrationPreview && (
                  <div className="space-y-1.5 rounded-lg border border-border-accent bg-accent-subtle/40 p-3">
                    <div className="font-semibold text-accent">
                      校准前差异预览
                    </div>
                    <div className="grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                      <div>
                        绩效：{calibrationPreview.beforePerformance ?? '缺依据'}{' '}
                        → <strong>{calibrationPreview.afterPerformance}</strong>
                      </div>
                      <div>
                        潜力：{calibrationPreview.beforePotential ?? '缺依据'}{' '}
                        → <strong>{calibrationPreview.afterPotential}</strong>
                      </div>
                      <div>
                        宫格：
                        {calibrationPreview.beforePosition
                          ? `第 ${calibrationPreview.beforePosition} 格`
                          : '待补充'}{' '}
                        →{' '}
                        <strong>第 {calibrationPreview.afterPosition} 格</strong>
                      </div>
                    </div>
                    <p className="text-[11px] leading-relaxed text-secondary">
                      {calibrationPreview.ruleExplanation}
                    </p>
                  </div>
                )}

                {calConflictMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{calConflictMsg}</span>
                  </div>
                )}

                {calError && <ErrorState message={calError} />}

                {calSuccessMsg && (
                  <div
                    role="status"
                    className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>{calSuccessMsg}</span>
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={submittingCal}
                    onClick={() => void handleSubmitCalibration()}
                  >
                    提交人工校准
                  </Button>
                </div>
              </section>
            ) : (
              <div className="flex items-center justify-between rounded-xl border border-border bg-elevated px-4 py-3 text-secondary">
                <span>管理决策层仅支持只读核验盘点依据与校准轨迹，人工校准由人事专员执行。</span>
                <Badge tone="neutral">只读权限</Badge>
              </div>
            )}

            {/* 校准历史（只追加） */}
            <section className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
              <div className="flex items-center gap-1.5 font-semibold text-primary">
                <History className="h-3.5 w-3.5 text-accent" />
                <span>
                  校准历史留痕（只追加 · 共{' '}
                  <span className="font-mono tabular-nums">
                    {(activeTalent.calibrations ?? []).length}
                  </span>{' '}
                  条）
                </span>
              </div>

              {(activeTalent.calibrations ?? []).length === 0 ? (
                <p className="text-secondary">
                  暂无人工校准记录，当前展示本周期初始实证盘点结果。
                </p>
              ) : (
                <div className="space-y-2">
                  {(activeTalent.calibrations ?? []).map((cal) => (
                    <div
                      key={cal.id}
                      className="space-y-1.5 rounded-lg border border-border bg-elevated p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-primary">
                          经办人 #{cal.actor_id}
                        </span>
                        <span className="font-mono text-muted tabular-nums">
                          {formatReviewTimestamp(cal.created_at)}
                        </span>
                      </div>
                      <p className="text-secondary">校准原因：{cal.reason}</p>
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <div className="rounded-md bg-surface p-2">
                          <div className="font-medium text-muted">校准前</div>
                          {formatEvidenceRecordEntries(cal.before).map((e) => (
                            <div key={e.label} className="text-secondary">
                              {e.label}：{e.value}
                            </div>
                          ))}
                        </div>
                        <div className="rounded-md bg-surface p-2">
                          <div className="font-medium text-accent">校准后</div>
                          {formatEvidenceRecordEntries(cal.after).map((e) => (
                            <div key={e.label} className="text-primary">
                              {e.label}：{e.value}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}

export function OrgReviewDrawer({
  open,
  onClose,
  initialSubTab = 'org_headcount',
}: {
  open: boolean;
  onClose: () => void;
  initialSubTab?: 'org_headcount' | 'nine_box';
}) {
  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="组织编制下钻与周期人才盘点"
      subtitle="按周期与版本回看固化组织树、岗位编制、九宫格盘点及校准历史，不随当前部门改名回写历史快照"
      widthClass="max-w-6xl"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {open && <OrgReviewWorkspace initialSubTab={initialSubTab} />}
    </SlideOverDrawer>
  );
}
