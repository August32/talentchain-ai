import {
  ArrowUpRight,
  Database,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { BrandLogo } from '@/components/brand/BrandLogo';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { FlowingStatusPill } from '@/components/brand/OpticalHeaderWidgets';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import { Badge, Button, Input, SkeletonBlock } from '@/components/ui';
import { authOrgApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import { ROLE_DISPLAY_META, useAuthStore } from '@/stores/authStore';
import type { DemoAccountsData, UserRole } from '@/types';

const ROLE_BRIEF: Record<UserRole, string> = {
  hr: '简历批量解析查重 · 人岗匹配 · HITL 审批中心',
  executive: 'Vanna 口语化安全问数 · 缺口预警 · 图文报告导出',
  employee: '限时在线能力测评 · 短板课件打卡 · 成长轨迹台账',
  admin: '组织架构与角色权限 · 知识库运维 · Skills/Dify 审计',
};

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
    <div className="flex min-h-screen w-full items-center justify-center bg-canvas px-6 py-8 text-primary">
      <div className="mx-auto grid w-full max-w-[1240px] grid-cols-12 items-stretch gap-6">
        {/* 左侧 6 列：深曜石品牌建筑英雄锚点（BrandLogo + 链灵 Lumi + 四库安全背书） */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          className="sidebar-obsidian col-span-12 flex flex-col justify-between rounded-2xl border p-8 lg:col-span-6"
        >
          <div className="space-y-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <BrandLogo size={42} />
                <div>
                  <div className="text-[16px] font-bold tracking-tight text-on-inverse">
                    TalentChain AI
                  </div>
                  <div className="text-[11px] text-on-inverse/65">
                    2026 政企数智人才协同工作台
                  </div>
                </div>
              </div>
              <FlowingStatusPill mode={backendMode} />
            </div>

            <div className="space-y-3">
              <h1 className="text-[28px] leading-[1.28] font-bold tracking-tight text-on-inverse">
                识才、测才、配才、育才、析才
                <br />
                一体化人机协同决策底座
              </h1>
              <p className="max-w-lg text-[13.5px] leading-relaxed text-on-inverse/75">
                依托五大有状态业务智能体（LangGraph）、Milvus 私有向量检索与
                Vanna.ai
                只读安全问数沙箱，让简历建模、千人千卷测评、岗位缺口预警与制度溯源问答在同一桌面工作台闭环运转。
              </p>
            </div>

            {/* 链灵 Lumi 伴随展示卡 */}
            <div className="sidebar-user-card flex items-center gap-4 rounded-xl p-4">
              <div className="lumi-stage flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-border">
                <LumiMascot state={lumiState} size={52} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-on-inverse">
                    链灵 Lumi · 实时数智助手已就绪
                  </span>
                  <span className="h-1.5 w-1.5 rounded-full bg-status-success" />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-on-inverse/70">
                  {submitting || quickLoadingUser
                    ? '正在为您校验角色权限并加载专属工作台视图...'
                    : hoveredRole
                      ? `点击即可免密一键切换「${hoveredRole}」视角体验全流程业务`
                      : '覆盖语义搜人、安全问数、智能组卷与制度零幻觉溯源全链路。'}
                </p>
              </div>
            </div>

            {/* 架构安全双卡 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sidebar-user-card rounded-xl p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-on-inverse">
                  <ShieldCheck
                    className="h-4 w-4 text-accent-cyan"
                    aria-hidden="true"
                  />
                  <span>三类敏感变更强制人工把关</span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-on-inverse/70">
                  重复档案合并、能力等级调整（经办复核分离）、测评与培训派发全部挂起至
                  HITL 审批中心，支持边改边批。
                </p>
              </div>

              <div className="sidebar-user-card rounded-xl p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-on-inverse">
                  <Database
                    className="h-4 w-4 text-accent-cyan"
                    aria-hidden="true"
                  />
                  <span>Vanna 只读沙箱与制度隔离</span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-relaxed text-on-inverse/70">
                  问数仅持只读账号直连 PostgreSQL 分析库并拦截非 SELECT
                  语句；制度问答按四角色标量过滤，零幻觉拒答。
                </p>
              </div>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3 border-t border-border-strong/30 pt-4 text-[11.5px] text-on-inverse/60">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent-cyan" />
              MySQL + PostgreSQL + Milvus + Redis 四库隔离
            </span>
            <span>·</span>
            <span>JWT 24h 会话时效</span>
          </div>
        </motion.section>

        {/* 右侧 6 列：瓷白登录浮岛 + 四角色一键体验卡 */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="col-span-12 flex flex-col justify-center rounded-2xl border border-border bg-surface p-8 shadow-island lg:col-span-6"
        >
          <div className="mx-auto w-full max-w-[460px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-primary">
                  登录工作台
                </h2>
                <p className="mt-1 text-xs text-secondary">
                  按单位分配账号登录，系统将依据角色权限自动裁切导航与数据范围。
                </p>
              </div>
              <Badge tone="accent">Desktop SPA</Badge>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-1.5 block text-xs font-medium text-secondary"
                >
                  系统账号
                </label>
                <div className="relative">
                  <UserCheck className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted" />
                  <Input
                    id="login-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="请输入账号名，如 hr_demo"
                    className="h-10 pl-9"
                    autoComplete="username"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="mb-1.5 block text-xs font-medium text-secondary"
                >
                  登录密码
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted" />
                  <Input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    className="h-10 pl-9"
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
                className="h-10 w-full rounded-lg"
                loading={submitting}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                进入数字化人才平台
              </Button>
            </form>

            {/* 四角色一键体验切入区 */}
            {loadingDemos ? (
              <div className="mt-7 space-y-2.5 border-t border-border pt-5">
                <SkeletonBlock className="h-4 w-40 rounded-md" />
                <div className="grid grid-cols-2 gap-2.5">
                  <SkeletonBlock className="h-20 w-full rounded-xl" />
                  <SkeletonBlock className="h-20 w-full rounded-xl" />
                </div>
              </div>
            ) : (
              demoData?.enabled &&
              demoData.accounts.length > 0 && (
                <div className="mt-7 border-t border-border pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-primary">
                      四角色一键体验账号
                    </span>
                    <span className="rounded-md bg-elevated px-2 py-0.5 font-mono text-[11px] text-muted">
                      默认密码：{demoData.default_password_hint || 'Talent@2026'}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    {demoData.accounts.map((acc) => {
                      const isThisLoading = quickLoadingUser === acc.username;
                      return (
                        <button
                          key={acc.username}
                          type="button"
                          disabled={submitting || quickLoadingUser !== null}
                          onMouseEnter={() => setHoveredRole(acc.role_label)}
                          onMouseLeave={() => setHoveredRole(null)}
                          onClick={() =>
                            void performLogin(
                              acc.username,
                              demoData.default_password_hint || 'Talent@2026',
                              true,
                            )
                          }
                          className="kpi-card-hover group flex cursor-pointer flex-col rounded-xl border border-border bg-elevated p-3.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <div className="flex items-center justify-between gap-2">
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
                                <div className="truncate font-mono text-[10.5px] text-muted">
                                  {isThisLoading ? '登录中...' : acc.display_name}
                                </div>
                              </div>
                            </div>
                            {!isThisLoading && (
                              <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-accent opacity-0 transition-opacity group-hover:opacity-100" />
                            )}
                          </div>
                          <span className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-secondary">
                            {ROLE_BRIEF[acc.role_code]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}
          </div>
        </motion.section>
      </div>
    </div>
  );
}
