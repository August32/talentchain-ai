import type { UnifiedSSEEvent } from '../types/api';
import type { TaskStatus } from '../types/standard';

export function checkIds(value: unknown, key = ''): void {
  if (typeof value === 'number' && /(^|_)ids?$/.test(key) && !Number.isSafeInteger(value)) {
    throw new RangeError('数据标识超出安全整数范围');
  }
  if (Array.isArray(value)) {
    for (const item of value) checkIds(item, key);
  } else if (value && typeof value === 'object') {
    for (const [name, item] of Object.entries(value)) checkIds(item, name);
  }
}

export function preconditions(version?: number, key?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (version !== undefined) {
    if (!Number.isSafeInteger(version) || version < 1) throw new RangeError('无效版本');
    headers['If-Match'] = '"' + version + '"';
  }
  if (key !== undefined) {
    if (!/^[!-~]{1,128}$/.test(key)) throw new RangeError('无效请求标识');
    headers['Idempotency-Key'] = key;
  }
  return headers;
}

export function pollDelay(status: TaskStatus, unchanged: number): number | null {
  if (['succeeded', 'failed', 'cancelled'].includes(status)) return null;
  return Math.min(15000, 2000 * 2 ** Math.max(0, unchanged));
}

export function streamGuard() {
  let started = false;
  let finished = false;
  return {
    accept(event: string, data: unknown): UnifiedSSEEvent {
      checkIds(data);
      if (finished || (!started && event !== 'meta' && event !== 'error') ||
          (started && event === 'meta') || typeof data !== 'object' || data === null) {
        throw new Error('流式消息顺序错误');
      }
      const d = data as Record<string, unknown>;
      const valid = {
        meta: typeof d.request_id === 'string' && (d.mode === 'stateless'
          ? d.session_id === null && d.message_id === null
          : (d.mode === undefined || d.mode === 'conversation')
            && Number.isSafeInteger(d.session_id) && Number.isSafeInteger(d.message_id)),
        step_status: ['retrieving', 'reranking', 'generating_sql', 'querying_db', 'analyzing'].includes(String(d.step)) && typeof d.label === 'string',
        citations: Array.isArray(d.citations) && d.citations.every(c =>
          c && Number.isSafeInteger(c.kb_doc_id) && [c.doc_title, c.section_title, c.snippet].every(v => typeof v === 'string')),
        chart_data: typeof d.generated_sql === 'string' && ['bar','pie','line','radar','table'].includes(String(d.recommended_chart)) &&
          Array.isArray(d.columns) && d.columns.every(c => typeof c === 'string') &&
          Array.isArray(d.rows) && d.rows.every(r => r && typeof r === 'object' && !Array.isArray(r)),
        delta: typeof d.content === 'string',
        done: Number.isInteger(d.latency_ms) && !!d.token_usage &&
          Number.isInteger((d.token_usage as Record<string, unknown>).prompt_tokens) &&
          Number.isInteger((d.token_usage as Record<string, unknown>).completion_tokens),
        error: Number.isInteger(d.code) && typeof d.message === 'string',
      };
      if (valid[event as keyof typeof valid] !== true) throw new Error('流式消息格式错误');
      started = true;
      finished = event === 'error' || event === 'done';
      return {event, data} as UnifiedSSEEvent;
    },
    close() {
      if (!finished) throw new Error('连接中断，本次回答未完成');
    },
  };
}
