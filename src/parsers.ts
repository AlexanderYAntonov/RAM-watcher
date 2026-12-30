import { KIB } from './config.ts';

export interface Meminfo {
  totalBytes: number;
  availableBytes: number;
}

export interface PsiStats {
  someAvg10: number;
  someAvg60: number;
  someAvg300: number;
}

export interface ProcStatus {
  name: string;
  uid: number;
  rssBytes: number;
}

export interface ProcessGroup {
  name: string;
  rssBytes: number;
  count: number;
}

export function parseMeminfo(text: string): Meminfo {
  let totalKb: number | null = null;
  let availableKb: number | null = null;

  for (const line of text.split('\n')) {
    const match = /^(MemTotal|MemAvailable):\s+(\d+)\s+kB\b/.exec(line);
    if (!match)
      continue;

    const value = Number(match[2]);
    if (!Number.isFinite(value))
      continue;

    if (match[1] === 'MemTotal')
      totalKb = value;
    else
      availableKb = value;
  }

  if (totalKb === null || availableKb === null)
    throw new Error('В /proc/meminfo не найдены MemTotal или MemAvailable');

  return {
    totalBytes: totalKb * KIB,
    availableBytes: availableKb * KIB,
  };
}

function parsePsiLine(line: string): PsiStats {
  const values = new Map<string, number>();
  for (const token of line.trim().split(/\s+/)) {
    const match = /^(avg10|avg60|avg300)=([0-9]+(?:\.[0-9]+)?)$/.exec(token);
    if (match && match[1] !== undefined && match[2] !== undefined)
      values.set(match[1], Number(match[2]));
  }

  const someAvg10 = values.get('avg10');
  const someAvg60 = values.get('avg60');
  const someAvg300 = values.get('avg300');
  if (someAvg10 === undefined || someAvg60 === undefined || someAvg300 === undefined)
    throw new Error('Не удалось разобрать строку some из /proc/pressure/memory');

  return { someAvg10, someAvg60, someAvg300 };
}

export function parsePsi(text: string): PsiStats {
  for (const line of text.split('\n')) {
    if (line.startsWith('some '))
      return parsePsiLine(line);
  }

  throw new Error('В /proc/pressure/memory не найдена строка some');
}

export function parseProcStatus(text: string): ProcStatus | null {
  let name: string | null = null;
  let uid: number | null = null;
  let rssKb = 0;

  for (const line of text.split('\n')) {
    if (line.startsWith('Name:')) {
      name = line.slice('Name:'.length).trim();
    } else if (line.startsWith('Uid:')) {
      const first = line.slice('Uid:'.length).trim().split(/\s+/)[0];
      if (first !== undefined) {
        const value = Number(first);
        if (Number.isFinite(value))
          uid = value;
      }
    } else if (line.startsWith('VmRSS:')) {
      const match = /^VmRSS:\s+(\d+)\s+kB\b/.exec(line);
      if (match && match[1] !== undefined) {
        const value = Number(match[1]);
        if (Number.isFinite(value))
          rssKb = value;
      }
    }
  }

  if (!name || uid === null)
    return null;

  return {
    name,
    uid,
    rssBytes: rssKb * KIB,
  };
}

export function groupProcesses(
  entries: Iterable<ProcStatus>,
  uid: number,
  limit = 5,
): ProcessGroup[] {
  const groups = new Map<string, { rssBytes: number; count: number }>();

  for (const entry of entries) {
    if (entry.uid !== uid || entry.rssBytes <= 0 || entry.name.length === 0)
      continue;

    const group = groups.get(entry.name) ?? { rssBytes: 0, count: 0 };
    group.rssBytes += entry.rssBytes;
    group.count += 1;
    groups.set(entry.name, group);
  }

  return [...groups.entries()]
    .map(([name, group]) => ({ name, ...group }))
    .sort((a, b) => b.rssBytes - a.rssBytes || a.name.localeCompare(b.name))
    .slice(0, Math.max(0, limit));
}
