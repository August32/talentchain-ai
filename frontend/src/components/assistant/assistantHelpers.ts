import type { AssistantBriefing, AssistantBriefings } from '@/types/assistant';

/**
 * 已登记的合法业务页面标识白名单。
 * 严格禁止将包含私人数据、查询参数或原始 ID 的整段 URL 传给 GET /api/v1/assistant/briefings?page=...
 */
export const REGISTERED_ASSISTANT_PAGES = new Set([
  'dashboard',
  'talents',
  'matching',
  'assessments',
  'training',
  'analytics',
  'knowledge',
  'graph',
  'approvals',
  'skills',
  'operations',
  'admin',
] as const);

export type RegisteredAssistantPage =
  | 'dashboard'
  | 'talents'
  | 'matching'
  | 'assessments'
  | 'training'
  | 'analytics'
  | 'knowledge'
  | 'graph'
  | 'approvals'
  | 'skills'
  | 'operations'
  | 'admin';

export const PAGE_DISPLAY_LABELS: Record<RegisteredAssistantPage, string> = {
  dashboard: '我的工作台',
  talents: '人才档案与画像',
  matching: '人岗匹配与预警',
  assessments: '智能测评中心',
  training: '培训成长中心',
  analytics: '智能分析',
  knowledge: '制度知识库问答',
  graph: '关系图谱探索',
  approvals: '待办审批中心',
  skills: '技能配置中心',
  operations: '任务中心',
  admin: '权限与运维管理',
};

/**
 * 将当前路由 pathname 映射为安全的已登记业务页面名，剥离所有查询参数、哈希与实体 ID。
 */
export function resolveRegisteredPageKey(pathname: string): RegisteredAssistantPage {
  const cleanPath = (pathname || '')
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase();
  const firstSegment = cleanPath.replace(/^\/+/, '').split('/')[0] ?? '';
  if (REGISTERED_ASSISTANT_PAGES.has(firstSegment as RegisteredAssistantPage)) {
    return firstSegment as RegisteredAssistantPage;
  }
  return 'dashboard';
}

/**
 * 按 key 去重页面提醒摘要（保留首次出现的有效条目，过滤空 key 或空标题）。
 */
export function deduplicateBriefings(
  payload: AssistantBriefings | null | undefined,
): AssistantBriefing[] {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  const seen = new Set<string>();
  const out: AssistantBriefing[] = [];
  for (const item of items) {
    if (!item || typeof item.key !== 'string') continue;
    const key = item.key.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...item,
      key,
      title: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '业务提醒',
      summary: typeof item.summary === 'string' ? item.summary.trim() : '',
      evidence: Array.isArray(item.evidence) ? item.evidence : [],
      data_as_of: typeof item.data_as_of === 'string' ? item.data_as_of : '',
      action_path: typeof item.action_path === 'string' ? item.action_path.trim() : null,
      talent_ids: Array.isArray(item.talent_ids)
        ? item.talent_ids.filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)
        : [],
    });
  }
  return out;
}

/**
 * 校验提醒自带的跳转路径是否属于安全的站内已登记路径（拒绝外链、协议注入与非法路径）。
 * 导航前还需叠加当前用户的有效能力权限校验。
 */
export function sanitizeBriefingActionPath(actionPath: string | null | undefined): string | null {
  if (!actionPath || typeof actionPath !== 'string') return null;
  const trimmed = actionPath.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  const basePath = trimmed.split('?')[0].split('#')[0];
  const firstSegment = basePath.replace(/^\/+/, '').split('/')[0]?.toLowerCase() ?? '';
  if (!REGISTERED_ASSISTANT_PAGES.has(firstSegment as RegisteredAssistantPage)) {
    return null;
  }
  return trimmed;
}

export function formatBriefingTime(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '未知';
  const trimmed = iso.trim();
  if (!trimmed) return '未知';
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (match) {
    return match[2] ? `${match[1]} ${match[2]}` : match[1];
  }
  return trimmed;
}

const EVIDENCE_KEY_LABELS: Record<string, string> = {
  source: '来源',
  type: '类型',
  label: '条目',
  title: '名称',
  dept_name: '所属部门',
  department: '所属部门',
  job_name: '岗位名称',
  talent_name: '相关人员',
  count: '数量',
  value: '数值',
  shortage_gap: '岗位缺口',
  status: '状态',
  due_date: '截止日期',
  reason: '说明',
  metric: '统计口径',
  updated_at: '更新时间',
  data_as_of: '数据截至',
};

export function formatBriefingEvidence(
  evidence: Array<Record<string, unknown>>,
): string[] {
  if (!Array.isArray(evidence) || evidence.length === 0) return [];
  return evidence
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return '';
      return Object.entries(entry)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
        .map(([k, v]) => {
          const label = EVIDENCE_KEY_LABELS[k] ?? k;
          return `${label}：${String(v)}`;
        })
        .join(' · ');
    })
    .filter(Boolean);
}
