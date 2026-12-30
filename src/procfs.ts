import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import type { Sample } from './monitor.ts';
import {
  groupProcesses,
  parseMeminfo,
  parseProcStatus,
  parsePsi,
  type ProcessGroup,
  type ProcStatus,
} from './parsers.ts';

const decoder = new TextDecoder('utf-8');

function readTextFile(path: string): string | null {
  try {
    const [ok, bytes] = GLib.file_get_contents(path);
    if (!ok)
      return null;
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

/** Monotonic timestamp in milliseconds, suitable for measuring intervals. */
export function nowMs(): number {
  return Math.floor(GLib.get_monotonic_time() / 1000);
}

export function readSample(timestampMs: number): Sample {
  const meminfoText = readTextFile('/proc/meminfo');
  if (meminfoText === null)
    throw new Error('Не удалось прочитать /proc/meminfo');

  const meminfo = parseMeminfo(meminfoText);

  let psiSomeAvg10 = 0;
  const psiText = readTextFile('/proc/pressure/memory');
  if (psiText !== null) {
    try {
      psiSomeAvg10 = parsePsi(psiText).someAvg10;
    } catch (error) {
      console.warn(`[ram-watcher] Не удалось разобрать PSI: ${error}`);
    }
  }

  return {
    totalBytes: meminfo.totalBytes,
    availableBytes: meminfo.availableBytes,
    psiSomeAvg10,
    nowMs: timestampMs,
  };
}

/**
 * Sum RSS of processes owned by the current user, grouped by process name.
 * Shared pages are counted more than once, so this is an approximate list
 * meant only as a hint in the warning dialog.
 */
export function readTopProcesses(limit = 5): ProcessGroup[] {
  const selfStatusText = readTextFile('/proc/self/status');
  const selfStatus = selfStatusText ? parseProcStatus(selfStatusText) : null;
  if (!selfStatus)
    return [];

  let enumerator;
  try {
    enumerator = Gio.File.new_for_path('/proc').enumerate_children(
      'standard::name,standard::type',
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
  } catch (error) {
    console.warn(`[ram-watcher] Не удалось открыть /proc: ${error}`);
    return [];
  }

  const entries: ProcStatus[] = [];
  try {
    let info;
    while ((info = enumerator.next_file(null)) !== null) {
      const pid = info.get_name();
      if (!/^\d+$/.test(pid))
        continue;

      const statusText = readTextFile(`/proc/${pid}/status`);
      if (statusText === null)
        continue;

      const status = parseProcStatus(statusText);
      if (status)
        entries.push(status);
    }
  } catch (error) {
    console.warn(`[ram-watcher] Ошибка при обходе /proc: ${error}`);
  } finally {
    try {
      enumerator.close(null);
    } catch {
      // Nothing useful to do if closing the directory fails.
    }
  }

  return groupProcesses(entries, selfStatus.uid, limit);
}

/** Launch an installed system monitor, preferring GNOME Resources. */
export function launchSystemMonitor(): boolean {
  for (const program of ['resources', 'gnome-system-monitor', 'gnome-usage']) {
    try {
      Gio.Subprocess.new(
        [program],
        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE,
      );
      return true;
    } catch {
      // Try the next candidate.
    }
  }

  console.warn('[ram-watcher] Не найден системный монитор (resources, gnome-system-monitor, gnome-usage)');
  return false;
}
