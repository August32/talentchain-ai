import { cn } from '@/components/ui/utils';

/**
 * 精雕双色光学铃铛按钮：
 * 半透明钴蓝内腔 + 深海墨线条 + 悬浮/未读物理摇摆动效 + 发光未读角标
 */
export function TactileBellButton({
  unreadCount,
  onClick,
}: {
  unreadCount: number;
  onClick: () => void;
}) {
  const hasUnread = unreadCount > 0;

  return (
    <button
      type="button"
      onClick={onClick}
      data-has-unread={hasUnread ? 'true' : 'false'}
      aria-label="打开站内消息中心"
      className={cn(
        'bell-tactile-btn group relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border transition-all duration-200 active:scale-95',
        hasUnread
          ? 'border-border-accent bg-accent-subtle text-accent shadow-xs hover:shadow-float'
          : 'border-border bg-elevated text-primary hover:border-border-strong hover:bg-surface hover:shadow-xs',
      )}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="overflow-visible"
      >
        <g className="bell-svg-body">
          {/* 顶部挂环 */}
          <path
            d="M10.5 4.2a1.5 1.5 0 0 1 3 0"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
          />
          {/* 精雕双色钟身 */}
          <path
            d="M6.2 10.6a5.8 5.8 0 0 1 11.6 0c0 3.7 1.2 5.4 2 6.2a.8.8 0 0 1-.56 1.37H4.76a.8.8 0 0 1-.56-1.37c.8-.8 2-2.5 2-6.2Z"
            fill={hasUnread ? 'var(--bell-dome-fill-active)' : 'var(--bell-dome-fill)'}
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="round"
          />
          {/* 钟面高光微弧 */}
          <path
            d="M8.8 9.2c.25-1.45 1.2-2.45 2.4-2.8"
            stroke="var(--accent-primary)"
            strokeWidth="1.4"
            strokeLinecap="round"
            opacity="0.7"
          />
        </g>
        {/* 独立钟摆（悬停轻微摆动） */}
        <path
          className="bell-svg-clapper"
          d="M9.8 19.6a2.35 2.35 0 0 0 4.4 0"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>

      {hasUnread && (
        <span className="absolute -top-1.5 -right-1.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full border-2 border-surface bg-status-danger px-1 font-mono text-[10px] font-bold text-on-accent tabular-nums shadow-xs">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

/**
 * 渐变流动风格在线状态胶囊：
 * 翡翠→青碧→晴空微光流动渐变 + 镜面掠光 + 双环雷达呼吸点
 */
export function FlowingStatusPill({
  mode,
}: {
  mode: 'checking' | 'live' | 'mock';
}) {
  const isLive = mode === 'live';

  return (
    <span
      title={
        isLive
          ? '已连接 FastAPI 真实后端服务 (/api/v1)'
          : mode === 'checking'
            ? '正在检测 FastAPI 后端服务连接状态'
            : '后端 :8000 未启动，已自动切换高保真种子仿真服务'
      }
      className={cn(
        'live-pill-sheen relative inline-flex h-8 items-center gap-2 overflow-hidden rounded-full px-3 text-xs font-semibold select-none',
        isLive
          ? 'live-pill-flow text-status-success'
          : 'preview-pill-flow text-status-warning',
      )}
    >
      <span className="relative flex h-2 w-2 items-center justify-center">
        {isLive && (
          <span
            aria-hidden="true"
            className="live-ping-halo absolute inset-0 rounded-full"
          />
        )}
        <span
          className={cn(
            'relative h-2 w-2 rounded-full',
            isLive ? 'bg-status-success' : 'bg-status-warning',
          )}
        />
      </span>
      <span className="relative z-10 tracking-tight">
        {isLive ? '实时在线' : mode === 'checking' ? '连接检测' : '仿真预览'}
      </span>
    </span>
  );
}
