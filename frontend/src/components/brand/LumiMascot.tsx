import { FrogMascot, type FrogMascotState } from '@/components/brand/FrogMascot3D';
import { cn } from '@/components/ui/utils';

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
 * 启脉（QiMai）3D 哑光 AI 精灵（原版 Three.js SDF FrogMascot 接入）：
 * 自动将全站 5 态（idle / thinking / streaming / celebrate / empty）映射为
 * 原版 3D 呼吸眨眼、思考气泡、戴眼镜工作、开心跳跃与警示流汗态。
 */
export function LumiMascot({
  state = 'idle',
  size = 48,
  className,
  showTag = false,
  followPointer = true,
}: LumiMascotProps) {
  return (
    <span
      data-lumi-state={state}
      className={cn('inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
    >
      <FrogMascot
        state={STATE_MAP[state]}
        size={size}
        name="青脉小呱"
        showTag={showTag}
        followPointer={followPointer}
      />
    </span>
  );
}
