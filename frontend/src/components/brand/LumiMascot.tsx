import { Suspense, lazy, memo, useId } from 'react';
import type { FrogMascotState } from '@/components/brand/FrogMascot3D';
import { cn } from '@/components/ui/utils';

const LazyFrogMascot3D = lazy(() =>
  import('@/components/brand/FrogMascot3D').then((m) => ({
    default: m.FrogMascot,
  })),
);

export type LumiState = 'idle' | 'thinking' | 'streaming' | 'celebrate' | 'empty';

export interface LumiMascotProps {
  state?: LumiState;
  size?: number;
  className?: string;
  showHalo?: boolean;
  showTag?: boolean;
  followPointer?: boolean;
}

const STATE_MAP: Record<LumiState, FrogMascotState> = {
  idle: 'idle',
  thinking: 'thinking',
  streaming: 'working',
  celebrate: 'done',
  empty: 'limit',
};

/**
 * 轻量纯 SVG 5 态青脉小呱（<=64px 或 3D 加载兜底用）：
 * 零 WebGL 上下文开销、100% 绑定 tokens.css 语义变量，支持 5 态独立表情与微动效。
 */
const LightweightLumiSvg = memo(function LightweightLumiSvg({
  state,
  size,
  showHalo,
}: {
  state: LumiState;
  size: number;
  showHalo: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const bodyGradId = `lumi-body-${uid}`;
  const sheenGradId = `lumi-sheen-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      role="img"
      aria-label="青脉小呱 AI 助手"
      className="block shrink-0 overflow-visible"
    >
      <defs>
        <linearGradient id={bodyGradId} x1="50%" y1="12%" x2="50%" y2="92%">
          <stop offset="0%" stopColor="var(--frog-top)" />
          <stop offset="56%" stopColor="var(--frog-mid)" />
          <stop offset="100%" stopColor="var(--frog-low)" />
        </linearGradient>
        <radialGradient id={sheenGradId} cx="38%" cy="28%" r="48%">
          <stop offset="0%" stopColor="var(--frog-sheen)" stopOpacity="0.92" />
          <stop offset="100%" stopColor="var(--frog-sheen)" stopOpacity="0" />
        </radialGradient>
      </defs>

      {showHalo && (
        <circle
          cx="60"
          cy="62"
          r="48"
          fill="var(--accent-subtle)"
          className="lumi-halo"
        />
      )}

      {/* 地面投影 */}
      <ellipse cx="60" cy="100" rx="28" ry="6" fill="var(--lumi-ground-shadow)" />

      {/* 青脉小呱主体 */}
      <g className="lumi-body">
        {/* 眼窝双拱顶 */}
        <circle cx="42" cy="40" r="14" fill={`url(#${bodyGradId})`} />
        <circle cx="78" cy="40" r="14" fill={`url(#${bodyGradId})`} />
        {/* 胖圆软胶身体 */}
        <ellipse cx="60" cy="68" rx="37" ry="29" fill={`url(#${bodyGradId})`} />
        {/* 哑光顶光高光 */}
        <ellipse cx="52" cy="54" rx="24" ry="16" fill={`url(#${sheenGradId})`} />

        {/* 常态圆润双眸 */}
        <g className="lumi-eye-pill">
          <ellipse cx="42" cy="43" rx="4.5" ry="5.5" fill="var(--frog-ink)" />
          <ellipse cx="78" cy="43" rx="4.5" ry="5.5" fill="var(--frog-ink)" />
          <circle cx="40.5" cy="40.8" r="1.6" fill="var(--frog-white)" />
          <circle cx="76.5" cy="40.8" r="1.6" fill="var(--frog-white)" />
        </g>

        {/* 思考眯眼态 */}
        <g className="lumi-eye-squint">
          <path
            d="M36 44 Q42 40 48 44"
            stroke="var(--frog-ink)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M72 44 Q78 40 84 44"
            stroke="var(--frog-ink)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </g>

        {/* 开心弯月眼 */}
        <g className="lumi-eye-happy">
          <path
            d="M36 45 Q42 36 48 45"
            stroke="var(--frog-ink)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M72 45 Q78 36 84 45"
            stroke="var(--frog-ink)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </g>

        {/* 微笑嘴弧 */}
        <path
          d={
            state === 'empty'
              ? 'M52 72 Q60 68 68 72'
              : state === 'celebrate'
                ? 'M49 66 Q60 76 71 66'
                : 'M51 67 Q60 73 69 67'
          }
          stroke="var(--frog-ink)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />

        {/* 流式工作眼镜 */}
        <g className="lumi-glasses">
          <circle
            cx="42"
            cy="43"
            r="10.5"
            fill="var(--lumi-glasses-lens)"
            stroke="var(--frog-frame)"
            strokeWidth="2.4"
          />
          <circle
            cx="78"
            cy="43"
            r="10.5"
            fill="var(--lumi-glasses-lens)"
            stroke="var(--frog-frame)"
            strokeWidth="2.4"
          />
          <path
            d="M52.5 43 H67.5"
            stroke="var(--frog-frame)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>

        {/* 思考小云朵 */}
        <g className="lumi-thought-cloud">
          <circle
            cx="96"
            cy="22"
            r="9"
            fill="var(--lumi-cloud-fill)"
            stroke="var(--lumi-cloud-stroke)"
            strokeWidth="1.5"
          />
          <circle
            cx="87"
            cy="31"
            r="3.5"
            fill="var(--lumi-cloud-fill)"
            stroke="var(--lumi-cloud-stroke)"
            strokeWidth="1.2"
          />
        </g>

        {/* 警示小水滴 */}
        <g className="lumi-sweat-drop">
          <path
            d="M92 38 C92 38 98 46 98 50 A6 6 0 1 1 86 50 C86 46 92 38 92 38 Z"
            fill="var(--frog-water)"
            stroke="var(--accent-cyan)"
            strokeWidth="1.5"
          />
        </g>

        {/* 灵动微光点 */}
        <g className="lumi-orbit-flies">
          <circle cx="24" cy="28" r="3" fill="var(--accent-cyan)" />
          <circle cx="98" cy="30" r="2.5" fill="var(--accent-primary)" />
        </g>
      </g>
    </svg>
  );
});

/**
 * 启脉（QiMai）AI 精灵青脉小呱：
 * - 尺寸 > 64px 的主视觉舞台（如登录页、工作台主卡）按需懒加载原版 Three.js 3D 哑光软胶版；
 * - 尺寸 <= 64px 的高频列表/气泡/顶栏自动采用零 WebGL 损耗的纯 SVG 5 态版，避免显卡上下文耗尽。
 */
export const LumiMascot = memo(function LumiMascot({
  state = 'idle',
  size = 48,
  className,
  showHalo = false,
  showTag = false,
  followPointer = true,
}: LumiMascotProps) {
  const use3D = size > 64;

  return (
    <span
      data-lumi-state={state}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      {use3D ? (
        <Suspense
          fallback={
            <LightweightLumiSvg state={state} size={size} showHalo={showHalo} />
          }
        >
          <LazyFrogMascot3D
            state={STATE_MAP[state]}
            size={size}
            name="青脉小呱"
            showTag={showTag}
            followPointer={followPointer}
          />
        </Suspense>
      ) : (
        <LightweightLumiSvg state={state} size={size} showHalo={showHalo} />
      )}
    </span>
  );
});
