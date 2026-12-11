import { fetchEventSource } from '@microsoft/fetch-event-source';
import { useCallback, useRef, useState } from 'react';
import { buildApiPath } from '@/services/apiClient';
import { ApiBusinessError, mockBackend } from '@/services/mockServer';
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

class FallbackToMockStreamError extends Error {
  constructor() {
    super('FallbackToMockStream');
  }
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

  const stopStreaming = useCallback(() => {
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
  }, []);

  const resetStreamState = useCallback(() => {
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
  }, []);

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
          setState((prev) => ({
            ...prev,
            streamedText: prev.streamedText + evt.data.content,
          }));
          return;
        }
        if (evt.event === 'done') {
          abortRef.current = null;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            doneStats: evt.data,
          }));
          callbacks?.onDone?.({
            meta: accRef.current.meta,
            text: accRef.current.text,
            citations: accRef.current.citations,
            chartData: accRef.current.chartData,
            done: evt.data,
          });
          return;
        }
        if (evt.event === 'error') {
          abortRef.current = null;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            error: evt.data,
          }));
        }
      };

      const fullUrl = buildApiPath(path);
      const token = useAuthStore.getState().token;

      try {
        await fetchEventSource(fullUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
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
            throw new FallbackToMockStreamError();
          },
          onmessage(msg) {
            if (!msg.event || !msg.data) {
              return;
            }
            try {
              const parsedData = JSON.parse(msg.data) as unknown;
              handleEvent({
                event: msg.event,
                data: parsedData,
              } as UnifiedSSEEvent);
            } catch {
              // ignore malformed keepalive comment
            }
          },
          onerror(err) {
            throw err;
          },
        });
      } catch (err) {
        if (ctrl.signal.aborted) {
          if (!abortedNotifiedRef.current) {
            abortedNotifiedRef.current = true;
            const partial = accRef.current.text;
            callbacks?.onAborted?.(partial ? `${partial}\n\n[已停止生成]` : '');
          }
          return;
        }
        if (err instanceof ApiBusinessError) {
          abortRef.current = null;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            error: { code: err.code, message: err.message },
          }));
          return;
        }
        // Backend :8000 unreachable -> seamlessly fallback to high-fidelity mock SSE stream
        try {
          useAuthStore.getState().setBackendMode('mock');
          await mockBackend.streamSSE(fullUrl, body, ctrl.signal, handleEvent);
        } catch (mockErr) {
          if (ctrl.signal.aborted) {
            if (!abortedNotifiedRef.current) {
              abortedNotifiedRef.current = true;
              const partial = accRef.current.text;
              callbacks?.onAborted?.(partial ? `${partial}\n\n[已停止生成]` : '');
            }
            return;
          }
          const code =
            mockErr instanceof ApiBusinessError ? mockErr.code : 50001;
          const message =
            mockErr instanceof Error
              ? mockErr.message
              : 'AI 流式服务连接异常，请点击重试';
          abortRef.current = null;
          setState((prev) => ({
            ...prev,
            isStreaming: false,
            currentStep: null,
            error: { code, message },
          }));
        }
      }
    },
    [],
  );

  return {
    ...state,
    startStreaming,
    stopStreaming,
    resetStreamState,
  };
}
