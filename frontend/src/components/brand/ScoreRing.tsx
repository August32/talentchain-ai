import { motion } from 'motion/react';
import { useId } from 'react';
import { cn } from '@/components/ui/utils';

export interface ScoreRingProps {
  score: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
  suffix?: string;
  className?: string;
}

/**
 * 光学钴蓝渐变圆环得分指示器（100% CSS 语义变量 + SVG 路径绘制入场动画）
 */
export function ScoreRing({
  score,
  size = 64,
  strokeWidth = 5.5,
  label,
  suffix,
  className,
}: ScoreRingProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `score-ring-${uid}`;
  const clamped = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference * (1 - clamped / 100);
  const displayScore = Number.isInteger(clamped)
    ? String(clamped)
    : clamped.toFixed(1);

  return (
    <div
      className={cn(
        'relative inline-flex shrink-0 flex-col items-center justify-center',
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--brand-grad-start)" />
            <stop offset="55%" stopColor="var(--brand-grad-mid)" />
            <stop offset="100%" stopColor="var(--accent-cyan)" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--bg-subtle)"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={`url(#${gradId})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: targetOffset }}
          transition={{ duration: 0.85, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span
          className={cn(
            'font-mono leading-none font-bold text-primary tabular-nums',
            size >= 68 ? 'text-[17px]' : size >= 56 ? 'text-[15px]' : 'text-[12.5px]',
          )}
        >
          {displayScore}
          {suffix && (
            <span className="ml-0.5 text-[10px] font-medium text-muted">
              {suffix}
            </span>
          )}
        </span>
        {label && (
          <span className="mt-0.5 text-[9.5px] font-medium text-muted">
            {label}
          </span>
        )}
      </div>
    </div>
  );
}
