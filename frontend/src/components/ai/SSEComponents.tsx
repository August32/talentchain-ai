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
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-subtle px-3.5 py-2 text-xs">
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
        <span>原文制度条款溯源（共 <span className="tabular-nums">{citations.length}</span> 处依据）</span>
      </div>
      <div className="space-y-1.5">
        {citations.map((item, idx) => {
          const expanded = openIndex === idx;
          return (
            <div
              key={`${item.kb_doc_id}-${idx}`}
              className="rounded-md border border-border bg-elevated transition-colors duration-150"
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

/**
 * 轻量结构化 Markdown 渲染器（控制舒适行宽 <=78 字，支持 ### 小标题、有序/无序列表、粗体与行内代码）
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
            className="rounded-sm bg-subtle px-1.5 py-0.5 font-mono text-xs text-accent tabular-nums"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <div
      className={cn(
        'max-w-3xl space-y-2 text-sm leading-relaxed text-primary',
        className,
      )}
    >
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1" />;
        }
        if (trimmed.startsWith('### ')) {
          return (
            <h4
              key={idx}
              className="pt-1 text-sm font-semibold tracking-tight text-primary"
            >
              {trimmed.slice(4)}
            </h4>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote
              key={idx}
              className="rounded-r-md border-l-2 border-accent bg-elevated px-3 py-2 text-xs text-secondary"
            >
              {renderInline(trimmed.slice(2))}
            </blockquote>
          );
        }
        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <div className="min-w-0 flex-1">{renderInline(trimmed.slice(2))}</div>
            </div>
          );
        }
        const numMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="shrink-0 font-mono text-xs font-semibold text-accent tabular-nums">
                {numMatch[1]}.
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
          'relative z-10 flex h-full w-full flex-col border-l border-border bg-surface shadow-overlay',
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
          'relative z-10 flex max-h-[88vh] w-full flex-col rounded-lg border border-border bg-surface shadow-overlay',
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
