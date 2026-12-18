import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Square,
  X,
} from 'lucide-react';
import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, cn } from '@/components/ui';
import type { CitationItem, SSEStepStatusPayload } from '@/types';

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

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-elevated px-4 py-2.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {isStreaming ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-accent">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>{currentStep?.label ?? 'AI 智能体正在推理生成中...'}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-status-success">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>推理与安全校验已完成（共 {stepHistory.length} 步）</span>
          </span>
        )}
      </div>

      {isStreaming && onStop && (
        <Button
          variant="secondary"
          size="sm"
          onClick={onStop}
          className="h-7 px-2.5 text-xs"
        >
          <Square className="h-3 w-3 fill-current" aria-hidden="true" />
          停止生成
        </Button>
      )}
    </div>
  );
}

export function CitationCardList({ citations }: { citations: CitationItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  if (!citations || citations.length === 0) {
    return null;
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-xs font-medium text-secondary">
        <BookOpen className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
        <span>
          原文制度条款溯源（共 <span className="tabular-nums">{citations.length}</span> 处依据）
        </span>
      </div>
      <div className="space-y-1.5">
        {citations.map((item, idx) => {
          const expanded = openIndex === idx;
          return (
            <div
              key={`${item.kb_doc_id}-${idx}`}
              className="rounded-lg border border-border bg-elevated transition-colors duration-150"
            >
              <button
                type="button"
                onClick={() => setOpenIndex(expanded ? null : idx)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2 text-left text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Badge tone="accent" className="shrink-0 tabular-nums">
                    出处 {idx + 1}
                  </Badge>
                  <span className="truncate font-medium text-primary">
                    {item.doc_title}
                  </span>
                  <span className="truncate text-secondary">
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
                <div className="border-t border-border px-3 py-2.5 text-xs leading-relaxed text-secondary">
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

function parsePipeRow(line: string): string[] {
  const stripped = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return stripped.split('|').map((c) => c.trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = parsePipeRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/**
 * 轻量结构化 Markdown 渲染器（支持 ### 小标题、引用块、有序/无序列表、粗体、行内代码与 GFM 管道表格）
 */
function InlineCitation({ source, number }: { source: CitationItem; number: number }) {
  const id = useId();
  return <>
    <button type="button" popoverTarget={id} aria-label={'来源' + number + '，' + source.doc_title}
      className="mx-1 inline-flex cursor-pointer rounded-md bg-accent-subtle px-1.5 align-middle text-xs font-semibold text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent">
      来源 {number}
    </button>
    <span id={id} popover="auto" className="m-auto max-h-[60vh] w-md overflow-y-auto rounded-xl border border-border bg-surface p-5 text-left text-sm text-primary shadow-island backdrop:bg-inverse/20">
      <span className="flex items-center justify-between gap-3">
        <strong>来源 {number} · {source.doc_title}</strong>
        <button type="button" popoverTarget={id} popoverTargetAction="hide" aria-label="关闭出处" className="cursor-pointer p-1"><X className="size-4"/></button>
      </span>
      <span className="mt-2 block font-medium text-accent">{source.section_title}</span>
      <span className="mt-3 block whitespace-pre-wrap leading-relaxed text-secondary">{source.snippet}</span>
    </span>
  </>;
}

export const FormattedMarkdownText = memo(function FormattedMarkdownText({
  text,
  className,
  citations,
}: {
  text: string;
  citations?: CitationItem[] | null;
  className?: string;
}) {
  if (!text) {
    return null;
  }

  const lines = text.split('\n');

  const renderInline = (raw: string): ReactNode[] => {
    const withSources = (value: string) => citations?.length
      ? value.split(/(\[来源\s*\d+\])/g).map((piece, index) => {
          const number = Number(piece.match(/^\[来源\s*(\d+)\]$/)?.[1]);
          const source = citations[number - 1];
          return source ? <InlineCitation key={index} number={number} source={source}/> : piece;
        })
      : value;
    const tokens = raw.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return tokens.map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={i} className="font-semibold text-primary">
            {withSources(part.slice(2, -2))}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={i}
            className="rounded-sm bg-subtle px-1.5 py-0.5 font-mono text-xs text-accent tabular-nums"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <span key={i}>{withSources(part)}</span>;
    });
  };

  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      blocks.push(<div key={`sp-${i}`} className="h-1" />);
      i += 1;
      continue;
    }

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-2.5 border-border" />);
      i += 1;
      continue;
    }

    // GFM Pipe Table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1].trim().includes('|') &&
      isSeparatorRow(lines[i + 1])
    ) {
      const headers = parsePipeRow(trimmed);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|')) {
        bodyRows.push(parsePipeRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-lg border border-border bg-surface"
        >
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-elevated font-semibold text-secondary">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-elevated/70">
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className={cn(
                        'px-3 py-2 text-primary',
                        cIdx > 0 && 'font-mono tabular-nums',
                      )}
                    >
                      {renderInline(row[cIdx] ?? '-')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    if (trimmed.startsWith('### ') || trimmed.startsWith('## ')) {
      const heading = trimmed.replace(/^#{2,3}\s+/, '');
      blocks.push(
        <h4
          key={`h-${i}`}
          className="pt-1.5 text-[13.5px] font-semibold tracking-tight text-primary"
        >
          {renderInline(heading)}
        </h4>,
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="rounded-r-md border-l-2 border-accent bg-elevated px-3.5 py-2 text-xs leading-relaxed text-secondary"
        >
          {renderInline(trimmed.slice(2))}
        </blockquote>,
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      blocks.push(
        <div key={`ul-${i}`} className="flex items-start gap-2 pl-1">
          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
          <div className="min-w-0 flex-1">{renderInline(trimmed.slice(2))}</div>
        </div>,
      );
      i += 1;
      continue;
    }

    const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
    if (numMatch) {
      blocks.push(
        <div key={`ol-${i}`} className="flex items-start gap-2 pl-1">
          <span className="mt-0.5 shrink-0 font-mono text-xs font-semibold text-accent tabular-nums">
            {numMatch[1].padStart(2, '0')}.
          </span>
          <div className="min-w-0 flex-1">{renderInline(numMatch[2])}</div>
        </div>,
      );
      i += 1;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-secondary">
        {renderInline(trimmed)}
      </p>,
    );
    i += 1;
  }

  return (
    <div
      className={cn(
        'max-w-3xl space-y-2 text-[13.5px] leading-relaxed text-primary',
        className,
      )}
    >
      {blocks}
    </div>
  );
});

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
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  // Keep one stable keydown listener per open cycle so re-renders never drop Escape.
  useLayoutEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const dialogs = document.querySelectorAll('[role="dialog"]');
        if (dialogs.item(dialogs.length - 1) === dialogRef.current) onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end p-3">
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ backgroundColor: 'var(--backdrop-mask)' }}
        className="fixed inset-0 backdrop-blur-[2px] transition-opacity duration-200"
      />
      <aside
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 flex h-full w-full flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-overlay',
          widthClass,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-primary">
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
          <footer className="flex items-center justify-end gap-2.5 border-t border-border bg-elevated px-6 py-3.5">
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
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => {
    onCloseRef.current = onClose;
  });
  useLayoutEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        aria-hidden="true"
        onClick={onClose}
        style={{ backgroundColor: 'var(--backdrop-mask)' }}
        className="fixed inset-0 backdrop-blur-[2px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn(
          'relative z-10 flex max-h-[88vh] w-full flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-overlay',
          maxWidthClass,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-primary">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 text-xs text-secondary">{subtitle}</p>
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
          <footer className="flex items-center justify-end gap-2.5 border-t border-border bg-elevated px-6 py-3.5">
            {footer}
          </footer>
        )}
      </div>
    </div>
  );
}
