import { fetchEventSource } from '@microsoft/fetch-event-source';
import { useCallback, useRef, useState } from 'react';
import { checkIds, streamGuard } from '@/services/contracts';
import { buildApiPath, sessionSignal } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/errors';
import { useAuthStore } from '@/stores/authStore';
import type {
  CitationItem,
  SSEChartDataPayload,
  SSEDonePayload,
  SSEErrorPayload,
  SSEMetaPayload,
  SSEStepStatusPayload,
  UnifiedSSEEvent,
} from '@/types';

export interface UnifiedSSEState {
  isStreaming: boolean;
  meta: SSEMetaPayload | null;
  currentStep: SSEStepStatusPayload | null;
  stepHistory: SSEStepStatusPayload[];
  citations: CitationItem[];
  chartData: SSEChartDataPayload | null;
  streamedText: string;
  doneStats: SSEDonePayload | null;
  error: SSEErrorPayload | null;
  wasAborted: boolean;
}

export interface StreamStartCallbacks {
  onMeta?: (meta: SSEMetaPayload) => void;
  onChartData?: (chart: SSEChartDataPayload) => void;
  onCitations?: (citations: CitationItem[]) => void;
  onDone?: (finalState: {
    meta: SSEMetaPayload | null;
    text: string;
    citations: CitationItem[];
    chartData: SSEChartDataPayload | null;
    done: SSEDonePayload;
  }) => void;
  onAborted?: (partialText: string) => void;
}

export function useUnifiedSSE() {
  const [state, setState] = useState<UnifiedSSEState>({
    isStreaming: false,
    meta: null,
    currentStep: null,
    stepHistory: [],
    citations: [],
    chartData: null,
    streamedText: '',
    doneStats: null,
    error: null,
    wasAborted: false,
  });

  const abortRef = useRef<AbortController | null>(null);
  const onAbortedRef = useRef<((partialText: string) => void) | null>(null);
  const abortedNotifiedRef = useRef(false);
  const deltaRafRef = useRef<number | null>(null);
  const accRef = useRef<{
    meta: SSEMetaPayload | null;
    text: string;
    citations: CitationItem[];
    chartData: SSEChartDataPayload | null;
  }>({
    meta: null,
    text: '',
    citations: [],
    chartData: null,
  });

  const cancelPendingDeltaFlush = useCallback(() => {
    if (deltaRafRef.current !== null) {
      window.cancelAnimationFrame(deltaRafRef.current);
      deltaRafRef.current = null;
    }
  }, []);

  const stopStreaming = useCallback(() => {
    cancelPendingDeltaFlush();
    const ctrl = abortRef.current;
    abortRef.current = null;
    if (ctrl) {
      ctrl.abort();
    }
    const partial = accRef.current.text;
    const finalText = partial ? `${partial}\n\n[已停止生成]` : '';
    setState((prev) => ({
      ...prev,
      isStreaming: false,
      currentStep: null,
      wasAborted: true,
      streamedText: finalText || prev.streamedText,
    }));
    if (!abortedNotifiedRef.current) {
      abortedNotifiedRef.current = true;
      onAbortedRef.current?.(finalText);
    }
  }, [cancelPendingDeltaFlush]);

  const resetStreamState = useCallback(() => {
    cancelPendingDeltaFlush();
    setState({
      isStreaming: false,
      meta: null,
      currentStep: null,
      stepHistory: [],
      citations: [],
      chartData: null,
      streamedText: '',
      doneStats: null,
      error: null,
      wasAborted: false,
    });
  }, [cancelPendingDeltaFlush]);

  const startStreaming = useCallback(
    async (
      path: string,
      body: unknown,
      callbacks?: StreamStartCallbacks,
    ): Promise<void> => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      onAbortedRef.current = callbacks?.onAborted ?? null;
      abortedNotifiedRef.current = false;
      accRef.current = {
        meta: null,
        text: '',
        citations: [],
        chartData: null,
      };

      setState({
        isStreaming: true,
        meta: null,
        currentStep: { step: 'retrieving', label: '正在建立安全流式通道...' },
        stepHistory: [],
        citations: [],
        chartData: null,
        streamedText: '',
        doneStats: null,
        error: null,
        wasAborted: false,
      });

      const handleEvent = (evt: UnifiedSSEEvent) => {
        if (ctrl.signal.aborted) {
          return;
        }
        if (evt.event === 'meta') {
          accRef.current.meta = evt.data;
          setState((prev) => ({ ...prev, meta: evt.data }));
          callbacks?.onMeta?.(evt.data);
          return;
        }
        if (evt.event === 'step_status') {
          setState((prev) => ({
            ...prev,
            currentStep: evt.data,
            stepHistory: prev.stepHistory.some((s) => s.label === evt.data.label)
              ? prev.stepHistory
              : [...prev.stepHistory, evt.data],
          }));
          return;
        }
        if (evt.event === 'citations') {
          accRef.current.citations = evt.data.citations;
          setState((prev) => ({ ...prev, citations: evt.data.citations }));
          callbacks?.onCitations?.(evt.data.citations);
          return;
        }
        if (evt.event === 'chart_data') {
          accRef.current.chartData = evt.data;
          setState((prev) => ({ ...prev, chartData: evt.data }));
          callbacks?.onChartData?.(evt.data);
          return;
        }
        if (evt.event === 'delta') {
          accRef.current.text += evt.data.content;
          if (deltaRafRef.current === null) {
            deltaRafRef.current = window.requestAnimationFrame(() => {
              deltaRafRef.current = null;
              if (ctrl.signal.aborted) return;
              const latestText = accRef.current.text;
              setState((prev) =>
                prev.streamedText === latestText
                  ? prev
                  : { ...prev, streamedText: latestText },
              );
            });
          }
          return;
        }
        if (evt.event === 'done') {
          cancelPendingDeltaFlush();
          abortRef.current = null;
          const finalText = accRef.current.text;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            streamedText: finalText,
            doneStats: evt.data,
          }));
          callbacks?.onDone?.({
            meta: accRef.current.meta,
            text: finalText,
            citations: accRef.current.citations,
            chartData: accRef.current.chartData,
            done: evt.data,
          });
          return;
        }
        if (evt.event === 'error') {
          cancelPendingDeltaFlush();
          abortRef.current = null;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            streamedText: accRef.current.text,
            error: evt.data,
          }));
        }
      };

      const fullUrl = buildApiPath(path);
      const token = useAuthStore.getState().token;
      const account = sessionSignal();
      const stream = streamGuard();
      const onRevoke = () => {
        ctrl.abort();
        if (abortRef.current === ctrl) {
          abortRef.current = null;
          accRef.current = { meta: null, text: '', citations: [], chartData: null };
          resetStreamState();
        }
      };
      account.addEventListener('abort', onRevoke, {once: true});

      try {
        checkIds(body);
        await fetchEventSource(fullUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(body),
          signal: ctrl.signal,
          openWhenHidden: true,
          async onopen(response) {
            const ct = response.headers.get('content-type') ?? '';
            if (response.ok && ct.includes('text/event-stream')) {
              useAuthStore.getState().setBackendMode('live');
              return;
            }
            if (response.status === 401 || response.status === 403) {
              const expired = response.status === 401;
              throw new ApiBusinessError(
                expired ? 40101 : 40301,
                expired ? '登录已过期，请重新登录' : '当前权限已失效',
                response.status,
              );
            }
            if (ct.includes('application/json')) {
              const json = (await response.json()) as {
                code?: number;
                message?: string;
              };
              if (typeof json.code === 'number') {
                useAuthStore.getState().setBackendMode('live');
                throw new ApiBusinessError(
                  json.code,
                  json.message ?? '请求被拒绝',
                  response.status,
                );
              }
            }
            throw new ApiBusinessError(50302, '流式服务暂不可用', response.status);
          },
          onmessage(msg) {
            if (!msg.event || !msg.data) {
              return;
            }
            const evt = stream.accept(msg.event, JSON.parse(msg.data));
            if (evt.event === 'error' && [40101, 40301].includes(evt.data.code)) {
              throw new ApiBusinessError(evt.data.code, evt.data.message);
            }
            handleEvent(evt);
          },
          onclose() {
            stream.close();
          },
          onerror(err) {
            throw err;
          },
        });
      } catch (err) {
        if (ctrl.signal.aborted || abortRef.current !== ctrl) return;
        const code = err instanceof ApiBusinessError ? err.code : 50302;
        const message = err instanceof ApiBusinessError ? err.message : '连接异常，本次回答未完成';
        const revoked = code === 40101 || code === 40301;
        if (revoked) onRevoke();
        if (code === 40101) useAuthStore.getState().clearSession();
        abortRef.current = null;
        setState((prev) => ({
          ...prev, isStreaming: false, currentStep: null, error: { code, message },
        }));
      } finally {
        account.removeEventListener('abort', onRevoke);
      }
    },
    [cancelPendingDeltaFlush, resetStreamState],
  );

  return {
    ...state,
    startStreaming,
    stopStreaming,
    resetStreamState,
  };
}
