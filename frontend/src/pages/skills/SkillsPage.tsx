import {
  Blocks,
  CheckCircle2,
  Play,
  PlugZap,
  Save,
  Sliders,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { skillsHitlAdminApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type { SkillComponentOut } from '@/types';

export function SkillsPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = user?.role_code === 'admin';

  const [skills, setSkills] = useState<SkillComponentOut[]>([]);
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
  const [difyName, setDifyName] = useState('Dify 专项梯队盘点自定义工作流');
  const [difyUrl, setDifyUrl] = useState('http://dify-api:5001/v1');
  const [difyKey, setDifyKey] = useState('app-talentchain-2026-demo');
  const [difyPref, setDifyPref] = useState('输出重点部门人才断层与定向引进建议摘要');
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
      setErrorMsg(err instanceof Error ? err.message : '加载 Skills 技能组件失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSkills();
  }, [loadSkills]);

  const handleToggleEnabled = async (sk: SkillComponentOut) => {
    const nextEnabled = sk.is_enabled === 1 ? 0 : 1;
    setSavingCode(sk.skill_code);
    setToastMsg(null);
    try {
      const updated = await skillsHitlAdminApi.updateSkill(sk.skill_code, {
        is_enabled: nextEnabled,
        custom_preference_rule: prefDrafts[sk.skill_code] ?? sk.custom_preference_rule,
      });
      setSkills((prev) =>
        prev.map((item) =>
          item.skill_code === sk.skill_code ? updated : item,
        ),
      );
      setToastMsg(
        `技能「${sk.skill_name}」已切换为【${nextEnabled === 1 ? '已启用' : '已停用'}】，Redis 配置热缓存已同步刷新。`,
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
        `已更新「${sk.skill_name}」的业务偏好补充规则，运行时将安全注入 <business_preference> 槽位而不破坏底层 Prompt 结构。`,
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
          : '执行技能失败（请检查技能是否处于启用态或 Dify 中台是否在线）',
      );
    } finally {
      setRunningCode(null);
    }
  };

  const handleRegisterDify = async () => {
    if (!difyCode.trim() || !difyName.trim() || !difyUrl.trim() || !difyKey.trim()) {
      setDifyError('请完整填写技能编码、名称、Dify Base URL 与 API Key');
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
      setToastMsg(`已成功注册 Dify 扩展工作流「${difyName.trim()}」`);
      void loadSkills();
    } catch (err) {
      setDifyError(err instanceof Error ? err.message : '注册 Dify 工作流失败');
    } finally {
      setRegistering(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            可编排 Skills 技能超市与 Dify 扩展中台
          </h1>
          <p className="mt-1 text-sm text-secondary">
            底层防崩 Prompt 锁定在后端 YAML 中，通过下方安全「业务偏好补充槽」按政企年度导向柔性调优，支持一键启停与 Dify 自定义工作流挂载。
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
            挂载 Dify 低代码工作流
          </Button>
        )}
      </div>

      {toastMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {execResult && (
        <div className="rounded-lg border border-accent bg-accent-subtle p-4 text-xs">
          <div className="font-semibold text-accent">
            手动执行回显 · {execResult.skill_code}
          </div>
          <p className="mt-1.5 leading-relaxed text-primary">
            {execResult.output_summary}
          </p>
        </div>
      )}

      {errorMsg && <ErrorState message={errorMsg} onRetry={() => void loadSkills()} />}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <SkeletonBlock className="h-48 w-full" />
          <SkeletonBlock className="h-48 w-full" />
          <SkeletonBlock className="h-48 w-full" />
          <SkeletonBlock className="h-48 w-full" />
        </div>
      ) : skills.length === 0 ? (
        <EmptyState
          title="暂无已注册技能组件"
          description="请确认数据库初始化种子或通过右上角注册新的 Dify 扩展工作流。"
          icon={<Blocks className="h-5 w-5" />}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {skills.map((sk) => {
            const enabled = sk.is_enabled === 1;
            const isSaving = savingCode === sk.skill_code;
            const isRunning = runningCode === sk.skill_code;

            return (
              <Card
                key={sk.skill_code}
                className={cn(
                  'flex flex-col justify-between p-5',
                  !enabled && 'bg-elevated opacity-80',
                )}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-primary">
                          {sk.skill_name}
                        </h2>
                        <Badge
                          tone={sk.provider_type === 'dify' ? 'warning' : 'accent'}
                        >
                          {sk.provider_type === 'dify'
                            ? 'Dify 低代码扩展'
                            : '内置 LangGraph'}
                        </Badge>
                      </div>
                      <div className="mt-1 flex items-center gap-2.5 font-mono text-[11px] text-muted tabular-nums">
                        <span>{sk.skill_code}</span>
                        <span>·</span>
                        <span>累计调用 {sk.call_count} 次</span>
                      </div>
                    </div>

                    {/* 启停开关按钮 */}
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleToggleEnabled(sk)}
                      aria-label={enabled ? '停用技能' : '启用技能'}
                      className={cn(
                        'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
                        enabled
                          ? 'border-transparent bg-status-success-bg text-status-success hover:opacity-90'
                          : 'border-border bg-surface text-secondary hover:bg-subtle',
                      )}
                    >
                      <span
                        className={cn(
                          'h-2 w-2 rounded-full',
                          enabled ? 'bg-status-success' : 'bg-muted',
                        )}
                      />
                      {enabled ? '已启用' : '已停用'}
                    </button>
                  </div>

                  {/* 业务偏好安全补充槽 */}
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-medium text-secondary">
                      <Sliders className="h-3 w-3 text-accent" />
                      业务偏好补充槽（custom_preference_rule）
                    </label>
                    <Textarea
                      rows={2}
                      value={prefDrafts[sk.skill_code] ?? ''}
                      onChange={(e) =>
                        setPrefDrafts((prev) => ({
                          ...prev,
                          [sk.skill_code]: e.target.value,
                        }))
                      }
                      placeholder="输入今年业务侧重偏好，安全注入 <business_preference> 标签..."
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
                    <Play className="h-3.5 w-3.5" />
                    试运行测试
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={isSaving}
                    onClick={() => void handleSavePreference(sk)}
                  >
                    <Save className="h-3.5 w-3.5" />
                    保存业务偏好
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* 管理员专属：注册 Dify 扩展工作流弹窗 */}
      <ModalDialog
        open={difyOpen}
        onClose={() => setDifyOpen(false)}
        title="接入 Dify 低代码自定义人才工作流"
        subtitle="通过 API Key 挂载独立部署的 Dify 中台应用，注册为标准化技能组件供业务端一键触发"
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
                技能唯一标识（skill_code）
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
              Dify API Base URL
            </label>
            <Input
              value={difyUrl}
              onChange={(e) => setDifyUrl(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              Dify Workflow API Key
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
    </div>
  );
}
