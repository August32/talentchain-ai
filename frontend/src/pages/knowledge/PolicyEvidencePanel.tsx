import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileSearch,
  HelpCircle,
  Lock,
  MapPin,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, SkeletonBlock } from '@/components/ui';
import { formatPolicyLocator, sanitizeEliminationReason } from '@/services/knowledge';
import type { CitationItem } from '@/types';
import type { PolicyResult, PolicySource } from '@/types/knowledge';

export type MessageSourceVerificationStatus =
  | 'idle'
  | 'loading'
  | 'verified'
  | 'revoked'
  | 'service_error';

export interface MessageSourceRecord {
  status: MessageSourceVerificationStatus;
  result: PolicyResult | null;
  errorMessage?: string | null;
}

const OUTCOME_BANNER_META: Record<
  Exclude<PolicyResult['outcome'], 'answered'>,
  {
    title: string;
    description: string;
    tone: 'warning' | 'danger' | 'neutral';
    icon: 'no_evidence' | 'clarification' | 'conflict' | 'service_unavailable';
  }
> = {
  no_evidence: {
    title: '无有效制度依据',
    description:
      '当前授权制度库中未检索到可支撑该问题的有效条款，系统未编造结论，建议向 HR 业务人员核实。',
    tone: 'neutral',
    icon: 'no_evidence',
  },
  clarification: {
    title: '需要补充适用条件',
    description:
      '当前问题缺少关键适用条件（如适用日期、人员类别或职级范围），请补充后再次提问。',
    tone: 'warning',
    icon: 'clarification',
  },
  conflict: {
    title: '同期制度条款存在口径差异',
    description:
      '检索到多份同期有效制度条款表述存在差异，请对照下方版本与原文定位进一步核实。',
    tone: 'warning',
    icon: 'conflict',
  },
  service_unavailable: {
    title: '制度检索服务暂不可用',
    description:
      '本次未能完成制度原文检索与出处核验，请勿将其视为无制度依据，请稍后重试。',
    tone: 'danger',
    icon: 'service_unavailable',
  },
};

function OutcomeIcon({
  kind,
}: {
  kind: 'no_evidence' | 'clarification' | 'conflict' | 'service_unavailable';
}) {
  if (kind === 'service_unavailable') {
    return <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-danger" />;
  }
  if (kind === 'conflict') {
    return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" />;
  }
  if (kind === 'clarification') {
    return <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" />;
  }
  return <FileSearch className="mt-0.5 h-4 w-4 shrink-0 text-secondary" />;
}

function buildDisplaySources(
  verifiedSources: PolicySource[] | null,
  fallbackCitations: CitationItem[] | null | undefined,
): Array<{
  key: string;
  docTitle: string;
  versionNo: number | null;
  clause: string;
  locatorText: string;
  retrievalRound: number | null;
  snippet: string;
}> {
  if (verifiedSources) {
    return verifiedSources.map((src, idx) => ({
      key: src.evidence_id || `${src.kb_doc_id}-${src.chunk_id}-${idx}`,
      docTitle: src.doc_title,
      versionNo: src.version_no,
      clause: src.clause,
      locatorText: formatPolicyLocator(src.locator),
      retrievalRound: src.retrieval_round,
      snippet: src.snippet,
    }));
  }
  if (!fallbackCitations || fallbackCitations.length === 0) {
    return [];
  }
  return fallbackCitations.map((item, idx) => {
    const ps = item.policy_source;
    return {
      key: ps?.evidence_id ?? `${item.kb_doc_id}-${idx}`,
      docTitle: ps?.doc_title ?? item.doc_title,
      versionNo: ps?.version_no ?? null,
      clause: ps?.clause ?? item.section_title,
      locatorText: ps ? formatPolicyLocator(ps.locator) : '',
      retrievalRound: ps?.retrieval_round ?? null,
      snippet: ps?.snippet ?? item.snippet,
    };
  });
}

export function PolicyEvidencePanel({
  record,
  fallbackCitations,
  onVerify,
  onRetryQuestion,
  canVerify,
}: {
  record?: MessageSourceRecord;
  fallbackCitations?: CitationItem[] | null;
  onVerify?: () => void;
  onRetryQuestion?: () => void;
  canVerify?: boolean;
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const status = record?.status ?? 'idle';
  const result = record?.result ?? null;

  // 1. Revoked / forbidden: immediately hide ALL restricted citation content
  if (status === 'revoked') {
    return (
      <div
        role="status"
        className="flex items-start justify-between gap-3 rounded-lg border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning"
      >
        <div className="flex min-w-0 items-start gap-2">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold">原引用条款正文已隐藏</div>
            <p className="leading-relaxed">
              {record?.errorMessage ||
                '当前账号权限已变更或原制度版本已不可访问，受限原文内容已立即隐藏。'}
            </p>
          </div>
        </div>
        {canVerify && onVerify && (
          <Button
            variant="secondary"
            size="sm"
            className="h-7 shrink-0 px-2.5 text-xs"
            onClick={onVerify}
          >
            <RefreshCw className="h-3 w-3" />
            重新核验
          </Button>
        )}
      </div>
    );
  }

  // 2. Service error when re-authorizing sources (never disguised as no_evidence)
  if (status === 'service_error') {
    return (
      <div
        role="alert"
        className="flex items-start justify-between gap-3 rounded-lg border border-border bg-status-danger-bg px-3.5 py-2.5 text-xs text-status-danger"
      >
        <div className="flex min-w-0 items-start gap-2">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold">制度出处核验服务暂不可用</div>
            <p className="leading-relaxed">
              {record?.errorMessage ||
                '当前无法连接制度出处核验服务，请勿视为无依据，请稍后重试。'}
            </p>
          </div>
        </div>
        {canVerify && onVerify && (
          <Button
            variant="secondary"
            size="sm"
            className="h-7 shrink-0 px-2.5 text-xs"
            onClick={onVerify}
          >
            <RefreshCw className="h-3 w-3" />
            重新核验出处
          </Button>
        )}
      </div>
    );
  }

  // 3. Loading state while re-verifying sources
  if (status === 'loading') {
    return (
      <div
        aria-label="正在核验制度出处与访问权限"
        className="space-y-2 rounded-lg border border-border bg-surface p-3"
      >
        <div className="text-xs font-medium text-secondary">
          正在核验原文条款定位与当前访问权限...
        </div>
        <SkeletonBlock className="h-8 w-full rounded-md" />
      </div>
    );
  }

  const outcome = result?.outcome ?? null;
  const eliminationReasons = result?.elimination_reasons ?? [];
  const verifiedSources = status === 'verified' && result ? result.sources : null;
  const items = buildDisplaySources(verifiedSources, fallbackCitations);

  // If server verified 0 sources on a message that previously had legacy citations and outcome is answered,
  // treat as revoked/hidden to ensure zero stale snippet leak.
  if (
    status === 'verified' &&
    verifiedSources !== null &&
    verifiedSources.length === 0 &&
    outcome === 'answered' &&
    fallbackCitations &&
    fallbackCitations.length > 0
  ) {
    return (
      <div
        role="status"
        className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning"
      >
        <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold">原引用条款正文已隐藏</div>
          <p className="leading-relaxed">
            经权限复核，该回答关联的原制度条款当前已不可访问，受限原文内容已隐藏。
          </p>
        </div>
      </div>
    );
  }

  const showOutcomeBanner = outcome !== null && outcome !== 'answered';
  if (!showOutcomeBanner && items.length === 0) {
    return null;
  }

  const banner = showOutcomeBanner ? OUTCOME_BANNER_META[outcome] : null;

  return (
    <div className="space-y-2.5">
      {banner && (
        <div
          role={outcome === 'service_unavailable' ? 'alert' : 'status'}
          className={
            outcome === 'service_unavailable'
              ? 'rounded-lg border border-border bg-status-danger-bg px-3.5 py-2.5 text-xs text-status-danger'
              : outcome === 'no_evidence'
                ? 'rounded-lg border border-border bg-elevated px-3.5 py-2.5 text-xs text-secondary'
                : 'rounded-lg border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning'
          }
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2">
              <OutcomeIcon kind={banner.icon} />
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-primary">{banner.title}</span>
                  <Badge tone={banner.tone}>
                    {outcome === 'service_unavailable'
                      ? '服务异常'
                      : outcome === 'no_evidence'
                        ? '未找到有效依据'
                        : outcome === 'conflict'
                          ? '条款冲突提醒'
                          : '待补充条件'}
                  </Badge>
                </div>
                <p className="leading-relaxed">{banner.description}</p>
                {eliminationReasons.length > 0 && (
                  <ul className="mt-1.5 space-y-1 border-t border-border pt-1.5 text-secondary">
                    {eliminationReasons.map((reason, rIdx) => (
                      <li key={rIdx} className="flex items-start gap-1.5">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-current" />
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {outcome === 'service_unavailable' && onRetryQuestion && (
              <Button
                variant="secondary"
                size="sm"
                className="h-7 shrink-0 px-2.5 text-xs"
                onClick={onRetryQuestion}
              >
                <RefreshCw className="h-3 w-3" />
                重新提问
              </Button>
            )}
          </div>
        </div>
      )}

      {outcome === 'conflict' && items.length >= 2 && (
        <div
          aria-label="同期冲突制度来源对照"
          className="space-y-2 rounded-lg border border-border bg-elevated/70 p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2 font-semibold text-primary">
            <span>同期冲突条款出处对照（共 {items.length} 处）</span>
            <span className="text-[11px] font-normal text-status-warning">
              系统未自行裁决，请对照版本与定位核实
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {items.map((item, idx) => (
              <div
                key={`conflict-${item.key}`}
                className="space-y-1.5 rounded-lg border border-border bg-surface p-2.5"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone="warning">冲突出处 {idx + 1}</Badge>
                  <span className="font-semibold text-primary">{item.docTitle}</span>
                  {item.versionNo !== null && (
                    <Badge tone="neutral" className="font-mono tabular-nums">
                      v{item.versionNo}
                    </Badge>
                  )}
                </div>
                <div className="text-[11px] text-secondary">
                  {[item.clause, item.locatorText].filter(Boolean).join(' · ') || '条款定位已记录'}
                </div>
                <p className="leading-relaxed text-secondary">{item.snippet}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {record?.result && (record.result.retrieval_trace?.length ?? 0) > 0 && (
        <details className="rounded-lg border border-border px-3 py-2 text-xs text-secondary">
          <summary className="cursor-pointer font-medium">查看条款核验记录</summary>
          <p className="mt-2">已逐句核对 {record.result.sentence_support?.length ?? 0} 句结论。</p>
          <ul className="mt-2 space-y-1">
            {record.result.retrieval_trace?.map((item, i) => (
              <li key={i}>第 {item.round} 轮：{sanitizeEliminationReason(item.reason)}</li>
            ))}
          </ul>
        </details>
      )}
      {items.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-secondary">
            <div className="flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              <span>
                原文制度条款定位（共{' '}
                <span className="font-mono tabular-nums">{items.length}</span> 处依据）
              </span>
            </div>
            {canVerify && onVerify && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs text-secondary hover:text-accent"
                onClick={onVerify}
              >
                <RefreshCw className="h-3 w-3" />
                重新核验出处
              </Button>
            )}
          </div>

          <div className="space-y-1.5">
            {items.map((item, idx) => {
              const expanded = openIndex === idx;
              return (
                <div
                  key={item.key}
                  className="rounded-lg border border-border bg-surface transition-colors duration-150"
                >
                  <button
                    type="button"
                    onClick={() => setOpenIndex(expanded ? null : idx)}
                    className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge tone="accent" className="shrink-0 tabular-nums">
                        出处 {idx + 1}
                      </Badge>
                      <span className="truncate font-semibold text-primary">
                        {item.docTitle}
                      </span>
                      {item.versionNo !== null && (
                        <Badge tone="neutral" className="shrink-0 font-mono tabular-nums">
                          v{item.versionNo}
                        </Badge>
                      )}
                      {item.clause && (
                        <span className="truncate text-secondary">{item.clause}</span>
                      )}
                      {item.locatorText && (
                        <span className="inline-flex items-center gap-1 rounded-sm bg-elevated px-1.5 py-0.5 text-[11px] text-secondary">
                          <MapPin className="h-3 w-3 text-accent" aria-hidden="true" />
                          <span>{item.locatorText}</span>
                        </span>
                      )}
                      {item.retrievalRound !== null && item.retrievalRound > 1 && (
                        <Badge tone="warning" className="shrink-0">
                          补充核验
                        </Badge>
                      )}
                    </div>
                    {expanded ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                    )}
                  </button>
                  {expanded && (
                    <div className="border-t border-border bg-elevated/50 px-3 py-2.5 text-xs leading-relaxed text-secondary">
                      {item.snippet}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
