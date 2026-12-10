import { useId } from 'react';
import { cn } from '@/components/ui/utils';

export interface BrandLogoProps {
  size?: number;
  className?: string;
}

/**
 * TalentChain App-Icon 级原创 SVG 图形 Logo：
 * 双交织链环 + 中心光学四芒晶核，全部色值引用 tokens.css 语义变量。
 */
export function BrandLogo({ size = 36, className }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `tc-bg-${uid}`;
  const linkId = `tc-link-${uid}`;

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
          <stop offset="0%" stopColor="var(--brand-grad-start)" />
          <stop offset="55%" stopColor="var(--brand-grad-mid)" />
          <stop offset="100%" stopColor="var(--brand-grad-end)" />
        </linearGradient>
        <linearGradient
          id={linkId}
          x1="10"
          y1="10"
          x2="34"
          y2="34"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="var(--brand-link-start)" />
          <stop offset="100%" stopColor="var(--brand-link-end)" />
        </linearGradient>
      </defs>

      <rect width="44" height="44" rx="12" fill={`url(#${bgId})`} />
      <rect
        x="0.75"
        y="0.75"
        width="42.5"
        height="42.5"
        rx="11.25"
        stroke="var(--brand-rim)"
        strokeWidth="1.2"
      />
      {/* 交织双链环 */}
      <path
        d="M16.5 24.5L13.5 21.5C11.3 19.3 11.3 15.7 13.5 13.5C15.7 11.3 19.3 11.3 21.5 13.5L24.5 16.5"
        stroke={`url(#${linkId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M27.5 19.5L30.5 22.5C32.7 24.7 32.7 28.3 30.5 30.5C28.3 32.7 24.7 32.7 22.5 30.5L19.5 27.5"
        stroke={`url(#${linkId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {/* 中心四芒光学晶核 */}
      <path
        d="M22 15.5L23.7 20.3L28.5 22L23.7 23.7L22 28.5L20.3 23.7L15.5 22L20.3 20.3L22 15.5Z"
        fill="var(--text-on-accent)"
      />
    </svg>
  );
}
