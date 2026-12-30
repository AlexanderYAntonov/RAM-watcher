import type { Thresholds } from './config.ts';

export type Level = 'ok' | 'warning' | 'critical';
export type AlertLevel = Exclude<Level, 'ok'>;

export interface Sample {
  totalBytes: number;
  availableBytes: number;
  psiSomeAvg10: number;
  nowMs: number;
}

export type MonitorAction = 'none' | 'show' | 'update' | 'hide';

export interface MonitorUpdate {
  action: MonitorAction;
  level: Level;
  previousLevel: Level;
}

/**
 * Extra headroom (bytes) required before leaving warning/critical state.
 * Prevents flapping when MemAvailable hovers around a threshold.
 */
export const HYSTERESIS_BYTES = 256 * 1024 * 1024;

function severity(level: Level): number {
  if (level === 'critical')
    return 2;
  if (level === 'warning')
    return 1;
  return 0;
}

/**
 * Pure state machine for memory alerts. It does not touch /proc or any UI,
 * which makes it straightforward to unit-test with synthetic samples.
 */
export class MemoryMonitor {
  #thresholds: Thresholds;
  #level: Level = 'ok';
  #shown = false;
  #dismissedAtMs: number | null = null;
  #psiWarnSinceMs: number | null = null;
  #psiCriticalSinceMs: number | null = null;

  constructor(thresholds: Thresholds) {
    this.#thresholds = thresholds;
  }

  get level(): Level {
    return this.#level;
  }

  get isShown(): boolean {
    return this.#shown;
  }

  get thresholds(): Thresholds {
    return this.#thresholds;
  }

  setThresholds(thresholds: Thresholds): void {
    this.#thresholds = thresholds;
  }

  /**
   * Feed a new sample. The returned action tells the UI what to do:
   * - show:   open the modal (first trigger, repeat reminder, or escalation)
   * - update: the modal is already open and its severity changed
   * - hide:   memory recovered while the modal was open
   */
  update(sample: Sample): MonitorUpdate {
    const previousLevel = this.#level;
    const rawLevel = this.#rawLevel(sample);
    let nextLevel = rawLevel;

    if (rawLevel === 'ok' && previousLevel !== 'ok') {
      const recovered = sample.availableBytes >=
        this.#thresholds.warnAvailableBytes + HYSTERESIS_BYTES;
      nextLevel = recovered ? 'ok' : previousLevel;
    }

    if (nextLevel === 'ok') {
      this.#level = 'ok';
      this.#dismissedAtMs = null;

      if (this.#shown) {
        this.#shown = false;
        return { action: 'hide', level: 'ok', previousLevel };
      }
      return { action: 'none', level: 'ok', previousLevel };
    }

    this.#level = nextLevel;

    if (this.#shown) {
      if (nextLevel !== previousLevel)
        return { action: 'update', level: nextLevel, previousLevel };
      return { action: 'none', level: nextLevel, previousLevel };
    }

    const escalated = severity(nextLevel) > severity(previousLevel);
    const repeatDue = this.#dismissedAtMs === null ||
      sample.nowMs - this.#dismissedAtMs >= this.#thresholds.repeatIntervalMs;

    if (escalated || repeatDue) {
      this.#shown = true;
      this.#dismissedAtMs = null;
      return { action: 'show', level: nextLevel, previousLevel };
    }

    return { action: 'none', level: nextLevel, previousLevel };
  }

  /** The user dismissed the modal. It may reappear after the repeat interval. */
  dismiss(nowMs: number): void {
    if (!this.#shown)
      return;

    this.#shown = false;
    this.#dismissedAtMs = nowMs;
  }

  #rawLevel(sample: Sample): Level {
    const thresholds = this.#thresholds;

    this.#psiWarnSinceMs = sample.psiSomeAvg10 >= thresholds.warnPsiPercent
      ? (this.#psiWarnSinceMs ?? sample.nowMs)
      : null;
    this.#psiCriticalSinceMs = sample.psiSomeAvg10 >= thresholds.criticalPsiPercent
      ? (this.#psiCriticalSinceMs ?? sample.nowMs)
      : null;

    const psiWarn = this.#psiWarnSinceMs !== null &&
      sample.nowMs - this.#psiWarnSinceMs >= thresholds.psiDurationMs;
    const psiCritical = this.#psiCriticalSinceMs !== null &&
      sample.nowMs - this.#psiCriticalSinceMs >= thresholds.psiDurationMs;

    if (sample.availableBytes <= thresholds.criticalAvailableBytes || psiCritical)
      return 'critical';
    if (sample.availableBytes <= thresholds.warnAvailableBytes || psiWarn)
      return 'warning';
    return 'ok';
  }
}
