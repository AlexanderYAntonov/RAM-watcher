export const KIB = 1024;
export const MIB = 1024 * KIB;
export const GIB = 1024 * MIB;

export interface ThresholdValues {
  warnAvailableGib: number;
  criticalAvailableGib: number;
  warnPsiPercent: number;
  criticalPsiPercent: number;
  psiDurationSeconds: number;
  repeatIntervalMinutes: number;
}

export interface Thresholds {
  warnAvailableBytes: number;
  criticalAvailableBytes: number;
  warnPsiPercent: number;
  criticalPsiPercent: number;
  psiDurationMs: number;
  repeatIntervalMs: number;
}

export interface SettingsReader {
  get_double(key: string): number;
  get_int(key: string): number;
}

export const SETTINGS_KEYS = {
  warnAvailableGib: 'warn-available-gib',
  criticalAvailableGib: 'critical-available-gib',
  warnPsiPercent: 'warn-psi-percent',
  criticalPsiPercent: 'critical-psi-percent',
  psiDurationSeconds: 'psi-duration-seconds',
  repeatIntervalMinutes: 'repeat-interval-minutes',
} as const;

export const DEFAULT_THRESHOLD_VALUES: ThresholdValues = {
  warnAvailableGib: 2.0,
  criticalAvailableGib: 1.0,
  warnPsiPercent: 10,
  criticalPsiPercent: 30,
  psiDurationSeconds: 3,
  repeatIntervalMinutes: 5,
};

export const THRESHOLD_LIMITS = {
  warnAvailableGib: { min: 0.25, max: 14.0, step: 0.1, digits: 1 },
  criticalAvailableGib: { min: 0.1, max: 13.5, step: 0.1, digits: 1 },
  warnPsiPercent: { min: 1, max: 100, step: 1, digits: 0 },
  criticalPsiPercent: { min: 1, max: 100, step: 1, digits: 0 },
  psiDurationSeconds: { min: 1, max: 60, step: 1, digits: 0 },
  repeatIntervalMinutes: { min: 1, max: 60, step: 1, digits: 0 },
} as const;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value))
    return fallback;
  return Math.min(max, Math.max(min, value));
}

export function readThresholdValues(settings: SettingsReader): ThresholdValues {
  return {
    warnAvailableGib: settings.get_double(SETTINGS_KEYS.warnAvailableGib),
    criticalAvailableGib: settings.get_double(SETTINGS_KEYS.criticalAvailableGib),
    warnPsiPercent: settings.get_int(SETTINGS_KEYS.warnPsiPercent),
    criticalPsiPercent: settings.get_int(SETTINGS_KEYS.criticalPsiPercent),
    psiDurationSeconds: settings.get_int(SETTINGS_KEYS.psiDurationSeconds),
    repeatIntervalMinutes: settings.get_int(SETTINGS_KEYS.repeatIntervalMinutes),
  };
}

export function validateThresholdValues(values: ThresholdValues): string | null {
  for (const [name, limit] of Object.entries(THRESHOLD_LIMITS) as [
    keyof ThresholdValues,
    { min: number; max: number },
  ][]) {
    const value = values[name];
    if (!Number.isFinite(value) || value < limit.min || value > limit.max)
      return `Значение «${name}» должно быть в диапазоне ${limit.min}–${limit.max}.`;
  }

  if (values.criticalAvailableGib >= values.warnAvailableGib)
    return 'Критический порог памяти должен быть меньше порога предупреждения.';

  if (values.criticalPsiPercent < values.warnPsiPercent)
    return 'Порог PSI для критического состояния не может быть ниже порога предупреждения.';

  return null;
}

/**
 * Coerce raw settings into safe, internally consistent thresholds.
 * The preferences window prevents invalid combinations; this is a safety net
 * for values changed directly through gsettings/dconf.
 */
export function normalizeThresholds(values: ThresholdValues): Thresholds {
  const d = DEFAULT_THRESHOLD_VALUES;
  const warnAvailableGib = clamp(
    values.warnAvailableGib,
    THRESHOLD_LIMITS.warnAvailableGib.min,
    THRESHOLD_LIMITS.warnAvailableGib.max,
    d.warnAvailableGib,
  );
  const criticalAvailableGib = Math.min(
    clamp(
      values.criticalAvailableGib,
      THRESHOLD_LIMITS.criticalAvailableGib.min,
      THRESHOLD_LIMITS.criticalAvailableGib.max,
      d.criticalAvailableGib,
    ),
    warnAvailableGib,
  );

  const warnPsiPercent = Math.round(clamp(
    values.warnPsiPercent,
    THRESHOLD_LIMITS.warnPsiPercent.min,
    THRESHOLD_LIMITS.warnPsiPercent.max,
    d.warnPsiPercent,
  ));
  const criticalPsiPercent = Math.max(
    warnPsiPercent,
    Math.round(clamp(
      values.criticalPsiPercent,
      THRESHOLD_LIMITS.criticalPsiPercent.min,
      THRESHOLD_LIMITS.criticalPsiPercent.max,
      d.criticalPsiPercent,
    )),
  );

  const psiDurationSeconds = Math.round(clamp(
    values.psiDurationSeconds,
    THRESHOLD_LIMITS.psiDurationSeconds.min,
    THRESHOLD_LIMITS.psiDurationSeconds.max,
    d.psiDurationSeconds,
  ));
  const repeatIntervalMinutes = Math.round(clamp(
    values.repeatIntervalMinutes,
    THRESHOLD_LIMITS.repeatIntervalMinutes.min,
    THRESHOLD_LIMITS.repeatIntervalMinutes.max,
    d.repeatIntervalMinutes,
  ));

  return {
    warnAvailableBytes: Math.round(warnAvailableGib * GIB),
    criticalAvailableBytes: Math.round(criticalAvailableGib * GIB),
    warnPsiPercent,
    criticalPsiPercent,
    psiDurationMs: psiDurationSeconds * 1000,
    repeatIntervalMs: repeatIntervalMinutes * 60_000,
  };
}

export function readThresholds(settings: SettingsReader): Thresholds {
  return normalizeThresholds(readThresholdValues(settings));
}
