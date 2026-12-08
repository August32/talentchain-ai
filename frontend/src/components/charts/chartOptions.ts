import type { EChartsOption } from 'echarts';
import { getChartColorPalette, readCssToken } from '@/components/ui';
import type { RecommendedChartType, SSEChartDataPayload } from '@/types';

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
  const secondaryColor = palette[2] || readCssToken('--status-warning');
  const borderColor = readCssToken('--border-default');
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
      areaStyle: { color: primaryColor, opacity: 0.14 },
      lineStyle: { color: primaryColor, width: 2 },
      itemStyle: { color: primaryColor },
    },
  ];

  if (standardScores && Object.keys(standardScores).length > 0) {
    seriesData.push({
      value: dimensions.map((d) => standardScores[d] ?? 80),
      name: standardLabel,
      lineStyle: { color: secondaryColor, width: 1.75, type: 'dashed' },
      itemStyle: { color: secondaryColor },
      areaStyle: { color: secondaryColor, opacity: 0.05 },
    });
  }

  return {
    tooltip: { trigger: 'item' },
    legend: standardScores
      ? {
          bottom: 0,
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
      },
      splitLine: {
        lineStyle: { color: borderColor },
      },
      splitArea: {
        areaStyle: {
          color: [readCssToken('--bg-surface'), subtleBg],
        },
      },
      axisLine: {
        lineStyle: { color: borderColor },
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
 * 构建 Vanna 问数零请求切换图表配置（bar / pie / line / radar）
 */
export function buildAskDataChartOption(
  payload: SSEChartDataPayload,
  chartType: Exclude<RecommendedChartType, 'table'>,
): EChartsOption {
  const palette = getChartColorPalette();
  const borderColor = readCssToken('--border-default');
  const textSecondary = readCssToken('--text-secondary');
  const cols = payload.columns;
  const rows = payload.rows;
  const labelCol = cols[0] ?? '维度';
  const metricCols = cols.slice(1);
  const categories = rows.map((r) => String(r[labelCol] ?? '-'));

  if (chartType === 'pie') {
    const firstMetric = metricCols[0] ?? labelCol;
    return {
      tooltip: { trigger: 'item' },
      legend: { bottom: 0 },
      series: [
        {
          name: firstMetric,
          type: 'pie',
          radius: ['42%', '70%'],
          center: ['50%', '45%'],
          itemStyle: {
            borderColor: readCssToken('--bg-surface'),
            borderWidth: 2,
            borderRadius: 4,
          },
          label: {
            color: textSecondary,
            formatter: '{b}: {c} ({d}%)',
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
      tooltip: { trigger: 'item' },
      radar: {
        radius: '66%',
        indicator: categories.map((name) => ({
          name,
          max: Math.ceil(maxVal),
        })),
        axisName: { color: textSecondary, fontSize: 12 },
        splitLine: { lineStyle: { color: borderColor } },
        splitArea: {
          areaStyle: {
            color: [readCssToken('--bg-surface'), readCssToken('--bg-elevated')],
          },
        },
      },
      series: [
        {
          type: 'radar',
          data: [
            {
              name: firstMetric,
              value: vals,
              areaStyle: { color: palette[0], opacity: 0.16 },
              lineStyle: { color: palette[0], width: 2 },
            },
          ],
        },
      ],
    };
  }

  return {
    tooltip: { trigger: 'axis' },
    legend: metricCols.length > 1 ? { top: 0 } : undefined,
    grid: {
      top: metricCols.length > 1 ? 36 : 20,
      left: 16,
      right: 16,
      bottom: 16,
      containLabel: true,
    },
    xAxis: {
      type: 'category',
      data: categories,
      axisLine: { lineStyle: { color: borderColor } },
      axisLabel: { color: textSecondary, fontSize: 11, interval: 0 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: borderColor, type: 'dashed' } },
      axisLabel: { color: textSecondary, fontSize: 12 },
    },
    series: (metricCols.length > 0 ? metricCols : [labelCol]).map((mCol, idx) => ({
      name: mCol,
      type: chartType === 'line' ? 'line' : 'bar',
      smooth: chartType === 'line',
      barMaxWidth: 36,
      itemStyle: {
        color: palette[idx % Math.max(1, palette.length)],
        borderRadius: chartType === 'bar' ? [4, 4, 0, 0] : 0,
      },
      data: rows.map((r) => Number(r[mCol] ?? 0)),
    })),
  };
}
