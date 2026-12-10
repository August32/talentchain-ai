import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './primitives';
import { cn } from './utils';

export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-busy="true"
      className={cn('animate-pulse rounded-sm bg-subtle', className)}
    />
  );
}

export interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: ReactNode;
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-11 text-center">
      <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-elevated text-muted">
        {icon ?? <Inbox className="h-4 w-4" aria-hidden="true" />}
      </div>
      <h3 className="text-sm font-medium tracking-[-0.01em] text-primary">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-secondary">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = '服务请求或智能体响应异常',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-4 rounded-sm border border-border border-l-2 border-l-status-danger bg-surface px-4 py-3.5"
    >
      <div className="flex items-start gap-2.5">
        <AlertCircle
          className="mt-0.5 h-4 w-4 shrink-0 text-status-danger"
          aria-hidden="true"
        />
        <div>
          <h3 className="text-xs font-semibold text-status-danger">{title}</h3>
          <p className="mt-0.5 text-xs text-secondary">{message}</p>
        </div>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          重试
        </Button>
      )}
    </div>
  );
}
