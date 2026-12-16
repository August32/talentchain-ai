import type {
  AnalyticsExportCreate,
  AnalyticsResult,
  AnalyticsScope,
} from '@/types/analyticsM8';
import type { TaskDetails, TaskReceipt } from '@/types';
import {
  buildDashboardQueryParams,
  inspectDownloadResponse,
  validateAnalyticsScope,
} from '@/pages/analytics/m8Helpers';
import { useAuthStore } from '@/stores/authStore';
import { apiRequest, buildApiPath, sessionSignal } from './apiClient';
import { checkIds } from './contracts';
import { ApiBusinessError } from './mockServer';

export function generateExportIdempotencyKey(prefix = 'analytics-export'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export const analyticsM8Api = {
  /**
   * 驾驶舱第二视图统计接口：GET /api/v1/dashboard/metrics
   * 后端未接入时返回 50302，前端不伪造模拟数据。
   */
  getDashboardMetrics: async (
    scope: AnalyticsScope,
    signal?: AbortSignal,
  ): Promise<AnalyticsResult> => {
    const validationError = validateAnalyticsScope(scope);
    if (validationError) {
      throw new ApiBusinessError(40001, validationError, 400);
    }
    return apiRequest<AnalyticsResult>('/dashboard/metrics', {
      query: buildDashboardQueryParams(scope),
      signal,
    });
  },

  /**
   * 发起异步报告导出任务：POST /api/v1/ask-data/exports（强制携带 Idempotency-Key）
   */
  createAsyncExport: (
    body: AnalyticsExportCreate,
    idempotencyKey: string,
    signal?: AbortSignal,
  ): Promise<TaskReceipt> =>
    apiRequest<TaskReceipt>('/ask-data/exports', {
      method: 'POST',
      body,
      idempotencyKey,
      signal,
    }),

  /**
   * 查询真实异步任务状态：GET /api/v1/tasks/{task_id}
   */
  getExportTask: (taskId: number, signal?: AbortSignal): Promise<TaskDetails> =>
    apiRequest<TaskDetails>(`/tasks/${taskId}`, { signal }),

  /**
   * 授权下载异步报告：GET /api/v1/ask-data/exports/{task_id}/download
   * 严格拦截错误 JSON / 非法响应，绝不将错误信息保存为文件。
   */
  downloadAsyncExport: async (
    downloadPath: string,
    filename: string,
    signal?: AbortSignal,
  ): Promise<void> => {
    const token = useAuthStore.getState().token;
    const accountSignal = sessionSignal();
    const combinedSignal = signal
      ? AbortSignal.any([accountSignal, signal])
      : accountSignal;
    const fullUrl = buildApiPath(downloadPath);

    let res: Response;
    try {
      res = await fetch(fullUrl, {
        method: 'GET',
        signal: combinedSignal,
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch (err) {
      if (combinedSignal.aborted) throw err;
      throw new ApiBusinessError(50302, '报告下载服务暂不可用，请稍后重试', 503);
    }

    const buffer = await res.arrayBuffer();
    combinedSignal.throwIfAborted();
    const bytes = new Uint8Array(buffer);
    const inspection = inspectDownloadResponse({
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type'),
      bytes,
    });

    if (!inspection.ok) {
      if (inspection.code === 40101) {
        useAuthStore.getState().clearSession();
      }
      throw new ApiBusinessError(inspection.code, inspection.message, res.status);
    }

    const blob = new Blob([bytes], { type: inspection.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  /**
   * 同步导出报告（兼容既有接口），同样严格防止错误 JSON 落盘。
   */
  downloadSyncExport: async (body: {
    session_id: number;
    message_id: number;
    report_title: string;
    export_format: 'docx' | 'pdf';
    chart_image_base64?: string | null;
  }): Promise<void> => {
    const token = useAuthStore.getState().token;
    checkIds(body);
    const signal = sessionSignal();
    let res: Response;
    try {
      res = await fetch('/api/v1/ask-data/export', {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ApiBusinessError(50302, '报告导出服务暂不可用，请稍后重试', 503);
    }

    const buffer = await res.arrayBuffer();
    signal.throwIfAborted();
    const bytes = new Uint8Array(buffer);
    const inspection = inspectDownloadResponse({
      ok: res.ok,
      status: res.status,
      contentType: res.headers.get('content-type'),
      bytes,
    });

    if (!inspection.ok) {
      if (inspection.code === 40101) {
        useAuthStore.getState().clearSession();
      }
      throw new ApiBusinessError(inspection.code, inspection.message, res.status);
    }

    const blob = new Blob([bytes], { type: inspection.mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${body.report_title}.${body.export_format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
