import {
  CheckCircle2,
  EyeOff,
  FlaskConical,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';
import type { StandardScope } from '@/types';
import {
  ACTION_OPTIONS,
  MASK_ENTITY_OPTIONS,
  MASK_METHOD_OPTIONS,
  MASK_SCENARIO_OPTIONS,
  RESOURCE_OPTIONS,
  SIX_SCOPE_OPTIONS,
  SYNTHETIC_DEPARTMENTS,
  SYNTHETIC_PROJECTS,
  accessGovernanceApi,
  formatActionLabel,
  formatMaskFieldLabel,
  formatMaskMethodLabel,
  formatResourceLabel,
  formatScopeLabel,
  isForbiddenAccessError,
  isUnavailableAccessError,
  resetIsolatedAccessMockStore,
  type AccessDataMode,
  type AccessRoleItem,
  type MaskEntity,
  type MaskMethod,
  type MaskRuleItem,
  type MaskScenario,
  type RuleEffect,
  type RuleTargetItem,
  type UserRoleAssignmentItem,
} from './accessContracts';

type SubSection = 'roles' | 'masking';

interface DraftRuleRow {
  localId: string;
  resource: string;
  action: string;
  effect: RuleEffect;
  scope_type: StandardScope;
  targets: RuleTargetItem[];
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : '权限配置服务暂不可用，请稍后重试';
}

function maskMethodTone(
  method: MaskMethod,
): 'danger' | 'warning' | 'accent' | 'neutral' | 'success' {
  switch (method) {
    case 'hide':
      return 'danger';
    case 'mask_middle':
      return 'warning';
    case 'mask_tail':
      return 'accent';
    case 'hash':
      return 'neutral';
    case 'plain':
      return 'success';
  }
}

/**
 * 模块 1（选款 A：Mantine UsersRolesTable + SwitchesCard 组合，MIT 许可适配本项目 Tokens）
 * 覆盖：四预设与自定义角色、允许/显式拒绝优先规则、六类数据范围与目标对象、账号多角色分配、动态字段脱敏矩阵。
 */
export function RolesAndMaskingPanel({
  canManageRoles,
  canManageMaskRules,
}: {
  canManageRoles: boolean;
  canManageMaskRules: boolean;
}) {
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode: AccessDataMode =
    searchParams.get('access_mock') === '1' ? 'mock' : 'live';

  const [dataMode, setDataMode] = useState<AccessDataMode>(initialMode);
  const [subSection, setSubSection] = useState<SubSection>(
    canManageRoles ? 'roles' : 'masking',
  );
  const [roles, setRoles] = useState<AccessRoleItem[]>([]);
  const [userBindings, setUserBindings] = useState<UserRoleAssignmentItem[]>([]);
  const [maskRules, setMaskRules] = useState<MaskRuleItem[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create custom role modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newRoleCode, setNewRoleCode] = useState('');
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleResource, setNewRoleResource] = useState('talent_archive');
  const [newRoleAction, setNewRoleAction] = useState('read');
  const [newRoleEffect, setNewRoleEffect] = useState<RuleEffect>('allow');
  const [newRoleScope, setNewRoleScope] = useState<StandardScope>('selected_depts');
  const [newRoleTargetIds, setNewRoleTargetIds] = useState<number[]>([1]);
  const [savingRole, setSavingRole] = useState(false);

  // Inline SwitchesCard rule editor for selected role
  const [draftRules, setDraftRules] = useState<DraftRuleRow[]>([]);
  const [dirtyRules, setDirtyRules] = useState(false);
  const [savingRules, setSavingRules] = useState(false);

  // User multi-role assignment drawer (Mantine UsersRolesTable pattern)
  const [editingUser, setEditingUser] = useState<UserRoleAssignmentItem | null>(null);
  const [userDraftBindings, setUserDraftBindings] = useState<
    Array<{ role_id: number; scope_type: StandardScope }>
  >([]);
  const [savingUserRoles, setSavingUserRoles] = useState(false);

  // Field masking matrix state
  const [maskRoleId, setMaskRoleId] = useState<number>(4);
  const [maskEntity, setMaskEntity] = useState<MaskEntity>('talent_archive');
  const [savingMaskCell, setSavingMaskCell] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const syncModeUrl = useCallback(
    (nextMode: AccessDataMode) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'roles_mask');
          if (nextMode === 'mock') {
            next.set('access_mock', '1');
          } else {
            next.delete('access_mock');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const loadData = useCallback(
    async (modeOverride?: AccessDataMode) => {
      const targetMode = modeOverride ?? dataMode;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setErrorObj(null);
      try {
        const [rolePayload, masks] = await Promise.all([
          accessGovernanceApi.listRoles({ signal: controller.signal, mode: targetMode }),
          accessGovernanceApi.listMaskRules({ signal: controller.signal, mode: targetMode }),
        ]);
        if (controller.signal.aborted) return;
        setRoles(rolePayload.roles);
        setUserBindings(rolePayload.userBindings);
        setMaskRules(masks);
        setSelectedRoleId((prev) => {
          if (prev && rolePayload.roles.some((r) => r.id === prev)) return prev;
          return rolePayload.roles[0]?.id ?? null;
        });
        setMaskRoleId((prev) => {
          if (rolePayload.roles.some((r) => r.id === prev)) return prev;
          return rolePayload.roles[0]?.id ?? 4;
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isForbiddenAccessError(err)) {
          setRoles([]);
          setUserBindings([]);
          setMaskRules([]);
          setSelectedRoleId(null);
        }
        setErrorObj(err);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [dataMode],
  );

  useEffect(() => {
    void loadData();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadData, sessionNonce]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId],
  );

  useEffect(() => {
    if (!selectedRole) {
      setDraftRules([]);
      setDirtyRules(false);
      return;
    }
    setDraftRules(
      selectedRole.rules.map((rule) => ({
        localId: `rule-${rule.id}`,
        resource: rule.resource,
        action: rule.action,
        effect: rule.effect,
        scope_type: rule.scope_type,
        targets: rule.targets,
      })),
    );
    setDirtyRules(false);
  }, [selectedRole]);

  const handleEnterMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('mock');
    setNotice('已显式切换至本地隔离测试 Mock 沙箱，所有变更仅保存在当前浏览器会话。');
    syncModeUrl('mock');
    void loadData('mock');
  };

  const handleExitMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('live');
    setNotice('已退出 Mock 沙箱并恢复调用真实权限接口。');
    syncModeUrl('live');
    void loadData('live');
  };

  const handleAddDraftRule = () => {
    setDraftRules((prev) => [
      ...prev,
      {
        localId: `new-${Date.now()}-${prev.length}`,
        resource: 'talent_archive',
        action: 'read',
        effect: 'allow',
        scope_type: 'dept',
        targets: [],
      },
    ]);
    setDirtyRules(true);
  };

  const handleUpdateDraftRule = (
    localId: string,
    patch: Partial<DraftRuleRow>,
  ) => {
    setDraftRules((prev) =>
      prev.map((row) => {
        if (row.localId !== localId) return row;
        const next = { ...row, ...patch };
        if (patch.scope_type) {
          if (patch.scope_type === 'selected_depts') {
            next.targets = [
              {
                object_type: 'department',
                object_id: SYNTHETIC_DEPARTMENTS[0].id,
                object_label: SYNTHETIC_DEPARTMENTS[0].name,
              },
            ];
          } else if (patch.scope_type === 'project') {
            next.targets = [
              {
                object_type: 'project',
                object_id: SYNTHETIC_PROJECTS[0].id,
                object_label: SYNTHETIC_PROJECTS[0].name,
              },
            ];
          } else {
            next.targets = [];
          }
        }
        return next;
      }),
    );
    setDirtyRules(true);
  };

  const handleToggleRuleTarget = (
    localId: string,
    objectType: 'department' | 'project',
    id: number,
    label: string,
  ) => {
    setDraftRules((prev) =>
      prev.map((row) => {
        if (row.localId !== localId) return row;
        const exists = row.targets.some(
          (t) => t.object_type === objectType && t.object_id === id,
        );
        const nextTargets = exists
          ? row.targets.filter(
              (t) => !(t.object_type === objectType && t.object_id === id),
            )
          : [...row.targets, { object_type: objectType, object_id: id, object_label: label }];
        return { ...row, targets: nextTargets };
      }),
    );
    setDirtyRules(true);
  };

  const handleRemoveDraftRule = (localId: string) => {
    setDraftRules((prev) => prev.filter((r) => r.localId !== localId));
    setDirtyRules(true);
  };

  const handleSaveSelectedRoleRules = async () => {
    if (!selectedRole || !canManageRoles) return;
    setSavingRules(true);
    setErrorObj(null);
    setNotice(null);
    try {
      const updated = await accessGovernanceApi.updateRole(
        selectedRole.id,
        selectedRole.row_version,
        {
          rules: draftRules.map((r) => ({
            resource: r.resource,
            action: r.action,
            effect: r.effect,
            scope_type: r.scope_type,
            targets: r.targets,
          })),
        },
        crypto.randomUUID(),
        dataMode,
      );
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setDirtyRules(false);
      setNotice(
        `已保存角色「${updated.display_name}」的 ${updated.rules.length} 条范围规则（版本 v${updated.row_version}），关联账号授权代次已刷新。`,
      );
    } catch (err) {
      setErrorObj(err);
    } finally {
      setSavingRules(false);
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleCode.trim() || !newRoleName.trim()) return;
    setSavingRole(true);
    setErrorObj(null);
    setNotice(null);
    try {
      const targetList: RuleTargetItem[] =
        newRoleScope === 'selected_depts'
          ? SYNTHETIC_DEPARTMENTS.filter((d) => newRoleTargetIds.includes(d.id)).map(
              (d) => ({
                object_type: 'department',
                object_id: d.id,
                object_label: d.name,
              }),
            )
          : newRoleScope === 'project'
            ? SYNTHETIC_PROJECTS.filter((p) => newRoleTargetIds.includes(p.id)).map(
                (p) => ({
                  object_type: 'project',
                  object_id: p.id,
                  object_label: p.name,
                }),
              )
            : [];
      const created = await accessGovernanceApi.createRole(
        {
          code: newRoleCode.trim(),
          display_name: newRoleName.trim(),
          rules: [
            {
              resource: newRoleResource,
              action: newRoleAction,
              effect: newRoleEffect,
              scope_type: newRoleScope,
              targets: targetList,
            },
          ],
        },
        crypto.randomUUID(),
        dataMode,
      );
      setRoles((prev) => [...prev, created]);
      setSelectedRoleId(created.id);
      setCreateOpen(false);
      setNewRoleCode('');
      setNewRoleName('');
      setNotice(
        `已创建自定义角色「${created.display_name}」（编码 ${created.code}），可在下方多角色分配表绑定至业务账号。`,
      );
    } catch (err) {
      setErrorObj(err);
    } finally {
      setSavingRole(false);
    }
  };

  const openUserRoleDrawer = (item: UserRoleAssignmentItem) => {
    setEditingUser(item);
    setUserDraftBindings(
      item.bindings.map((b) => ({
        role_id: b.role_id,
        scope_type: b.scope_type,
      })),
    );
  };

  const toggleUserRoleBinding = (roleId: number) => {
    setUserDraftBindings((prev) => {
      if (prev.some((b) => b.role_id === roleId)) {
        return prev.filter((b) => b.role_id !== roleId);
      }
      return [...prev, { role_id: roleId, scope_type: 'dept' }];
    });
  };

  const updateUserRoleScope = (roleId: number, scopeType: StandardScope) => {
    setUserDraftBindings((prev) =>
      prev.map((b) => (b.role_id === roleId ? { ...b, scope_type: scopeType } : b)),
    );
  };

  const handleSaveUserRoles = async () => {
    if (!editingUser || userDraftBindings.length === 0) return;
    setSavingUserRoles(true);
    setErrorObj(null);
    setNotice(null);
    try {
      const updated = await accessGovernanceApi.updateUserRoles(
        editingUser.user_id,
        editingUser.row_version,
        userDraftBindings,
        crypto.randomUUID(),
        dataMode,
      );
      setUserBindings((prev) =>
        prev.map((u) => (u.user_id === updated.user_id ? updated : u)),
      );
      setEditingUser(null);
      setNotice(
        `已更新账号「${updated.display_name}」的多角色授权，授权代次递增至 #${updated.auth_epoch}（旧令牌与缓存即时失效）。`,
      );
    } catch (err) {
      setErrorObj(err);
    } finally {
      setSavingUserRoles(false);
    }
  };

  const handleUpdateMaskCell = async (
    fieldName: string,
    scenario: MaskScenario,
    method: MaskMethod,
  ) => {
    if (!canManageMaskRules) return;
    const cellKey = `${maskRoleId}:${maskEntity}:${fieldName}:${scenario}`;
    setSavingMaskCell(cellKey);
    setErrorObj(null);
    setNotice(null);
    const existing = maskRules.find(
      (m) =>
        m.role_id === maskRoleId &&
        m.entity === maskEntity &&
        m.field_name === fieldName &&
        m.scenario === scenario,
    );
    try {
      const saved = await accessGovernanceApi.upsertMaskRule(
        {
          role_id: maskRoleId,
          entity: maskEntity,
          field_name: fieldName,
          scenario,
          method,
        },
        existing?.row_version,
        crypto.randomUUID(),
        dataMode,
      );
      setMaskRules((prev) => {
        const exists = prev.some((m) => m.id === saved.id);
        return exists
          ? prev.map((m) => (m.id === saved.id ? saved : m))
          : [...prev, saved];
      });
      setNotice(
        `字段「${formatMaskFieldLabel(maskEntity, fieldName)}」在当前场景已更新为「${formatMaskMethodLabel(method)}」（规则版本 v${saved.row_version}）。`,
      );
    } catch (err) {
      setErrorObj(err);
    } finally {
      setSavingMaskCell(null);
    }
  };

  const activeEntityMeta = useMemo(
    () =>
      MASK_ENTITY_OPTIONS.find((item) => item.value === maskEntity) ??
      MASK_ENTITY_OPTIONS[0],
    [maskEntity],
  );

  const denyRuleCount = useMemo(
    () =>
      roles.reduce(
        (acc, r) => acc + r.rules.filter((rule) => rule.effect === 'deny').length,
        0,
      ),
    [roles],
  );

  const customRoleCount = useMemo(
    () => roles.filter((r) => !r.is_preset).length,
    [roles],
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* 顶部治理摘要与显式数据模式控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-primary">
              角色权限、六类数据范围与动态字段脱敏
            </h2>
            {dataMode === 'mock' ? (
              <Badge tone="warning">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                隔离测试 Mock 沙箱（仅本地验证）
              </Badge>
            ) : (
              <Badge tone="success">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                真实接口契约模式
              </Badge>
            )}
            <Badge tone="neutral">非流式配置页（思考/流式态不适用）</Badge>
          </div>
          <p className="mt-1 text-xs text-secondary">
            显式拒绝优先于允许规则；未授权敏感字段默认隐藏；变更角色或脱敏规则后立即刷新授权代次。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <LayoutGroup id="access-governance-subtabs">
            <div className="inline-flex shrink-0 rounded-lg border border-border bg-subtle p-1">
              {[
                {
                  id: 'roles' as const,
                  label: '角色与六类范围',
                  icon: KeyRound,
                  enabled: canManageRoles,
                },
                {
                  id: 'masking' as const,
                  label: '动态字段脱敏矩阵',
                  icon: EyeOff,
                  enabled: canManageMaskRules,
                },
              ]
                .filter((item) => item.enabled)
                .map((item) => {
                  const Icon = item.icon;
                  const active = subSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSubSection(item.id)}
                      className={cn(
                        'relative flex shrink-0 cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors',
                        active
                          ? 'text-on-accent'
                          : 'text-secondary hover:text-primary',
                      )}
                    >
                      {active && (
                        <motion.span
                          layout="position"
                          layoutId="access-subtab-pill"
                          transition={{ type: 'spring', stiffness: 320, damping: 24 }}
                          aria-hidden="true"
                          className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                        />
                      )}
                      <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="relative z-10">{item.label}</span>
                    </button>
                  );
                })}
            </div>
          </LayoutGroup>

          {dataMode === 'mock' && (
            <Button variant="secondary" size="sm" onClick={handleExitMock}>
              退出 Mock 返回真实接口
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void loadData()}
          >
            {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            刷新配置
          </Button>
        </div>
      </div>

      {/* 顶部 4 项紧凑状态指标带 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">角色总数（预设 / 自定义）</div>
          <div className="mt-1 font-mono text-xl font-bold text-primary tabular-nums">
            {roles.length}{' '}
            <span className="font-sans text-xs font-normal text-secondary">
              （含 {customRoleCount} 个自定义角色）
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">显式拒绝规则</div>
          <div className="mt-1 font-mono text-xl font-bold text-status-danger tabular-nums">
            {denyRuleCount}{' '}
            <span className="font-sans text-xs font-normal text-secondary">
              条（跨角色冲突时拒绝优先）
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">生效字段脱敏规则</div>
          <div className="mt-1 font-mono text-xl font-bold text-accent tabular-nums">
            {maskRules.length}{' '}
            <span className="font-sans text-xs font-normal text-secondary">
              条（覆盖页面、导出与审批快照）
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">管理员默认敏感详情策略</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-status-warning">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>默认拒绝（须限时授权）</span>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 错误与显式隔离 Mock 入口（绝不静默伪造） */}
      {Boolean(errorObj) && (
        <div className="space-y-2.5">
          <ErrorState
            title={
              isForbiddenAccessError(errorObj)
                ? '权限不足或授权已失效（40301）'
                : '角色与脱敏规则加载或保存失败'
            }
            message={errorMessageOf(errorObj)}
            onRetry={() => void loadData()}
          />
          {dataMode === 'live' && isUnavailableAccessError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning">
              <span>
                后端权限配置接口尚未部署完成。系统不会静默伪造线上配置；如需在当前浏览器进行前端契约验证，可显式开启隔离测试 Mock。
              </span>
              <Button variant="secondary" size="sm" onClick={handleEnterMock}>
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                启用隔离测试 Mock
              </Button>
            </div>
          )}
        </div>
      )}

      {loading && roles.length === 0 ? (
        <div aria-label="正在加载权限治理配置" className="space-y-3">
          <SkeletonBlock className="h-32 w-full rounded-xl" />
          <SkeletonBlock className="h-48 w-full rounded-xl" />
        </div>
      ) : subSection === 'roles' ? (
        <div className="space-y-4">
          {/* Mantine SwitchesCard 适配：左侧角色列表 + 右侧六类范围与允许/拒绝规则配置卡 */}
          <div className="grid grid-cols-12 items-start gap-4">
            <section className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-4">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                  <KeyRound className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>预设与自定义角色（{roles.length}）</span>
                </div>
                {canManageRoles && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setCreateOpen(true)}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    新建自定义角色
                  </Button>
                )}
              </div>

              {roles.length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="暂无角色定义"
                    description="请新建自定义角色或刷新同步后端预设角色配置。"
                  />
                </div>
              ) : (
                <div className="divide-y divide-border" role="listbox" aria-label="角色列表">
                  {roles.map((role) => {
                    const active = role.id === selectedRoleId;
                    const denyCount = role.rules.filter((r) => r.effect === 'deny').length;
                    return (
                      <button
                        key={role.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => setSelectedRoleId(role.id)}
                        className={cn(
                          'flex w-full cursor-pointer items-start justify-between gap-2 px-4 py-3 text-left transition-colors',
                          active
                            ? 'bg-accent-subtle/60'
                            : 'bg-surface hover:bg-elevated',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-primary">
                              {role.display_name}
                            </span>
                            <Badge tone={role.is_preset ? 'neutral' : 'accent'}>
                              {role.is_preset ? '预设' : '自定义'}
                            </Badge>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted tabular-nums">
                            <span>{role.code}</span>
                            <span>版本 v{role.row_version}</span>
                            <span>{role.rules.length} 条规则</span>
                          </div>
                        </div>
                        {denyCount > 0 && (
                          <Badge tone="danger" className="shrink-0">
                            {denyCount} 条拒绝
                          </Badge>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 右侧：Mantine SwitchesCard 风格规则与六类范围维护卡 */}
            <section className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                    <SlidersHorizontal className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span className="truncate">
                      {selectedRole
                        ? `${selectedRole.display_name} · 动作与六类数据范围规则`
                        : '选择左侧角色以查看范围规则'}
                    </span>
                  </div>
                  {selectedRole && (
                    <p className="mt-0.5 text-[11px] text-secondary">
                      每条规则同时绑定「业务模块 + 动作 + 允许/拒绝 + 六类范围」；若命中显式拒绝将无条件阻断访问。
                    </p>
                  )}
                </div>
                {selectedRole && canManageRoles && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleAddDraftRule}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      新增规则行
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!dirtyRules}
                      loading={savingRules}
                      onClick={() => void handleSaveSelectedRoleRules()}
                    >
                      保存规则（v{selectedRole.row_version}）
                    </Button>
                  </div>
                )}
              </div>

              {!selectedRole ? (
                <div className="p-8">
                  <EmptyState
                    title="尚未选中角色"
                    description="请从左侧列表选择任意预设或自定义角色查看或维护其六类数据范围规则。"
                  />
                </div>
              ) : draftRules.length === 0 ? (
                <div className="p-8">
                  <EmptyState
                    title="该角色尚未配置业务规则"
                    description="未配置允许规则时系统按默认拒绝处理，可点击右上角「新增规则行」添加授权边界。"
                  />
                </div>
              ) : (
                <div className="divide-y divide-border p-4">
                  {draftRules.map((rule, idx) => {
                    const scopeMeta = SIX_SCOPE_OPTIONS.find(
                      (s) => s.value === rule.scope_type,
                    );
                    const isDeny = rule.effect === 'deny';
                    return (
                      <div
                        key={rule.localId}
                        className={cn(
                          'space-y-3 py-3.5 first:pt-0 last:pb-0',
                          isDeny && 'rounded-lg bg-status-danger-bg/35 px-3',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-muted tabular-nums">
                              #{idx + 1}
                            </span>
                            <Badge tone={isDeny ? 'danger' : 'success'}>
                              {isDeny ? '显式拒绝（优先）' : '允许放行'}
                            </Badge>
                            <span className="text-xs font-semibold text-primary">
                              {formatResourceLabel(rule.resource)} · {formatActionLabel(rule.action)}
                            </span>
                            <Badge tone="neutral">{formatScopeLabel(rule.scope_type)}</Badge>
                          </div>

                          {canManageRoles && (
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={!isDeny}
                                aria-label={`切换规则 ${idx + 1} 允许或显式拒绝`}
                                onClick={() =>
                                  handleUpdateDraftRule(rule.localId, {
                                    effect: isDeny ? 'allow' : 'deny',
                                  })
                                }
                                className={cn(
                                  'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                                  isDeny
                                    ? 'border-border bg-status-danger-bg text-status-danger'
                                    : 'border-border bg-status-success-bg text-status-success',
                                )}
                              >
                                {isDeny ? '已设为拒绝' : '已设为允许'}
                              </button>
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`删除规则 ${idx + 1}`}
                                onClick={() => handleRemoveDraftRule(rule.localId)}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                              </Button>
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-12 gap-2.5">
                          <label className="col-span-4 min-w-0 text-xs text-secondary">
                            <span className="mb-1 block font-medium">业务模块</span>
                            <Select
                              disabled={!canManageRoles}
                              className="h-8 w-full text-xs"
                              value={rule.resource}
                              onChange={(e) =>
                                handleUpdateDraftRule(rule.localId, {
                                  resource: e.target.value,
                                })
                              }
                            >
                              {RESOURCE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </Select>
                          </label>

                          <label className="col-span-4 min-w-0 text-xs text-secondary">
                            <span className="mb-1 block font-medium">操作动作</span>
                            <Select
                              disabled={!canManageRoles}
                              className="h-8 w-full text-xs"
                              value={rule.action}
                              onChange={(e) =>
                                handleUpdateDraftRule(rule.localId, {
                                  action: e.target.value,
                                })
                              }
                            >
                              {ACTION_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </Select>
                          </label>

                          <label className="col-span-4 min-w-0 text-xs text-secondary">
                            <span className="mb-1 block font-medium">六类数据范围</span>
                            <Select
                              disabled={!canManageRoles}
                              className="h-8 w-full text-xs"
                              value={rule.scope_type}
                              onChange={(e) =>
                                handleUpdateDraftRule(rule.localId, {
                                  scope_type: e.target.value as StandardScope,
                                })
                              }
                            >
                              {SIX_SCOPE_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </Select>
                          </label>
                        </div>

                        <div className="text-[11px] text-muted">{scopeMeta?.hint}</div>

                        {/* 当选择「指定部门」或「指定项目」时展示具体目标对象勾选组 */}
                        {scopeMeta?.requiresTargets === 'department' && (
                          <div className="rounded-lg border border-border bg-elevated p-3">
                            <div className="mb-2 text-[11px] font-semibold text-secondary">
                              授权目标部门清单（未勾选部门默认拒绝）：
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {SYNTHETIC_DEPARTMENTS.map((dept) => {
                                const checked = rule.targets.some(
                                  (t) =>
                                    t.object_type === 'department' &&
                                    t.object_id === dept.id,
                                );
                                return (
                                  <label
                                    key={dept.id}
                                    className={cn(
                                      'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                                      checked
                                        ? 'border-border-accent bg-accent-subtle text-accent font-medium'
                                        : 'border-border bg-surface text-secondary',
                                    )}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!canManageRoles}
                                      checked={checked}
                                      onChange={() =>
                                        handleToggleRuleTarget(
                                          rule.localId,
                                          'department',
                                          dept.id,
                                          dept.name,
                                        )
                                      }
                                    />
                                    <span>{dept.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {scopeMeta?.requiresTargets === 'project' && (
                          <div className="rounded-lg border border-border bg-elevated p-3">
                            <div className="mb-2 text-[11px] font-semibold text-secondary">
                              授权重点项目清单（成员移出项目后立即失效）：
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {SYNTHETIC_PROJECTS.map((proj) => {
                                const checked = rule.targets.some(
                                  (t) =>
                                    t.object_type === 'project' &&
                                    t.object_id === proj.id,
                                );
                                return (
                                  <label
                                    key={proj.id}
                                    className={cn(
                                      'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                                      checked
                                        ? 'border-border-accent bg-accent-subtle text-accent font-medium'
                                        : 'border-border bg-surface text-secondary',
                                    )}
                                  >
                                    <input
                                      type="checkbox"
                                      disabled={!canManageRoles}
                                      checked={checked}
                                      onChange={() =>
                                        handleToggleRuleTarget(
                                          rule.localId,
                                          'project',
                                          proj.id,
                                          proj.name,
                                        )
                                      }
                                    />
                                    <span>{proj.name}</span>
                                  </label>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Mantine UsersRolesTable 适配：账号多角色绑定与授权代次表 */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Users className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>账号多角色分配与授权代次追踪（{userBindings.length}）</span>
              </div>
              <span className="text-[11px] text-secondary">
                角色或数据范围变更后立即递增授权代次，旧会话与导出缓存自动失效
              </span>
            </div>

            {userBindings.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="暂无账号多角色绑定记录"
                  description="后端返回账号绑定清单后将在此展示四角色与自定义角色叠加状态。"
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                      <th className="px-4 py-3 whitespace-nowrap">账号与所属部门</th>
                      <th className="px-4 py-3 whitespace-nowrap">已绑定角色与范围</th>
                      <th className="px-4 py-3 whitespace-nowrap">授权代次</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {userBindings.map((item) => (
                      <tr key={item.user_id} className="transition-colors hover:bg-elevated">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <PersonaAvatar
                              name={item.display_name}
                              role={item.primary_role_code}
                              size="sm"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-primary">
                                {item.display_name}
                              </div>
                              <div className="font-mono text-[11px] text-muted">
                                @{item.username} · {item.dept_name}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            {item.bindings.map((binding) => (
                              <Badge
                                key={`${item.user_id}-${binding.role_id}`}
                                tone={
                                  binding.role_code === 'admin'
                                    ? 'neutral'
                                    : binding.role_code === 'executive'
                                      ? 'warning'
                                      : binding.role_code === 'hr'
                                        ? 'accent'
                                        : 'success'
                                }
                              >
                                {binding.role_label} · {formatScopeLabel(binding.scope_type)}
                              </Badge>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-primary tabular-nums">
                          代次 #{item.auth_epoch}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canManageRoles ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openUserRoleDrawer(item)}
                            >
                              配置角色与范围
                            </Button>
                          ) : (
                            <Badge tone="neutral">只读</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* 子视图 2：动态字段脱敏规则矩阵（FR-706） */
        <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-elevated px-4 py-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-secondary">
                <span>目标角色</span>
                <Select
                  aria-label="选择脱敏目标角色"
                  className="h-8 text-xs"
                  value={String(maskRoleId)}
                  onChange={(e) => setMaskRoleId(Number(e.target.value))}
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.display_name}
                    </option>
                  ))}
                </Select>
              </label>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-secondary">
                <span>业务对象</span>
                <Select
                  aria-label="选择脱敏业务对象"
                  className="h-8 text-xs"
                  value={maskEntity}
                  onChange={(e) => setMaskEntity(e.target.value as MaskEntity)}
                >
                  {MASK_ENTITY_OPTIONS.map((ent) => (
                    <option key={ent.value} value={ent.value}>
                      {ent.label}
                    </option>
                  ))}
                </Select>
              </label>
            </div>

            <div className="flex items-center gap-1.5 text-xs text-status-warning">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>未显式配置的敏感字段默认按「完全隐藏」处理，多角色重叠取最严格规则</span>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                  <th className="px-4 py-3 whitespace-nowrap">敏感字段</th>
                  {MASK_SCENARIO_OPTIONS.map((sc) => (
                    <th key={sc.value} className="px-3 py-3 whitespace-nowrap">
                      {sc.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {activeEntityMeta.fields.map((field) => (
                  <tr key={field.value} className="align-top hover:bg-elevated/50">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-semibold text-primary">{field.label}</div>
                      <div className="mt-0.5 text-[11px] text-muted">
                        示例：{field.sample}
                      </div>
                    </td>
                    {MASK_SCENARIO_OPTIONS.map((sc) => {
                      const matched = maskRules.find(
                        (m) =>
                          m.role_id === maskRoleId &&
                          m.entity === maskEntity &&
                          m.field_name === field.value &&
                          m.scenario === sc.value,
                      );
                      const effectiveMethod: MaskMethod = matched?.method ?? 'hide';
                      const cellKey = `${maskRoleId}:${maskEntity}:${field.value}:${sc.value}`;
                      const methodMeta = MASK_METHOD_OPTIONS.find(
                        (o) => o.value === effectiveMethod,
                      );
                      return (
                        <td key={sc.value} className="px-3 py-3">
                          <div className="space-y-1.5">
                            <Select
                              aria-label={`${field.label}在${sc.label}的脱敏策略`}
                              disabled={!canManageMaskRules || savingMaskCell === cellKey}
                              className="h-8 w-full min-w-28 text-xs"
                              value={effectiveMethod}
                              onChange={(e) =>
                                void handleUpdateMaskCell(
                                  field.value,
                                  sc.value,
                                  e.target.value as MaskMethod,
                                )
                              }
                            >
                              {MASK_METHOD_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </Select>
                            <div className="flex items-center justify-between gap-1">
                              <Badge tone={maskMethodTone(effectiveMethod)}>
                                {methodMeta?.label}
                              </Badge>
                              {matched && (
                                <span className="font-mono text-[10.5px] text-muted tabular-nums">
                                  v{matched.row_version}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 新建自定义角色弹窗 */}
      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建自定义角色"
        subtitle="自定义角色可按六类数据范围精确配置允许与显式拒绝规则，创建后可叠加绑定至任意账号"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingRole}
              disabled={!newRoleCode.trim() || !newRoleName.trim()}
              onClick={() => void handleCreateRole()}
            >
              创建自定义角色
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">角色唯一编码</span>
              <Input
                value={newRoleCode}
                onChange={(e) => setNewRoleCode(e.target.value)}
                placeholder="如：project_reviewer"
                className="font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">角色显示名称</span>
              <Input
                value={newRoleName}
                onChange={(e) => setNewRoleName(e.target.value)}
                placeholder="如：项目专项评审员"
                className="text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">首条规则模块</span>
              <Select
                className="w-full text-xs"
                value={newRoleResource}
                onChange={(e) => setNewRoleResource(e.target.value)}
              >
                {RESOURCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">操作动作</span>
              <Select
                className="w-full text-xs"
                value={newRoleAction}
                onChange={(e) => setNewRoleAction(e.target.value)}
              >
                {ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">规则效果</span>
              <Select
                className="w-full text-xs"
                value={newRoleEffect}
                onChange={(e) => setNewRoleEffect(e.target.value as RuleEffect)}
              >
                <option value="allow">允许放行</option>
                <option value="deny">显式拒绝（优先）</option>
              </Select>
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">六类数据范围</span>
              <Select
                className="w-full text-xs"
                value={newRoleScope}
                onChange={(e) => {
                  const nextScope = e.target.value as StandardScope;
                  setNewRoleScope(nextScope);
                  if (nextScope === 'selected_depts') setNewRoleTargetIds([1]);
                  else if (nextScope === 'project') setNewRoleTargetIds([201]);
                  else setNewRoleTargetIds([]);
                }}
              >
                {SIX_SCOPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {newRoleScope === 'selected_depts' && (
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="mb-2 font-medium text-secondary">选择允许/拒绝的指定部门</div>
              <div className="flex flex-wrap gap-2">
                {SYNTHETIC_DEPARTMENTS.map((dept) => {
                  const checked = newRoleTargetIds.includes(dept.id);
                  return (
                    <label
                      key={dept.id}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setNewRoleTargetIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== dept.id)
                              : [...prev, dept.id],
                          )
                        }
                      />
                      <span>{dept.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {newRoleScope === 'project' && (
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="mb-2 font-medium text-secondary">选择关联项目范围</div>
              <div className="flex flex-wrap gap-2">
                {SYNTHETIC_PROJECTS.map((proj) => {
                  const checked = newRoleTargetIds.includes(proj.id);
                  return (
                    <label
                      key={proj.id}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setNewRoleTargetIds((prev) =>
                            checked
                              ? prev.filter((id) => id !== proj.id)
                              : [...prev, proj.id],
                          )
                        }
                      />
                      <span>{proj.name}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </ModalDialog>

      {/* 账号多角色分配滑出抽屉 */}
      <SlideOverDrawer
        open={Boolean(editingUser)}
        onClose={() => {
          if (!savingUserRoles) setEditingUser(null);
        }}
        title={
          editingUser ? `配置多角色与数据范围 · ${editingUser.display_name}` : '配置账号角色'
        }
        subtitle={
          editingUser
            ? `当前授权代次 #${editingUser.auth_epoch} · 变更后旧会话与导出权限立即失效`
            : undefined
        }
        widthClass="max-w-lg"
        footer={
          <div className="flex w-full items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={savingUserRoles}
              onClick={() => setEditingUser(null)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={userDraftBindings.length === 0}
              loading={savingUserRoles}
              onClick={() => void handleSaveUserRoles()}
            >
              保存并刷新授权代次
            </Button>
          </div>
        }
      >
        {editingUser && (
          <div className="space-y-3 text-xs">
            <p className="rounded-lg border border-border bg-elevated p-3 leading-relaxed text-secondary">
              可为同一账号叠加绑定多个预设或自定义角色。系统按「显式拒绝优先、字段取最严格遮盖」实时计算有效权限。
            </p>
            <div className="space-y-2.5">
              {roles.map((role) => {
                const binding = userDraftBindings.find((b) => b.role_id === role.id);
                const checked = Boolean(binding);
                return (
                  <div
                    key={role.id}
                    className={cn(
                      'rounded-lg border p-3 transition-colors',
                      checked
                        ? 'border-border-accent bg-accent-subtle/40'
                        : 'border-border bg-surface',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex cursor-pointer items-center gap-2 font-semibold text-primary">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleUserRoleBinding(role.id)}
                        />
                        <span>{role.display_name}</span>
                      </label>
                      <Badge tone={role.is_preset ? 'neutral' : 'accent'}>
                        {role.is_preset ? '预设' : '自定义'}
                      </Badge>
                    </div>
                    {checked && binding && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                        <span className="text-secondary">该角色数据范围</span>
                        <Select
                          aria-label={`${role.display_name}数据范围`}
                          className="h-8 text-xs"
                          value={binding.scope_type}
                          onChange={(e) =>
                            updateUserRoleScope(
                              role.id,
                              e.target.value as StandardScope,
                            )
                          }
                        >
                          {SIX_SCOPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
