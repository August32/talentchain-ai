import {
  ArrowUpRight,
  KeyRound,
  Lock,
  Sparkles,
  TextCursorInput,
  UserCheck,
  UsersRound,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandLogo } from '@/components/brand/BrandLogo';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { FlowingStatusPill } from '@/components/brand/OpticalHeaderWidgets';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { Badge, Button, Input, SkeletonBlock } from '@/components/ui';

import {
  FloatingPanelBody,
  FloatingPanelCloseButton,
  FloatingPanelContent,
  FloatingPanelFooter,
  FloatingPanelRoot,
  FloatingPanelTrigger,
} from '@/components/ui/FloatingPanel';
import { authOrgApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import {
  clearStaleBusinessStorage,
  resolveHomePath,
  useAuthStore,
} from '@/stores/authStore';
import { useResumeUploadStore } from '@/stores/resumeUploadStore';
import type { DemoAccountItem, DemoAccountsData, UserRole } from '@/types';

const ROLE_BRIEF: Record<UserRole, string> = {
  hr: '简历批量解析查重 · 人岗匹配 · 人工审批中心',
  executive: '智能口语化问数 · 缺口预警 · 图文报告导出',
  employee: '限时在线能力测评 · 短板课件打卡 · 成长轨迹台账',
  admin: '组织架构与角色权限 · 知识库维护 · AI 技能与安全审计',
};

function resolveRoleBrief(account: DemoAccountItem): string {
  if (account.username === 'synthetic.demo.hr_reviewer') {
    return '独立复核 HR 视角 · 跨人审批校验 · 隔离确认流程';
  }
  return ROLE_BRIEF[account.role_code];
}

export function LoginPage() {
  const navigate = useNavigate();
  const {
    setSession,
    setCapabilities,
    setCapabilitiesStatus,
    setBackendMode,
    backendMode,
  } = useAuthStore();

  const [username, setUsername] = useState('hr_demo');
  const [password, setPassword] = useState('Talent@2026');
  const [submitting, setSubmitting] = useState(false);
  const [quickLoadingUser, setQuickLoadingUser] = useState<string | null>(null);
  const [hoveredRole, setHoveredRole] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filledHint, setFilledHint] = useState<string | null>(null);
  const [demoPanelOpen, setDemoPanelOpen] = useState(false);

  const [demoData, setDemoData] = useState<DemoAccountsData | null>(null);
  const [loadingDemos, setLoadingDemos] = useState(true);
  const reducedMotion = useReducedMotion();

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
    setFilledHint(null);
    if (isQuick) {
      setQuickLoadingUser(u);
    } else {
      setSubmitting(true);
    }
    try {
      const res = await authOrgApi.login({ username: u.trim(), password: p });
      useResumeUploadStore.getState().reset();
      clearStaleBusinessStorage();
      setSession(res.access_token, res.user);

      // Sync Standard capabilities before redirecting so custom roles land on their permitted route
      let supportsStandardCapabilities = false;
      try {
        const healthRes = await fetch('/api/v1/health', { method: 'GET' });
        if (healthRes.ok) {
          const ct = healthRes.headers.get('content-type') ?? '';
          if (ct.includes('application/json')) {
            const parsed = (await healthRes.json()) as {
              data?: { infrastructure?: unknown };
            };
            if (parsed?.data && 'infrastructure' in parsed.data) {
              supportsStandardCapabilities = true;
            }
          }
        }
      } catch {
        // let AppShell retry health discovery
      }

      if (supportsStandardCapabilities) {
        setCapabilitiesStatus('loading', null);
        setBackendMode('live');
        try {
          const nextCaps = await authOrgApi.capabilities();
          setCapabilities(nextCaps);
          const target = resolveHomePath(res.user, nextCaps, 'ready', 'live');
          navigate(target, { replace: true });
          return;
        } catch (capErr) {
          setCapabilities(null);
          setCapabilitiesStatus(
            'error',
            capErr instanceof Error ? capErr.message : '能力授权信息拉取失败',
          );
          navigate('/dashboard', { replace: true });
          return;
        }
      }

      setBackendMode('live');
      const target = resolveHomePath(res.user, null, 'idle', 'live');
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

  const resolveAccountPassword = (acc: DemoAccountItem): string =>
    acc.password_hint || demoData?.default_password_hint || 'Talent@2026';

  const handleFillAccount = (acc: DemoAccountItem) => {
    setUsername(acc.username);
    setPassword(resolveAccountPassword(acc));
    setErrorMsg(null);
    setFilledHint(
      `已填入「${acc.role_label} · ${acc.username}」登录信息，点击上方按钮即可登录。`,
    );
    setDemoPanelOpen(false);
  };

  const hasIndependentCredential = Boolean(
    demoData?.accounts.some(
      (acc) =>
        acc.password_hint &&
        demoData.default_password_hint &&
        acc.password_hint !== demoData.default_password_hint,
    ),
  );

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
      <div className="mx-auto grid w-full max-w-[1120px] grid-cols-12 items-stretch overflow-hidden rounded-2xl border border-border bg-surface shadow-float">
        <motion.section
          initial={reducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-glass-stage relative col-span-12 flex flex-col justify-between p-8 lg:col-span-6"
        >
          <span
            aria-hidden="true"
            className="liquid-orb liquid-orb-sky -top-12 -left-10 h-56 w-56"
          />
          <span
            aria-hidden="true"
            className="liquid-orb liquid-orb-teal right-0 bottom-8 h-52 w-52"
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

            <div className="flex flex-col items-center gap-3 py-3 text-center">
              <LumiMascot state={lumiState} size={184} />
              <h1 className="text-2xl font-semibold tracking-tight text-primary">
                识才、测才、配才、育才
              </h1>
              <p className="max-w-sm text-sm leading-relaxed text-secondary" aria-live="polite">
                {submitting || quickLoadingUser
                  ? '正在核验身份，准备工作台…'
                  : hoveredRole
                    ? '切换到' + hoveredRole + '视角'
                    : '我是青脉小呱，陪你了解人才、匹配岗位、规划成长。'}
              </p>
            </div>

            {/* 液态玻璃四维核心能力卡片 */}
            <div className="grid grid-cols-2 gap-2.5">
              {[
                { title: '精准识才', desc: '多源简历解析 · 六维数字画像' },
                { title: '人岗智配', desc: '权重可调模拟 · 断层缺口预警' },
                { title: '测训闭环', desc: '限时能力测评 · 靶向课件成长' },
                { title: '问数问策', desc: '口径权威统计 · 制度原文溯源' },
              ].map((card) => (
                <div
                  key={card.title}
                  className="liquid-glass-well rounded-xl px-3.5 py-2.5 text-left"
                >
                  <div className="text-xs font-semibold text-primary">
                    {card.title}
                  </div>
                  <div className="mt-0.5 text-[11px] text-secondary">
                    {card.desc}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="liquid-glass-divider relative z-10 mt-5 flex items-center justify-center border-t pt-3 text-[11px] text-secondary">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              多级权限隔离 · 隐私自动脱敏 · 24 小时安全会话
            </span>
          </div>
        </motion.section>


        <motion.section
          initial={reducedMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-12 flex flex-col justify-center bg-surface p-10 lg:col-span-6"
        >
          <div className="mx-auto w-full max-w-[440px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[22px] font-semibold tracking-tight text-primary">
                  登录工作台
                </h2>
                <p className="mt-1.5 text-[13px] leading-relaxed text-secondary">
                  请使用单位分配的账号登录。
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
                    onChange={(e) => {
                      setUsername(e.target.value);
                      if (filledHint) setFilledHint(null);
                    }}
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
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (filledHint) setFilledHint(null);
                    }}
                    placeholder="请输入密码"
                    className="h-11 pl-10 text-[13.5px]"
                    autoComplete="current-password"
                  />
                </div>
              </div>

              {filledHint && !errorMsg && (
                <div
                  role="status"
                  className="rounded-lg border border-border-accent bg-accent-subtle/60 px-3.5 py-2 text-xs font-medium text-accent"
                >
                  {filledHint}
                </div>
              )}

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

            {/* 收纳式本地测试账号（基于 Cult UI FloatingPanel 原生组件） */}
            {loadingDemos ? (
              <div className="mt-7 flex justify-end border-t border-border pt-5">
                <SkeletonBlock className="h-9 w-44 rounded-lg" />
              </div>
            ) : (
              demoData?.enabled &&
              demoData.accounts.length > 0 && (
                <div className="mt-7 flex items-center justify-between gap-3 border-t border-border pt-5">
                  <span className="text-xs text-muted">
                    本地测试免查文档，快速切换角色
                  </span>

                  <FloatingPanelRoot
                    open={demoPanelOpen}
                    onOpenChange={setDemoPanelOpen}
                  >
                    <FloatingPanelTrigger title="本地测试账号快捷切换">
                      <span className="inline-flex items-center gap-1.5">
                        <UsersRound
                          className="h-3.5 w-3.5 text-accent"
                          aria-hidden="true"
                        />
                        <span>测试账号（{demoData.accounts.length}）</span>
                      </span>
                    </FloatingPanelTrigger>

                    <FloatingPanelContent
                      align="top-right"
                      className="w-[568px]"
                      headerExtra={
                        <span className="rounded-sm bg-surface px-2 py-0.5 font-mono text-[10.5px] text-muted">
                          {hasIndependentCredential
                            ? '已自动匹配本机凭据'
                            : `默认密码：${demoData.default_password_hint || 'Talent@2026'}`}
                        </span>
                      }
                    >
                      <FloatingPanelBody>
                        <div className="grid grid-cols-2 gap-2.5">
                          {demoData.accounts.map((acc, idx) => {
                            const isThisLoading =
                              quickLoadingUser === acc.username;
                            const isBusy =
                              submitting || quickLoadingUser !== null;
                            const isFullRow =
                              demoData.accounts.length % 2 === 1 &&
                              idx === demoData.accounts.length - 1;
                            const isCurrentFilled =
                              username.trim() === acc.username;
                            return (
                              <div
                                key={acc.username}
                                className={`group relative flex flex-col justify-between rounded-xl border transition-colors ${
                                  isFullRow ? 'col-span-2' : ''
                                } ${
                                  isCurrentFilled
                                    ? 'border-border-accent bg-accent-subtle/55'
                                    : 'border-border bg-elevated/75 hover:border-border-accent hover:bg-accent-subtle/40'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2 px-3 pt-2.5">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onMouseEnter={() =>
                                      setHoveredRole(acc.role_label)
                                    }
                                    onMouseLeave={() => setHoveredRole(null)}
                                    onClick={() =>
                                      void performLogin(
                                        acc.username,
                                        resolveAccountPassword(acc),
                                        true,
                                      )
                                    }
                                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    <PersonaAvatar
                                      name={acc.display_name}
                                      role={acc.role_code}
                                      size="sm"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1">
                                        <span className="text-xs font-semibold text-primary group-hover:text-accent">
                                          {acc.role_label}
                                        </span>
                                        {!isThisLoading && (
                                          <ArrowUpRight className="h-3 w-3 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                                        )}
                                      </div>
                                      <div className="mt-0.5 text-[11px] text-muted">
                                        {isThisLoading
                                          ? '正在登录…'
                                          : acc.display_name}
                                      </div>
                                    </div>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleFillAccount(acc)}
                                    title="仅回填账号和密码到登录框"
                                    aria-label={`回填 ${acc.role_label} 账号和密码`}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2 py-1 text-[10.5px] font-medium text-secondary transition-colors hover:border-border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    <TextCursorInput
                                      className="h-3 w-3"
                                      aria-hidden="true"
                                    />
                                    <span>填入</span>
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onMouseEnter={() =>
                                    setHoveredRole(acc.role_label)
                                  }
                                  onMouseLeave={() => setHoveredRole(null)}
                                  onClick={() =>
                                    void performLogin(
                                      acc.username,
                                      resolveAccountPassword(acc),
                                      true,
                                    )
                                  }
                                  className="mt-1.5 flex w-full cursor-pointer flex-col gap-1 px-3 pb-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <span className="font-mono text-[10.5px] text-muted">
                                    {acc.username}
                                  </span>
                                  <span className="text-[11px] leading-snug text-secondary">
                                    {resolveRoleBrief(acc)}
                                  </span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </FloatingPanelBody>

                      <FloatingPanelFooter>
                        <FloatingPanelCloseButton label="收起" />
                        <span className="text-[11px] text-muted">
                          点卡片一键直登 · 点「填入」仅回填表单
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
