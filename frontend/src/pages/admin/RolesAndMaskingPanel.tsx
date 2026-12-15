import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  FlaskConical,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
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
import {
  ACCESS_CONTRACT,
  type AccessAction,
  type AccessBindingInput,
  type AccessChoice,
  type AccessResource,
  type AccessRoleOut,
  type AccessRuleInput,
  type AccessTarget,
  type AccessUserBindings,
  type MaskMethod,
  type MaskRuleInput,
  type MaskRulesView,
  type MaskScenario,
  type StandardScope,
} from '@/types';
import { AccessChoicePicker } from './AccessChoicePicker';
import {
  BINDING_SCOPE_OPTIONS,
  MASK_ENTITY_LABELS,
  MASK_METHOD_OPTIONS,
  MASK_SCENARIO_OPTIONS,
  RESOURCE_OPTIONS,
  SIX_SCOPE_OPTIONS,
  accessGovernanceApi,
  formatActionLabel,
  formatMaskFieldLabel,
  formatMaskMethodLabel,
  formatMaskScenarioLabel,
  formatResourceLabel,
  formatRoleLabel,
  formatScopeLabel,
  getAllowedActionsForResource,
  getAllowedMaskMethodsForField,
  isForbiddenAccessError,
  isNotImplementedAccessError,
  isVersionConflictError,
  resetIsolatedAccessMockStore,
  type AccessDataMode,
  type BindingScope,
  type MaskEntity,
} from './accessContracts';

type SubSection = 'roles' | 'masking';

interface DraftRuleRow {
  localId: string;
  resource: AccessResource;
  action: AccessAction;
  effect: 'allow' | 'deny';
  scope_type: StandardScope;
  targets: AccessTarget[];
}

interface ConflictSummary {
  title: string;
  detail: string;
  diffs: string[];
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : '权限配置服务暂不可用，请稍后重试';
}

function maskMethodTone(method: MaskMethod): 'danger' | 'warning' | 'success' {
  switch (method) {
    case 'hide':
      return 'danger';
    case 'partial':
      return 'warning';
    case 'reveal':
      return 'success';
  }
}

function maskRuleKey(
  entity: MaskEntity,
  fieldName: string,
  scenario: MaskScenario,
): string {
  return `${entity}:${fieldName}:${scenario}`;
}

function toRuleInputs(rows: DraftRuleRow[]): AccessRuleInput[] {
  return rows.map((row) => {
    const scopeMeta = SIX_SCOPE_OPTIONS.find((s) => s.value === row.scope_type);
    if (!scopeMeta?.requiresTargets) {
      return {
        resource: row.resource,
        action: row.action,
        effect: row.effect,
        scope_type: row.scope_type,
        targets: [],
      };
    }
    const unique = new Map<number, AccessTarget>();
    for (const t of row.targets) {
      if (t.object_type === scopeMeta.requiresTargets) {
        unique.set(t.object_id, {
          object_type: scopeMeta.requiresTargets,
          object_id: t.object_id,
        });
      }
    }
    return {
      resource: row.resource,
      action: row.action,
      effect: row.effect,
      scope_type: row.scope_type,
      targets: Array.from(unique.values()),
    };
  });
}

function validateRuleTargets(rows: DraftRuleRow[]): string | null {
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const scopeMeta = SIX_SCOPE_OPTIONS.find((s) => s.value === row.scope_type);
    if (scopeMeta?.requiresTargets && row.targets.length === 0) {
      return `规则 #${i + 1} 选择了「${scopeMeta.label}」，请至少从当前空间选择一个目标${scopeMeta.requiresTargets === 'department' ? '部门' : '项目'}。`;
    }
  }
  return null;
}

/**
 * 模块 1（选款 A：Mantine UsersRolesTable + SwitchesCard 组合，MIT 许可适配本项目 Tokens）
 * - 100% 对齐 `frontend/src/types/access.ts` 共享契约（A02）
 * - 部门与项目范围目标由 `/admin/access-choices` 当前空间分页加载（A05）
 * - 并发版本冲突（40902）回读最新数据并展示差异，禁止自动覆盖他人修改
 */
export function RolesAndMaskingPanel({
  canManageRoles,
  canManageMaskRules,
}: {
  canManageRoles: boolean;
  canManageMaskRules: boolean;
}) {
  const currentUser = useAuthStore((s) => s.user);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode: AccessDataMode =
    searchParams.get('access_mock') === '1' ? 'mock' : 'live';

  const [dataMode, setDataMode] = useState<AccessDataMode>(initialMode);
  const [subSection, setSubSection] = useState<SubSection>(
    canManageRoles ? 'roles' : 'masking',
  );

  // Paginated roles
  const [roles, setRoles] = useState<AccessRoleOut[]>([]);
  const [rolesPage, setRolesPage] = useState(1);
  const [rolesTotal, setRolesTotal] = useState(0);
  const [selectedRoleId, setSelectedRoleId] = useState<number | null>(null);

  // Independent paginated user role bindings
  const [userBindings, setUserBindings] = useState<AccessUserBindings[]>([]);
  const [bindingsPage, setBindingsPage] = useState(1);
  const [bindingsTotal, setBindingsTotal] = useState(0);

  // Mask rules view per role_id (full replacement with role_version If-Match)
  const [maskRoleId, setMaskRoleId] = useState<number | null>(null);
  const [maskEntity, setMaskEntity] = useState<MaskEntity>('talent_archive');
  const [maskView, setMaskView] = useState<MaskRulesView | null>(null);
  const [draftMaskMap, setDraftMaskMap] = useState<Record<string, MaskMethod>>({});
  const [dirtyMaskRules, setDirtyMaskRules] = useState(false);
  const [maskLoading, setMaskLoading] = useState(false);
  const [savingMasks, setSavingMasks] = useState(false);
  const [maskConflict, setMaskConflict] = useState<ConflictSummary | null>(null);

  // Resolved labels for department/project targets from /admin/access-choices (never hardcoded)
  const [deptLabels, setDeptLabels] = useState<Record<number, string>>({});
  const [projectLabels, setProjectLabels] = useState<Record<number, string>>({});

  const [loading, setLoading] = useState(true);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [roleConflict, setRoleConflict] = useState<ConflictSummary | null>(null);

  // Create custom role modal (strict AccessRoleCreate: code + rules, no display_name)
  const [createOpen, setCreateOpen] = useState(false);
  const [newRoleCode, setNewRoleCode] = useState('');
  const [newRoleResource, setNewRoleResource] =
    useState<AccessResource>('talent_archive');
  const [newRoleAction, setNewRoleAction] = useState<AccessAction>('read');
  const [newRoleEffect, setNewRoleEffect] = useState<'allow' | 'deny'>('allow');
  const [newRoleScope, setNewRoleScope] =
    useState<StandardScope>('selected_depts');
  const [newRoleTargetIds, setNewRoleTargetIds] = useState<number[]>([]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [savingRole, setSavingRole] = useState(false);

  // Selected role rule editor
  const [draftRules, setDraftRules] = useState<DraftRuleRow[]>([]);
  const [draftStatus, setDraftStatus] = useState<'active' | 'disabled'>('active');
  const [dirtyRules, setDirtyRules] = useState(false);
  const [savingRules, setSavingRules] = useState(false);

  // User multi-role assignment drawer (AccessBindingInput: self | dept | dept_tree | all)
  const [editingUser, setEditingUser] = useState<AccessUserBindings | null>(null);
  const [userDraftBindings, setUserDraftBindings] = useState<AccessBindingInput[]>(
    [],
  );
  const [savingUserRoles, setSavingUserRoles] = useState(false);
  const [bindingError, setBindingError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const maskAbortRef = useRef<AbortController | null>(null);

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

  // Clear stale choice caches and drafts on account switch or data mode switch
  useEffect(() => {
    setDeptLabels({});
    setProjectLabels({});
    setNewRoleTargetIds([]);
    setEditingUser(null);
    setRoleConflict(null);
    setMaskConflict(null);
  }, [dataMode, sessionNonce, currentUser?.id]);

  const loadRolesAndBindings = useCallback(
    async (
      overrides: {
        mode?: AccessDataMode;
        rPage?: number;
        bPage?: number;
      } = {},
    ) => {
      const targetMode = overrides.mode ?? dataMode;
      const targetRolePage = overrides.rPage ?? rolesPage;
      const targetBindingPage = overrides.bPage ?? bindingsPage;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setErrorObj(null);
      try {
        const [rolePage, bindingPage] = await Promise.all([
          accessGovernanceApi.listRoles(
            { page: targetRolePage, page_size: 20 },
            { signal: controller.signal, mode: targetMode },
          ),
          accessGovernanceApi.listUserBindings(
            { page: targetBindingPage, page_size: 20 },
            { signal: controller.signal, mode: targetMode },
          ),
        ]);
        if (controller.signal.aborted) return;

        setRoles(rolePage.items);
        setRolesTotal(rolePage.total);
        setUserBindings(bindingPage.items);
        setBindingsTotal(bindingPage.total);

        setSelectedRoleId((prev) => {
          if (prev && rolePage.items.some((r) => r.id === prev)) return prev;
          return rolePage.items[0]?.id ?? null;
        });
        setMaskRoleId((prev) => {
          if (prev && rolePage.items.some((r) => r.id === prev)) return prev;
          return rolePage.items[0]?.id ?? null;
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isForbiddenAccessError(err)) {
          setRoles([]);
          setRolesTotal(0);
          setUserBindings([]);
          setBindingsTotal(0);
          setSelectedRoleId(null);
          setMaskRoleId(null);
        }
        setErrorObj(err);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [bindingsPage, dataMode, rolesPage],
  );

  const loadMaskRulesForRole = useCallback(
    async (roleId: number, modeOverride?: AccessDataMode) => {
      const targetMode = modeOverride ?? dataMode;
      maskAbortRef.current?.abort();
      const controller = new AbortController();
      maskAbortRef.current = controller;

      setMaskLoading(true);
      setMaskConflict(null);
      try {
        const view = await accessGovernanceApi.getMaskRules(roleId, {
          signal: controller.signal,
          mode: targetMode,
        });
        if (controller.signal.aborted) return;
        setMaskView(view);
        const nextMap: Record<string, MaskMethod> = {};
        for (const rule of view.rules) {
          nextMap[maskRuleKey(rule.entity, rule.field_name, rule.scenario)] =
            rule.method;
        }
        setDraftMaskMap(nextMap);
        setDirtyMaskRules(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        setMaskView(null);
        setErrorObj(err);
      } finally {
        if (!controller.signal.aborted) {
          setMaskLoading(false);
        }
      }
    },
    [dataMode],
  );

  useEffect(() => {
    void loadRolesAndBindings();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadRolesAndBindings, sessionNonce]);

  useEffect(() => {
    if (maskRoleId === null || !canManageMaskRules) return;
    void loadMaskRulesForRole(maskRoleId);
    return () => {
      maskAbortRef.current?.abort();
    };
  }, [canManageMaskRules, loadMaskRulesForRole, maskRoleId, sessionNonce]);

  const selectedRole = useMemo(
    () => roles.find((r) => r.id === selectedRoleId) ?? null,
    [roles, selectedRoleId],
  );

  const applyServerRoleToDraft = useCallback((role: AccessRoleOut | null) => {
    if (!role) {
      setDraftRules([]);
      setDraftStatus('active');
      setDirtyRules(false);
      return;
    }
    setDraftRules(
      role.rules.map((rule) => ({
        localId: `rule-${rule.id}`,
        resource: rule.resource,
        action: rule.action,
        effect: rule.effect,
        scope_type: rule.scope_type,
        targets: rule.targets ?? [],
      })),
    );
    setDraftStatus(role.status);
    setDirtyRules(false);
  }, []);

  useEffect(() => {
    applyServerRoleToDraft(selectedRole);
    setRoleConflict(null);
  }, [applyServerRoleToDraft, selectedRole]);

  const mergeChoiceLabels = useCallback(
    (kind: 'department' | 'project', loaded: AccessChoice[]) => {
      const setter = kind === 'department' ? setDeptLabels : setProjectLabels;
      setter((prev) => {
        const next = { ...prev };
        for (const item of loaded) {
          next[item.object_id] = item.label;
        }
        return next;
      });
    },
    [],
  );

  const handleEnterMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('mock');
    setRolesPage(1);
    setBindingsPage(1);
    setNotice('已显式切换至本地隔离测试 Mock 沙箱，所有变更仅保存在当前浏览器会话。');
    syncModeUrl('mock');
    void loadRolesAndBindings({ mode: 'mock', rPage: 1, bPage: 1 });
  };

  const handleExitMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('live');
    setRolesPage(1);
    setBindingsPage(1);
    setNotice('已退出 Mock 沙箱并恢复调用真实权限接口。');
    syncModeUrl('live');
    void loadRolesAndBindings({ mode: 'live', rPage: 1, bPage: 1 });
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
        const next: DraftRuleRow = { ...row, ...patch };
        if (patch.resource) {
          const allowed = getAllowedActionsForResource(patch.resource);
          if (!allowed.some((item) => item.value === next.action)) {
            next.action = allowed[0].value;
          }
        }
        if (patch.scope_type && patch.scope_type !== row.scope_type) {
          next.targets = [];
        }
        return next;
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
    const validationErr = validateRuleTargets(draftRules);
    if (validationErr) {
      setErrorObj(new Error(validationErr));
      return;
    }
    setSavingRules(true);
    setErrorObj(null);
    setRoleConflict(null);
    setNotice(null);
    try {
      const updated = await accessGovernanceApi.updateRole(
        selectedRole.id,
        selectedRole.row_version,
        {
          status: selectedRole.is_preset ? 'active' : draftStatus,
          rules: toRuleInputs(draftRules),
        },
        crypto.randomUUID(),
        dataMode,
      );
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setDirtyRules(false);
      if (maskRoleId === updated.id) {
        void loadMaskRulesForRole(updated.id);
      }
      setNotice(
        `已保存角色「${formatRoleLabel(updated)}」的 ${updated.rules.length} 条范围规则（版本 v${updated.row_version}），关联账号授权代次已刷新。`,
      );
    } catch (err) {
      if (isVersionConflictError(err)) {
        try {
          const freshPage = await accessGovernanceApi.listRoles(
            { page: rolesPage, page_size: 20 },
            { mode: dataMode },
          );
          const freshRole = freshPage.items.find((r) => r.id === selectedRole.id);
          if (freshRole) {
            setRoleConflict({
              title: `并发版本冲突（40902）：服务端已更新至版本 v${freshRole.row_version}`,
              detail:
                '系统未覆盖他人修改，请核对服务端最新规则后点击「采用服务端最新配置」再重新编辑。',
              diffs: [
                `本地待保存规则数：${draftRules.length} 条（基于旧版本 v${selectedRole.row_version}）`,
                `服务端最新规则数：${freshRole.rules.length} 条（最新版本 v${freshRole.row_version}，状态：${freshRole.status === 'active' ? '启用' : '停用'}）`,
              ],
            });
          } else {
            setErrorObj(err);
          }
        } catch {
          setErrorObj(err);
        }
      } else {
        setErrorObj(err);
      }
    } finally {
      setSavingRules(false);
    }
  };

  const handleCreateRole = async () => {
    setCreateError(null);
    const trimmedCode = newRoleCode.trim();
    if (!trimmedCode) {
      setCreateError('请输入唯一角色编码');
      return;
    }
    const scopeMeta = SIX_SCOPE_OPTIONS.find((s) => s.value === newRoleScope);
    if (scopeMeta?.requiresTargets && newRoleTargetIds.length === 0) {
      setCreateError(
        `请选择至少一个当前空间授权范围内的目标${scopeMeta.requiresTargets === 'department' ? '部门' : '项目'}`,
      );
      return;
    }
    setSavingRole(true);
    setErrorObj(null);
    setNotice(null);
    try {
      const targets: AccessTarget[] = scopeMeta?.requiresTargets
        ? newRoleTargetIds.map((id) => ({
            object_type: scopeMeta.requiresTargets!,
            object_id: id,
          }))
        : [];
      const created = await accessGovernanceApi.createRole(
        {
          code: trimmedCode,
          rules: [
            {
              resource: newRoleResource,
              action: newRoleAction,
              effect: newRoleEffect,
              scope_type: newRoleScope,
              targets,
            },
          ],
        },
        crypto.randomUUID(),
        dataMode,
      );
      setRoles((prev) => [...prev, created]);
      setRolesTotal((t) => t + 1);
      setSelectedRoleId(created.id);
      setCreateOpen(false);
      setNewRoleCode('');
      setNewRoleTargetIds([]);
      setNotice(
        `已创建自定义角色「${created.code}」（版本 v${created.row_version}），可在下方账号绑定表中分配至业务账号。`,
      );
    } catch (err) {
      setCreateError(errorMessageOf(err));
    } finally {
      setSavingRole(false);
    }
  };

  const openUserRoleDrawer = (item: AccessUserBindings) => {
    setEditingUser(item);
    setBindingError(null);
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

  const updateUserRoleScope = (roleId: number, scopeType: BindingScope) => {
    setUserDraftBindings((prev) =>
      prev.map((b) => (b.role_id === roleId ? { ...b, scope_type: scopeType } : b)),
    );
  };

  const handleSaveUserRoles = async () => {
    if (!editingUser || userDraftBindings.length === 0) return;
    setSavingUserRoles(true);
    setBindingError(null);
    setNotice(null);
    try {
      const updated = await accessGovernanceApi.updateUserBindings(
        editingUser.user_id,
        editingUser.row_version,
        { bindings: userDraftBindings },
        crypto.randomUUID(),
        dataMode,
      );
      setUserBindings((prev) =>
        prev.map((u) => (u.user_id === updated.user_id ? updated : u)),
      );
      setEditingUser(null);
      setNotice(
        `已更新账号「${updated.display_name}」的多角色绑定，授权代次递增至 #${updated.auth_epoch}（旧会话与缓存即时失效）。`,
      );
    } catch (err) {
      if (isVersionConflictError(err)) {
        void loadRolesAndBindings();
        setBindingError(
          '账号绑定版本发生并发冲突（40902），列表已重新拉取最新状态，请关闭后重新核对再保存。',
        );
      } else {
        setBindingError(errorMessageOf(err));
      }
    } finally {
      setSavingUserRoles(false);
    }
  };

  const handleChangeMaskCell = (
    fieldName: string,
    scenario: MaskScenario,
    method: MaskMethod,
  ) => {
    const key = maskRuleKey(maskEntity, fieldName, scenario);
    setDraftMaskMap((prev) => ({ ...prev, [key]: method }));
    setDirtyMaskRules(true);
  };

  const handleSaveMaskRules = async () => {
    if (maskRoleId === null || !maskView || !canManageMaskRules) return;
    setSavingMasks(true);
    setErrorObj(null);
    setMaskConflict(null);
    setNotice(null);

    const nextRules: MaskRuleInput[] = [];
    for (const entity of Object.keys(ACCESS_CONTRACT.mask_fields) as MaskEntity[]) {
      const fields = ACCESS_CONTRACT.mask_fields[entity] as readonly string[];
      for (const fieldName of fields) {
        for (const sc of MASK_SCENARIO_OPTIONS) {
          const key = maskRuleKey(entity, fieldName, sc.value);
          const method = draftMaskMap[key];
          if (method) {
            nextRules.push({
              entity,
              field_name: fieldName,
              scenario: sc.value,
              method,
            });
          }
        }
      }
    }

    try {
      const saved = await accessGovernanceApi.replaceMaskRules(
        maskRoleId,
        maskView.role_version,
        { rules: nextRules },
        crypto.randomUUID(),
        dataMode,
      );
      setMaskView(saved);
      const nextMap: Record<string, MaskMethod> = {};
      for (const rule of saved.rules) {
        nextMap[maskRuleKey(rule.entity, rule.field_name, rule.scenario)] =
          rule.method;
      }
      setDraftMaskMap(nextMap);
      setDirtyMaskRules(false);
      setRoles((prev) =>
        prev.map((r) =>
          r.id === saved.role_id ? { ...r, row_version: saved.role_version } : r,
        ),
      );
      setNotice(
        `已按角色整集保存 ${saved.rules.length} 条字段脱敏规则（角色版本 v${saved.role_version}），关联账号授权代次已刷新。`,
      );
    } catch (err) {
      if (isVersionConflictError(err)) {
        try {
          const latest = await accessGovernanceApi.getMaskRules(maskRoleId, {
            mode: dataMode,
          });
          const latestMap: Record<string, MaskMethod> = {};
          for (const rule of latest.rules) {
            latestMap[maskRuleKey(rule.entity, rule.field_name, rule.scenario)] =
              rule.method;
          }
          const diffs: string[] = [];
          const allKeys = new Set([
            ...Object.keys(latestMap),
            ...Object.keys(draftMaskMap),
          ]);
          for (const key of allKeys) {
            const serverVal = latestMap[key] ?? 'hide';
            const localVal = draftMaskMap[key] ?? 'hide';
            if (serverVal !== localVal) {
              const [ent, field, sc] = key.split(':') as [
                MaskEntity,
                string,
                MaskScenario,
              ];
              diffs.push(
                `${MASK_ENTITY_LABELS[ent]} · ${formatMaskFieldLabel(field)}（${formatMaskScenarioLabel(sc)}）：服务端「${formatMaskMethodLabel(serverVal)}」 vs 本地「${formatMaskMethodLabel(localVal)}」`,
              );
            }
          }
          setMaskConflict({
            title: `脱敏规则集版本冲突（40902）：服务端已更新至角色版本 v${latest.role_version}`,
            detail:
              '系统已中止写入，未覆盖他人配置。请核对以下差异后点击「加载服务端最新脱敏配置」再修改。',
            diffs:
              diffs.length > 0
                ? diffs.slice(0, 6)
                : ['角色集合版本已由其他操作更新（内容无字段差异）。'],
          });
        } catch {
          setErrorObj(err);
        }
      } else {
        setErrorObj(err);
      }
    } finally {
      setSavingMasks(false);
    }
  };

  const roleById = useMemo(() => {
    const map = new Map<number, AccessRoleOut>();
    for (const r of roles) map.set(r.id, r);
    return map;
  }, [roles]);

  const activeMaskFields = ACCESS_CONTRACT.mask_fields[maskEntity] as readonly string[];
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
  const rolesTotalPages = Math.max(1, Math.ceil(rolesTotal / 20));
  const bindingsTotalPages = Math.max(1, Math.ceil(bindingsTotal / 20));
  const newRoleAllowedActions = useMemo(
    () => getAllowedActionsForResource(newRoleResource),
    [newRoleResource],
  );
  const newRoleScopeMeta = useMemo(
    () => SIX_SCOPE_OPTIONS.find((s) => s.value === newRoleScope),
    [newRoleScope],
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* 顶部控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-primary">
              角色权限、六类数据范围与动态字段脱敏
            </h2>
            {dataMode === 'mock' && (
              <Badge tone="warning">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                隔离测试 Mock 沙箱（仅本地验证）
              </Badge>
            )}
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
            onClick={() => {
              void loadRolesAndBindings();
              if (maskRoleId !== null && canManageMaskRules) {
                void loadMaskRulesForRole(maskRoleId);
              }
            }}
          >
            {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            刷新配置
          </Button>
        </div>
      </div>

      {/* 顶部 4 项状态指标带 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">角色总数（预设 / 自定义）</div>
          <div className="mt-1 font-mono text-xl font-bold text-primary tabular-nums">
            {rolesTotal}{' '}
            <span className="font-sans text-xs font-normal text-secondary">
              （本页含 {customRoleCount} 个自定义角色）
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
          <div className="text-xs font-medium text-muted">当前角色脱敏规则</div>
          <div className="mt-1 font-mono text-xl font-bold text-accent tabular-nums">
            {maskView ? maskView.rules.length : 0}{' '}
            <span className="font-sans text-xs font-normal text-secondary">
              条（{maskView ? `集合版本 v${maskView.role_version}` : '按角色整集维护'}）
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface px-4 py-3 shadow-island">
          <div className="text-xs font-medium text-muted">管理员默认敏感详情策略</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-status-warning">
            <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>默认不可见（须限时授权）</span>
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

      {/* 错误与未开放提示（live 模式绝不静默切换 Mock） */}
      {Boolean(errorObj) && (
        <div className="space-y-2.5">
          <ErrorState
            title={
              isForbiddenAccessError(errorObj)
                ? '权限不足或授权已失效（40301）'
                : isNotImplementedAccessError(errorObj)
                  ? '权限配置接口尚未开放'
                  : '角色与脱敏规则加载或保存失败'
            }
            message={errorMessageOf(errorObj)}
            onRetry={() => void loadRolesAndBindings()}
          />
          {dataMode === 'live' && isNotImplementedAccessError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning">
              <span>
                后端权限配置接口尚未开放。正式模式不会静默伪造线上数据；如需在本地浏览器验证交互流程，可显式开启隔离测试 Mock。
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
          {roleConflict && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{roleConflict.title}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setRoleConflict(null);
                    void loadRolesAndBindings();
                  }}
                >
                  采用服务端最新配置
                </Button>
              </div>
              <p>{roleConflict.detail}</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {roleConflict.diffs.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Mantine SwitchesCard 适配：左角色分页目录 + 右六类范围与规则编辑器 */}
          <div className="grid grid-cols-12 items-start gap-4">
            <section className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-4">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                  <KeyRound className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>预设与自定义角色（{rolesTotal}）</span>
                </div>
                {canManageRoles && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCreateError(null);
                      setNewRoleTargetIds([]);
                      setCreateOpen(true);
                    }}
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
                <>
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
                                {formatRoleLabel(role)}
                              </span>
                              <Badge tone={role.is_preset ? 'neutral' : 'accent'}>
                                {role.is_preset ? '预设' : '自定义'}
                              </Badge>
                              {role.status === 'disabled' && (
                                <Badge tone="danger">已停用</Badge>
                              )}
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
                  {rolesTotalPages > 1 && (
                    <div className="flex items-center justify-between border-t border-border bg-elevated px-4 py-2 text-[11px] text-muted">
                      <span className="font-mono tabular-nums">
                        第 {rolesPage} / {rolesTotalPages} 页
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={rolesPage <= 1}
                          onClick={() => setRolesPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={rolesPage >= rolesTotalPages}
                          onClick={() =>
                            setRolesPage((p) => Math.min(rolesTotalPages, p + 1))
                          }
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 右侧：规则与六类数据范围维护卡 */}
            <section className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-primary">
                    <SlidersHorizontal className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span className="truncate">
                      {selectedRole
                        ? `${formatRoleLabel(selectedRole)} · 动作与六类数据范围规则`
                        : '选择左侧角色以查看范围规则'}
                    </span>
                  </div>
                  {selectedRole && (
                    <p className="mt-0.5 text-[11px] text-secondary">
                      每条规则绑定受控模块动作白名单与六类数据范围；有效范围为角色绑定范围与规则范围的交集，显式拒绝优先。
                    </p>
                  )}
                </div>
                {selectedRole && canManageRoles && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!selectedRole.is_preset && (
                      <Select
                        aria-label="自定义角色启用状态"
                        className="h-8 text-xs"
                        value={draftStatus}
                        onChange={(e) => {
                          setDraftStatus(e.target.value as 'active' | 'disabled');
                          setDirtyRules(true);
                        }}
                      >
                        <option value="active">状态：正常启用</option>
                        <option value="disabled">状态：停用</option>
                      </Select>
                    )}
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
                    const allowedActions = getAllowedActionsForResource(rule.resource);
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
                              {formatResourceLabel(rule.resource)} ·{' '}
                              {formatActionLabel(rule.action)}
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
                                  resource: e.target.value as AccessResource,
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
                                  action: e.target.value as AccessAction,
                                })
                              }
                            >
                              {allowedActions.map((opt) => (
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

                        {scopeMeta?.requiresTargets && (
                          <AccessChoicePicker
                            kind={scopeMeta.requiresTargets}
                            mode={dataMode}
                            disabled={!canManageRoles}
                            selectedIds={rule.targets
                              .filter((t) => t.object_type === scopeMeta.requiresTargets)
                              .map((t) => t.object_id)}
                            labelMap={
                              scopeMeta.requiresTargets === 'department'
                                ? deptLabels
                                : projectLabels
                            }
                            onLabelsLoaded={(loaded) =>
                              mergeChoiceLabels(scopeMeta.requiresTargets!, loaded)
                            }
                            onChange={(nextIds) =>
                              handleUpdateDraftRule(rule.localId, {
                                targets: nextIds.map((id) => ({
                                  object_type: scopeMeta.requiresTargets!,
                                  object_id: id,
                                })),
                              })
                            }
                            ariaLabel={`规则 ${idx + 1} 目标${scopeMeta.requiresTargets === 'department' ? '部门' : '项目'}选择`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* 独立分页：账号多角色绑定表（GET /admin/users/role-bindings） */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-elevated px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Users className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>账号多角色分配与授权代次追踪（{bindingsTotal}）</span>
              </div>
              <span className="text-[11px] text-secondary">
                绑定范围支持本人/本部门/本部门及下级/全单位；指定部门与项目目标在角色规则中维护
              </span>
            </div>

            {userBindings.length === 0 ? (
              <div className="p-6">
                <EmptyState
                  title="暂无账号多角色绑定记录"
                  description="后端返回账号绑定清单后将在此展示四预设与自定义角色叠加状态。"
                />
              </div>
            ) : (
              <>
                <div className="w-full overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                        <th className="px-4 py-3 whitespace-nowrap">账号与姓名</th>
                        <th className="px-4 py-3 whitespace-nowrap">已绑定角色与范围</th>
                        <th className="px-4 py-3 whitespace-nowrap">授权代次</th>
                        <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {userBindings.map((item) => {
                        const isSelfAccount = currentUser?.id === item.user_id;
                        return (
                          <tr
                            key={item.user_id}
                            className="transition-colors hover:bg-elevated"
                          >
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
                                    @{item.username}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1.5">
                                {item.bindings.map((binding) => {
                                  const matchedRole = roleById.get(binding.role_id);
                                  const label = matchedRole
                                    ? formatRoleLabel(matchedRole)
                                    : `角色 #${binding.role_id}`;
                                  return (
                                    <Badge
                                      key={`${item.user_id}-${binding.role_id}`}
                                      tone={
                                        matchedRole?.code === 'admin'
                                          ? 'neutral'
                                          : matchedRole?.code === 'executive'
                                            ? 'warning'
                                            : matchedRole?.code === 'hr'
                                              ? 'accent'
                                              : 'success'
                                      }
                                    >
                                      {label} · {formatScopeLabel(binding.scope_type)}
                                    </Badge>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono font-semibold text-primary tabular-nums">
                              代次 #{item.auth_epoch}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {isSelfAccount ? (
                                <Badge tone="neutral">本人账号不可自改</Badge>
                              ) : canManageRoles ? (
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
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {bindingsTotalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-border bg-elevated px-4 py-2 text-[11px] text-muted">
                    <span className="font-mono tabular-nums">
                      第 {bindingsPage} / {bindingsTotalPages} 页 · 共 {bindingsTotal} 个账号
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={bindingsPage <= 1}
                        onClick={() => setBindingsPage((p) => Math.max(1, p - 1))}
                      >
                        上一页
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={bindingsPage >= bindingsTotalPages}
                        onClick={() =>
                          setBindingsPage((p) => Math.min(bindingsTotalPages, p + 1))
                        }
                      >
                        下一页
                      </Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      ) : (
        /* 子视图 2：动态字段脱敏规则矩阵（严格 5 场景 × 3 遮盖方式，按 role_id 整集替换） */
        <section className="space-y-3">
          {maskConflict && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{maskConflict.title}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (maskRoleId !== null) {
                      void loadMaskRulesForRole(maskRoleId);
                    }
                  }}
                >
                  加载服务端最新脱敏配置
                </Button>
              </div>
              <p>{maskConflict.detail}</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {maskConflict.diffs.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-elevated px-4 py-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-secondary">
                  <span>目标角色</span>
                  <Select
                    aria-label="选择脱敏目标角色"
                    className="h-8 text-xs"
                    value={maskRoleId !== null ? String(maskRoleId) : ''}
                    onChange={(e) => setMaskRoleId(Number(e.target.value))}
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {formatRoleLabel(r)}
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
                    {(Object.keys(MASK_ENTITY_LABELS) as MaskEntity[]).map((ent) => (
                      <option key={ent} value={ent}>
                        {MASK_ENTITY_LABELS[ent]}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 text-xs text-status-warning">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>仅电话与邮箱支持局部遮盖，原始文件路径始终完全隐藏</span>
                </span>
                {canManageMaskRules && maskView && (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!dirtyMaskRules || maskLoading}
                    loading={savingMasks}
                    onClick={() => void handleSaveMaskRules()}
                  >
                    保存脱敏规则（角色版本 v{maskView.role_version}）
                  </Button>
                )}
              </div>
            </div>

            {maskLoading ? (
              <div aria-label="正在加载脱敏规则" className="space-y-2 p-5">
                <SkeletonBlock className="h-10 w-full rounded-lg" />
                <SkeletonBlock className="h-10 w-full rounded-lg" />
              </div>
            ) : (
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
                    {activeMaskFields.map((fieldName) => {
                      const allowedMethods = getAllowedMaskMethodsForField(fieldName);
                      const lockedHide = allowedMethods.length === 1;
                      return (
                        <tr key={fieldName} className="align-top hover:bg-elevated/50">
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="font-semibold text-primary">
                              {formatMaskFieldLabel(fieldName)}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted">
                              {lockedHide ? '强制完全隐藏' : '未配置时默认隐藏'}
                            </div>
                          </td>
                          {MASK_SCENARIO_OPTIONS.map((sc) => {
                            const key = maskRuleKey(maskEntity, fieldName, sc.value);
                            const effectiveMethod: MaskMethod = lockedHide
                              ? 'hide'
                              : draftMaskMap[key] ?? 'hide';
                            return (
                              <td key={sc.value} className="px-3 py-3">
                                <div className="space-y-1.5">
                                  <Select
                                    aria-label={`${formatMaskFieldLabel(fieldName)}在${sc.label}的脱敏策略`}
                                    disabled={!canManageMaskRules || lockedHide}
                                    className="h-8 w-full min-w-28 text-xs"
                                    value={effectiveMethod}
                                    onChange={(e) =>
                                      handleChangeMaskCell(
                                        fieldName,
                                        sc.value,
                                        e.target.value as MaskMethod,
                                      )
                                    }
                                  >
                                    {MASK_METHOD_OPTIONS.filter((opt) =>
                                      allowedMethods.includes(opt.value),
                                    ).map((opt) => (
                                      <option key={opt.value} value={opt.value}>
                                        {opt.label}
                                      </option>
                                    ))}
                                  </Select>
                                  <Badge tone={maskMethodTone(effectiveMethod)}>
                                    {formatMaskMethodLabel(effectiveMethod)}
                                  </Badge>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 新建自定义角色弹窗（严格对齐 AccessRoleCreate：仅持久化 code 与 rules） */}
      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="新建自定义角色"
        subtitle="自定义角色以唯一角色编码持久化（创建后不可修改），预设角色由系统提供标准中文名称"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingRole}
              disabled={!newRoleCode.trim()}
              onClick={() => void handleCreateRole()}
            >
              创建自定义角色
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {createError && (
            <div
              role="alert"
              className="rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-status-danger"
            >
              {createError}
            </div>
          )}

          <label className="block">
            <span className="mb-1 block font-medium text-secondary">
              角色唯一编码（服务端持久化标识）
            </span>
            <Input
              value={newRoleCode}
              onChange={(e) => setNewRoleCode(e.target.value)}
              placeholder="如：project_reviewer"
              className="font-mono text-xs"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">首条规则模块</span>
              <Select
                className="w-full text-xs"
                value={newRoleResource}
                onChange={(e) => {
                  const nextRes = e.target.value as AccessResource;
                  setNewRoleResource(nextRes);
                  const allowed = getAllowedActionsForResource(nextRes);
                  if (!allowed.some((a) => a.value === newRoleAction)) {
                    setNewRoleAction(allowed[0].value);
                  }
                }}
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
                onChange={(e) => setNewRoleAction(e.target.value as AccessAction)}
              >
                {newRoleAllowedActions.map((opt) => (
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
                onChange={(e) => setNewRoleEffect(e.target.value as 'allow' | 'deny')}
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
                  setNewRoleScope(e.target.value as StandardScope);
                  setNewRoleTargetIds([]);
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

          {newRoleScopeMeta?.requiresTargets && (
            <AccessChoicePicker
              kind={newRoleScopeMeta.requiresTargets}
              mode={dataMode}
              selectedIds={newRoleTargetIds}
              labelMap={
                newRoleScopeMeta.requiresTargets === 'department'
                  ? deptLabels
                  : projectLabels
              }
              onLabelsLoaded={(loaded) =>
                mergeChoiceLabels(newRoleScopeMeta.requiresTargets!, loaded)
              }
              onChange={(nextIds) => setNewRoleTargetIds(nextIds)}
              ariaLabel={`新角色目标${newRoleScopeMeta.requiresTargets === 'department' ? '部门' : '项目'}选择`}
            />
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
            ? `当前授权代次 #${editingUser.auth_epoch} · 版本 v${editingUser.row_version}`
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
            {bindingError && (
              <div
                role="alert"
                className="rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-status-danger"
              >
                {bindingError}
              </div>
            )}
            <p className="rounded-lg border border-border bg-elevated p-3 leading-relaxed text-secondary">
              可为同一账号叠加绑定多个预设或自定义角色。绑定范围与角色动作规则取交集，多角色冲突时显式拒绝与更严遮盖优先。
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
                        <span>{formatRoleLabel(role)}</span>
                      </label>
                      <Badge tone={role.is_preset ? 'neutral' : 'accent'}>
                        {role.is_preset ? '预设' : '自定义'}
                      </Badge>
                    </div>
                    {checked && binding && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border pt-2.5">
                        <span className="text-secondary">该角色绑定范围</span>
                        <Select
                          aria-label={`${formatRoleLabel(role)}绑定范围`}
                          className="h-8 text-xs"
                          value={binding.scope_type}
                          onChange={(e) =>
                            updateUserRoleScope(
                              role.id,
                              e.target.value as BindingScope,
                            )
                          }
                        >
                          {BINDING_SCOPE_OPTIONS.map((opt) => (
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
