import {
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  FileSearch,
  GitCompareArrows,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Target,
  UserCheck,
  UsersRound,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandLogo } from '@/components/brand/BrandLogo';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { FlowingStatusPill } from '@/components/brand/OpticalHeaderWidgets';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { Badge, Button, Input, SkeletonBlock } from '@/components/ui';
import {
  FloatingPanelBody,
  FloatingPanelButton,
  FloatingPanelCloseButton,
  FloatingPanelContent,
  FloatingPanelFooter,
  FloatingPanelRoot,
  FloatingPanelTrigger,
} from '@/components/ui/FloatingPanel';
import { authOrgApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import { ROLE_DISPLAY_META, useAuthStore } from '@/stores/authStore';
import type { DemoAccountsData, UserRole } from '@/types';

const ROLE_BRIEF: Record<UserRole, string> = {
  hr: '简历批量解析查重 · 人岗匹配 · 人工审批中心',
  executive: '智能口语化问数 · 缺口预警 · 图文报告导出',
  employee: '限时在线能力测评 · 短板课件打卡 · 成长轨迹台账',
  admin: '组织架构与角色权限 · 知识库维护 · AI 技能与安全审计',
};

const AUTO_PLAY_MS = 4800;

interface ShowcaseSlide {
  id: string;
  tag: string;
  title: string;
  description: string;
  icon: typeof FileSearch;
}

const SHOWCASE_SLIDES: ShowcaseSlide[] = [
  {
    id: 'archive',
    tag: '识才建档',
    title: '多格式简历解析与查重护航',
    description: '批量提炼六维能力画像，发现疑似重复档案即刻挂起核对。',
    icon: FileSearch,
  },
  {
    id: 'matching',
    tag: '人岗匹配',
    title: '岗位契合度与梯队缺口预警',
    description: '综合技能、履历与潜力排序推荐，提前定位关键岗位断层。',
    icon: Target,
  },
  {
    id: 'analytics',
    tag: '智能问数',
    title: '口语盘点人才数据一键出图',
    description: '自然语言统计学历与职级分布，只读保护并支持导出报告。',
    icon: BarChart3,
  },
  {
    id: 'approval',
    tag: '人工把关',
    title: '敏感变更逐项对照边改边批',
    description: '档案合并、职级调整与任务派发全程留痕，前后差异一目了然。',
    icon: GitCompareArrows,
  },
];

function AnimatedCounter({
  from,
  to,
  suffix = '',
  durationMs = 780,
}: {
  from: number;
  to: number;
  suffix?: string;
  durationMs?: number;
}) {
  const [value, setValue] = useState(from);

  useEffect(() => {
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / durationMs, 1);
      const eased = 1 - (1 - progress) ** 3;
      setValue(Math.round(from + (to - from) * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [durationMs, from, to]);

  return (
    <>
      {value}
      {suffix}
    </>
  );
}

function renderSlideVisual(slideId: string) {
  if (slideId === 'archive') {
    const tags = ['大模型架构', '政务方案', '团队领军'];
    return (
      <div className="liquid-glass-well relative overflow-hidden rounded-lg p-3">
        {/* 光学简历扫描光带 */}
        <motion.span
          aria-hidden="true"
          initial={{ x: '-110%', opacity: 0 }}
          animate={{ x: '220%', opacity: [0, 0.9, 0] }}
          transition={{ duration: 1.05, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-scan-beam pointer-events-none absolute inset-y-0 left-0 w-1/2"
        />

        <div className="relative z-10 flex items-center justify-between gap-2">
          <motion.div
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.35, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="flex items-center gap-2"
          >
            <PersonaAvatar name="林清源" jobName="AI智能体架构师" size="sm" />
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <span>林清源</span>
                <motion.span
                  initial={{ scale: 0.7, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{
                    type: 'spring',
                    stiffness: 420,
                    damping: 22,
                    delay: 0.24,
                  }}
                  className="liquid-glass-chip rounded-sm px-1.5 py-0.5 text-[10px] font-semibold text-accent"
                >
                  L5
                </motion.span>
              </div>
              <div className="text-[10.5px] text-secondary">
                博士 · 8 年 · AI 创新中心
              </div>
            </div>
          </motion.div>

          <motion.span
            initial={{ scale: 0.72, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{
              type: 'spring',
              stiffness: 380,
              damping: 20,
              delay: 0.45,
            }}
            className="liquid-glass-chip inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold text-status-success"
          >
            <CheckCircle2 className="h-3 w-3" />
            查重通过
          </motion.span>
        </div>

        <div className="liquid-glass-divider relative z-10 mt-2.5 flex items-center justify-between gap-2 border-t pt-2">
          <div className="flex flex-wrap gap-1">
            {tags.map((tag, idx) => (
              <motion.span
                key={tag}
                initial={{ opacity: 0, y: 6, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{
                  duration: 0.32,
                  delay: 0.2 + idx * 0.1,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="liquid-glass-chip rounded-sm px-1.5 py-0.5 text-[10px] font-medium text-secondary"
              >
                {tag}
              </motion.span>
            ))}
          </div>
          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.3, delay: 0.32 }}
            className="shrink-0 text-[10.5px] font-semibold tabular-nums text-accent"
          >
            均分 <AnimatedCounter from={74} to={92} durationMs={820} />
          </motion.span>
        </div>
      </div>
    );
  }

  if (slideId === 'matching') {
    const metrics = [
      { label: '核心技能契合', score: '96%', widthClass: 'w-[94%]' },
      { label: '项目履历匹配', score: '92%', widthClass: 'w-[86%]' },
      { label: '成长潜力评估', score: 'A 级', widthClass: 'w-[80%]' },
    ];
    return (
      <div className="liquid-glass-well rounded-lg p-3">
        <div className="flex items-center justify-between gap-2">
          <motion.span
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.3, delay: 0.08 }}
            className="text-[11.5px] font-semibold text-primary"
          >
            AI 智能体架构师
          </motion.span>
          <motion.span
            initial={{ scale: 0.78, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{
              type: 'spring',
              stiffness: 380,
              damping: 22,
              delay: 0.2,
            }}
            className="liquid-glass-chip rounded-full px-2 py-0.5 text-[10.5px] font-bold tabular-nums text-status-success"
          >
            契合 <AnimatedCounter from={72} to={94} suffix="%" durationMs={860} />
          </motion.span>
        </div>
        <div className="mt-2 space-y-1.5">
          {metrics.map((m, idx) => (
            <motion.div
              key={m.label}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.12 + idx * 0.1 }}
              className="space-y-0.5"
            >
              <div className="flex items-center justify-between text-[10px] text-secondary">
                <span>{m.label}</span>
                <span className="font-semibold tabular-nums text-primary">
                  {m.score}
                </span>
              </div>
              <div className="liquid-progress-track h-1.5 w-full overflow-hidden rounded-full">
                <motion.div
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{
                    duration: 0.72,
                    delay: 0.2 + idx * 0.13,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  className={`liquid-glass-bar h-full origin-left rounded-full ${m.widthClass}`}
                />
              </div>
            </motion.div>
          ))}
        </div>
      </div>
    );
  }

  if (slideId === 'analytics') {
    const bars = [
      { dept: '研发', val: 18, heightClass: 'h-11' },
      { dept: 'AI', val: 14, heightClass: 'h-9' },
      { dept: '数据', val: 11, heightClass: 'h-7' },
      { dept: '交付', val: 9, heightClass: 'h-5' },
    ];
    return (
      <div className="liquid-glass-well rounded-lg p-3">
        <div className="flex items-center justify-between gap-2">
          <motion.span
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.35, delay: 0.08 }}
            className="truncate text-[11px] font-medium text-primary"
          >
            “35 岁以下青年骨干分布”
          </motion.span>
          <motion.span
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3, delay: 0.22 }}
            className="liquid-glass-chip inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium text-accent"
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-status-success" />
            只读安全
          </motion.span>
        </div>
        <div className="mt-2.5 grid grid-cols-4 items-end gap-2">
          {bars.map((bar, idx) => (
            <div key={bar.dept} className="flex flex-col items-center gap-0.5">
              <motion.span
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.32,
                  delay: 0.34 + idx * 0.09,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="text-[10px] font-semibold tabular-nums text-primary"
              >
                {bar.val}
              </motion.span>
              <div className="flex h-11 w-full items-end justify-center">
                <motion.div
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{
                    type: 'spring',
                    stiffness: 260,
                    damping: 20,
                    delay: 0.16 + idx * 0.09,
                  }}
                  className={`liquid-glass-bar-vert w-5 origin-bottom rounded-t-sm ${bar.heightClass}`}
                />
              </div>
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.25, delay: 0.2 + idx * 0.07 }}
                className="text-[10px] text-secondary"
              >
                {bar.dept}
              </motion.span>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="liquid-glass-well rounded-lg p-3">
      <div className="flex items-center justify-between gap-2">
        <motion.span
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.3, delay: 0.08 }}
          className="text-[11.5px] font-semibold text-primary"
        >
          能力职级晋升复核
        </motion.span>
        <motion.span
          initial={{ scale: 0.78, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{
            type: 'spring',
            stiffness: 380,
            damping: 22,
            delay: 0.36,
          }}
          className="liquid-glass-chip rounded-full px-2 py-0.5 text-[10px] font-semibold text-status-warning"
        >
          经办复核分离
        </motion.span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <motion.div
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.36, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-glass-chip rounded-md px-2.5 py-1.5"
        >
          <div className="text-[9.5px] text-muted">变更前基线</div>
          <div className="mt-0.5 text-[11.5px] font-semibold text-primary">
            L3 · 6.5 年
          </div>
        </motion.div>
        <motion.div
          initial={{ opacity: 0, x: 10, scale: 0.94 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          transition={{
            type: 'spring',
            stiffness: 340,
            damping: 22,
            delay: 0.28,
          }}
          className="liquid-glass-chip rounded-md px-2.5 py-1.5"
        >
          <div className="text-[9.5px] text-accent">变更后草稿</div>
          <div className="mt-0.5 text-[11.5px] font-semibold text-status-success">
            L4 · 7.0 年
          </div>
        </motion.div>
      </div>
      <motion.div
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.32, delay: 0.44 }}
        className="mt-2 flex items-center justify-between text-[10px] text-secondary"
      >
        <span>支持逐项对照与原位微调</span>
        <motion.span
          initial={{ scale: 0.85 }}
          animate={{ scale: [0.85, 1.06, 1] }}
          transition={{ duration: 0.45, delay: 0.52 }}
          className="inline-flex items-center gap-1 font-medium text-accent"
        >
          <ShieldCheck className="h-3 w-3" />
          全程留痕
        </motion.span>
      </motion.div>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const { setSession, backendMode } = useAuthStore();

  const [username, setUsername] = useState('hr_demo');
  const [password, setPassword] = useState('Talent@2026');
  const [submitting, setSubmitting] = useState(false);
  const [quickLoadingUser, setQuickLoadingUser] = useState<string | null>(null);
  const [hoveredRole, setHoveredRole] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [demoData, setDemoData] = useState<DemoAccountsData | null>(null);
  const [loadingDemos, setLoadingDemos] = useState(true);

  // 自动播放苹果风液态玻璃卡片状态（悬停卡片时静默暂停）
  const [activeSlide, setActiveSlide] = useState(0);
  const [slideDir, setSlideDir] = useState(1);
  const [isDeckHovered, setIsDeckHovered] = useState(false);

  const goToSlide = useCallback((nextIndex: number) => {
    setActiveSlide((prev) => {
      const normalized =
        ((nextIndex % SHOWCASE_SLIDES.length) + SHOWCASE_SLIDES.length) %
        SHOWCASE_SLIDES.length;
      setSlideDir(normalized >= prev ? 1 : -1);
      return normalized;
    });
  }, []);

  useEffect(() => {
    if (isDeckHovered) return;
    const timer = window.setInterval(() => {
      setSlideDir(1);
      setActiveSlide((prev) => (prev + 1) % SHOWCASE_SLIDES.length);
    }, AUTO_PLAY_MS);
    return () => window.clearInterval(timer);
  }, [isDeckHovered]);

  useEffect(() => {
    void probeBackendHealth();
    let mounted = true;
    authOrgApi
      .getDemoAccounts()
      .then((res) => {
        if (mounted) {
          setDemoData(res);
        }
      })
      .catch(() => {
        if (mounted) {
          setDemoData({
            enabled: false,
            default_password_hint: '',
            accounts: [],
          });
        }
      })
      .finally(() => {
        if (mounted) setLoadingDemos(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const performLogin = async (u: string, p: string, isQuick = false) => {
    setErrorMsg(null);
    if (isQuick) {
      setQuickLoadingUser(u);
    } else {
      setSubmitting(true);
    }
    try {
      const res = await authOrgApi.login({ username: u.trim(), password: p });
      setSession(res.access_token, res.user);
      const target = ROLE_DISPLAY_META[res.user.role_code].homePath;
      navigate(target, { replace: true });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '登录失败，请核对账号与密码',
      );
    } finally {
      setSubmitting(false);
      setQuickLoadingUser(null);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      setErrorMsg('请输入账号与登录密码');
      return;
    }
    void performLogin(username, password, false);
  };

  const lumiState: LumiState =
    submitting || quickLoadingUser
      ? 'thinking'
      : errorMsg
        ? 'empty'
        : hoveredRole
          ? 'celebrate'
          : 'idle';

  const currentSlide = SHOWCASE_SLIDES[activeSlide];
  const SlideIcon = currentSlide.icon;

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-canvas px-6 py-6 text-primary">
      <div className="mx-auto grid w-full max-w-[1040px] grid-cols-12 items-stretch gap-5">
        {/* 左侧 5 列：精致小巧 · 苹果风液态玻璃自动播放卡片舞台 */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-glass-stage col-span-12 flex flex-col justify-between rounded-xl border p-6 lg:col-span-5"
        >
          {/* 柔和折射环境光斑（透过高饱和晶透玻璃形成 Apple Liquid Glass 光泽） */}
          <span
            aria-hidden="true"
            className="liquid-orb liquid-orb-sky -top-16 -left-14 h-56 w-56"
          />
          <span
            aria-hidden="true"
            className="liquid-orb liquid-orb-teal -right-14 bottom-10 h-60 w-60"
          />
          <span
            aria-hidden="true"
            className="liquid-orb liquid-orb-pearl top-1/3 left-1/4 h-48 w-48"
          />

          {/* 顶部精致品牌锁组 */}
          <div className="relative z-10 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <BrandLogo size={34} />
                <div>
                  <div className="text-[15px] leading-tight font-bold tracking-tight text-primary">
                    启脉智才
                  </div>
                  <div className="text-[10.5px] text-secondary">
                    AI 数智人才工作台
                  </div>
                </div>
              </div>
              <FlowingStatusPill mode={backendMode} />
            </div>

            {/* 精炼主标题 + 智羽小枭晶透玻璃徽章 */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="min-w-0">
                <h1 className="text-[20px] leading-[1.32] font-bold tracking-tight text-primary">
                  识才、测才、配才、育才
                  <br />
                  数智协同决策工作台
                </h1>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-secondary">
                  {submitting || quickLoadingUser
                    ? '正在校验角色权限并加载工作台...'
                    : hoveredRole
                      ? `点击可切换「${hoveredRole}」视角体验`
                      : '智羽小枭全程伴随，选育用留一站闭环。'}
                </p>
              </div>
              <div className="liquid-glass-chip flex h-13 w-13 shrink-0 items-center justify-center rounded-xl">
                <LumiMascot state={lumiState} size={40} />
              </div>
            </div>

            {/* 苹果风液态玻璃自动播放层叠卡片 */}
            <div
              className="pt-1"
              onMouseEnter={() => setIsDeckHovered(true)}
              onMouseLeave={() => setIsDeckHovered(false)}
            >
              <div className="relative pb-4">
                <motion.div
                  key={`back2-${activeSlide}`}
                  aria-hidden="true"
                  initial={{ y: 4, scale: 0.985, opacity: 0.72 }}
                  animate={{ y: 0, scale: 1, opacity: 1 }}
                  transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                  className="liquid-glass-card-back-2 pointer-events-none absolute inset-x-6 top-4 bottom-0 rounded-xl"
                />
                <motion.div
                  key={`back1-${activeSlide}`}
                  aria-hidden="true"
                  initial={{ y: 5, scale: 0.98, opacity: 0.78 }}
                  animate={{ y: 0, scale: 1, opacity: 1 }}
                  transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
                  className="liquid-glass-card-back-1 pointer-events-none absolute inset-x-3 top-2 bottom-2 rounded-xl"
                />

                <div className="relative min-h-[224px]">
                  <AnimatePresence mode="wait" custom={slideDir}>
                    <motion.div
                      key={currentSlide.id}
                      custom={slideDir}
                      initial={{
                        opacity: 0,
                        x: slideDir * 22,
                        scale: 0.97,
                      }}
                      animate={{
                        opacity: 1,
                        x: 0,
                        scale: 1,
                      }}
                      exit={{
                        opacity: 0,
                        x: slideDir * -18,
                        scale: 0.97,
                      }}
                      transition={{
                        duration: 0.34,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="liquid-glass-card flex min-h-[224px] flex-col justify-between rounded-xl p-4"
                    >
                      <div className="relative z-10 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="liquid-glass-chip inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold text-accent">
                            <SlideIcon className="h-3 w-3" />
                            {currentSlide.tag}
                          </span>
                          <span className="text-[10.5px] font-medium tabular-nums text-muted">
                            0{activeSlide + 1} / 0{SHOWCASE_SLIDES.length}
                          </span>
                        </div>

                        <h2 className="text-[14.5px] leading-snug font-semibold text-primary">
                          {currentSlide.title}
                        </h2>
                        <p className="text-[11.5px] leading-relaxed text-secondary">
                          {currentSlide.description}
                        </p>
                      </div>

                      <div className="relative z-10 mt-3">
                        {renderSlideVisual(currentSlide.id)}
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              {/* 极简苹果风液态胶囊进度指示器（无多余翻页/播放键） */}
              <div className="mt-2 flex items-center justify-center gap-1.5">
                {SHOWCASE_SLIDES.map((slide, idx) => {
                  const isCurrent = idx === activeSlide;
                  return (
                    <button
                      key={slide.id}
                      type="button"
                      onClick={() => goToSlide(idx)}
                      aria-label={`查看 ${slide.tag}：${slide.title}`}
                      aria-pressed={isCurrent}
                      className={
                        isCurrent
                          ? 'liquid-progress-track relative h-1.5 w-7 cursor-pointer overflow-hidden rounded-full transition-all duration-300'
                          : 'liquid-progress-track h-1.5 w-1.5 cursor-pointer rounded-full transition-all duration-300 hover:w-3'
                      }
                    >
                      {isCurrent && (
                        <motion.span
                          key={`${activeSlide}-${isDeckHovered ? 'hold' : 'run'}`}
                          initial={{ scaleX: isDeckHovered ? 0.55 : 0 }}
                          animate={{ scaleX: isDeckHovered ? 0.55 : 1 }}
                          transition={
                            isDeckHovered
                              ? { duration: 0.2 }
                              : {
                                  duration: AUTO_PLAY_MS / 1000,
                                  ease: 'linear',
                                }
                          }
                          className="liquid-progress-fill block h-full w-full origin-left rounded-full"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="liquid-glass-divider relative z-10 mt-5 flex items-center justify-center border-t pt-3 text-[11px] text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              多级权限隔离 · 隐私自动脱敏 · 24 小时安全会话
            </span>
          </div>
        </motion.section>

        {/* 右侧 7 列：宽敞舒展的瓷白登录浮岛 + 收纳式测试账号弹出组件 */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-12 flex flex-col justify-center rounded-xl border border-border bg-surface p-8 shadow-island lg:col-span-7"
        >
          <div className="mx-auto w-full max-w-[440px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-semibold tracking-tight text-primary">
                  登录工作台
                </h2>
                <p className="mt-1.5 text-[13px] leading-relaxed text-secondary">
                  按单位分配账号登录，系统将依据角色权限自动裁切导航与数据范围。
                </p>
              </div>
              <Badge tone="accent" className="shrink-0">
                桌面工作台
              </Badge>
            </div>

            <form onSubmit={handleSubmit} className="mt-7 space-y-5">
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-2 block text-[13px] font-medium text-secondary"
                >
                  系统账号
                </label>
                <div className="relative">
                  <UserCheck className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-muted" />
                  <Input
                    id="login-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="请输入账号名，如 hr_demo"
                    className="h-11 pl-10 text-[13.5px]"
                    autoComplete="username"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-2 block text-[13px] font-medium text-secondary"
                >
                  登录密码
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-3.5 left-3.5 h-4 w-4 text-muted" />
                  <Input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    className="h-11 pl-10 text-[13.5px]"
                    autoComplete="current-password"
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-lg border border-border bg-status-danger-bg px-3.5 py-2.5 text-xs font-medium text-status-danger"
                >
                  {errorMsg}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                className="mt-1 h-11 w-full rounded-lg text-[13.5px]"
                loading={submitting}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                进入数字化人才平台
              </Button>
            </form>

            {/* 收纳式四角色测试账号（基于 Cult UI FloatingPanel 原生组件） */}
            {loadingDemos ? (
              <div className="mt-7 flex justify-end border-t border-border pt-5">
                <SkeletonBlock className="h-9 w-44 rounded-lg" />
              </div>
            ) : (
              demoData?.enabled &&
              demoData.accounts.length > 0 && (
                <div className="mt-7 flex items-center justify-between gap-3 border-t border-border pt-5">
                  <span className="text-xs text-muted">
                    快速体验不同角色视角？
                  </span>

                  <FloatingPanelRoot>
                    <FloatingPanelTrigger title="四角色体验测试账号">
                      <span className="inline-flex items-center gap-1.5">
                        <UsersRound
                          className="h-3.5 w-3.5 text-accent"
                          aria-hidden="true"
                        />
                        <span>体验测试账号</span>
                      </span>
                    </FloatingPanelTrigger>

                    <FloatingPanelContent
                      align="top-right"
                      className="w-[436px]"
                      headerExtra={
                        <span className="rounded-sm bg-surface px-2 py-0.5 font-mono text-[10.5px] text-muted">
                          默认密码：{demoData.default_password_hint || 'Talent@2026'}
                        </span>
                      }
                    >
                      <FloatingPanelBody>
                        <div className="grid grid-cols-2 gap-2.5">
                          {demoData.accounts.map((acc) => {
                            const isThisLoading =
                              quickLoadingUser === acc.username;
                            return (
                              <FloatingPanelButton
                                key={acc.username}
                                disabled={
                                  submitting || quickLoadingUser !== null
                                }
                                onMouseEnter={() =>
                                  setHoveredRole(acc.role_label)
                                }
                                onMouseLeave={() => setHoveredRole(null)}
                                onClick={() =>
                                  void performLogin(
                                    acc.username,
                                    demoData.default_password_hint ||
                                      'Talent@2026',
                                    true,
                                  )
                                }
                                className="group flex-col items-stretch"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <div className="flex min-w-0 items-center gap-2">
                                    <PersonaAvatar
                                      name={acc.display_name}
                                      role={acc.role_code}
                                      size="sm"
                                    />
                                    <div className="min-w-0">
                                      <div className="text-xs font-semibold text-primary group-hover:text-accent">
                                        {acc.role_label}
                                      </div>
                                      <div className="truncate text-[10.5px] text-muted">
                                        {isThisLoading
                                          ? '登录中...'
                                          : acc.display_name}
                                      </div>
                                    </div>
                                  </div>
                                  {!isThisLoading && (
                                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                                  )}
                                </div>
                                <span className="line-clamp-2 text-[10.5px] leading-snug text-secondary">
                                  {ROLE_BRIEF[acc.role_code]}
                                </span>
                              </FloatingPanelButton>
                            );
                          })}
                        </div>
                      </FloatingPanelBody>

                      <FloatingPanelFooter>
                        <FloatingPanelCloseButton label="收起" />
                        <span className="text-[11px] text-muted">
                          点击任意角色一键登录工作台
                        </span>
                      </FloatingPanelFooter>
                    </FloatingPanelContent>
                  </FloatingPanelRoot>
                </div>
              )
            )}
          </div>
        </motion.section>
      </div>
    </div>
  );
}
