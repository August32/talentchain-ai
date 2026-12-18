import { ArrowUpRight } from 'lucide-react';
import { memo, type ComponentType, type ReactNode } from 'react';
import { cn } from './utils';

/**
 * Adapted from 21st.dev Bento Activity Stats Card (MIT) for QiMai Optical Desk.
 * Interactive Bento KPI surface with top hover micro-hairline, tabular-nums readout,
 * semantic trend pill, and optional lightweight SVG sparkline/activity bars.
 */
export type BentoTone = 'accent' | 'success' | 'warning' | 'danger' | 'neutral';

const TONE_ICON_BOX: Record<BentoTone, string> = {
  accent: 'bg-accent-subtle text-accent border-border-accent',
  success: 'bg-status-success-bg text-status-success border-transparent',
  warning: 'bg-status-warning-bg text-status-warning border-transparent',
  danger: 'bg-status-danger-bg text-status-danger border-transparent',
  neutral: 'bg-elevated text-secondary border-border',
};

const TONE_VALUE_TEXT: Record<BentoTone, string> = {
  accent: 'text-primary',
  success: 'text-status-success',
  warning: 'text-status-warning',
  danger: 'text-status-danger',
  neutral: 'text-primary',
};

const TONE_STROKE_VAR: Record<BentoTone, string> = {
  accent: 'var(--accent-primary)',
  success: 'var(--status-success)',
  warning: 'var(--status-warning)',
  danger: 'var(--status-danger)',
  neutral: 'var(--text-secondary)',
};

export interface BentoStatsCardProps {
  label: string;
  value: string | number;
  unit?: string;
  hint?: string;
  badge?: string;
  tone?: BentoTone;
  icon?: ComponentType<{ className?: string }>;
  sparkline?: number[];
  bars?: number[];
  onClick?: () => void;
  footer?: ReactNode;
  className?: string;
}

function MiniSparkline({
  data,
  tone,
}: {
  data: number[];
  tone: BentoTone;
}) {
  if (data.length < 2) return null;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const w = 72;
  const h = 24;
  const points = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <polyline
        points={points}
        stroke={TONE_STROKE_VAR[tone]}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MiniActivityBars({
  data,
  tone,
}: {
  data: number[];
  tone: BentoTone;
}) {
  if (data.length === 0) return null;
  const max = Math.max(1, ...data);
  const barW = 5;
  const gap = 3;
  const w = data.length * (barW + gap) - gap;
  const h = 24;

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      {data.map((v, idx) => {
        const barH = Math.max(4, Math.round((v / max) * (h - 2)));
        return (
          <rect
            key={idx}
            x={idx * (barW + gap)}
            y={h - barH}
            width={barW}
            height={barH}
            rx={2}
            fill={TONE_STROKE_VAR[tone]}
            opacity={idx === data.length - 1 ? 0.95 : 0.45 + (idx / data.length) * 0.4}
          />
        );
      })}
    </svg>
  );
}

export const BentoStatsCard = memo(function BentoStatsCard({
  label,
  value,
  unit,
  hint,
  badge,
  tone = 'accent',
  icon: Icon,
  sparkline,
  bars,
  onClick,
  footer,
  className,
}: BentoStatsCardProps) {
  const interactive = Boolean(onClick);
  const Wrapper = interactive ? 'button' : 'div';

  return (
    <Wrapper
      type={interactive ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'bento-optical-card group flex flex-col justify-between rounded-xl border border-border bg-surface p-4 text-left shadow-island',
        interactive && 'cursor-pointer',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {Icon && (
            <span
              className={cn(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                TONE_ICON_BOX[tone],
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          )}
          <span className="truncate text-xs font-medium text-secondary">
            {label}
          </span>
        </div>
        {badge ? (
          <span
            className={cn(
              'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold',
              TONE_ICON_BOX[tone],
            )}
          >
            {badge}
          </span>
        ) : interactive ? (
          <ArrowUpRight
            className="h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent"
            aria-hidden="true"
          />
        ) : null}
      </div>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1">
            <span
              className={cn(
                'font-mono text-2xl font-bold tracking-tight tabular-nums',
                TONE_VALUE_TEXT[tone],
              )}
            >
              {value}
            </span>
            {unit && <span className="text-xs font-medium text-muted">{unit}</span>}
          </div>
          {hint && <p className="mt-1 truncate text-[11.5px] text-muted">{hint}</p>}
        </div>

        {bars && bars.length > 0 ? (
          <MiniActivityBars data={bars} tone={tone} />
        ) : sparkline && sparkline.length >= 2 ? (
          <MiniSparkline data={sparkline} tone={tone} />
        ) : null}
      </div>

      {footer && <div className="mt-3 border-t border-border pt-2.5">{footer}</div>}
    </Wrapper>
  );
});
