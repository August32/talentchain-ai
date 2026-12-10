import { Loader2 } from 'lucide-react';
import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { cn } from './utils';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'btn-optical-primary text-on-accent border border-transparent active:scale-[0.98]',
  secondary:
    'bg-surface text-primary border border-border hover:bg-elevated hover:border-border-strong shadow-xs active:scale-[0.98]',
  ghost:
    'bg-transparent text-secondary hover:bg-subtle hover:text-primary border border-transparent active:scale-[0.98]',
  destructive:
    'bg-status-danger text-on-accent hover:opacity-90 border border-transparent active:scale-[0.98]',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-9 px-4 text-sm',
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
        'inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium transition-all duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50',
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

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-xl border border-border bg-surface p-5 text-primary shadow-island',
        className,
      )}
      {...props}
    />
  );
}

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-subtle text-secondary border-transparent',
  accent: 'bg-accent-subtle text-accent border-transparent',
  success: 'bg-status-success-bg text-status-success border-transparent',
  warning: 'bg-status-warning-bg text-status-warning border-transparent',
  danger: 'bg-status-danger-bg text-status-danger border-transparent',
};

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

export function Badge({ className, tone = 'neutral', ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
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
        'h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-primary placeholder:text-muted transition-all duration-150 hover:border-border-strong focus:border-border-accent focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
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
        'min-h-24 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-primary placeholder:text-muted transition-all duration-150 hover:border-border-strong focus:border-border-accent focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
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
        'h-9 rounded-md border border-border bg-surface px-3 text-sm text-primary transition-all duration-150 hover:border-border-strong focus:border-border-accent focus:outline-none disabled:cursor-not-allowed disabled:bg-subtle',
        className,
      )}
      {...props}
    />
  );
}
