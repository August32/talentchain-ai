import { BUSINESS_ERROR_CODES, type ApiResponse } from '@/types';
import { useAuthStore } from '@/stores/authStore';
import { checkIds, preconditions } from './contracts';
import { ApiBusinessError } from './mockServer';

const API_BASE = '/api/v1';

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
  version?: number;
  idempotencyKey?: string;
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

let session = new AbortController();
useAuthStore.subscribe((current, previous) => {
  if (current.token !== previous.token) {
    session.abort();
    session = new AbortController();
  }
});

export function sessionSignal(): AbortSignal {
  return session.signal;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const fullUrl = buildApiPath(path, options.query);
  const token = useAuthStore.getState().token;

  const headers = preconditions(options.version, options.idempotencyKey);
  checkIds(options.query);
  checkIds(options.body);
  const signal = options.signal ? AbortSignal.any([session.signal, options.signal]) : session.signal;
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
      signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    if (contentType.includes('application/json')) {
      const parsed: unknown = await res.json();
      signal.throwIfAborted();
      if (isJsonEnvelope(parsed)) {
        useAuthStore.getState().setBackendMode('live');
        if (!res.ok || parsed.code !== BUSINESS_ERROR_CODES.OK) {
          if (parsed.code === BUSINESS_ERROR_CODES.UNAUTHORIZED && !path.includes('/auth/login')) {
            useAuthStore.getState().clearSession();
          }
          throw new ApiBusinessError(parsed.code, parsed.message, res.status);
        }
        checkIds(parsed.data);
        return parsed.data as T;
      }
    }

    throw new ApiBusinessError(
      res.status >= 500 ? BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE : res.status,
      `接口请求异常（HTTP ${res.status}）`, res.status,
    );
  } catch (err) {
    if (err instanceof ApiBusinessError || err instanceof RangeError || signal.aborted) throw err;
    throw new ApiBusinessError(BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE, '服务暂不可用，请稍后重试', 503);
  }
}

export async function probeBackendHealth(): Promise<'live' | 'checking'> {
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
  useAuthStore.getState().setBackendMode('checking');
  return 'checking';
}
