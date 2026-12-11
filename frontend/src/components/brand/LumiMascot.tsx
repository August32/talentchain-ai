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
 * 启脉（QiMai）专属光学吉祥物「智羽小枭」：
 * AI 光学猫头鹰造型（智慧伯乐 · 锐利识才），胸口呼应启脉三阶脉冲徽章，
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
  const gradId = `owl-grad-${uid}`;
  const bodyId = `owl-body-${uid}`;
  const visorId = `owl-visor-${uid}`;
  const eyeId = `owl-eye-${uid}`;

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
            id={gradId}
            x1="24"
            y1="20"
            x2="96"
            y2="100"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--logo-grad-start)" />
            <stop offset="55%" stopColor="var(--logo-grad-mid)" />
            <stop offset="100%" stopColor="var(--logo-grad-end)" />
          </linearGradient>
          <linearGradient
            id={bodyId}
            x1="60"
            y1="24"
            x2="60"
            y2="98"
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
            y2="68"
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

        {/* 外层光学洞察轨道环 */}
        {showHalo && (
          <g className="lumi-halo">
            <circle
              cx="60"
              cy="60"
              r="49"
              stroke={`url(#${gradId})`}
              strokeWidth="1.6"
              strokeDasharray="16 8 4 8"
              strokeLinecap="round"
            />
            <circle cx="109" cy="60" r="3" fill="var(--lumi-eye-outer)" />
            <circle cx="22" cy="28" r="2.4" fill="var(--logo-grad-end)" />
          </g>
        )}

        {/* 庆祝态启明星芒 */}
        <g className="lumi-sparks">
          <path
            d="M98 20L100 25L105 27L100 29L98 34L96 29L91 27L96 25L98 20Z"
            fill="var(--logo-grad-mid)"
          />
          <path
            d="M21 80L22.5 84L26.5 85.5L22.5 87L21 91L19.5 87L15.5 85.5L19.5 84L21 80Z"
            fill="var(--logo-grad-end)"
          />
          <circle cx="99" cy="84" r="3" fill="var(--lumi-eye-outer)" />
        </g>

        {/* 智羽小枭活体主体 */}
        <g className="lumi-body">
          {/* 左右灵动小翅膀 */}
          <path
            className="lumi-wing-l"
            d="M32 58C20 62 18 76 26 84C31 80 34 72 34 64Z"
            fill={`url(#${gradId})`}
          />
          <path
            className="lumi-wing-r"
            d="M88 58C100 62 102 76 94 84C89 80 86 72 86 64Z"
            fill={`url(#${gradId})`}
          />

          {/* 标志性耳羽簇 */}
          <path
            d="M36 35L30 19L46 28Z"
            fill={`url(#${gradId})`}
            strokeLinejoin="round"
          />
          <path
            d="M84 35L90 19L74 28Z"
            fill={`url(#${gradId})`}
            strokeLinejoin="round"
          />

          {/* 陶瓷白圆润水滴身躯 */}
          <path
            d="M32 56C32 37 44 26 60 26C76 26 88 37 88 56C88 80 77 95 60 95C43 95 32 80 32 56Z"
            fill={`url(#${bodyId})`}
            stroke="var(--owl-stroke)"
            strokeWidth="1.6"
          />

          {/* 额头蓝青羽冠 */}
          <path
            d="M40 34C48 27 72 27 80 34C73 41 67 43 60 40C53 43 47 41 40 34Z"
            fill={`url(#${gradId})`}
          />
          {/* 顶部微高光 */}
          <path
            d="M50 30.5H70"
            stroke="var(--brand-rim)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* 双眼光学面框 */}
          <circle cx="48" cy="54" r="11.5" fill={`url(#${visorId})`} />
          <circle cx="72" cy="54" r="11.5" fill={`url(#${visorId})`} />
          <rect x="48" y="45" width="24" height="18" fill={`url(#${visorId})`} />
          <path
            d="M42 46.5C45 44.5 49 44.5 52 45.5"
            stroke="var(--lumi-visor-sheen)"
            strokeWidth="1.8"
            strokeLinecap="round"
          />

          {/* 灵动星眸与笑眼 */}
          <g className="lumi-eye-group">
            <g className="lumi-eye-pill">
              <circle cx="48" cy="54" r="5.5" fill={`url(#${eyeId})`} />
              <circle cx="72" cy="54" r="5.5" fill={`url(#${eyeId})`} />
              <circle cx="46.2" cy="52" r="2" fill="var(--text-on-accent)" />
              <circle cx="70.2" cy="52" r="2" fill="var(--text-on-accent)" />
            </g>
            <path
              className="lumi-eye-happy"
              d="M43 55.5C45 50.5 51 50.5 53 55.5"
              stroke="var(--lumi-eye-core)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              className="lumi-eye-happy"
              d="M67 55.5C69 50.5 75 50.5 77 55.5"
              stroke="var(--lumi-eye-core)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </g>

          {/* 暖琥珀精致小喙 */}
          <path d="M56.5 63.5L60 68.5L63.5 63.5Z" fill="var(--owl-beak)" />

          {/* 胸口启脉三阶脉冲徽章（待机常驻） */}
          <rect
            x="52.5"
            y="79"
            width="3.5"
            height="6"
            rx="1.75"
            fill="var(--owl-stroke)"
          />
          <rect
            x="58.25"
            y="76"
            width="3.5"
            height="9"
            rx="1.75"
            fill="var(--logo-grad-mid)"
          />
          <rect
            x="64"
            y="73"
            width="3.5"
            height="12"
            rx="1.75"
            fill="var(--logo-grad-end)"
          />

          {/* 流式播报态声波律动 */}
          <g className="lumi-wave">
            <rect
              x="52.5"
              y="79"
              width="3.5"
              height="6"
              rx="1.75"
              fill="var(--logo-grad-start)"
            />
            <rect
              x="58.25"
              y="75"
              width="3.5"
              height="10"
              rx="1.75"
              fill="var(--logo-grad-mid)"
            />
            <rect
              x="64"
              y="73"
              width="3.5"
              height="12"
              rx="1.75"
              fill="var(--logo-grad-end)"
            />
          </g>
        </g>

        {/* 空态 / 护栏温和问号气泡 */}
        <g className="lumi-qmark">
          <circle
            cx="96"
            cy="28"
            r="10.5"
            fill="var(--status-warning-bg)"
            stroke="var(--status-warning)"
            strokeWidth="1.4"
          />
          <text
            x="96"
            y="32.5"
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
