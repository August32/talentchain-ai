import {
  Activity,
  Blocks,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  GitBranch,
  Lock,
  Play,
  PlugZap,
  Power,
  Save,
  ShieldCheck,
  Sliders,
  Terminal,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { LumiMascot } from '@/components/brand/LumiMascot';
import {
  AnimatedTabs,
  Badge,
  BentoStatsCard,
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
import {
  hasCapabilityAction,
  hasCapabilityFeature,
  useAuthStore,
} from '@/stores/authStore';
import type { SkillComponentOut } from '@/types';
import { ModelRuntimePanel } from './ModelRuntimePanel';
import { ModelGovernancePanel } from './ModelGovernancePanel';
import { WorkflowPanel } from './WorkflowPanel';

type SkillsWorkspaceSection = 'skills' | 'models' | 'workflows';
type SkillFilter = 'all' | 'enabled' | 'disabled' | 'dify';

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
  const hasModelRuntime = useAuthStore((s) => s.hasModelRuntime);
  const isAdmin = user?.role_code === 'admin';
  const modelsEnabled = hasCapabilityFeature(
    capabilities,
    MODELS_CAPABILITY_FEATURE,
  );
  const canManageModels =
    isAdmin || hasCapabilityAction(capabilities, 'models:manage');
  const canManageSkills =
    isAdmin ||
    hasCapabilityAction(capabilities, 'skills:manage') ||
    !hasCapabilityFeature(capabilities, 'access:v1');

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
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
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

  const sectionSubtitle =
    activeSection === 'skills'
      ? '管理平台内置技能、业务偏好规则与外部扩展工作流'
      : activeSection === 'workflows'
        ? '管理外部扩展工作流的版本登记、隔离测试、发布与运行对账'
        : '管理模型分级路由、固定连通性探测、多币种定价与输出复核差异';

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 0. 技能中心二级工作区切换（B3 AnimatedTabs） */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3 shadow-island">
        <AnimatedTabs<SkillsWorkspaceSection>
          ariaLabel="技能中心工作区"
          value={activeSection}
          onChange={switchSection}
          tabs={[
            { id: 'skills', label: '技能组件管理', icon: Blocks },
            {
              id: 'models',
              label: '模型路由与复核',
              icon: ShieldCheck,
              badge: modelsEnabled ? '已开放' : '未启用',
            },
            { id: 'workflows', label: '流程版本与运行', icon: GitBranch },
          ]}
        />

        <span className="text-xs text-muted">{sectionSubtitle}</span>
      </div>

      {activeSection === 'workflows' ? (
        <WorkflowPanel skills={skills} />
      ) : activeSection === 'models' ? (
        <div className="space-y-4">
          {modelsEnabled && canManageModels && hasModelRuntime && <ModelRuntimePanel />}
          <ModelGovernancePanel />
        </div>
      ) : (
        <>
          {/* 1. 顶部 4 栏 C3 Bento 技能中台 KPI 带 */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <BentoStatsCard
              label="已注册技能组件"
              value={stats.total}
              unit="个"
              hint="内置能力与扩展流程统一管理"
              icon={Blocks}
              tone="accent"
              bars={[Math.max(1, stats.enabledCount), Math.max(1, stats.disabledCount + 1), Math.max(1, stats.total)]}
              onClick={() => setFilter('all')}
              className={filter === 'all' ? 'border-border-accent' : undefined}
            />
            <BentoStatsCard
              label="当前启用态技能"
              value={stats.enabledCount}
              unit="个"
              hint="开关切换后全站实时生效"
              icon={Power}
              tone="success"
              bars={[Math.max(1, Math.round(stats.enabledCount * 0.6)), Math.max(1, Math.round(stats.enabledCount * 0.85)), Math.max(1, stats.enabledCount)]}
              onClick={() => setFilter((p) => (p === 'enabled' ? 'all' : 'enabled'))}
              className={filter === 'enabled' ? 'border-border-accent' : undefined}
            />
            <BentoStatsCard
              label="外部扩展工作流"
              value={stats.difyCount}
              unit="个"
              hint="支持外部工作流动态挂载与隔离测试"
              icon={PlugZap}
              tone="warning"
              bars={[1, Math.max(1, stats.difyCount), Math.max(1, stats.difyCount)]}
              onClick={() => setFilter((p) => (p === 'dify' ? 'all' : 'dify'))}
              className={filter === 'dify' ? 'border-border-accent' : undefined}
            />
            <BentoStatsCard
              label="累计智能体调用"
              value={stats.totalCalls}
              unit="次"
              hint="全链路写入 AI 安全审计表"
              icon={Activity}
              tone="neutral"
              bars={[
                Math.max(1, Math.round(stats.totalCalls * 0.45)),
                Math.max(1, Math.round(stats.totalCalls * 0.72)),
                Math.max(1, stats.totalCalls),
              ]}
              onClick={() => setFilter('all')}
            />
          </div>

          {/* 2. 控制岛：B3 筛选切换 + 挂载扩展工作流 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
            <div className="flex flex-wrap items-center gap-3">
              <AnimatedTabs<SkillFilter>
                ariaLabel="技能状态筛选"
                size="sm"
                value={filter}
                onChange={setFilter}
                tabs={SKILL_TABS.map((tab) => ({
                  id: tab.value,
                  label: tab.label,
                  badge:
                    tab.value === 'all'
                      ? stats.total
                      : tab.value === 'enabled'
                        ? stats.enabledCount
                        : tab.value === 'disabled'
                          ? stats.disabledCount
                          : stats.difyCount,
                }))}
              />

              <p className="hidden text-xs text-muted xl:block">
                核心规则受系统安全保护，可通过业务偏好按年度人才导向灵活调优
              </p>
            </div>

            <div className="flex items-center gap-2">
              {!canManageSkills && (
                <Badge tone="neutral">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  只读浏览模式
                </Badge>
              )}
              {isAdmin && (
                <Button
                  variant="primary"
                  size="sm"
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
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {visibleSkills.map((sk) => {
            const enabled = sk.is_enabled === 1;
            const isSaving = savingCode === sk.skill_code;
            const isRunning = runningCode === sk.skill_code;
            const isDirty =
              (prefDrafts[sk.skill_code] ?? '') !==
              (sk.custom_preference_rule ?? '');
            const isExpanded = expandedCode === sk.skill_code || isDirty;
            const currentRuleText = (prefDrafts[sk.skill_code] ?? '').trim();

            return (
              <div
                key={sk.skill_code}
                className={cn(
                  'bento-optical-card flex min-w-0 flex-col justify-between rounded-xl border p-4 shadow-island transition-all duration-200',
                  enabled
                    ? 'border-border bg-surface hover:border-border-accent'
                    : 'border-border bg-elevated/80 opacity-85',
                )}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                          sk.provider_type === 'dify'
                            ? 'bg-status-warning-bg text-status-warning'
                            : enabled
                              ? 'bg-accent-subtle text-accent'
                              : 'bg-subtle text-muted',
                        )}
                      >
                        {sk.provider_type === 'dify' ? (
                          <PlugZap className="h-4 w-4" />
                        ) : (
                          <Cpu className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h2 className="text-sm font-semibold text-primary">
                            {sk.skill_name
                              .replace(/^合成解析验收$/, '智能档案解析校验')
                              .replace(/Vanna\s*/gi, '智能问数 · ')
                              .replace(/Dify\s*/gi, '扩展编排 · ')}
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
                          {isDirty && (
                            <Badge tone="warning" className="px-1.5 py-0 text-[10px]">
                              待保存变更
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    {canManageSkills ? (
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
                          <span
                            className={cn(
                              'h-3 w-3 rounded-full bg-surface shadow-xs transition-transform duration-150',
                              enabled ? 'translate-x-3.5' : 'translate-x-0.5',
                            )}
                          />
                        </span>
                        <span>{enabled ? '已启用' : '已停用'}</span>
                      </button>
                    ) : (
                      <Badge tone={enabled ? 'success' : 'neutral'}>
                        {enabled ? '已启用' : '已停用'}
                      </Badge>
                    )}
                  </div>

                  {/* Raycast 紧致偏好摘要槽（按需展开编辑） */}
                  <div className="rounded-lg border border-border bg-elevated/60 px-3 py-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5 text-secondary">
                        <Sliders className="h-3 w-3 shrink-0 text-accent" />
                        <span className="truncate">
                          {(currentRuleText || '默认采用平台标准业务规则')
                            .replace(/制度切片/g, '制度条款')
                            .replace(/切片/g, '制度条款')
                            .replace(/高维向量/g, '语义特征')
                            .replace(/向量级/g, '语义级')
                            .replace(/Vanna/gi, '智能问数')
                            .replace(/Dify/gi, '扩展编排')}
                        </span>
                      </div>
                      {canManageSkills && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCode((prev) =>
                              prev === sk.skill_code ? null : sk.skill_code,
                            )
                          }
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                        >
                          <span>{isExpanded ? '收起' : '配置偏好'}</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>
                    {isExpanded && canManageSkills && (
                      <div className="mt-2.5 space-y-2 border-t border-border pt-2.5">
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
                          className="min-h-16 bg-surface text-xs"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={isRunning}
                    onClick={() => void handleExecuteSkill(sk)}
                  >
                    <Play className="h-3.5 w-3.5 text-accent" />
                    试运行测试
                  </Button>
                  {canManageSkills && (
                    <Button
                      variant={isDirty ? 'primary' : 'secondary'}
                      size="sm"
                      loading={isSaving}
                      disabled={!isDirty && !isExpanded}
                      onClick={() => void handleSavePreference(sk)}
                    >
                      <Save className="h-3.5 w-3.5" />
                      保存业务偏好
                    </Button>
                  )}
                </div>
              </div>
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
