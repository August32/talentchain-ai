import type {
  AccessBindingInput,
  AccessGrantCreate,
  AccessGrantDecision,
  AccessGrantScope,
  MaskRuleInput,
  SensitiveAccessRequest,
} from '../src/types/access';

export const snapshot = {
  resource: 'talent_archive', object_ids: [101], actions: ['read'],
  scenarios: ['page'], fields: ['phone'],
} satisfies AccessGrantScope;
export const create = {
  purpose: '合成权限验收', scope_snapshot: snapshot,
  starts_at: '2026-12-15T08:00:00Z', expires_at: '2026-12-15T09:00:00Z',
} satisfies AccessGrantCreate;
export const read = { object_id: 101, purpose: '合成权限验收' } satisfies SensitiveAccessRequest;
export const mask = {
  entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'partial',
} satisfies MaskRuleInput;

// @ts-expect-error Targeted scopes belong on a rule, never on an untyped binding.
export const badBinding: AccessBindingInput = { role_id: 5, scope_type: 'project' };
// @ts-expect-error Legacy page-detail scenario was never hardened.
export const badScenario: MaskRuleInput = { ...mask, scenario: 'page_detail' };
// @ts-expect-error Legacy plain method must not silently become reveal.
export const badMethod: MaskRuleInput = { ...mask, method: 'plain' };
// @ts-expect-error A page read grant never implies an export grant.
export const badAction: AccessGrantScope = { ...snapshot, actions: ['export'] };
// @ts-expect-error Object identity is not supplied as target_ids in the shared snapshot.
export const badSnapshot: AccessGrantScope = { ...snapshot, target_ids: [101] };
// @ts-expect-error The approving identity is taken from the authenticated server context.
export const badDecision: AccessGrantDecision = { action: 'approve', approver_id: 1 };
