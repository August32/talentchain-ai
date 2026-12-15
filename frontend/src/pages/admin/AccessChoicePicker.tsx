import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Input, SkeletonBlock, cn } from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';
import type { AccessChoice } from '@/types';
import {
  accessGovernanceApi,
  type AccessDataMode,
  type ChoiceKind,
} from './accessContracts';

const KIND_LABELS: Record<ChoiceKind, string> = {
  department: '部门',
  project: '项目',
  talent: '人员档案',
};

/**
 * A05：受控对象选择器（部门 / 项目 / 人员）。
 * - live 模式完全由 `/admin/access-choices` 当前空间分页接口驱动，禁用固定合成选项；
 * - 支持搜索、分页、加载、空态、失败重试；
 * - 账号或数据模式变化时自动取消在途请求并清空旧选择，对象不可复核时主动提示并剔除。
 */
export function AccessChoicePicker({
  kind,
  mode,
  selectedIds,
  onChange,
  multi = true,
  disabled = false,
  pageSize = 6,
  labelMap,
  onLabelsLoaded,
  ariaLabel,
}: {
  kind: ChoiceKind;
  mode: AccessDataMode;
  selectedIds: number[];
  onChange: (nextIds: number[], resolvedChoices: AccessChoice[]) => void;
  multi?: boolean;
  disabled?: boolean;
  pageSize?: number;
  labelMap?: Record<number, string>;
  onLabelsLoaded?: (choices: AccessChoice[]) => void;
  ariaLabel?: string;
}) {
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const userId = useAuthStore((s) => s.user?.id ?? null);

  const [queryText, setQueryText] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<AccessChoice[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [knownLabels, setKnownLabels] = useState<Record<number, string>>({});

  const abortRef = useRef<AbortController | null>(null);
  const reqEpochRef = useRef(0);
  const onChangeRef = useRef(onChange);
  const onLabelsLoadedRef = useRef(onLabelsLoaded);
  onChangeRef.current = onChange;
  onLabelsLoadedRef.current = onLabelsLoaded;

  // Reset search, page, and cache when account, kind, or data mode changes
  useEffect(() => {
    abortRef.current?.abort();
    reqEpochRef.current += 1;
    setQueryText('');
    setAppliedQuery('');
    setPage(1);
    setItems([]);
    setTotal(0);
    setKnownLabels({});
    setErrorMsg(null);
  }, [kind, mode, sessionNonce, userId]);

  const fetchChoices = useCallback(
    async (targetQuery: string, targetPage: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const epoch = reqEpochRef.current + 1;
      reqEpochRef.current = epoch;

      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await accessGovernanceApi.listChoices(
          {
            kind,
            q: targetQuery || undefined,
            page: targetPage,
            page_size: pageSize,
          },
          { signal: controller.signal, mode },
        );
        if (controller.signal.aborted || reqEpochRef.current !== epoch) {
          return;
        }
        setItems(res.items);
        setTotal(res.total);
        if (res.items.length > 0) {
          setKnownLabels((prev) => {
            const next = { ...prev };
            for (const item of res.items) {
              next[item.object_id] = item.label;
            }
            return next;
          });
          onLabelsLoadedRef.current?.(res.items);
        }
      } catch (err) {
        if (controller.signal.aborted || reqEpochRef.current !== epoch) {
          return;
        }
        setItems([]);
        setTotal(0);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : `加载可选${KIND_LABELS[kind]}列表失败，请重试`,
        );
      } finally {
        if (!controller.signal.aborted && reqEpochRef.current === epoch) {
          setLoading(false);
        }
      }
    },
    [kind, mode, pageSize],
  );

  useEffect(() => {
    void fetchChoices(appliedQuery, page);
    return () => {
      abortRef.current?.abort();
    };
  }, [appliedQuery, fetchChoices, page, sessionNonce, userId]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const kindLabel = KIND_LABELS[kind];

  const handleToggle = (choice: AccessChoice) => {
    if (disabled) return;
    if (!multi) {
      const exists = selectedIds.includes(choice.object_id);
      const nextIds = exists ? [] : [choice.object_id];
      onChangeRef.current(nextIds, exists ? [] : [choice]);
      return;
    }
    const exists = selectedIds.includes(choice.object_id);
    const nextIds = exists
      ? selectedIds.filter((id) => id !== choice.object_id)
      : [...selectedIds, choice.object_id];
    const resolved = nextIds.map((id) => ({
      object_id: id,
      label:
        items.find((it) => it.object_id === id)?.label ??
        knownLabels[id] ??
        labelMap?.[id] ??
        `${kindLabel} #${id}`,
    }));
    onChangeRef.current(nextIds, resolved);
  };

  const handleRemoveSelected = (idToRemove: number) => {
    if (disabled) return;
    const nextIds = selectedIds.filter((id) => id !== idToRemove);
    const resolved = nextIds.map((id) => ({
      object_id: id,
      label: knownLabels[id] ?? labelMap?.[id] ?? `${kindLabel} #${id}`,
    }));
    onChangeRef.current(nextIds, resolved);
  };

  const handleSearchTrigger = () => {
    setPage(1);
    setAppliedQuery(queryText.trim());
  };

  return (
    <div
      aria-label={ariaLabel ?? `选择${kindLabel}`}
      className="space-y-2.5 rounded-lg border border-border bg-elevated p-3 text-xs"
    >
      {/* 搜索与刷新栏 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-muted"
            aria-hidden="true"
          />
          <Input
            disabled={disabled}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSearchTrigger();
              }
            }}
            placeholder={`搜索当前空间授权范围内的${kindLabel}...`}
            aria-label={`搜索${kindLabel}`}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={handleSearchTrigger}
        >
          搜索{kindLabel}
        </Button>
        {appliedQuery && (
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setQueryText('');
              setAppliedQuery('');
              setPage(1);
            }}
          >
            清空
          </Button>
        )}
      </div>

      {/* 已选对象标签带 */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-secondary">已选：</span>
          {selectedIds.map((id) => {
            const text = knownLabels[id] ?? labelMap?.[id] ?? `${kindLabel} #${id}`;
            return (
              <Badge key={id} tone="accent" className="max-w-xs">
                <span className="truncate">{text}</span>
                {!disabled && (
                  <button
                    type="button"
                    aria-label={`移除已选${text}`}
                    onClick={() => handleRemoveSelected(id)}
                    className="cursor-pointer opacity-75 hover:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </Badge>
            );
          })}
        </div>
      )}

      {/* 选项列表（加载 / 错误 / 空态 / 正常分页） */}
      {loading ? (
        <div aria-label={`正在加载${kindLabel}选项`} className="space-y-1.5">
          <SkeletonBlock className="h-7 w-full rounded-md" />
          <SkeletonBlock className="h-7 w-full rounded-md" />
        </div>
      ) : errorMsg ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-status-danger"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void fetchChoices(appliedQuery, page)}
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            重试加载
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface px-3 py-3 text-center text-muted">
          当前空间及搜索条件下暂无可选{kindLabel}（不提供固定预设替补项）。
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={`可选${kindLabel}清单`}>
            {items.map((choice) => {
              const checked = selectedIds.includes(choice.object_id);
              return (
                <label
                  key={choice.object_id}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                    checked
                      ? 'border-border-accent bg-accent-subtle font-medium text-accent'
                      : 'border-border bg-surface text-secondary hover:border-border-strong hover:text-primary',
                    disabled && 'cursor-not-allowed opacity-60',
                  )}
                >
                  <input
                    type={multi ? 'checkbox' : 'radio'}
                    name={multi ? undefined : `choice-${kind}`}
                    disabled={disabled}
                    checked={checked}
                    onChange={() => handleToggle(choice)}
                  />
                  <span className="break-words">{choice.label}</span>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted">
            <span className="font-mono tabular-nums">
              第 {page} / {totalPages} 页 · 共 {total} 项
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                disabled={page <= 1 || loading}
                aria-label={`${kindLabel}上一页`}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                上一页
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={page >= totalPages || loading}
                aria-label={`${kindLabel}下一页`}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                下一页
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
