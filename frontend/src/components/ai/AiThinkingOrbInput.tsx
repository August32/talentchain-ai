import {
  ArrowUp,
  CheckCircle2,
  FileUp,
  Loader2,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { cn } from '@/components/ui';

export interface SemanticExampleItem {
  short: string;
  query: string;
}

export interface AiThinkingOrbInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (queryOverride?: string) => void;
  onStop?: () => void;
  onClearResults?: () => void;
  loading?: boolean;
  celebrating?: boolean;
  compact?: boolean;
  resultCount?: number | null;
  placeholder?: string;
  helperText?: string;
  thinkingLabel?: string;
  submitLabel?: string;
  examplesLabel?: string;
  shortcutKey?: string;
  shortcutText?: string;
  examples?: SemanticExampleItem[];
  extraExamplesSlot?: ReactNode;
  inputRef?: RefObject<HTMLInputElement | null>;
  canUpload?: boolean;
  uploading?: boolean;
  uploadProgress?: { done: number; failed: number; total: number } | null;
  onOpenUpload?: () => void;
}

type OrbPhase = 'idle' | 'thinking' | 'resolved';

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  tone: 0 | 1 | 2;
}

function buildFibonacciSphere(count: number): SpherePoint[] {
  const pts: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    pts.push({
      x: Math.cos(theta) * radiusAtY,
      y,
      z: Math.sin(theta) * radiusAtY,
      tone: (i % 3) as 0 | 1 | 2,
    });
  }
  return pts;
}

/**
 * 3D 球面点阵思考光球（源自 21st.dev @anark17r ai-thiking-orb-and-input 核心视觉，
 * 全部色彩从 tokens.css 语义变量实时读取，严格零硬编码色值）。
 */
function ThinkingOrbCanvas({
  phase,
  focused,
  size = 44,
}: {
  phase: OrbPhase;
  focused: boolean;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const points = useMemo(() => buildFibonacciSphere(84), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const styles = getComputedStyle(document.documentElement);
    const palette = {
      primary: styles.getPropertyValue('--orb-dot-primary').trim() || 'currentColor',
      cyan: styles.getPropertyValue('--orb-dot-cyan').trim() || 'currentColor',
      teal: styles.getPropertyValue('--orb-dot-teal').trim() || 'currentColor',
      ok: styles.getPropertyValue('--orb-dot-ok').trim() || 'currentColor',
      okHi: styles.getPropertyValue('--orb-dot-ok-hi').trim() || 'currentColor',
    };

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shouldAnimate = !reduceMotion && (focused || phase === 'thinking');
    let rafId = 0;
    let angleY = 0;
    let angleX = 0.35;
    let tick = 0;
    let lastDraw = 0;
    let inView = true;

    const frameInterval = phase === 'thinking' ? 20 : 33;

    const drawStaticOrStep = (advance: boolean) => {
      const speed = phase === 'thinking' ? 0.055 : 0.032;
      if (advance) {
        angleY += speed;
        angleX = 0.34 + Math.sin(tick * 0.04) * (phase === 'thinking' ? 0.24 : 0.09);
        tick += 1;
      }

      ctx.clearRect(0, 0, size, size);
      const cx = size / 2;
      const cy = size / 2;
      const pulse =
        phase === 'thinking'
          ? 1 + Math.sin(tick * 0.12) * 0.075
          : focused
            ? 1.04
            : 1;
      const radius = size * 0.37 * pulse;

      // Subtle core halo
      const haloGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, size * 0.48);
      haloGrad.addColorStop(0, phase === 'resolved' ? palette.okHi : palette.cyan);
      haloGrad.addColorStop(1, 'transparent');
      ctx.save();
      ctx.globalAlpha = phase === 'thinking' ? 0.26 : focused ? 0.18 : 0.12;
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const cosY = Math.cos(angleY);
      const sinY = Math.sin(angleY);
      const cosX = Math.cos(angleX);
      const sinX = Math.sin(angleX);

      const projected = points.map((p) => {
        const x1 = p.x * cosY - p.z * sinY;
        const z1 = p.x * sinY + p.z * cosY;
        const y2 = p.y * cosX - z1 * sinX;
        const z2 = p.y * sinX + z1 * cosX;
        return { x: x1, y: y2, z: z2, tone: p.tone };
      });

      projected.sort((a, b) => a.z - b.z);

      for (const p of projected) {
        const depth = (p.z + 1.25) / 2.25; // 0.11 .. 1
        const px = cx + p.x * radius;
        const py = cy + p.y * radius;
        const dotR = (phase === 'thinking' ? 0.85 : 0.72) + depth * 1.15;

        ctx.globalAlpha = Math.max(0.14, Math.min(0.95, depth * 0.92));
        if (phase === 'resolved') {
          ctx.fillStyle = p.tone === 0 ? palette.ok : p.tone === 1 ? palette.okHi : palette.teal;
        } else {
          ctx.fillStyle =
            p.tone === 0 ? palette.primary : p.tone === 1 ? palette.cyan : palette.teal;
        }
        ctx.beginPath();
        ctx.arc(px, py, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const schedule = () => {
      if (shouldAnimate && !rafId && inView && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (now: number) => {
      rafId = 0;
      if (document.hidden || !inView || !shouldAnimate) return;
      if (!lastDraw || now - lastDraw >= frameInterval) {
        lastDraw = now;
        drawStaticOrStep(true);
      }
      schedule();
    };

    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              inView = entry?.isIntersecting ?? true;
              if (inView) schedule();
            },
            { threshold: 0.05 },
          )
        : null;
    observer?.observe(canvas);

    const onVisibility = () => {
      if (!document.hidden && inView) schedule();
    };
    document.addEventListener('visibilitychange', onVisibility);

    drawStaticOrStep(false);
    schedule();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [focused, phase, points, size]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      className="block shrink-0"
      aria-hidden="true"
    />
  );
}

export function AiThinkingOrbInput({
  value,
  onChange,
  onSubmit,
  onStop,
  onClearResults,
  loading = false,
  celebrating = false,
  compact = false,
  resultCount = null,
  placeholder = '用自然语言向小呱搜人，如：查找有政企大模型与智能体项目经验的骨干...',
  helperText = '支持按能力与履历智能语义搜人，自动遵循角色权限隔离，列表手机号已默认脱敏保护',
  thinkingLabel = '青脉小呱正在语义解析条件并匹配人才数字画像',
  submitLabel = '语义搜人',
  examplesLabel = '高频语义示例：',
  shortcutKey = 'Enter',
  shortcutText = '启动小呱语义检索',
  examples = [],
  extraExamplesSlot,
  inputRef,
  canUpload = false,
  uploading = false,
  uploadProgress = null,
  onOpenUpload,
}: AiThinkingOrbInputProps) {
  const [focused, setFocused] = useState(false);
  const [shaking, setShaking] = useState(false);
  const shakeTimerRef = useRef<number | null>(null);

  const phase: OrbPhase = loading
    ? 'thinking'
    : celebrating || (resultCount !== null && resultCount > 0)
      ? 'resolved'
      : 'idle';

  const isReady = value.trim().length > 0 && !loading;

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current) {
        window.clearTimeout(shakeTimerRef.current);
      }
    };
  }, []);

  const triggerShake = () => {
    setShaking(true);
    if (shakeTimerRef.current) {
      window.clearTimeout(shakeTimerRef.current);
    }
    shakeTimerRef.current = window.setTimeout(() => setShaking(false), 280);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!value.trim()) {
      triggerShake();
      inputRef?.current?.focus();
      return;
    }
    onSubmit();
  };

  return (
    <div
      className={cn(
        'ai-orb-stage rounded-xl border border-border shadow-island',
        compact ? 'p-2.5' : 'p-3.5',
      )}
    >
      <div className="ai-orb-dot-grid" aria-hidden="true" />

      <div className={cn('relative z-10 flex flex-col', compact ? 'gap-2' : 'gap-3')}>
        {/* 顶层：流光旋转胶囊 + 右侧批量上传入口 */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            className="ai-orb-pill-wrap min-w-[320px] flex-1"
            data-phase={phase}
            data-typing={value.trim().length > 0 ? 'true' : 'false'}
            data-shake={shaking ? 'true' : 'false'}
          >
            <div className="ai-orb-underglow" aria-hidden="true" />
            <div className="ai-orb-surface">
              <div className="ai-orb-ring" aria-hidden="true" />
              <div className="ai-orb-aurora" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>

              <form
                onSubmit={handleFormSubmit}
                className={cn(
                  'relative z-10 flex items-center',
                  compact ? 'gap-2.5 px-2.5 py-1.5' : 'gap-3 px-3 py-2',
                )}
              >
                {/* 左侧 3D 思考光球舞台 */}
                <motion.div
                  animate={{
                    scale: phase === 'thinking' ? 1.06 : focused ? 1.03 : 1,
                  }}
                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                  className={cn(
                    'flex shrink-0 items-center justify-center rounded-xl border border-border bg-elevated/80',
                    compact ? 'h-9 w-9' : 'h-11 w-11',
                  )}
                >
                  <ThinkingOrbCanvas
                    phase={phase}
                    focused={focused}
                    size={compact ? 34 : 42}
                  />
                </motion.div>

                {/* 中间区域：输入态 ↔ 思考态无缝 Morph */}
                <div className="min-w-0 flex-1">
                  <AnimatePresence mode="wait" initial={false}>
                    {phase === 'thinking' ? (
                      <motion.div
                        key="thinking-state"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={{ duration: 0.2 }}
                        className="flex flex-col gap-0.5 py-0.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="ai-orb-shimmer-text text-[14.5px] font-semibold">
                            {thinkingLabel}
                          </span>
                          <span className="ai-orb-dot-pulse inline-flex items-center gap-1">
                            <span />
                            <span />
                            <span />
                          </span>
                        </div>
                        <div className="truncate text-[11.5px] text-muted">
                          当前检索意图：{value.trim()}
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="input-state"
                        initial={{ opacity: 0, y: -3 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 3 }}
                        transition={{ duration: 0.18 }}
                      >
                        <input
                          ref={inputRef}
                          type="text"
                          value={value}
                          maxLength={200}
                          onFocus={() => setFocused(true)}
                          onBlur={() => setFocused(false)}
                          onChange={(e) => onChange(e.target.value)}
                          placeholder={placeholder}
                          className="w-full bg-transparent text-[14.5px] font-medium text-primary placeholder:font-normal placeholder:text-muted focus:outline-none"
                        />
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                          {phase === 'resolved' && resultCount !== null ? (
                            <span className="inline-flex items-center gap-1 font-medium text-status-success">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              已精准召回 {resultCount} 位匹配人才，下方可查看相似度与画像详情
                            </span>
                          ) : (
                            <span>{helperText}</span>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* 胶囊内部右侧：退出语义结果 + 流光提交按钮 */}
                <div className="flex shrink-0 items-center gap-1.5">
                  {resultCount !== null && !loading && onClearResults && (
                    <button
                      type="button"
                      onClick={onClearResults}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-elevated px-2.5 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-border-strong hover:text-primary"
                    >
                      <X className="h-3.5 w-3.5" />
                      重置
                    </button>
                  )}

                  {loading && onStop ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onStop();
                      }}
                      className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-status-danger-bg px-3.5 text-xs font-semibold text-status-danger transition-all duration-150 hover:bg-status-danger hover:text-on-accent active:scale-95"
                    >
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>停止生成</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={loading}
                      data-ready={isReady ? 'true' : 'false'}
                      aria-label={submitLabel}
                      className={cn(
                        'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-all duration-200 active:scale-95 disabled:cursor-not-allowed',
                        loading
                          ? 'bg-accent-subtle text-accent'
                          : isReady
                            ? 'btn-optical-primary text-on-accent'
                            : 'border border-border bg-elevated text-secondary hover:border-border-accent hover:bg-accent-subtle hover:text-accent',
                      )}
                    >
                      {loading ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>检索中</span>
                        </>
                      ) : (
                        <>
                          <span>{submitLabel}</span>
                          <span
                            className={cn(
                              'flex h-5 w-5 items-center justify-center rounded-full transition-colors',
                              isReady
                                ? 'bg-surface/20 text-on-accent'
                                : 'bg-surface text-accent',
                            )}
                          >
                            <ArrowUp className="h-3 w-3" />
                          </span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </form>
            </div>
          </div>

          {/* 独立并排的批量上传简历入口 */}
          {canUpload && onOpenUpload && (
            <button
              type="button"
              onClick={onOpenUpload}
              className={cn(
                'inline-flex h-[60px] shrink-0 cursor-pointer items-center gap-2.5 rounded-xl border px-4 text-left transition-all duration-200 active:scale-[0.98]',
                uploading
                  ? 'border-border-accent bg-accent-subtle/70 text-accent shadow-dock'
                  : 'border-border bg-surface/90 text-primary shadow-island hover:border-border-accent hover:bg-surface',
              )}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileUp className="h-4 w-4" />
                )}
              </span>
              <span className="flex flex-col">
                <span className="text-[12.5px] font-semibold leading-tight">
                  {uploading && uploadProgress
                    ? `解析中 (${uploadProgress.done + uploadProgress.failed}/${uploadProgress.total})`
                    : '批量上传简历'}
                </span>
                <span className="mt-0.5 text-[11px] text-muted">
                  {uploading ? '后台持续入库' : 'PDF / Word / 图片'}
                </span>
              </span>
            </button>
          )}
        </div>

        {/* 底层：高频语义推荐词条 + 快捷提示 */}
        {(examples.length > 0 || extraExamplesSlot) && (
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 border-t border-border/80 text-xs',
              compact ? 'pt-2' : 'pt-2.5',
            )}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-muted">
                <Sparkles className="h-3 w-3 text-accent" />
                {examplesLabel}
              </span>
              {examples.map((ex) => (
                <button
                  key={ex.query}
                  type="button"
                  disabled={loading}
                  onClick={() => onSubmit(ex.query)}
                  className="cursor-pointer rounded-full border border-border bg-surface/85 px-2.5 py-1 text-[11.5px] font-medium text-secondary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent active:scale-95 disabled:opacity-50"
                >
                  {ex.short}
                </button>
              ))}
              {extraExamplesSlot}
            </div>
            <span className="hidden text-[11px] text-muted lg:inline">
              按 <kbd className="rounded border border-border bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] text-secondary">{shortcutKey}</kbd> {shortcutText}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
