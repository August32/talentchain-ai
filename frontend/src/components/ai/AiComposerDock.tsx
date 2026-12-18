import {
  ArrowUp,
  CheckCircle2,
  Clock,
  Loader2,
  Sparkles,
  Square,
} from 'lucide-react';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { Button, cn } from '@/components/ui';
import type { SSEStepStatusPayload } from '@/types';

/**
 * Adapted from Kokonut UI AI Loading & AI Input Search (MIT) for QiMai Optical Desk.
 * - AiStepLoader: real-time multi-step agent progress with live elapsed seconds counter.
 * - AiInputSearch: crisp single-line adaptive composer with integrated scope/action pills.
 */
export function AiStepLoader({
  currentStep,
  stepHistory,
  isStreaming,
  onStop,
  className,
}: {
  currentStep: SSEStepStatusPayload | null;
  stepHistory: SSEStepStatusPayload[];
  isStreaming: boolean;
  onStop?: () => void;
  className?: string;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!isStreaming) return;
    const started = Date.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(Date.now() - started);
    }, 200);
    return () => window.clearInterval(id);
  }, [isStreaming]);

  if (!isStreaming && stepHistory.length === 0) {
    return null;
  }

  const secondsText = `${(elapsedMs / 1000).toFixed(1)}s`;

  return (
    <div
      className={cn(
        'rounded-xl border border-border bg-elevated/90 px-3.5 py-2.5 text-xs',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {isStreaming ? (
            <>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent-subtle text-accent">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              </span>
              <span className="truncate font-semibold text-accent">
                {currentStep?.label ?? '青脉小呱正在检索与安全推理中...'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 font-mono text-[10.5px] text-muted tabular-nums">
                <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                {secondsText}
              </span>
            </>
          ) : (
            <>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-status-success-bg text-status-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="font-semibold text-status-success">
                推理与权限校验已完成（{stepHistory.length} 步）
              </span>
            </>
          )}
        </div>

        {isStreaming && onStop && (
          <Button
            variant="secondary"
            size="sm"
            onClick={onStop}
            className="h-7 px-2.5 text-xs text-status-danger"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            停止生成
          </Button>
        )}
      </div>

      {stepHistory.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2">
          {stepHistory.map((step, idx) => {
            const isCurrent = isStreaming && idx === stepHistory.length - 1;
            return (
              <span
                key={`${step.step}-${idx}`}
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
                  isCurrent
                    ? 'border-border-accent bg-accent-subtle font-medium text-accent'
                    : 'border-border bg-surface text-secondary',
                )}
              >
                {isCurrent ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                ) : (
                  <CheckCircle2 className="h-3 w-3 text-status-success" />
                )}
                <span>{step.label}</span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export interface AiInputSearchProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  loading?: boolean;
  disabled?: boolean;
  placeholder?: string;
  submitLabel?: string;
  helperText?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  leadingSlot?: ReactNode;
  chipsSlot?: ReactNode;
  className?: string;
}

export function AiInputSearch({
  value,
  onChange,
  onSubmit,
  onStop,
  loading = false,
  disabled = false,
  placeholder = '输入自然语言问题，按 Enter 立即发送...',
  submitLabel = '发送',
  helperText,
  inputRef,
  leadingSlot,
  chipsSlot,
  className,
}: AiInputSearchProps) {
  const canSend = value.trim().length > 0 && !loading && !disabled;

  return (
    <div
      className={cn(
        'rounded-2xl border border-border bg-surface p-2 shadow-island transition-all duration-150 focus-within:border-border-accent focus-within:shadow-float',
        className,
      )}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) onSubmit();
        }}
        className="flex items-center gap-2"
      >
        {leadingSlot ?? (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent-subtle text-accent">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
        <input
          ref={inputRef}
          type="text"
          value={value}
          disabled={loading || disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-primary placeholder:text-muted focus:outline-none disabled:opacity-60"
        />
        {loading && onStop ? (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-status-danger-bg px-3 text-xs font-semibold text-status-danger transition-colors hover:bg-status-danger hover:text-on-accent"
          >
            <Square className="h-3 w-3 fill-current" aria-hidden="true" />
            停止
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label={submitLabel}
            className={cn(
              'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all duration-150 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45',
              canSend
                ? 'btn-optical-primary text-on-accent'
                : 'border border-border bg-elevated text-muted',
            )}
          >
            <span>{submitLabel}</span>
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </form>

      {(chipsSlot || helperText) && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-1 pt-2">
          <div className="flex flex-wrap items-center gap-1.5">{chipsSlot}</div>
          {helperText && (
            <span className="text-[11px] text-muted">{helperText}</span>
          )}
        </div>
      )}
    </div>
  );
}
