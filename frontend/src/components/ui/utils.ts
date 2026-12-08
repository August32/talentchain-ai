import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/**
 * 运行时从 :root 读取 tokens.css 语义变量，供 ECharts Canvas 等非 CSS 上下文使用，
 * 确保 .ts / .tsx 代码 100% 零硬编码色值。
 */
export function readCssToken(tokenName: string, fallbackVar = ''): string {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return fallbackVar;
  }
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(tokenName)
    .trim();
  return val || fallbackVar;
}

export function getChartColorPalette(): string[] {
  return [
    readCssToken('--chart-1'),
    readCssToken('--chart-2'),
    readCssToken('--chart-3'),
    readCssToken('--chart-4'),
    readCssToken('--chart-5'),
    readCssToken('--chart-6'),
  ].filter(Boolean);
}
