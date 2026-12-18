import type { EChartsOption } from 'echarts';
import { echarts } from '@/components/charts/echartsCore';
import { getChartColorPalette, readCssToken } from '@/components/ui';
import type { RecommendedChartType, SSEChartDataPayload } from '@/types';

function isPercentMetric(name: string): boolean {
  return /(%|占比|比例|率|ratio|percent|pct)/i.test(name);
}

function formatMetricValue(val: number, isPct: boolean): string {
  if (!Number.isFinite(val)) return '-';
  if (isPct) {
    return `${Number(val.toFixed(1))}%`;
  }
  if (Number.isInteger(val)) return String(val);
  return String(Number(val.toFixed(1)));
}

function buildOpticalTooltip(trigger: 'item' | 'axis') {
  return {
    trigger,
    backgroundColor: readCssToken('--chart-tooltip-bg'),
    borderColor: readCssToken('--chart-tooltip-border'),
    borderWidth: 1,
    padding: [10, 14],
    textStyle: {
      color: readCssToken('--chart-tooltip-text'),
      fontSize: 12,
      fontFamily: readCssToken('--font-sans'),
    },
    extraCssText:
      'border-radius: 12px; box-shadow: var(--shadow-overlay); backdrop-filter: blur(8px);',
  };
}

/**
 * 构建六维能力雷达图配置（个人能力 vs 可选岗位标准分对比），100% 读取 CSS 语义变量
 */
export function buildCapabilityRadarOption(
  actualScores: Record<string, number>,
  standardScores?: Record<string, number> | null,
  actualLabel = '人才实测分',
  standardLabel = '岗位达标线',
): EChartsOption {
  const palette = getChartColorPalette();
  const primaryColor = palette[0] || readCssToken('--accent-primary');
  const secondaryColor = palette[3] || readCssToken('--status-warning');
  const gridLine = readCssToken('--chart-grid-line');
  const subtleBg = readCssToken('--bg-elevated');
  const textSecondary = readCssToken('--text-secondary');

  const keys = Array.from(
    new Set([
      ...Object.keys(actualScores),
      ...(standardScores ? Object.keys(standardScores) : []),
    ]),
  );
  const dimensions =
    keys.length > 0
      ? keys
      : ['专业技术', '数智应用', '业务理解', '项目管理', '协同沟通', '创新潜力'];

  const seriesData: Array<Record<string, unknown>> = [
    {
      value: dimensions.map((d) => actualScores[d] ?? 0),
      name: actualLabel,
      symbol: 'circle',
      symbolSize: 6,
      areaStyle: { color: primaryColor, opacity: 0.16 },
      lineStyle: { color: primaryColor, width: 2.2 },
      itemStyle: { color: primaryColor },
    },
  ];

  if (standardScores && Object.keys(standardScores).length > 0) {
    seriesData.push({
      value: dimensions.map((d) => standardScores[d] ?? 80),
      name: standardLabel,
      symbol: 'none',
      lineStyle: { color: secondaryColor, width: 1.75, type: 'dashed' },
      itemStyle: { color: secondaryColor },
      areaStyle: { color: secondaryColor, opacity: 0.05 },
    });
  }

  return {
    animationDuration: 360,
    animationEasing: 'cubicOut',
    tooltip: buildOpticalTooltip('item'),
    legend: standardScores
      ? {
          bottom: 0,
          textStyle: { color: textSecondary, fontSize: 12 },
          data: [actualLabel, standardLabel],
        }
      : undefined,
    radar: {
      radius: standardScores ? '62%' : '68%',
      center: ['50%', standardScores ? '46%' : '50%'],
      indicator: dimensions.map((name) => ({ name, max: 100 })),
      axisName: {
        color: textSecondary,
        fontSize: 12,
        fontWeight: 500,
      },
      splitLine: {
        lineStyle: { color: gridLine },
      },
      splitArea: {
        areaStyle: {
          color: [readCssToken('--bg-surface'), subtleBg],
        },
      },
      axisLine: {
        lineStyle: { color: gridLine },
      },
    },
    series: [
      {
        type: 'radar',
        data: seriesData,
      },
    ],
  };
}

/**
 * 构建 Vanna 问数出版级可视化配置（Stripe × Hex 质感：柔光渐变柱、无噪点细线、深海墨 Tooltip）
 */
export function buildAskDataChartOption(
  payload: SSEChartDataPayload,
  chartType: Exclude<RecommendedChartType, 'table'>,
): EChartsOption {
  const palette = getChartColorPalette();
  const gridLine = readCssToken('--chart-grid-line');
  const surfaceBg = readCssToken('--bg-surface');
  const elevatedBg = readCssToken('--bg-elevated');
  const textPrimary = readCssToken('--text-primary');
  const textSecondary = readCssToken('--text-secondary');
  const barTop = readCssToken('--chart-bar-top');
  const barBottom = readCssToken('--chart-bar-bottom');
  const barHiTop = readCssToken('--chart-bar-hi-top');
  const barHiBottom = readCssToken('--chart-bar-hi-bottom');
  const barTrack = readCssToken('--chart-bar-track');
  const markLineColor = readCssToken('--chart-markline');
  const markLineBg = readCssToken('--chart-markline-bg');
  const fontMono = readCssToken('--font-mono');

  const cols = payload.columns;
  const rows = payload.rows;
  const labelCol = cols[0] ?? '维度';
  const metricCols = cols.slice(1);
  const categories = rows.map((r) => String(r[labelCol] ?? '-'));

  if (chartType === 'pie') {
    const firstMetric = metricCols[0] ?? labelCol;
    const totalVal = rows.reduce((sum, r) => sum + (Number(r[firstMetric]) || 0), 0);
    const totalFormatted = Number.isInteger(totalVal)
      ? String(totalVal)
      : totalVal.toFixed(1);
    return {
      animation: true,
      animationDuration: 380,
      animationEasing: 'cubicOut',
      color: palette,
      title: {
        text: totalFormatted,
        subtext: firstMetric,
        left: 'center',
        top: '36%',
        itemGap: 4,
        textStyle: {
          color: textPrimary,
          fontSize: 26,
          fontWeight: 700,
          fontFamily: fontMono,
        },
        subtextStyle: {
          color: textSecondary,
          fontSize: 11.5,
          fontWeight: 500,
        },
      },
      tooltip: buildOpticalTooltip('item'),
      legend: {
        bottom: 0,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 16,
        textStyle: { color: textSecondary, fontSize: 12 },
      },
      series: [
        {
          name: firstMetric,
          type: 'pie',
          radius: ['46%', '68%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          animationType: 'expansion',
          animationDuration: 380,
          animationEasing: 'cubicOut',
          animationDelay: (idx: number) => idx * 30,
          itemStyle: {
            borderColor: surfaceBg,
            borderWidth: 3,
            borderRadius: 8,
          },
          label: {
            color: textSecondary,
            fontSize: 11.5,
            formatter: '{b}\n{c} ({d}%)',
          },
          labelLine: {
            length: 10,
            length2: 12,
          },
          emphasis: {
            scaleSize: 7,
            label: {
              fontWeight: 600,
              color: textPrimary,
            },
          },
          data: rows.map((r) => ({
            name: String(r[labelCol] ?? '-'),
            value: Number(r[firstMetric] ?? 0),
          })),
        },
      ],
    };
  }

  if (chartType === 'radar') {
    const firstMetric = metricCols[0] ?? labelCol;
    const vals = rows.map((r) => Number(r[firstMetric] ?? 0));
    const maxVal = Math.max(10, ...vals) * 1.15;
    return {
      animation: true,
      animationDuration: 360,
      animationEasing: 'cubicOut',
      tooltip: buildOpticalTooltip('item'),
      radar: {
        radius: '56%',
        center: ['50%', '50%'],
        indicator: categories.map((name) => ({
          name,
          max: Math.ceil(maxVal),
        })),
        axisNameGap: 12,
        axisName: { color: textSecondary, fontSize: 11.5, fontWeight: 500 },
        splitLine: { lineStyle: { color: gridLine } },
        axisLine: { lineStyle: { color: gridLine } },
        splitArea: {
          areaStyle: {
            color: [surfaceBg, elevatedBg],
          },
        },
      },
      series: [
        {
          type: 'radar',
          animationDuration: 360,
          animationEasing: 'cubicOut',
          data: [
            {
              name: firstMetric,
              value: vals,
              symbol: 'circle',
              symbolSize: 8,
              label: {
                show: true,
                color: textPrimary,
                fontSize: 11,
                fontWeight: 600,
                fontFamily: fontMono,
              },
              itemStyle: { color: palette[0], borderColor: surfaceBg, borderWidth: 2 },
              areaStyle: { color: palette[0], opacity: 0.18 },
              lineStyle: { color: palette[0], width: 2.5 },
            },
          ],
        },
      ],
    };
  }

  const activeMetrics = metricCols.length > 0 ? metricCols : [labelCol];
  const singleMetric = activeMetrics.length === 1;
  const pctFlags = activeMetrics.map((m) => isPercentMetric(m));
  const hasMixedUnits =
    activeMetrics.length >= 2 && pctFlags.some(Boolean) && pctFlags.some((f) => !f);
  const firstVals = rows.map((r) => Number(r[activeMetrics[0]] ?? 0));
  const maxSingleVal = singleMetric ? Math.max(...firstVals) : -Infinity;
  const showAvgLine = singleMetric && firstVals.length >= 2;

  const baseYAxis = {
    type: 'value' as const,
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: gridLine, type: 'dashed' as const } },
    axisLabel: { color: textSecondary, fontSize: 11.5, margin: 10 },
  };

  return {
    animation: true,
    animationDuration: 360,
    animationEasing: 'cubicOut',
    color: palette,
    tooltip: {
      ...buildOpticalTooltip('axis'),
      valueFormatter: (value: unknown) => {
        const num = Number(value);
        if (!Number.isFinite(num)) return String(value ?? '-');
        return Number.isInteger(num) ? String(num) : num.toFixed(1);
      },
      axisPointer: {
        type: chartType === 'bar' ? 'shadow' : 'line',
        shadowStyle: { color: readCssToken('--accent-subtle'), opacity: 0.55 },
        lineStyle: { color: readCssToken('--border-accent'), width: 1.5, type: 'dashed' },
      },
    },
    legend:
      activeMetrics.length > 1
        ? {
            top: 0,
            right: 4,
            icon: 'circle',
            itemWidth: 8,
            itemHeight: 8,
            textStyle: { color: textSecondary, fontSize: 12 },
          }
        : undefined,
    grid: {
      top: activeMetrics.length > 1 ? 42 : 34,
      left: 12,
      right: hasMixedUnits ? 16 : showAvgLine ? 48 : 16,
      bottom: 12,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: categories,
      axisTick: { show: false },
      axisLine: { lineStyle: { color: gridLine } },
      axisLabel: {
        color: textSecondary,
        fontSize: 11.5,
        margin: 12,
        interval: 0,
        hideOverlap: true,
      },
    },
    yAxis: hasMixedUnits
      ? [
          { ...baseYAxis, minInterval: 1 },
          {
            ...baseYAxis,
            min: 0,
            max: 100,
            splitLine: { show: false },
            axisLabel: {
              color: textSecondary,
              fontSize: 11,
              margin: 10,
              formatter: '{value}%',
            },
          },
        ]
      : pctFlags[0]
        ? {
            ...baseYAxis,
            axisLabel: {
              color: textSecondary,
              fontSize: 11.5,
              margin: 10,
              formatter: '{value}%',
            },
          }
        : baseYAxis,
    series: activeMetrics.map((mCol, idx) => {
      const seriesColor = palette[idx % Math.max(1, palette.length)];
      const isPct = pctFlags[idx];
      const useLineSeries = chartType === 'line' || (hasMixedUnits && isPct);
      const yAxisIndex = hasMixedUnits && isPct ? 1 : 0;

      if (useLineSeries) {
        return {
          name: mCol,
          type: 'line',
          yAxisIndex,
          smooth: 0.35,
          symbol: 'circle',
          symbolSize: hasMixedUnits ? 7 : 9,
          animationDuration: 380,
          animationEasing: 'cubicOut',
          label:
            singleMetric || (hasMixedUnits && rows.length <= 8)
              ? {
                  show: true,
                  position: 'top',
                  distance: hasMixedUnits ? 8 : 6,
                  color: textPrimary,
                  backgroundColor: hasMixedUnits ? surfaceBg : undefined,
                  borderColor: hasMixedUnits ? gridLine : undefined,
                  borderWidth: hasMixedUnits ? 1 : 0,
                  borderRadius: hasMixedUnits ? 4 : 0,
                  padding: hasMixedUnits ? [2, 5] : 0,
                  fontSize: 11,
                  fontWeight: 600,
                  fontFamily: fontMono,
                  formatter: (p: { value?: unknown }) =>
                    formatMetricValue(Number(p.value ?? 0), isPct),
                }
              : undefined,
          itemStyle: {
            color: seriesColor,
            borderColor: surfaceBg,
            borderWidth: 2,
          },
          lineStyle: {
            color: seriesColor,
            width: hasMixedUnits ? 2.2 : 2.8,
            type: hasMixedUnits ? 'dashed' : 'solid',
          },
          areaStyle: hasMixedUnits
            ? undefined
            : {
                color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                  { offset: 0, color: seriesColor },
                  { offset: 1, color: surfaceBg },
                ]),
                opacity: 0.2,
              },
          markLine: showAvgLine
            ? {
                symbol: ['none', 'none'],
                silent: true,
                lineStyle: { color: markLineColor, type: 'dashed', width: 1.4 },
                label: {
                  formatter: (p: { value?: unknown }) =>
                    `均值 ${formatMetricValue(Number(p.value ?? 0), isPct)}`,
                  color: markLineColor,
                  backgroundColor: markLineBg,
                  padding: [3, 6],
                  borderRadius: 6,
                  fontSize: 10.5,
                  fontFamily: fontMono,
                },
                data: [{ type: 'average', name: '均值' }],
              }
            : undefined,
          data: rows.map((r) => Number(Number(r[mCol] ?? 0).toFixed(1))),
        };
      }

      return {
        name: mCol,
        type: 'bar',
        yAxisIndex,
        barMaxWidth: 42,
        showBackground: singleMetric || hasMixedUnits,
        backgroundStyle:
          singleMetric || hasMixedUnits
            ? {
                color: barTrack,
                borderRadius: [8, 8, 4, 4],
              }
            : undefined,
        animationDuration: 360,
        animationEasing: 'cubicOut',
        animationDelay: (dataIdx: number) => Math.min(dataIdx * 28, 180),
        label:
          singleMetric || (activeMetrics.length === 2 && rows.length <= 8)
            ? {
                show: true,
                position: 'top',
                distance: 6,
                color: textPrimary,
                fontSize: 12,
                fontWeight: 700,
                fontFamily: fontMono,
                formatter: (p: { value?: unknown }) =>
                  formatMetricValue(Number(p.value ?? 0), isPct),
              }
            : undefined,
        markLine: showAvgLine
          ? {
              symbol: ['none', 'none'],
              silent: true,
              lineStyle: { color: markLineColor, type: 'dashed', width: 1.4 },
              label: {
                formatter: (p: { value?: unknown }) =>
                  `均值 ${formatMetricValue(Number(p.value ?? 0), isPct)}`,
                color: markLineColor,
                backgroundColor: markLineBg,
                padding: [3, 6],
                borderRadius: 6,
                fontSize: 10.5,
                fontFamily: fontMono,
              },
              data: [{ type: 'average', name: '均值' }],
            }
          : undefined,
        itemStyle: {
          borderRadius: [8, 8, 2, 2],
        },
        data: rows.map((r) => {
          const val = Number(Number(r[mCol] ?? 0).toFixed(1));
          const isTop = singleMetric && val === maxSingleVal && val > 0;
          return {
            value: val,
            itemStyle:
              singleMetric || hasMixedUnits
                ? {
                    borderRadius: [8, 8, 2, 2],
                    color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                      { offset: 0, color: isTop ? barHiTop : barTop },
                      { offset: 1, color: isTop ? barHiBottom : barBottom },
                    ]),
                  }
                : {
                    borderRadius: [8, 8, 2, 2],
                    color: seriesColor,
                  },
          };
        }),
      };
    }),
  };
}
