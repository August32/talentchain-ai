import * as echarts from 'echarts';
import type { ECharts, EChartsOption } from 'echarts';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import { cn, getChartColorPalette, readCssToken } from '@/components/ui';

export interface EChartBoxHandle {
  getSnapshotBase64: () => string | null;
  getInstance: () => ECharts | null;
}

export interface EChartBoxProps {
  option: EChartsOption;
  className?: string;
  height?: number | string;
}

export const EChartBox = forwardRef<EChartBoxHandle, EChartBoxProps>(
  function EChartBox({ option, className, height = 320 }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const chartRef = useRef<ECharts | null>(null);

    useImperativeHandle(ref, () => ({
      getSnapshotBase64: () => {
        if (!chartRef.current) {
          return null;
        }
        return chartRef.current.getDataURL({
          type: 'png',
          pixelRatio: 2,
          backgroundColor: readCssToken('--bg-surface'),
        });
      },
      getInstance: () => chartRef.current,
    }));

    useEffect(() => {
      const el = containerRef.current;
      if (!el) {
        return;
      }
      const instance = echarts.init(el, undefined, { renderer: 'canvas' });
      chartRef.current = instance;

      const ro = new ResizeObserver(() => {
        instance.resize();
      });
      ro.observe(el);

      return () => {
        ro.disconnect();
        instance.dispose();
        chartRef.current = null;
      };
    }, []);

    useEffect(() => {
      const instance = chartRef.current;
      if (!instance) {
        return;
      }
      const palette = getChartColorPalette();
      const textPrimary = readCssToken('--text-primary');
      const textSecondary = readCssToken('--text-secondary');
      const fontSans = readCssToken('--font-sans');

      instance.setOption(
        {
          color: palette,
          textStyle: {
            fontFamily: fontSans,
            color: textPrimary,
          },
          tooltip: {
            backgroundColor: readCssToken('--bg-surface'),
            borderColor: readCssToken('--border-default'),
            borderWidth: 1,
            textStyle: {
              color: textPrimary,
              fontSize: 12,
            },
          },
          ...option,
          legend: option.legend
            ? {
                textStyle: { color: textSecondary, fontSize: 12 },
                ...(Array.isArray(option.legend) ? option.legend[0] : option.legend),
              }
            : undefined,
        },
        { notMerge: true },
      );
    }, [option]);

    return (
      <div
        ref={containerRef}
        style={{ height: typeof height === 'number' ? `${height}px` : height }}
        className={cn('w-full min-w-0', className)}
      />
    );
  },
);
