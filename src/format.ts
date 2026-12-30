import { GIB, MIB } from './config.ts';

function formatNumber(value: number, digits: number): string {
  return value.toFixed(digits).replace('.', ',');
}

export function formatBytes(bytes: number): string {
  const safe = Math.max(0, bytes);

  if (safe >= GIB)
    return `${formatNumber(safe / GIB, 1)} ГиБ`;

  return `${Math.round(safe / MIB)} МиБ`;
}

export function formatPercent(value: number): string {
  return `${formatNumber(Math.max(0, value), 1)}%`;
}

export function availablePercent(availableBytes: number, totalBytes: number): number {
  if (totalBytes <= 0)
    return 0;

  return Math.min(100, Math.max(0, Math.round((availableBytes / totalBytes) * 100)));
}
