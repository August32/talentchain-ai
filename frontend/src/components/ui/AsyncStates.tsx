import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './primitives';
import { cn } from './utils';

export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-busy="true"
      className={cn('animate-pulse rounded-md bg-subtle', className)}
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
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-elevated px-6 py-12 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-md bg-subtle text-secondary">
        {icon ?? <Inbox className="h-5 w-5" aria-hidden="true" />}
      </div>
      <h3 className="text-sm font-semibold text-primary">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-secondary">{description}</p>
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
  title = '数据加载或 AI 服务响应异常',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center rounded-lg border border-border bg-status-danger-bg px-6 py-8 text-center"
    >
      <AlertCircle className="mb-2 h-5 w-5 text-status-danger" aria-hidden="true" />
      <h3 className="text-sm font-semibold text-status-danger">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-secondary">{message}</p>
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          重新尝试
        </Button>
      )}
    </div>
  );
}
