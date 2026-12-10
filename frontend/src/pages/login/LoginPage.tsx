import {
  Database,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Card, Input, SkeletonBlock } from '@/components/ui';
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
          setDemoData({ enabled: false, default_password_hint: '', accounts: [] });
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

  return (
    <div className="min-h-screen w-full bg-canvas text-primary">
      <div className="mx-auto grid min-h-screen max-w-[1360px] grid-cols-12 items-center gap-10 px-8 py-10">
        {/* 左侧：政企数智人才平台定位与四库安全架构背书 */}
        <section className="col-span-12 space-y-7 lg:col-span-6 lg:pr-6">
          <div className="inline-flex items-center gap-2.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-secondary">
            <span className="flex h-5 w-5 items-center justify-center rounded-sm bg-accent text-[11px] font-semibold text-on-accent">
              TC
            </span>
            <span>2026AI数字化人才平台 · 政企私有化工作台</span>
          </div>

          <div className="space-y-3">
            <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-primary">
              识才、测才、配才、育才、析才
              <br />
              一体化人机协同决策底座
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-secondary">
              依托五大有状态业务智能体（LangGraph）、Milvus 私有向量检索与 Vanna.ai
              只读安全问数沙箱，让简历建模、千人千卷测评、岗位缺口预警与制度溯源问答在同一桌面工作台闭环运转。
            </p>
          </div>

          {/* 架构安全背书条：采用 1px 细线表面层级而非厚重阴影 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <ShieldCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>三类敏感变更强制 HR 把关</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                重复档案合并、能力等级正式调整、测评与培训派发全部挂起至 HITL 审批中心，支持边改边批与隔夜恢复。
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <Database className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>Vanna 只读沙箱与分级制度隔离</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                问数仅持只读账号直连 PostgreSQL 分析库并拦截非 SELECT 语句；制度问答按四角色标量过滤，零幻觉拒答。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              MySQL + PostgreSQL + Milvus + Redis 四库隔离
            </span>
            <span>·</span>
            <span>JWT 24h 会话时效</span>
            <span>·</span>
            <span>
              当前接口态：{backendMode === 'live' ? '已连接实时后端' : '独立前端高保真仿真就绪'}
            </span>
          </div>
        </section>

        {/* 右侧：纯净登录卡片 + 可配置四角色一键体验卡 */}
        <section className="col-span-12 lg:col-span-6">
          <Card className="mx-auto max-w-[500px] p-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-primary">
                  登录工作台
                </h2>
                <p className="mt-1 text-xs text-secondary">
                  按单位分配账号登录，系统将依据角色权限自动裁切导航与数据范围。
                </p>
              </div>
              <Badge tone="neutral">PC Web</Badge>
            </div>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="login-username"
                  className="mb-1.5 block text-xs font-medium text-secondary"
                >
                  系统账号
                </label>
                <div className="relative">
                  <UserCheck className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
                  <Input
                    id="login-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="请输入账号名，如 hr_demo"
                    className="pl-9"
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
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
                  <Input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    className="pl-9"
                    autoComplete="current-password"
                  />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="rounded-md border border-border bg-status-danger-bg px-3 py-2 text-xs text-status-danger"
                >
                  {errorMsg}
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                className="w-full"
                loading={submitting}
              >
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                进入数字化人才平台
              </Button>
            </form>

            {/* 四角色一键体验切入区 */}
            {loadingDemos ? (
              <div className="mt-6 space-y-2 border-t border-border pt-5">
                <SkeletonBlock className="h-4 w-40" />
                <div className="grid grid-cols-2 gap-2.5">
                  <SkeletonBlock className="h-16 w-full" />
                  <SkeletonBlock className="h-16 w-full" />
                </div>
              </div>
            ) : (
              demoData?.enabled &&
              demoData.accounts.length > 0 && (
                <div className="mt-6 border-t border-border pt-5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-primary">
                      四角色一键体验账号
                    </span>
                    <span className="font-mono text-[11px] text-muted">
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
                          onClick={() =>
                            void performLogin(
                              acc.username,
                              demoData.default_password_hint || 'Talent@2026',
                              true,
                            )
                          }
                          className="group flex cursor-pointer flex-col rounded-md border border-border bg-elevated p-3 text-left transition-colors duration-150 hover:border-accent hover:bg-accent-subtle disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-xs font-semibold text-primary group-hover:text-accent">
                              {acc.role_label}
                            </span>
                            <span className="font-mono text-[11px] text-muted">
                              {isThisLoading ? '登录中...' : acc.display_name}
                            </span>
                          </div>
                          <span className="mt-1 line-clamp-2 text-[11px] leading-snug text-secondary">
                            {ROLE_BRIEF[acc.role_code]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}
          </Card>
        </section>
      </div>
    </div>
  );
}
