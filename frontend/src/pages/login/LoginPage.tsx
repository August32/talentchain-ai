import { ArrowRight, KeyRound } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Input, SkeletonBlock } from '@/components/ui';
import { authOrgApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import { ROLE_DISPLAY_META, useAuthStore } from '@/stores/authStore';
import type { DemoAccountsData, UserRole } from '@/types';

const ROLE_BRIEF: Record<UserRole, string> = {
  hr: '简历解析查重 · 人岗双向匹配 · 职级提报与 HITL 把关',
  executive: 'Vanna 只读问数 · 缺口预警 · 高阶调级终审与报告导出',
  employee: '限时在线测评 · 短板课件打卡 · AI 随堂测验与成长台账',
  admin: '组织架构权限 · 分级知识库 · Skills 编排与全局 Token 审计',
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
      {/* 顶部极静杂志刊头栏 */}
      <div className="border-b border-border">
        <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between px-8">
          <div className="flex items-center gap-2.5">
            <div className="relative flex h-6 w-6 items-center justify-center rounded-xs bg-ink-solid font-mono text-[11px] font-medium text-canvas">
              T
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent"
              />
            </div>
            <span className="text-sm font-medium tracking-[-0.02em] text-primary">
              TalentChain
            </span>
            <span className="font-mono text-xs text-muted">
              / 2026 AI 数字化人才平台
            </span>
          </div>

          <div className="flex items-center gap-3 font-mono text-xs text-muted">
            <Badge tone={backendMode === 'live' ? 'spectrum-grep' : 'spectrum-done'}>
              {backendMode === 'live' ? 'LIVE · FASTAPI + BAILIAN' : 'MOCK · PREVIEW'}
            </Badge>
            <span className="hidden sm:inline">PC Web &gt;= 1280px</span>
          </div>
        </div>
      </div>

      <div className="mx-auto grid max-w-[1320px] grid-cols-12 items-start gap-12 px-8 py-14 lg:py-20">
        {/* 左侧 7 列：杂志级 Weight 400 负字距宣言 + AI 五阶推理光谱与架构契约 */}
        <section className="col-span-12 space-y-8 lg:col-span-7 lg:pr-6">
          <div className="space-y-4">
            <div className="font-mono text-xs tracking-[0.03em] text-muted">
              system :: langgraph_agents(5) · milvus_1024d · vanna_pg_readonly
            </div>
            <h1 className="editorial-display text-[38px] font-normal leading-[1.14] tracking-[-0.03em] text-primary xl:text-[44px]">
              识才、测才、配才、育才、析才，
              <br />
              安静克制的人机协同决策台。
            </h1>
            <p className="max-w-xl text-[15px] leading-[1.7] text-secondary">
              依托五大有状态业务智能体、私有向量知识库与数据库级只读问数沙箱，将多格式简历建模、千人千卷自适应测评、双向可解释人岗匹配及经办复核分离审批，收敛于同一张无干扰暖纸工作台。
            </p>
          </div>

          {/* Cursor 标志性五阶 AI 推理时间轴光谱预览条 */}
          <div className="space-y-2.5">
            <div className="font-mono text-[11px] text-muted">
              AGENT EXECUTION SPECTRUM · 智能体全链路透明可观测
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="spectrum-thinking">01 THINKING · 意图研判</Badge>
              <Badge tone="spectrum-read">02 RETRIEVING · 向量召回</Badge>
              <Badge tone="spectrum-edit">03 RERANKING · 语义精排</Badge>
              <Badge tone="spectrum-grep">04 SQL_GUARD · 只读沙箱</Badge>
              <Badge tone="spectrum-done">05 HITL_GATE · 人工复核</Badge>
            </div>
          </div>

          {/* 无卡片套娃的 1px 贯穿细线架构参数栏 */}
          <div className="divide-y divide-border border-y border-border">
            <div className="grid grid-cols-12 gap-4 py-4">
              <div className="col-span-4 font-mono text-xs text-muted">
                01 / 经办与复核分离
              </div>
              <div className="col-span-8 text-xs leading-relaxed text-secondary">
                重复档案合并、人才职级调整、测训任务下发全部挂起至 PostgreSQL Checkpointer；人工调级强制由管理层或管理员异人终审，杜绝越权静默改库。
              </div>
            </div>
            <div className="grid grid-cols-12 gap-4 py-4">
              <div className="col-span-4 font-mono text-xs text-muted">
                02 / 只读问数与分级检索
              </div>
              <div className="col-span-8 text-xs leading-relaxed text-secondary">
                Vanna 仅持 `vanna_readonly` 只读连接直连统计分析库并经 SQLGlot 拦截一切非 SELECT 语句；制度知识库在向量召回层按角色物理隔离高管机密条款。
              </div>
            </div>
            <div className="grid grid-cols-12 gap-4 py-4">
              <div className="col-span-4 font-mono text-xs text-muted">
                03 / 四库混合存储底座
              </div>
              <div className="col-span-8 font-mono text-xs text-primary">
                MySQL 8.0 (交易/权限) · PostgreSQL 16 (档案/宽表) · Milvus 2.4 (5 向量分库) · Redis 7
              </div>
            </div>
          </div>
        </section>

        {/* 右侧 5 列：贴边无套娃 IDE 登录纸页（上方表单 + 下方 1px 十字分割四角色体验格） */}
        <section className="col-span-12 lg:col-span-5">
          <div className="overflow-hidden rounded-lg border border-border bg-surface">
            <div className="p-7">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-xl font-normal tracking-[-0.02em] text-primary">
                  身份认证登录
                </h2>
                <span className="font-mono text-[11px] text-muted">
                  JWT · 24h session
                </span>
              </div>
              <p className="mt-1 text-xs text-secondary">
                系统将依据账号角色与数据域（`all / dept / self`）自动裁剪导航与检索范围。
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="login-username"
                    className="mb-1.5 block font-mono text-[11px] text-secondary"
                  >
                    USERNAME · 系统账号
                  </label>
                  <Input
                    id="login-username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="请输入账号名，如 hr_demo"
                    autoComplete="username"
                    className="font-mono"
                  />
                </div>

                <div>
                  <label
                    htmlFor="login-password"
                    className="mb-1.5 block font-mono text-[11px] text-secondary"
                  >
                    PASSWORD · 登录密码
                  </label>
                  <Input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="请输入密码"
                    autoComplete="current-password"
                    className="font-mono"
                  />
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="border-l-2 border-l-status-danger bg-status-danger-bg px-3 py-2 text-xs text-status-danger"
                  >
                    {errorMsg}
                  </div>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  className="mt-1 h-10 w-full"
                  loading={submitting}
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  进入数字化人才工作台
                </Button>
              </form>
            </div>

            {/* 贴边 1px 十字网格四角色快捷切入区（零嵌套圆角框） */}
            {loadingDemos ? (
              <div className="border-t border-border bg-elevated p-5 space-y-2">
                <SkeletonBlock className="h-4 w-36" />
                <SkeletonBlock className="h-20 w-full" />
              </div>
            ) : (
              demoData?.enabled &&
              demoData.accounts.length > 0 && (
                <div className="border-t border-border bg-elevated">
                  <div className="flex items-center justify-between border-b border-border-soft px-5 py-2.5">
                    <span className="font-mono text-[11px] text-secondary">
                      QUICK SWITCH · 四角色一键体验
                    </span>
                    <span className="font-mono text-[11px] text-muted">
                      pwd: {demoData.default_password_hint || 'Talent@2026'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 divide-x divide-y divide-border-soft">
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
                          className="group flex cursor-pointer flex-col justify-between p-4 text-left transition-colors duration-150 hover:bg-surface disabled:cursor-not-allowed disabled:opacity-55"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-semibold text-primary group-hover:text-accent">
                                {acc.role_label}
                              </span>
                              <ArrowRight className="h-3 w-3 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-muted">
                              {isThisLoading
                                ? 'authenticating...'
                                : `${acc.display_name} (@${acc.username})`}
                            </div>
                          </div>
                          <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-secondary">
                            {ROLE_BRIEF[acc.role_code]}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
