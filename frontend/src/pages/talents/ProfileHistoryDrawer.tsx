import {
  AlertTriangle,
  BookOpen,
  GitCompareArrows,
  History,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Select,
  SkeletonBlock,
} from '@/components/ui';
import {
  classifyTalentError,
  formatArchiveFieldLabel,
  formatArchiveValue,
  formatEvidenceSourceLabel,
  formatSnapshotDate,
  talentsM6Api,
  type ArchiveVersionDiffItem,
  type VerifiedProfileSnapshot,
  type VersionList,
} from '@/services/talents';

export function ProfileHistoryPanel({
  talentId,
  talentName,
}: {
  talentId: number;
  talentName: string;
}) {
  const [snapshots, setSnapshots] = useState<VerifiedProfileSnapshot[]>([]);
  const [selectedSnapId, setSelectedSnapId] = useState<number | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyNotConnected, setHistoryNotConnected] = useState(false);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  // Archive versions & diff (/versions?object_type=archive)
  const [archiveVersions, setArchiveVersions] = useState<VersionList | null>(null);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [versionsError, setVersionsError] = useState<string | null>(null);
  const [beforeId, setBeforeId] = useState<string>('');
  const [afterId, setAfterId] = useState<string>('');
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffChanges, setDiffChanges] = useState<ArchiveVersionDiffItem[] | null>(
    null,
  );

  const loadAll = useCallback(async () => {
    setLoadingHistory(true);
    setLoadingVersions(true);
    setHistoryError(null);
    setHistoryNotConnected(false);
    setVersionsError(null);
    setAuthRevokedMsg(null);
    setDiffChanges(null);
    setDiffError(null);

    const [histResult, verResult] = await Promise.allSettled([
      talentsM6Api.getProfileHistory(talentId),
      talentsM6Api.listArchiveVersions(talentId),
    ]);

    let revokedMessage: string | null = null;

    if (histResult.status === 'fulfilled') {
      setSnapshots(histResult.value);
      setSelectedSnapId(histResult.value[0]?.id ?? null);
    } else {
      const classified = classifyTalentError(histResult.reason);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        revokedMessage = classified.message;
      } else if (classified.kind === 'not_found') {
        setSnapshots([]);
        setSelectedSnapId(null);
        setHistoryNotConnected(true);
        setHistoryError(
          '画像历史快照接口尚未接通联调，待后端开放后即可查看分期画像与逐项证据。',
        );
      } else {
        setSnapshots([]);
        setSelectedSnapId(null);
        setHistoryError(classified.message);
      }
    }

    if (verResult.status === 'fulfilled') {
      const list = verResult.value;
      setArchiveVersions(list);
      if (list.items.length >= 2) {
        setBeforeId(String(list.items[1].id));
        setAfterId(String(list.items[0].id));
      } else {
        setBeforeId('');
        setAfterId('');
      }
    } else {
      const classified = classifyTalentError(verResult.reason);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        revokedMessage = revokedMessage ?? classified.message;
      } else {
        setArchiveVersions(null);
        setVersionsError(classified.message);
      }
    }

    if (revokedMessage) {
      // 历史读取重验失权时立即清空受限快照与差异数据
      setSnapshots([]);
      setSelectedSnapId(null);
      setArchiveVersions(null);
      setDiffChanges(null);
      setAuthRevokedMsg(revokedMessage);
    }

    setLoadingHistory(false);
    setLoadingVersions(false);
  }, [talentId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activeSnapshot = useMemo(
    () =>
      snapshots.find((s) => s.id === selectedSnapId) ?? snapshots[0] ?? null,
    [selectedSnapId, snapshots],
  );

  const handleCompareVersions = async () => {
    if (!beforeId || !afterId || beforeId === afterId) {
      setDiffError('请选择两个不同的档案版本进行差异核对。');
      return;
    }
    setDiffLoading(true);
    setDiffError(null);
    try {
      const res = await talentsM6Api.diffArchiveVersions(
        talentId,
        Number(beforeId),
        Number(afterId),
      );
      setDiffChanges(res.changes ?? []);
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setSnapshots([]);
        setArchiveVersions(null);
        setDiffChanges(null);
        setAuthRevokedMsg(classified.message);
        return;
      }
      setDiffError(classified.message);
    } finally {
      setDiffLoading(false);
    }
  };

  if (authRevokedMsg) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <div className="font-semibold">权限重验未通过 · 历史内容已隐藏</div>
          <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 1. 画像历史快照与逐维同人证据 */}
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <History className="h-4 w-4 text-accent" />
            <span>{talentName} · 画像历史快照与分项证据</span>
            {snapshots.length > 0 && (
              <Badge tone="accent" className="font-mono tabular-nums">
                {snapshots.length} 个版本
              </Badge>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={loadingHistory}
            onClick={() => void loadAll()}
          >
            <RefreshCw className="h-3 w-3" />
            重新鉴权刷新
          </Button>
        </div>

        {loadingHistory ? (
          <div className="space-y-2.5" aria-label="正在加载画像历史">
            <SkeletonBlock className="h-14 w-full rounded-xl" />
            <SkeletonBlock className="h-28 w-full rounded-xl" />
          </div>
        ) : historyError ? (
          <ErrorState
            title={historyNotConnected ? '画像历史接口待联调' : '加载画像历史失败'}
            message={historyError}
            onRetry={() => void loadAll()}
          />
        ) : snapshots.length === 0 ? (
          <EmptyState
            title="暂无画像历史快照"
            description="完成测评、培训或档案修订并生成画像快照后，将按版本展示每次能力变化及对应出处。"
          />
        ) : (
          <div className="space-y-3">
            {/* 版本切换条 */}
            <div className="flex flex-wrap gap-2">
              {snapshots.map((snap) => {
                const active = snap.id === activeSnapshot?.id;
                return (
                  <button
                    key={snap.id}
                    type="button"
                    onClick={() => setSelectedSnapId(snap.id)}
                    className={
                      active
                        ? 'cursor-pointer rounded-lg border border-border-accent bg-accent-subtle px-3 py-1.5 text-left font-medium text-accent'
                        : 'cursor-pointer rounded-lg border border-border bg-elevated px-3 py-1.5 text-left text-secondary hover:border-border-strong hover:text-primary'
                    }
                  >
                    <div className="font-mono font-semibold tabular-nums">
                      v{snap.version_no}
                    </div>
                    <div className="text-[11px] opacity-85">
                      {formatSnapshotDate(snap.valid_from)}
                    </div>
                  </button>
                );
              })}
            </div>

            {activeSnapshot && (
              <div className="space-y-3 rounded-xl border border-border bg-elevated p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="accent" className="font-mono tabular-nums">
                      画像版本 v{activeSnapshot.version_no}
                    </Badge>
                    <span className="font-medium text-primary">
                      {activeSnapshot.reason || '周期画像更新'}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-secondary tabular-nums">
                    生效区间：{formatSnapshotDate(activeSnapshot.valid_from)} ～{' '}
                    {formatSnapshotDate(activeSnapshot.valid_to)}
                  </span>
                </div>

                {activeSnapshot.dimensions.length === 0 ? (
                  <p className="text-secondary">该版本暂无维度评分记录。</p>
                ) : (
                  <div className="space-y-2.5">
                    {activeSnapshot.dimensions.map((dim) => (
                      <div
                        key={dim.dimension}
                        className="rounded-lg border border-border bg-surface p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-primary">
                            {dim.dimension}
                          </span>
                          {dim.score !== null ? (
                            <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-accent tabular-nums">
                              <ShieldCheck className="h-3.5 w-3.5 text-status-success" />
                              {dim.score} / 100
                            </span>
                          ) : (
                            <Badge tone="neutral">未评分</Badge>
                          )}
                        </div>

                        {dim.unverifiedReason && (
                          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-status-warning">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            <span>{dim.unverifiedReason}</span>
                          </div>
                        )}

                        {dim.evidence.length > 0 ? (
                          <div className="mt-2 space-y-1.5">
                            {dim.evidence.map((ev, idx) => (
                              <div
                                key={`${ev.source_type}-${ev.source_id}-${ev.source_version}-${idx}`}
                                className="rounded-md bg-elevated px-2.5 py-2 text-[11.5px]"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <BookOpen className="h-3 w-3 text-accent" />
                                  <Badge tone="accent">
                                    {formatEvidenceSourceLabel(ev.source_type)}
                                  </Badge>
                                  <span className="font-medium text-primary">
                                    {ev.label}
                                  </span>
                                  <Badge
                                    tone="neutral"
                                    className="font-mono tabular-nums"
                                  >
                                    v{ev.source_version}
                                  </Badge>
                                  {ev.page !== null && ev.page !== undefined && (
                                    <span className="text-muted">
                                      第 {ev.page} 页
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 leading-relaxed text-secondary">
                                  {ev.excerpt}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1.5 text-[11px] text-muted">
                            暂无可追溯同人来源证据，分值保持留空。
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. 档案版本留痕与前后差异对照（复用 /versions 与 /versions/diff） */}
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <GitCompareArrows className="h-4 w-4 text-accent" />
            <span>档案版本留痕与变更对照</span>
          </div>
          {archiveVersions && (
            <Badge tone="neutral" className="font-mono tabular-nums">
              当前档案版本 v{archiveVersions.row_version}
            </Badge>
          )}
        </div>

        {loadingVersions ? (
          <SkeletonBlock className="h-20 w-full rounded-xl" />
        ) : versionsError ? (
          <ErrorState message={versionsError} onRetry={() => void loadAll()} />
        ) : !archiveVersions || archiveVersions.items.length === 0 ? (
          <EmptyState
            title="暂无历史档案版本"
            description="档案合并、录用入职或正式职级变更生效后，将自动保留版本快照以供差异复核。"
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-elevated p-3">
              <span className="font-medium text-secondary">版本对比：</span>
              <Select
                aria-label="选择基线版本"
                value={beforeId}
                onChange={(e) => setBeforeId(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="">选择旧版本</option>
                {archiveVersions.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    v{item.version_no}（{formatSnapshotDate(item.valid_from)}）
                  </option>
                ))}
              </Select>
              <span className="text-muted">→</span>
              <Select
                aria-label="选择目标版本"
                value={afterId}
                onChange={(e) => setAfterId(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="">选择新版本</option>
                {archiveVersions.items.map((item) => (
                  <option key={item.id} value={item.id}>
                    v{item.version_no}（{formatSnapshotDate(item.valid_from)}）
                  </option>
                ))}
              </Select>
              <Button
                variant="primary"
                size="sm"
                loading={diffLoading}
                disabled={archiveVersions.items.length < 2}
                onClick={() => void handleCompareVersions()}
              >
                核对版本差异
              </Button>
            </div>

            {diffError && <ErrorState message={diffError} />}

            {diffChanges !== null &&
              (diffChanges.length === 0 ? (
                <div className="rounded-lg border border-border bg-elevated px-3 py-2.5 text-secondary">
                  所选两个档案版本的核心字段无差异。
                </div>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="bg-elevated text-secondary">
                      <tr>
                        <th className="px-3 py-2 font-semibold">变更字段</th>
                        <th className="px-3 py-2 font-semibold">变更前</th>
                        <th className="px-3 py-2 font-semibold">变更后</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {diffChanges.map((change) => (
                        <tr key={change.field}>
                          <td className="px-3 py-2 font-medium text-primary">
                            {formatArchiveFieldLabel(change.field)}
                          </td>
                          <td className="px-3 py-2 text-secondary">
                            {formatArchiveValue(change.before)}
                          </td>
                          <td className="px-3 py-2 font-medium text-accent">
                            {formatArchiveValue(change.after)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function ProfileHistoryDrawer({
  open,
  talentId,
  talentName,
  onClose,
}: {
  open: boolean;
  talentId: number | null;
  talentName: string;
  onClose: () => void;
}) {
  return (
    <SlideOverDrawer
      open={open && talentId !== null}
      onClose={onClose}
      title={`画像历史与档案版本 · ${talentName}`}
      subtitle="按时间轴回看每版画像分项依据与档案合并前后差异，每次打开重新校验访问权限"
      widthClass="max-w-3xl"
      footer={
        <Button variant="secondary" size="sm" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {talentId !== null && (
        <ProfileHistoryPanel
          key={talentId}
          talentId={talentId}
          talentName={talentName}
        />
      )}
    </SlideOverDrawer>
  );
}
