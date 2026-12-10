import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Badge, type BadgeTone, Button, cn } from '@/components/ui';
import type { CitationItem, SSEStepCode, SSEStepStatusPayload } from '@/types';

const STEP_SPECTRUM_META: Record<
  SSEStepCode,
  { tag: string; tone: BadgeTone; dotClass: string }
> = {
  retrieving: {
    tag: 'RETRIEVING',
    tone: 'spectrum-read',
    dotClass: 'bg-spectrum-read',
  },
  reranking: {
    tag: 'RERANKING',
    tone: 'spectrum-edit',
    dotClass: 'bg-spectrum-edit',
  },
  generating_sql: {
    tag: 'SQL_SYNTH',
    tone: 'spectrum-thinking',
    dotClass: 'bg-spectrum-thinking',
  },
  querying_db: {
    tag: 'PG_GUARD',
    tone: 'spectrum-grep',
    dotClass: 'bg-spectrum-grep',
  },
  analyzing: {
    tag: 'THINKING',
    tone: 'spectrum-thinking',
    dotClass: 'bg-spectrum-thinking',
  },
};

/**
 * Cursor 标志性五色低饱和 AI 推理时间轴光谱条（Timeline Pastels）
 */
export function ThinkingStepBar({
  currentStep,
  stepHistory,
  isStreaming,
  onStop,
}: {
  currentStep: SSEStepStatusPayload | null;
  stepHistory: SSEStepStatusPayload[];
  isStreaming: boolean;
  onStop?: () => void;
}) {
  if (!isStreaming && stepHistory.length === 0) {
    return null;
  }

  // Deduplicate step history by step code preserving order
  const uniqueSteps: SSEStepStatusPayload[] = [];
  for (const s of stepHistory) {
    if (!uniqueSteps.some((u) => u.step === s.step)) {
      uniqueSteps.push(s);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-y border-border-soft bg-elevated px-3.5 py-2 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {uniqueSteps.map((st) => {
          const meta = STEP_SPECTRUM_META[st.step] ?? STEP_SPECTRUM_META.analyzing;
          const isCurrent = isStreaming && currentStep?.step === st.step;
          return (
            <Badge key={st.step} tone={meta.tone} className="tracking-[0.04em]">
              {isCurrent ? (
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className={cn('h-1.5 w-1.5 rounded-full', meta.dotClass)}
                />
              )}
              <span>{meta.tag}</span>
              <span className="font-sans font-normal opacity-85">
                · {st.label}
              </span>
            </Badge>
          );
        })}

        {isStreaming && uniqueSteps.length === 0 && (
          <Badge tone="spectrum-thinking" className="tracking-[0.04em]">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            <span>THINKING · {currentStep?.label ?? '智能体正在推理中'}</span>
          </Badge>
        )}

        {!isStreaming && (
          <Badge tone="spectrum-done" className="tracking-[0.04em]">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            <span>DONE · {uniqueSteps.length} STAGES</span>
          </Badge>
        )}
      </div>

      {isStreaming && onStop && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onStop}
          className="h-6 px-2 text-[11px]"
        >
          <Square className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
          停止生成
        </Button>
      )}
    </div>
  );
}

/**
 * 无套娃 1px 细线折叠制度出处溯源组（使用 Retrieval Mist Blue 光谱胶囊）
 */
export function CitationCardList({ citations }: { citations: CitationItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  if (!citations || citations.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 font-mono text-[11px] text-muted">
        <BookOpen className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
        <span>
          CITATIONS · 原文条款溯源（<span className="tabular-nums">{citations.length}</span>）
        </span>
      </div>
      <div className="divide-y divide-border-soft overflow-hidden rounded-md border border-border bg-surface">
        {citations.map((item, idx) => {
          const expanded = openIndex === idx;
          return (
            <div key={`${item.kb_doc_id}-${idx}`}>
              <button
                type="button"
                onClick={() => setOpenIndex(expanded ? null : idx)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-elevated"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge tone="spectrum-read" className="shrink-0 tabular-nums">
                    REF 0{idx + 1}
                  </Badge>
                  <span className="truncate font-medium text-primary">
                    {item.doc_title}
                  </span>
                  <span className="truncate font-mono text-[11px] text-muted">
                    {item.section_title}
                  </span>
                </div>
                {expanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" />
                )}
              </button>
              {expanded && (
                <div className="border-t border-border-soft bg-elevated px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
                  {item.snippet}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 杂志级结构化 Markdown 渲染器（舒适行宽 <=75 字，代码与数值切 JetBrains Mono）
 */
export function FormattedMarkdownText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  if (!text) {
    return null;
  }

  const lines = text.split('\n');

  const renderInline = (raw: string): ReactNode[] => {
    const tokens = raw.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={i} className="font-semibold text-primary">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={i}
            className="rounded-xs border border-border bg-subtle px-1.5 py-0.5 font-mono text-xs text-primary tabular-nums"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  type MdBlock =
    | { kind: 'line'; line: string; key: number }
    | { kind: 'table'; headers: string[]; rows: string[][]; key: number };

  const parsePipeCells = (row: string): string[] =>
    row
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());

  const isSeparatorRow = (row: string): boolean =>
    /^\|?[\s:-]+\|[\s|:-]*$/.test(row.trim()) && row.includes('-');

  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i].trim();
    const next = i + 1 < lines.length ? lines[i + 1].trim() : '';
    if (cur.startsWith('|') && cur.includes('|') && next && isSeparatorRow(next)) {
      const headers = parsePipeCells(cur);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const rTrim = lines[i].trim();
        if (!isSeparatorRow(rTrim)) {
          rows.push(parsePipeCells(rTrim));
        }
        i += 1;
      }
      blocks.push({ kind: 'table', headers, rows, key: i });
      continue;
    }
    blocks.push({ kind: 'line', line: lines[i], key: i });
    i += 1;
  }

  return (
    <div
      className={cn(
        'max-w-3xl space-y-2 text-[13.5px] leading-[1.7] text-primary',
        className,
      )}
    >
      {blocks.map((blk) => {
        if (blk.kind === 'table') {
          return (
            <div
              key={`tbl-${blk.key}`}
              className="my-2 overflow-x-auto rounded-xs border border-border bg-surface"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-subtle font-mono text-[11px] font-medium text-secondary">
                    {blk.headers.map((h, hIdx) => (
                      <th key={hIdx} className="px-3 py-2">
                        {renderInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {blk.rows.map((r, rIdx) => (
                    <tr key={rIdx} className="hover:bg-elevated">
                      {r.map((cell, cIdx) => (
                        <td
                          key={cIdx}
                          className={cn(
                            'px-3 py-2',
                            /^\d+(\.\d+)?%?$/.test(cell)
                              ? 'font-mono font-medium text-primary tabular-nums'
                              : 'text-primary',
                          )}
                        >
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        const idx = blk.key;
        const trimmed = blk.line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        if (trimmed.startsWith('## ')) {
          return (
            <h3
              key={idx}
              className="pt-2 text-[15px] font-medium tracking-[-0.01em] text-primary"
            >
              {trimmed.slice(3)}
            </h3>
          );
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={idx}
              className="pt-1.5 text-sm font-medium tracking-[-0.01em] text-primary"
            >
              {trimmed.slice(4)}
            </h4>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-border-strong bg-elevated px-3 py-2 text-xs text-secondary"
            >
              {renderInline(trimmed.slice(2))}
            </blockquote>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2.5 pl-1">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-primary" />
              <div className="min-w-0 flex-1">{renderInline(trimmed.slice(2))}</div>
            </div>
          );
        }
        const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="shrink-0 font-mono text-xs text-muted tabular-nums">
                {String(numMatch[1]).padStart(2, '0')}
              </span>
              <div className="min-w-0 flex-1">{renderInline(numMatch[2])}</div>
            </div>
          );
        }
        return <p key={idx}>{renderInline(trimmed)}</p>;
      })}
    </div>
  );
}

export function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-2xl',
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ backgroundColor: 'var(--backdrop-mask)' }}
        className="fixed inset-0 transition-opacity duration-200"
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 flex h-full w-full flex-col border-l border-border-strong bg-surface shadow-overlay',
          widthClass,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border bg-elevated px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-normal tracking-[-0.02em] text-primary">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-secondary">{subtitle}</p>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="关闭抽屉"
            className="h-8 w-8 p-0"
          >
            <X className="h-4 w-4" />
          </Button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <footer className="flex items-center justify-end gap-2 border-t border-border bg-elevated px-6 py-3">
            {footer}
          </footer>
        )}
      </aside>
    </div>
  );
}

export function ModalDialog({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ backgroundColor: 'var(--backdrop-mask)' }}
        className="fixed inset-0"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-lg border border-border-strong bg-surface shadow-overlay',
          maxWidthClass,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border bg-elevated px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-normal tracking-[-0.02em] text-primary">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs leading-relaxed text-secondary">
                {subtitle}
              </p>
            )}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="关闭弹窗"
            className="h-8 w-8 p-0"
          >
            <X className="h-4 w-4" />
          </Button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <footer className="flex items-center justify-end gap-2 border-t border-border bg-elevated px-6 py-3">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}
