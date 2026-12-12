import type { SSEChartDataPayload } from '@/types';

const COLUMN_LABEL_MAP: Record<string, string> = {
  person_status: '人员状态',
  in_service: '内部在职',
  candidate_pool: '外部储备',
  talent_archives: '人才档案',
  birth_year: '出生年份',
  highest_education: '最高学历',
  dept_name: '所属部门',
  department: '所属部门',
  talent_level: '能力职级',
  job_name: '岗位名称',
  dimension: '能力维度',
  cnt: '人数',
  count: '人数',
  total_count: '总人数',
  talent_count: '人才数',
  youth_backbone_count: '青年骨干数',
  ratio_pct: '占比 (%)',
  ratio: '占比 (%)',
  pct: '占比 (%)',
  percentage: '占比 (%)',
  avg_score: '平均分',
  score: '得分',
};

function label(key: string) {
  const name = key.trim().toLowerCase();
  return Object.hasOwn(COLUMN_LABEL_MAP, name) ? COLUMN_LABEL_MAP[name] : key;
}

export function presentReport(raw: SSEChartDataPayload) {
  const {columns, rows} = raw;
  const dept = columns.find(k => label(k) === '所属部门');
  const status = columns.find(k => label(k) === '人员状态');
  const count = columns.find(k => /^(cnt|count|talent_count|total_count|人数|人才数|总人数)$/i.test(k));
  if (dept && status && count && columns.length === 3 && rows.length &&
    rows.every(row => ['内部在职','外部储备'].includes(label(String(row[status]))) &&
      /^\d+$/.test(String(row[count])) && Number.isSafeInteger(Number(row[count])))) {
    const groups = new Map<string, {所属部门: string; 内部在职: number; 外部储备: number}>();
    const totals = {active: 0, reserve: 0};
    for (const row of rows) {
      const name = String(row[dept] || '未分配部门');
      const group = groups.get(name) ?? {所属部门: name, 内部在职: 0, 外部储备: 0};
      const active = label(String(row[status])) === '内部在职';
      group[active ? '内部在职' : '外部储备'] += Number(row[count]);
      totals[active ? 'active' : 'reserve'] += Number(row[count]);
      groups.set(name, group);
    }
    const payload = {...raw, columns: ['所属部门','内部在职','外部储备'], rows: [...groups.values()]};
    return {payload, totals};
  }

  const names = columns.map(label);
  const keys = new Set(names).size === names.length ? names : columns;
  const formatted = rows.map(row => Object.fromEntries(columns.map((key, i) => {
    const value = row[key];
    if (key === dept && !value) return [keys[i], '未分配部门'];
    return [keys[i], key === status && typeof value === 'string' ? label(value) : value];
  })));
  return {payload: {...raw, rows: formatted, columns: keys}, totals: null};
}

export function presentText(text: string, hasSummary: boolean) {
  const localized = text
    .replace(/`?dept_name\s+IS\s+NULL`?/gi, '未分配部门')
    .replace(/`?deleted_at\s+IS\s+NOT\s+NULL`?/gi, '已删除')
    .replace(/(在职员工|内部在职|外部储备人才|外部储备)\s*[（(]\s*`?(?:in_service|candidate_pool)`?\s*[)）]/gi, '$1')
    .replace(/`?deleted_at\s+IS\s+NULL`?/gi, '未删除')
    .replace(/\b[a-z]+(?:_[a-z]+)+\b/gi, key => label(key))
    .replace(/^\s*---+\s*$/gm, '\n');
  if (!hasSummary) return localized;
  const concise = localized
    .replace(/^\|[^\n]*学历[^\n]*人数[^\n]*占比[^\n]*\n(?:\|[^\n]*(?:\n|$))+/gm, '')
    .replace(/^\|[^\n]*部门[^\n]*状态[^\n]*人[^\n]*\n(?:\|[^\n]*(?:\n|$))+/gm, '')
    .replace(/^.*数据概览.*$/gm, line => line.match(/^(?:#+\s*)?(?:✅\s*)?(?:\*\*)?数据概览/) ? '' : line)
    .replace(/\n{3,}/g, '\n\n').trim();
  return concise || localized;
}
