import { useId } from 'react';
import { cn } from '@/components/ui/utils';

export interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * 启脉（QiMai）App-Icon 级原创 SVG 图形 Logo：
 * 三阶跃升能量柱（L1→L5 人才成长阶梯）+ 启明星光，全部色值引用 tokens.css 语义变量。
 */
export function BrandLogo({ size = 36, className }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `qm-bg-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      aria-hidden="true"
      className={cn(
        'shrink-0 rounded-md shadow-icon transition-transform duration-300 ease-out group-hover:scale-105 group-hover:-rotate-2',
        className,
      )}
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="0"
          y1="0"
          x2="44"
          y2="44"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--logo-grad-start)" />
          <stop offset="55%" stopColor="var(--logo-grad-mid)" />
          <stop offset="100%" stopColor="var(--logo-grad-end)" />
        </linearGradient>
      </defs>

      <rect width="44" height="44" rx="10" fill={`url(#${bgId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="42.5"
        height="42.5"
        rx="9.25"
        stroke="var(--brand-rim)"
        strokeWidth="1.2"
      />

      {/* 三阶跃升能量柱（象征人才梯队 L1→L5 持续成长） */}
      <rect
        x="11"
        y="24"
        width="5.2"
        height="10"
        rx="2.6"
        fill="var(--brand-bar-low)"
      />
      <rect
        x="19.4"
        y="18"
        width="5.2"
        height="16"
        rx="2.6"
        fill="var(--brand-bar-mid)"
      />
      <rect
        x="27.8"
        y="12"
        width="5.2"
        height="22"
        rx="2.6"
        fill="var(--text-on-accent)"
      />

      {/* 左上启明星光（AI 智能激活脉络） */}
      <path
        d="M13.5 11L14.8 14L17.8 15.3L14.8 16.6L13.5 19.6L12.2 16.6L9.2 15.3L12.2 14L13.5 11Z"
        fill="var(--brand-link-end)"
      />
    </svg>
  );
}
