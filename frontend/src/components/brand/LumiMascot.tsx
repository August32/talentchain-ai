import { useId } from 'react';
import { cn } from '@/components/ui/utils';

export type LumiState = 'idle' | 'thinking' | 'streaming' | 'celebrate' | 'empty';

export interface LumiMascotProps {
  state?: LumiState;
  size?: number;
  className?: string;
  showHalo?: boolean;
}

/**
 * TalentChain 专属光学几何小精灵「链灵 Lumi」：
 * 支持 idle / thinking / streaming / celebrate / empty 五态活体动画。
 * 100% 读取 tokens.css 语义变量，零硬编码色值。
 */
export function LumiMascot({
  state = 'idle',
  size = 48,
  className,
  showHalo = true,
}: LumiMascotProps) {
  const uid = useId().replace(/:/g, '');
  const haloId = `lumi-halo-${uid}`;
  const shellId = `lumi-shell-${uid}`;
  const visorId = `lumi-visor-${uid}`;
  const eyeId = `lumi-eye-${uid}`;

  return (
    <span
      data-lumi-state={state}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 120 120"
        fill="none"
        className="overflow-visible"
      >
        <defs>
          <linearGradient
            id={haloId}
            x1="12"
            y1="12"
            x2="108"
            y2="108"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--lumi-halo-start)" />
            <stop offset="52%" stopColor="var(--lumi-halo-mid)" />
            <stop offset="100%" stopColor="var(--lumi-halo-end)" />
          </linearGradient>
          <linearGradient
            id={shellId}
            x1="28"
            y1="24"
            x2="92"
            y2="96"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--lumi-shell-start)" />
            <stop offset="100%" stopColor="var(--lumi-shell-end)" />
          </linearGradient>
          <linearGradient
            id={visorId}
            x1="36"
            y1="42"
            x2="84"
            y2="78"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--lumi-visor-start)" />
            <stop offset="100%" stopColor="var(--lumi-visor-end)" />
          </linearGradient>
          <radialGradient id={eyeId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--lumi-eye-core)" />
            <stop offset="100%" stopColor="var(--lumi-eye-outer)" />
          </radialGradient>
        </defs>

        {/* 外层光学轨道环 */}
        {showHalo && (
          <g className="lumi-halo">
            <circle
              cx="60"
              cy="60"
              r="47"
              stroke={`url(#${haloId})`}
              strokeWidth="1.8"
              strokeDasharray="18 8 4 8"
              strokeLinecap="round"
            />
            <circle cx="107" cy="60" r="3.4" fill="var(--lumi-eye-outer)" />
            <circle cx="23" cy="30" r="2.4" fill="var(--accent-primary)" />
          </g>
        )}

        {/* 完成态微星芒 */}
        <g className="lumi-sparks">
          <path
            d="M96 22L98 27L103 29L98 31L96 36L94 31L89 29L94 27L96 22Z"
            fill="var(--accent-primary)"
          />
          <path
            d="M22 80L23.5 84L27.5 85.5L23.5 87L22 91L20.5 87L16.5 85.5L20.5 84L22 80Z"
            fill="var(--accent-cyan)"
          />
          <circle cx="98" cy="84" r="3" fill="var(--lumi-eye-outer)" />
        </g>

        {/* 几何主体 */}
        <g className="lumi-body">
          {/* 顶部菱形光学天线 */}
          <path
            d="M60 18L63.8 24.2L60 28L56.2 24.2L60 18Z"
            fill={`url(#${haloId})`}
          />
          {/* 圆润方体外壳 */}
          <rect
            x="26"
            y="29"
            width="68"
            height="62"
            rx="24"
            fill={`url(#${shellId})`}
            stroke="var(--lumi-shell-stroke)"
            strokeWidth="1.6"
          />
          {/* 顶部光学高光 */}
          <path
            d="M42 33.5H78"
            stroke="var(--brand-link-start)"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          {/* 深海墨光学面罩 */}
          <rect
            x="36"
            y="42"
            width="48"
            height="34"
            rx="14"
            fill={`url(#${visorId})`}
          />
          {/* 面罩微反光 */}
          <path
            d="M44 46.5H62"
            stroke="var(--lumi-visor-sheen)"
            strokeWidth="2"
            strokeLinecap="round"
          />

          {/* 灵动双眼 */}
          <g className="lumi-eye-group">
            <rect
              className="lumi-eye-pill"
              x="46.5"
              y="53"
              width="7"
              height="12"
              rx="3.5"
              fill={`url(#${eyeId})`}
            />
            <rect
              className="lumi-eye-pill"
              x="66.5"
              y="53"
              width="7"
              height="12"
              rx="3.5"
              fill={`url(#${eyeId})`}
            />
            <path
              className="lumi-eye-happy"
              d="M45 60C46.5 55 52.5 55 54 60"
              stroke="var(--lumi-eye-core)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              className="lumi-eye-happy"
              d="M66 60C67.5 55 73.5 55 75 60"
              stroke="var(--lumi-eye-core)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </g>

          {/* 播报态声波微律动 */}
          <g className="lumi-wave">
            <rect x="53" y="81" width="3" height="6" rx="1.5" fill="var(--accent-primary)" />
            <rect x="58.5" y="79" width="3" height="8" rx="1.5" fill="var(--accent-cyan)" />
            <rect x="64" y="81" width="3" height="6" rx="1.5" fill="var(--accent-primary)" />
          </g>
        </g>

        {/* 空态 / 拦截温和问号气泡 */}
        <g className="lumi-qmark">
          <circle
            cx="95"
            cy="30"
            r="10.5"
            fill="var(--status-warning-bg)"
            stroke="var(--status-warning)"
            strokeWidth="1.4"
          />
          <text
            x="95"
            y="34.5"
            textAnchor="middle"
            fontSize="12"
            fontWeight="700"
            fill="var(--status-warning)"
          >
            ?
          </text>
        </g>
      </svg>
    </span>
  );
}
