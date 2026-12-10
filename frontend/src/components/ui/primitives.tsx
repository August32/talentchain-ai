import { Loader2 } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from './utils';

export type ButtonVariant =
  | 'primary'
  | 'ink'
  | 'secondary'
  | 'ghost'
  | 'destructive';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-on-accent hover:bg-accent-hover border border-transparent active:translate-y-[0.5px]',
  ink: 'bg-ink-solid text-canvas hover:bg-ink-solid-hover border border-transparent active:translate-y-[0.5px]',
  secondary:
    'bg-surface text-primary border border-border-strong hover:bg-subtle active:translate-y-[0.5px]',
  ghost:
    'bg-transparent text-secondary hover:bg-subtle hover:text-primary border border-transparent',
  destructive:
    'bg-status-danger text-on-accent hover:opacity-90 border border-transparent active:translate-y-[0.5px]',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-2.5 text-xs',
  md: 'h-9 px-3.5 text-[13px]',
};

export function Button({
  className,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-sm font-medium transition-all duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

/**
 * 一级纸页工作容器（遵循 Cursor hairline-only depth：纯白纸面 + 1px 暖灰边线，零阴影）
 */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-surface p-5 text-primary',
        className,
      )}
      {...props}
    />
  );
}

/**
 * Cursor 杂志风页面头部（JetBrains Mono 智能体轨迹眉题 + Weight 400 负字距大标题）
 */
export function PageHeader({
  trace,
  title,
  subtitle,
  actions,
}: {
  trace: string;
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-2 font-mono text-[11px] tracking-[0.03em] text-muted">
          <span
            aria-hidden="true"
            className="inline-block h-1.5 w-1.5 rounded-full bg-accent"
          />
          <span className="truncate">{trace}</span>
        </div>
        <h1 className="editorial-display text-[25px] font-normal tracking-[-0.026em] text-primary">
          {title}
        </h1>
        {subtitle && (
          <div className="max-w-3xl text-[13px] leading-relaxed text-secondary">
            {subtitle}
          </div>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

export type BadgeTone =
  | 'neutral'
  | 'accent'
  | 'signal'
  | 'success'
  | 'warning'
  | 'danger'
  | 'spectrum-thinking'
  | 'spectrum-read'
  | 'spectrum-edit'
  | 'spectrum-grep'
  | 'spectrum-done';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-subtle text-secondary border-border rounded-xs',
  // Cursor 克制原则：常规 accent 标签使用暖石底深墨字，绝不滥涂橙色
  accent: 'bg-subtle text-primary border-border-strong font-mono rounded-xs',
  signal: 'bg-accent-subtle text-accent border-accent/25 font-mono rounded-xs',
  success: 'bg-status-success-bg text-status-success border-transparent rounded-xs',
  warning: 'bg-status-warning-bg text-status-warning border-transparent rounded-xs',
  danger: 'bg-status-danger-bg text-status-danger border-transparent rounded-xs',
  'spectrum-thinking':
    'bg-spectrum-thinking-bg text-spectrum-thinking-ink border-spectrum-thinking/50 font-mono rounded-full px-2.5',
  'spectrum-read':
    'bg-spectrum-read-bg text-spectrum-read-ink border-spectrum-read/50 font-mono rounded-full px-2.5',
  'spectrum-edit':
    'bg-spectrum-edit-bg text-spectrum-edit-ink border-spectrum-edit/50 font-mono rounded-full px-2.5',
  'spectrum-grep':
    'bg-spectrum-grep-bg text-spectrum-grep-ink border-spectrum-grep/50 font-mono rounded-full px-2.5',
  'spectrum-done':
    'bg-spectrum-done-bg text-spectrum-done-ink border-spectrum-done/50 font-mono rounded-full px-2.5',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 border px-1.5 py-0.5 text-[11px] font-medium leading-tight',
        BADGE_TONES[tone],
        className,
      )}
      {...props}
    />
  );
}

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-9 w-full rounded-sm border border-border bg-surface px-3 text-[13px] text-primary placeholder:text-muted transition-colors duration-150 hover:border-border-strong focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
        className,
      )}
      {...props}
    />
  );
}

export function Textarea({
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'min-h-24 w-full rounded-sm border border-border bg-surface px-3 py-2 text-[13px] leading-relaxed text-primary placeholder:text-muted transition-colors duration-150 hover:border-border-strong focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
        className,
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-9 rounded-sm border border-border bg-surface px-3 text-[13px] text-primary transition-colors duration-150 hover:border-border-strong focus:border-primary focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
        className,
      )}
      {...props}
    />
  );
}
