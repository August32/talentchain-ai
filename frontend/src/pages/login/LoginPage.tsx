import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  FileSearch,
  GitCompareArrows,
  KeyRound,
  Lock,
  Sparkles,
  Target,
  UserCheck,
  UsersRound,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandLogo } from '@/components/brand/BrandLogo';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { FlowingStatusPill } from '@/components/brand/OpticalHeaderWidgets';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { Badge, Button, Input, SkeletonBlock, cn } from '@/components/ui';
import { AnimatedList } from '@/components/ui/AnimatedList';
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

interface LiveFeedItem {
  id: string;
  tag: string;
  title: string;
  detail: string;
  time: string;
  metric: string;
  tone: 'accent' | 'success' | 'warning';
  icon: typeof FileSearch;
}

const LIVE_FEED_ITEMS: LiveFeedItem[] = [
  {
    id: 'archive',
    tag: '识才建档',
    title: 'AI 完成 12 份简历解析与查重',
    detail: '已提炼六维能力画像 · 1 份疑似重复挂起待核对',
    time: '刚刚',
    metric: '均分 92',
    tone: 'accent',
    icon: FileSearch,
  },
  {
    id: 'matching',
    tag: '人岗匹配',
    title: 'AI 智能体架构师候选匹配就绪',
    detail: '林清源综合契合度位列首位，技能与履历全覆盖',
    time: '1 分钟前',
    metric: '契合 94%',
    tone: 'success',
    icon: Target,
  },
  {
    id: 'gap-alert',
    tag: '缺口预警',
    title: '定位关键岗位人才梯队断层',
    detail: '政务数据治理专家高潜储备不足，已生成补位推荐',
    time: '3 分钟前',
    metric: '需补位',
    tone: 'warning',
    icon: AlertTriangle,
  },
  {
    id: 'assessment',
    tag: '测训接力',
    title: '限时能力测评自动阅卷完成',
    detail: '张伟六维雷达研判已产出，自动接力生成培训建议',
    time: '5 分钟前',
    metric: '86 分',
    tone: 'accent',
    icon: Award,
  },
  {
    id: 'analytics',
    tag: '智能问数',
    title: '35 岁以下青年骨干分布盘点完成',
    detail: '覆盖 5 个核心部门 · 只读安全查库并支持导出报告',
    time: '8 分钟前',
    metric: '5 视图',
    tone: 'success',
    icon: BarChart3,
  },
  {
    id: 'approval',
    tag: '人工把关',
    title: '职级晋升复核已批准并留痕',
    detail: '经办与复核分离校验通过 · 成长台账已实时同步',
    time: '12 分钟前',
    metric: '已生效',
    tone: 'success',
    icon: GitCompareArrows,
  },
];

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
  const [feedPaused, setFeedPaused] = useState(false);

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

            {/* 精炼主标题 + 青脉小呱晶透玻璃徽章 */}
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
                      : '青脉小呱全程伴随，选育用留一站闭环。'}
                </p>
              </div>
              <div className="liquid-glass-chip flex h-13 w-13 shrink-0 items-center justify-center rounded-xl">
                <LumiMascot state={lumiState} size={40} />
              </div>
            </div>

            {/* Magic UI Animated List 实时工作台动态流 */}
            <div
              className="pt-1"
              onMouseEnter={() => setFeedPaused(true)}
              onMouseLeave={() => setFeedPaused(false)}
            >
              <div className="mb-2 flex items-center justify-between px-0.5 text-[11px]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-status-success" />
                  工作台实时协同动态
                </span>
                <span className="text-[10.5px] text-secondary">
                  {feedPaused ? '已暂停预览' : '实时推送中'}
                </span>
              </div>

              <AnimatedList
                items={LIVE_FEED_ITEMS}
                delay={2300}
                maxVisible={4}
                paused={feedPaused}
                className="h-[268px]"
                renderItem={(item) => {
                  const Icon = item.icon;
                  return (
                    <div className="liquid-glass-card flex items-center gap-3 rounded-xl px-3.5 py-2.5 transition-transform duration-200 hover:scale-[1.015]">
                      <span
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
                          item.tone === 'accent' && 'bg-accent-subtle text-accent',
                          item.tone === 'success' &&
                            'bg-status-success-bg text-status-success',
                          item.tone === 'warning' &&
                            'bg-status-warning-bg text-status-warning',
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[12.5px] font-semibold text-primary">
                            {item.title}
                          </span>
                          <span className="shrink-0 text-[10px] text-muted">
                            {item.time}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <span className="truncate text-[11px] text-secondary">
                            {item.detail}
                          </span>
                          <span
                            className={cn(
                              'liquid-glass-chip shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                              item.tone === 'accent' && 'text-accent',
                              item.tone === 'success' && 'text-status-success',
                              item.tone === 'warning' && 'text-status-warning',
                            )}
                          >
                            {item.metric}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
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
