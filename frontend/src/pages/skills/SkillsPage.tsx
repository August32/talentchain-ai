import {
  Activity,
  ArrowUpRight,
  Blocks,
  CheckCircle2,
  Cpu,
  Play,
  PlugZap,
  Power,
  Save,
  ShieldCheck,
  Sliders,
  Terminal,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { LumiMascot } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { skillsHitlAdminApi } from '@/services/api';
import { MODELS_CAPABILITY_FEATURE } from '@/services/models';
import { hasCapabilityFeature, useAuthStore } from '@/stores/authStore';
import type { SkillComponentOut } from '@/types';
import { ModelRuntimePanel } from './ModelRuntimePanel';
import { ModelGovernancePanel } from './ModelGovernancePanel';
import { WorkflowPanel } from './WorkflowPanel';

type SkillsWorkspaceSection = 'skills' | 'models' | 'workflows';
type SkillFilter = 'all' | 'enabled' | 'disabled' | 'dify';

const WORKSPACE_SECTIONS: ReadonlyArray<{
  value: SkillsWorkspaceSection;
  label: string;
}> = [
  { value: 'skills', label: '技能组件管理' },
  { value: 'models', label: '模型路由与复核' },
  { value: 'workflows', label: '流程版本与运行' },
];

const SKILL_TABS: Array<{ value: SkillFilter; label: string }> = [
  { value: 'all', label: '全部技能' },
  { value: 'enabled', label: '运行中' },
  { value: 'disabled', label: '已停用' },
  { value: 'dify', label: '外部扩展' },
];

export function SkillsPage() {
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const isAdmin = user?.role_code === 'admin';
  const modelsEnabled = hasCapabilityFeature(
    capabilities,
    MODELS_CAPABILITY_FEATURE,
  );

  const [searchParams, setSearchParams] = useSearchParams();
  const activeSection: SkillsWorkspaceSection =
    searchParams.get('tab') === 'workflows' ? 'workflows' : searchParams.get('tab') === 'models' ? 'models' : 'skills';

  const switchSection = (next: SkillsWorkspaceSection) => {
    const updated = new URLSearchParams(searchParams);
    if (next === 'skills') {
      updated.delete('tab');
    } else {
      updated.set('tab', next);
    }
    setSearchParams(updated, { replace: true });
  };

  const [skills, setSkills] = useState<SkillComponentOut[]>([]);
  const [filter, setFilter] = useState<SkillFilter>('all');
  const [prefDrafts, setPrefDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [runningCode, setRunningCode] = useState<string | null>(null);
  const [execResult, setExecResult] = useState<{
    skill_code: string;
    output_summary: string;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Register Dify workflow modal (Admin only)
  const [difyOpen, setDifyOpen] = useState(false);
  const [difyCode, setDifyCode] = useState('dify_custom_talent_review');
  const [difyName, setDifyName] = useState('专项梯队盘点自定义工作流');
  const [difyUrl, setDifyUrl] = useState('http://dify-api:5001/v1');
  const [difyKey, setDifyKey] = useState('app-talentchain-2026-demo');
  const [difyPref, setDifyPref] = useState(
    '输出重点部门人才断层与定向引进建议摘要',
  );
  const [registering, setRegistering] = useState(false);
  const [difyError, setDifyError] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await skillsHitlAdminApi.listSkills();
      setSkills(list);
      const map: Record<string, string> = {};
      list.forEach((s) => {
        map[s.skill_code] = s.custom_preference_rule ?? '';
      });
      setPrefDrafts(map);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载 AI 技能组件失败',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setExecResult(null);
    setToastMsg(null);
    setErrorMsg(null);
    void loadSkills();
  }, [loadSkills, sessionNonce]);

  const handleToggleEnabled = async (sk: SkillComponentOut) => {
    const nextEnabled = sk.is_enabled === 1 ? 0 : 1;
    setSavingCode(sk.skill_code);
    setToastMsg(null);
    try {
      const updated = await skillsHitlAdminApi.updateSkill(sk.skill_code, {
        is_enabled: nextEnabled,
        custom_preference_rule:
          prefDrafts[sk.skill_code] ?? sk.custom_preference_rule,
      });
      setSkills((prev) =>
        prev.map((item) =>
          item.skill_code === sk.skill_code ? updated : item,
        ),
      );
      setToastMsg(
        `技能「${sk.skill_name}」已切换为【${nextEnabled === 1 ? '已启用' : '已停用'}】，配置已实时生效。`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '切换技能开关失败');
    } finally {
      setSavingCode(null);
    }
  };

  const handleSavePreference = async (sk: SkillComponentOut) => {
    setSavingCode(sk.skill_code);
    setToastMsg(null);
    try {
      const updated = await skillsHitlAdminApi.updateSkill(sk.skill_code, {
        is_enabled: sk.is_enabled,
        custom_preference_rule: prefDrafts[sk.skill_code] ?? '',
      });
      setSkills((prev) =>
        prev.map((item) =>
          item.skill_code === sk.skill_code ? updated : item,
        ),
      );
      setToastMsg(
        `已更新「${sk.skill_name}」的业务偏好规则，后续 AI 执行将自动按新规则生效。`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存业务偏好规则失败');
    } finally {
      setSavingCode(null);
    }
  };

  const handleExecuteSkill = async (sk: SkillComponentOut) => {
    setRunningCode(sk.skill_code);
    setExecResult(null);
    setErrorMsg(null);
    try {
      const res = await skillsHitlAdminApi.executeSkill(sk.skill_code, {
        trigger_source: 'manual_workbench',
      });
      setExecResult({
        skill_code: sk.skill_code,
        output_summary: res.output_summary,
      });
      void loadSkills();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : '执行技能失败（请检查技能是否处于启用态或外部工作流服务是否在线）',
      );
    } finally {
      setRunningCode(null);
    }
  };

  const handleRegisterDify = async () => {
    if (
      !difyCode.trim() ||
      !difyName.trim() ||
      !difyUrl.trim() ||
      !difyKey.trim()
    ) {
      setDifyError('请完整填写技能标识、名称、接入地址与访问密钥');
      return;
    }
    setRegistering(true);
    setDifyError(null);
    try {
      await skillsHitlAdminApi.registerDifySkill({
        skill_code: difyCode.trim(),
        skill_name: difyName.trim(),
        dify_base_url: difyUrl.trim(),
        dify_api_key: difyKey.trim(),
        custom_preference_rule: difyPref.trim() || null,
      });
      setDifyOpen(false);
      setToastMsg(`已成功接入自定义扩展工作流「${difyName.trim()}」`);
      void loadSkills();
    } catch (err) {
      setDifyError(
        err instanceof Error ? err.message : '接入扩展工作流失败',
      );
    } finally {
      setRegistering(false);
    }
  };

  const stats = useMemo(() => {
    const enabledCount = skills.filter((s) => s.is_enabled === 1).length;
    const disabledCount = skills.length - enabledCount;
    const difyCount = skills.filter((s) => s.provider_type === 'dify').length;
    const totalCalls = skills.reduce((acc, s) => acc + s.call_count, 0);
    return {
      total: skills.length,
      enabledCount,
      disabledCount,
      difyCount,
      totalCalls,
    };
  }, [skills]);

  const visibleSkills = useMemo(() => {
    if (filter === 'enabled') return skills.filter((s) => s.is_enabled === 1);
    if (filter === 'disabled') return skills.filter((s) => s.is_enabled !== 1);
    if (filter === 'dify') return skills.filter((s) => s.provider_type === 'dify');
    return skills;
  }, [filter, skills]);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 0. 技能中心二级工作区切换（保留原有技能管理 + 新增模型路由与复核） */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3 shadow-island">
        <LayoutGroup id="skills-workspace-section-tabs">
          <div
            role="tablist"
            aria-label="技能中心工作区"
            className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1"
          >
            {WORKSPACE_SECTIONS.map((sec) => {
              const active = activeSection === sec.value;
              return (
                <button
                  key={sec.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => switchSection(sec.value)}
                  className={cn(
                    'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3.5 py-1.5 text-xs font-medium transition-colors duration-150',
                    active
                      ? 'text-on-accent'
                      : 'text-secondary hover:text-primary',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="skills-workspace-section-pill"
                      transition={{
                        type: 'spring',
                        stiffness: 320,
                        damping: 23,
                        mass: 0.9,
                      }}
                      aria-hidden="true"
                      className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                    />
                  )}
                  {sec.value === 'skills' ? (
                    <Blocks className="relative z-10 h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="relative z-10 h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span className="relative z-10">{sec.label}</span>
                  {sec.value === 'models' && (
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 text-xs',
                        active
                          ? 'bg-surface/20 text-on-accent'
                          : 'bg-surface/80 text-muted',
                      )}
                    >
                      {modelsEnabled ? '已开放' : '未启用'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </LayoutGroup>

        <span className="text-xs text-muted">
          {activeSection === 'skills'
            ? '管理平台内置技能、业务偏好规则与外部扩展工作流'
            : '管理模型分级路由、固定连通性探测、多币种定价与输出复核差异'}
        </span>
      </div>

      {activeSection === 'workflows' ? <WorkflowPanel skills={skills} /> : activeSection === 'models' ? (
        <div className="space-y-4"><ModelRuntimePanel /><ModelGovernancePanel /></div>
      ) : (
        <>
          {/* 1. 顶部 4 栏交互式技能中台 KPI 带 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            key: 'all' as SkillFilter,
            label: '已注册技能组件',
            value: stats.total,
            unit: '个',
            sub: '内置能力与扩展流程统一管理',
            icon: Blocks,
            tone: 'accent' as const,
            active: filter === 'all',
            onClick: () => setFilter('all'),
          },
          {
            key: 'enabled' as SkillFilter,
            label: '当前启用态技能',
            value: stats.enabledCount,
            unit: '个',
            sub: '开关切换后全站实时生效',
            icon: Power,
            tone: 'success' as const,
            active: filter === 'enabled',
            onClick: () =>
              setFilter((p) => (p === 'enabled' ? 'all' : 'enabled')),
          },
          {
            key: 'dify' as SkillFilter,
            label: '外部扩展工作流',
            value: stats.difyCount,
            unit: '个',
            sub: '支持低代码工作流动态挂载',
            icon: PlugZap,
            tone: 'warning' as const,
            active: filter === 'dify',
            onClick: () => setFilter((p) => (p === 'dify' ? 'all' : 'dify')),
          },
          {
            key: 'calls',
            label: '累计智能体调用',
            value: stats.totalCalls,
            unit: '次',
            sub: '全链路写入 AI 安全审计表',
            icon: Activity,
            tone: 'neutral' as const,
            active: false,
            onClick: () => setFilter('all'),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              className={cn(
                'kpi-card-hover group relative flex cursor-pointer items-start justify-between gap-3 overflow-hidden rounded-xl border bg-surface px-4 py-3.5 text-left shadow-island',
                item.active ? 'border-border-accent' : 'border-border',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-x-4 top-0 h-[2.5px] origin-center rounded-b-full transition-all duration-300 ease-out',
                  item.tone === 'accent' && 'bg-accent',
                  item.tone === 'success' && 'bg-status-success',
                  item.tone === 'warning' && 'bg-status-warning',
                  item.tone === 'neutral' && 'bg-inverse',
                  item.active
                    ? 'scale-x-100 opacity-90'
                    : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-80',
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-muted">
                  {item.label}
                </div>
                <div
                  className={cn(
                    'mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums transition-colors duration-200',
                    item.tone === 'accent' && 'group-hover:text-accent',
                    item.tone === 'success' && 'group-hover:text-status-success',
                    item.tone === 'warning' && 'group-hover:text-status-warning',
                  )}
                >
                  <span>{item.value}</span>
                  <span className="font-sans text-xs font-normal text-muted">
                    {item.unit}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11.5px] text-secondary">
                  <span className="truncate">{item.sub}</span>
                  <span className="inline-flex shrink-0 translate-x-1 items-center gap-0.5 text-[10.5px] font-medium text-accent opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100">
                    查看
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </div>
              </div>
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6',
                  item.tone === 'accent' && 'bg-accent-subtle text-accent',
                  item.tone === 'success' &&
                    'bg-status-success-bg text-status-success',
                  item.tone === 'warning' &&
                    'bg-status-warning-bg text-status-warning',
                  item.tone === 'neutral' && 'bg-subtle text-secondary',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. 控制岛：高对比弹簧分组切换 + 挂载 Dify 工作流 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="flex flex-wrap items-center gap-3">
          <LayoutGroup id="skills-filter-tabs">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1">
              {SKILL_TABS.map((tab) => {
                const active = filter === tab.value;
                const cnt =
                  tab.value === 'all'
                    ? stats.total
                    : tab.value === 'enabled'
                      ? stats.enabledCount
                      : tab.value === 'disabled'
                        ? stats.disabledCount
                        : stats.difyCount;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setFilter(tab.value)}
                    className={cn(
                      'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'text-on-accent'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="skills-filter-pill"
                        transition={{
                          type: 'spring',
                          stiffness: 320,
                          damping: 23,
                          mass: 0.9,
                        }}
                        aria-hidden="true"
                        className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 font-mono text-[10.5px] tabular-nums',
                        active
                          ? 'bg-surface/20 text-on-accent'
                          : 'bg-surface/80 text-muted',
                      )}
                    >
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <p className="hidden text-xs text-muted xl:block">
            核心规则受系统安全保护，可通过业务偏好按年度人才导向灵活调优
          </p>
        </div>

        {isAdmin && (
          <Button
            variant="primary"
            onClick={() => {
              setDifyError(null);
              setDifyOpen(true);
            }}
          >
            <PlugZap className="h-4 w-4" />
            接入自定义工作流
          </Button>
        )}
      </div>

      {/* 操作提示与深曜石试运行终端回显 */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{toastMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setToastMsg(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {execResult && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="sql-terminal rounded-xl border border-border-strong p-4 shadow-island"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="sidebar-user-card shrink-0 rounded-xl p-1">
                  <LumiMascot state="celebrate" size={34} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono text-xs font-semibold text-on-inverse">
                    <Terminal className="h-3.5 w-3.5 text-accent-cyan" />
                    <span>技能试运行结果</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-on-inverse/85">
                    {execResult.output_summary}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="关闭回显"
                onClick={() => setExecResult(null)}
                className="sidebar-btn-subtle cursor-pointer rounded-md p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {errorMsg && (
        <ErrorState message={errorMsg} onRetry={() => void loadSkills()} />
      )}

      {/* 3. 双栏模块化技能浮岛网格 */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SkeletonBlock className="h-52 w-full rounded-xl" />
          <SkeletonBlock className="h-52 w-full rounded-xl" />
          <SkeletonBlock className="h-52 w-full rounded-xl" />
          <SkeletonBlock className="h-52 w-full rounded-xl" />
        </div>
      ) : visibleSkills.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-10 shadow-island">
          <EmptyState
            title="当前分组暂无技能组件"
            description="可切换上方筛选分组或通过右上角接入新的自定义扩展工作流。"
            icon={<Blocks className="h-5 w-5" />}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {visibleSkills.map((sk, idx) => {
            const enabled = sk.is_enabled === 1;
            const isSaving = savingCode === sk.skill_code;
            const isRunning = runningCode === sk.skill_code;
            const isDirty =
              (prefDrafts[sk.skill_code] ?? '') !==
              (sk.custom_preference_rule ?? '');

            return (
              <motion.div
                key={sk.skill_code}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.24,
                  delay: Math.min(idx * 0.04, 0.24),
                  ease: [0.22, 1, 0.36, 1],
                }}
                className={cn(
                  'flex min-w-0 flex-col justify-between rounded-xl border p-5 shadow-island transition-all duration-200',
                  enabled
                    ? 'border-border bg-surface hover:border-border-accent'
                    : 'border-border bg-elevated/80 opacity-85',
                )}
              >
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                          sk.provider_type === 'dify'
                            ? 'bg-status-warning-bg text-status-warning'
                            : enabled
                              ? 'bg-accent-subtle text-accent'
                              : 'bg-subtle text-muted',
                        )}
                      >
                        {sk.provider_type === 'dify' ? (
                          <PlugZap className="h-5 w-5" />
                        ) : (
                          <Cpu className="h-5 w-5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[14.5px] font-semibold text-primary">
                            {sk.skill_name}
                          </h2>
                          <Badge
                            tone={
                              sk.provider_type === 'dify' ? 'warning' : 'accent'
                            }
                            className="text-[10.5px]"
                          >
                            {sk.provider_type === 'dify'
                              ? '外部扩展工作流'
                              : '平台内置能力'}
                          </Badge>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted tabular-nums">
                          <span>累计调用 {sk.call_count} 次</span>
                        </div>
                      </div>
                    </div>

                    {/* 原生触感物理拨动开关 */}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      disabled={isSaving}
                      onClick={() => void handleToggleEnabled(sk)}
                      aria-label={enabled ? '停用技能' : '启用技能'}
                      className={cn(
                        'inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all duration-200 disabled:opacity-50',
                        enabled
                          ? 'border-border bg-status-success-bg text-status-success'
                          : 'border-border bg-subtle text-muted',
                      )}
                    >
                      <span
                        className={cn(
                          'relative inline-flex h-4 w-7 items-center rounded-full transition-colors duration-200',
                          enabled ? 'bg-status-success' : 'bg-border-strong',
                        )}
                      >
                        <motion.span
                          layout
                          transition={{
                            type: 'spring',
                            stiffness: 500,
                            damping: 30,
                          }}
                          className={cn(
                            'h-3 w-3 rounded-full bg-surface shadow-xs',
                            enabled ? 'ml-3.5' : 'ml-0.5',
                          )}
                        />
                      </span>
                      <span>{enabled ? '已启用' : '已停用'}</span>
                    </button>
                  </div>

                  {/* 业务偏好安全补充槽 */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <label className="flex items-center gap-1.5 font-medium text-secondary">
                        <Sliders className="h-3 w-3 text-accent" />
                        业务偏好配置（按年度导向微调）
                      </label>
                      {isDirty && (
                        <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                          待保存变更
                        </Badge>
                      )}
                    </div>
                    <Textarea
                      rows={2}
                      value={prefDrafts[sk.skill_code] ?? ''}
                      onChange={(e) =>
                        setPrefDrafts((prev) => ({
                          ...prev,
                          [sk.skill_code]: e.target.value,
                        }))
                      }
                      placeholder="输入今年业务侧重偏好，例如：优先关注政企项目落地与团队带教经验..."
                      className="min-h-16 text-xs"
                    />
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={isRunning}
                    onClick={() => void handleExecuteSkill(sk)}
                  >
                    <Play className="h-3.5 w-3.5 text-accent" />
                    试运行测试
                  </Button>
                  <Button
                    variant={isDirty ? 'primary' : 'secondary'}
                    size="sm"
                    loading={isSaving}
                    onClick={() => void handleSavePreference(sk)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存业务偏好
                  </Button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* 管理员专属：注册 Dify 扩展工作流弹窗 */}
      <ModalDialog
        open={difyOpen}
        onClose={() => setDifyOpen(false)}
        title="接入外部自定义人才工作流"
        subtitle="填写外部工作流接入信息，注册为标准化 AI 技能组件供业务端一键使用"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDifyOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={registering}
              onClick={() => void handleRegisterDify()}
            >
              确认注册挂载
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                技能唯一标识
              </label>
              <Input
                value={difyCode}
                onChange={(e) => setDifyCode(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                卡片展示名称
              </label>
              <Input
                value={difyName}
                onChange={(e) => setDifyName(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              工作流接入地址
            </label>
            <Input
              value={difyUrl}
              onChange={(e) => setDifyUrl(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              工作流访问密钥
            </label>
            <Input
              type="password"
              value={difyKey}
              onChange={(e) => setDifyKey(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              默认业务偏好说明（可选）
            </label>
            <Textarea
              rows={2}
              value={difyPref}
              onChange={(e) => setDifyPref(e.target.value)}
            />
          </div>
          {difyError && <ErrorState message={difyError} />}
        </div>
      </ModalDialog>
        </>
      )}
    </div>
  );
}
