import { BUSINESS_ERROR_CODES, type ApiResponse } from '@/types';
import { useAuthStore } from '@/stores/authStore';
import { ApiBusinessError, mockBackend } from './mockServer';

const API_BASE = '/api/v1';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
}

export function buildApiPath(
  path: string,
  query?: Record<string, string | number | boolean | null | undefined>,
): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const fullPath = normalized.startsWith(API_BASE)
    ? normalized
    : `${API_BASE}${normalized}`;

  if (!query) {
    return fullPath;
  }
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const qs = sp.toString();
  return qs ? `${fullPath}?${qs}` : fullPath;
}

function isJsonEnvelope(payload: unknown): payload is ApiResponse<unknown> {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    'code' in payload &&
    typeof (payload as { code: unknown }).code === 'number' &&
    'message' in payload
  );
}

/**
 * 统一请求客户端：
 * 1. 默认优先请求真实后端 `/api/v1`；
 * 2. 当真实后端返回标准 JSON 响应信封 `{ code, message, data }` 时自动切换状态为 `live`；
 * 3. 当后端 `:8000` 尚未启动或尚未合入路由（网络异常、Vite 代理 500/502/504 非信封响应或未挂载 404）时，
 *    自动无感平滑回退至贴合 `04` 种子数据的高保真 `mockBackend`，而后端一旦启动即自动走真实接口。
 */
export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const fullUrl = buildApiPath(path, options.query);
  const token = useAuthStore.getState().token;

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let fetchBody: BodyInit | undefined;
  if (options.body instanceof FormData) {
    fetchBody = options.body;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(options.body);
  }

  try {
    const res = await fetch(fullUrl, {
      method,
      headers,
      body: fetchBody,
      signal: options.signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const parsed: unknown = await res.json();
      if (isJsonEnvelope(parsed)) {
        useAuthStore.getState().setBackendMode('live');
        if (parsed.code !== BUSINESS_ERROR_CODES.OK) {
          if (parsed.code === BUSINESS_ERROR_CODES.UNAUTHORIZED && !path.includes('/auth/login')) {
            useAuthStore.getState().clearSession();
          }
          throw new ApiBusinessError(parsed.code, parsed.message, res.status);
        }
        return parsed.data as T;
      }
    }

    // Proxy ECONNREFUSED (Vite returns 500/502/504 plain text) or unmounted route during parallel dev
    if (res.status >= 500 || res.status === 404) {
      useAuthStore.getState().setBackendMode('mock');
      const mockEnvelope = await mockBackend.handle<T>(method, fullUrl, options.body);
      return mockEnvelope.data;
    }

    throw new ApiBusinessError(
      res.status,
      `接口请求异常（HTTP ${res.status}）`,
      res.status,
    );
  } catch (err) {
    if (err instanceof ApiBusinessError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // Network unreachable -> seamless fallback to high-fidelity mock engine
    useAuthStore.getState().setBackendMode('mock');
    const mockEnvelope = await mockBackend.handle<T>(method, fullUrl, options.body);
    return mockEnvelope.data;
  }
}

export async function probeBackendHealth(): Promise<'live' | 'mock'> {
  try {
    const res = await fetch('/api/v1/health', { method: 'GET' });
    if (res.ok) {
      const ct = res.headers.get('content-type') ?? '';
      if (ct.includes('application/json')) {
        useAuthStore.getState().setBackendMode('live');
        return 'live';
      }
    }
  } catch {
    // ignore
  }
  useAuthStore.getState().setBackendMode('mock');
  return 'mock';
}
