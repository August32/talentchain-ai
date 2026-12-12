import {
  ArrowUpRight,
  Briefcase,
  Building2,
  GraduationCap,
  Phone,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { Badge, cn } from '@/components/ui';
import type { TalentListItemOut } from '@/types';

export interface TalentIdentityCellProps {
  talent: TalentListItemOut;
  avgScore: number | null;
  onOpenDetail: (talentId: number) => void;
}

interface CardCoords {
  left: number;
  top: number;
  placement: 'bottom' | 'top';
}

const CARD_WIDTH = 312;
const CARD_EST_HEIGHT = 248;

/**
 * 21st.dev Hover Card × Status Avatar 风格人才身份单元格：
 * - 单元格常驻：高质感圆形微边框头像 + 在职/储备状态角标点 + 清晰双行身份信息；
 * - 悬停 180ms：通过 Portal 优雅浮出人才快览名片（六维均分、AI 调级建议、核心技能与一键打开画像），
 *   自动避开视口边缘，零 overflow 裁剪与零硬编码色值。
 */
export function TalentIdentityCell({
  talent,
  avgScore,
  onOpenDetail,
}: TalentIdentityCellProps) {
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<CardCoords | null>(null);

  const age = talent.birth_year ? new Date().getFullYear() - talent.birth_year : null;
  const isInService = talent.person_status === 'in_service';
  const suggested = talent.profile_tags?.suggested_level;
  const hasLevelDiff = Boolean(suggested && suggested !== talent.talent_level);
  const skills = talent.profile_tags?.skills ?? [];

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const computeCoords = useCallback((): CardCoords | null => {
    const el = triggerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const placement: 'bottom' | 'top' =
      spaceBelow >= CARD_EST_HEIGHT + 16 ? 'bottom' : 'top';
    const left = Math.max(
      12,
      Math.min(rect.left, window.innerWidth - CARD_WIDTH - 12),
    );
    const top = placement === 'bottom' ? rect.bottom + 8 : rect.top - 8;
    return { left, top, placement };
  }, []);

  const scheduleOpen = useCallback(() => {
    clearTimers();
    openTimerRef.current = window.setTimeout(() => {
      const next = computeCoords();
      if (next) {
        setCoords(next);
        setOpen(true);
      }
    }, 180);
  }, [clearTimers, computeCoords]);

  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
    }, 140);
  }, [clearTimers]);

  // 滚动时立即收起浮卡，防止定位漂移
  useEffect(() => {
    if (!open) return;
    const handleScroll = () => {
      clearTimers();
      setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleScroll();
    };
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, clearTimers]);

  const handleOpenProfile = (e: MouseEvent) => {
    e.stopPropagation();
    clearTimers();
    setOpen(false);
    onOpenDetail(talent.id);
  };

  return (
    <>
      <div
        ref={triggerRef}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        className="group/id inline-flex min-w-[168px] items-center gap-2.5 py-0.5"
      >
        {/* 圆形状态角标头像 */}
        <div className="relative shrink-0">
          <PersonaAvatar
            name={talent.full_name}
            jobName={talent.job_name}
            personStatus={talent.person_status}
            size="md"
            className="rounded-full ring-2 ring-transparent transition-all duration-150 group-hover/id:ring-accent/25"
          />
          <span
            title={isInService ? '在职员工' : '外部储备'}
            className={cn(
              'absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface',
              isInService ? 'bg-status-success' : 'bg-accent',
            )}
          />
        </div>

        {/* 双行高辨识度信息 */}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <span className="font-semibold text-primary transition-colors group-hover/id:text-accent">
              {talent.full_name}
            </span>
            <span
              className={cn(
                'inline-flex items-center rounded-full px-1.5 py-[1px] text-[10px] font-medium',
                isInService
                  ? 'bg-status-success-bg text-status-success'
                  : 'bg-subtle text-secondary',
              )}
            >
              {isInService ? '在职' : '储备'}
            </span>
            {hasLevelDiff && (
              <span
                className="inline-flex items-center gap-0.5 rounded-full border border-status-warning/30 bg-status-warning-bg px-1.5 py-[1px] text-[10px] font-semibold text-status-warning"
                title={`AI 建议定级 ${suggested}，与当前 ${talent.talent_level} 不一致`}
              >
                <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                建议 {suggested}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-[11.5px] text-muted tabular-nums">
            <span>{talent.highest_education}</span>
            <span aria-hidden="true" className="opacity-45">
              ·
            </span>
            <span>{talent.work_years} 年</span>
            {age ? (
              <>
                <span aria-hidden="true" className="opacity-45">
                  ·
                </span>
                <span>{age} 岁</span>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* 21st.dev Hover Card 悬停人才快览名片 */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && coords && (
              <motion.div
                role="dialog"
                aria-label={`${talent.full_name} 人才快览名片`}
                initial={{
                  opacity: 0,
                  y: coords.placement === 'bottom' ? 6 : -6,
                  scale: 0.98,
                }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{
                  opacity: 0,
                  y: coords.placement === 'bottom' ? 4 : -4,
                  scale: 0.98,
                }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                onMouseEnter={clearTimers}
                onMouseLeave={scheduleClose}
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  left: coords.left,
                  top: coords.top,
                  width: CARD_WIDTH,
                  translate: coords.placement === 'top' ? '0 -100%' : undefined,
                }}
                className="z-50 overflow-hidden rounded-2xl border border-border-accent bg-surface p-3.5 shadow-float"
              >
                {/* 头部身份区 */}
                <div className="flex items-start gap-3">
                  <div className="relative shrink-0">
                    <PersonaAvatar
                      name={talent.full_name}
                      jobName={talent.job_name}
                      personStatus={talent.person_status}
                      size="md"
                      className="h-10 w-10 rounded-full text-xs"
                    />
                    <span
                      className={cn(
                        'absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-surface',
                        isInService ? 'bg-status-success' : 'bg-accent',
                      )}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-primary">
                        {talent.full_name}
                      </span>
                      <Badge
                        tone={isInService ? 'success' : 'accent'}
                        className="shrink-0 px-2 py-0 text-[10.5px]"
                      >
                        {isInService ? '内部在职' : '外部储备'}
                      </Badge>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-secondary">
                      <Briefcase className="h-3 w-3 shrink-0 text-muted" />
                      <span className="truncate">
                        {talent.job_name ?? '待定岗'}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted">
                      <span className="inline-flex items-center gap-1 truncate">
                        <Building2 className="h-3 w-3 shrink-0" />
                        {talent.dept_name ?? '公共人才池'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                        <GraduationCap className="h-3 w-3 shrink-0" />
                        {talent.highest_education} · {talent.work_years}年
                      </span>
                    </div>
                  </div>
                </div>

                {/* 核心指标三格微卡 */}
                <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl border border-border bg-elevated p-2">
                  <div className="text-center">
                    <div className="text-[10.5px] text-muted">能力职级</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-primary tabular-nums">
                      {talent.talent_level}
                      {hasLevelDiff && (
                        <span className="ml-1 text-[10.5px] font-semibold text-status-warning">
                          →{suggested}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="border-x border-border text-center">
                    <div className="text-[10.5px] text-muted">潜力评级</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-accent tabular-nums">
                      {talent.potential_grade} 级
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10.5px] text-muted">六维均分</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-primary tabular-nums">
                      {avgScore === null ? '暂无评估' : avgScore + ' 分'}
                    </div>
                  </div>
                </div>

                {/* 技能快览 */}
                {skills.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1">
                    {skills.slice(0, 4).map((sk) => (
                      <span
                        key={sk}
                        className="rounded-md border border-border bg-subtle px-1.5 py-0.5 text-[10.5px] text-secondary"
                      >
                        {sk}
                      </span>
                    ))}
                    {skills.length > 4 && (
                      <span className="px-1 font-mono text-[10.5px] text-muted tabular-nums">
                        +{skills.length - 4}
                      </span>
                    )}
                  </div>
                )}

                {/* 底栏联系与直达入口 */}
                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted tabular-nums">
                    <Phone className="h-3 w-3 shrink-0" />
                    {talent.phone || '未登记联系方式'}
                  </span>
                  <button
                    type="button"
                    onClick={handleOpenProfile}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-accent-subtle px-2.5 py-1 text-[11.5px] font-semibold text-accent transition-colors hover:bg-accent hover:text-on-accent"
                  >
                    <span>全景画像</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
