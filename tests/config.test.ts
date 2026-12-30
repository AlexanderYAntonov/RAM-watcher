import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_THRESHOLD_VALUES,
  GIB,
  MIB,
  normalizeThresholds,
  readThresholdValues,
  readThresholds,
  validateThresholdValues,
  type SettingsReader,
  type ThresholdValues,
} from '../src/config.ts';

test('normalizeThresholds converts defaults to bytes and milliseconds', () => {
  const thresholds = normalizeThresholds(DEFAULT_THRESHOLD_VALUES);

  assert.equal(thresholds.warnAvailableBytes, 2 * GIB);
  assert.equal(thresholds.criticalAvailableBytes, 1 * GIB);
  assert.equal(thresholds.warnPsiPercent, 10);
  assert.equal(thresholds.criticalPsiPercent, 30);
  assert.equal(thresholds.psiDurationMs, 3000);
  assert.equal(thresholds.repeatIntervalMs, 5 * 60_000);
});

test('normalizeThresholds clamps out-of-range and inconsistent values', () => {
  const thresholds = normalizeThresholds({
    warnAvailableGib: 99,
    criticalAvailableGib: -5,
    warnPsiPercent: 0,
    criticalPsiPercent: 1,
    psiDurationSeconds: 0,
    repeatIntervalMinutes: 999,
  });

  assert.equal(thresholds.warnAvailableBytes, 14 * GIB);
  assert.equal(thresholds.criticalAvailableBytes, Math.round(0.1 * GIB));
  assert.equal(thresholds.warnPsiPercent, 1);
  assert.equal(thresholds.criticalPsiPercent, 1);
  assert.equal(thresholds.psiDurationMs, 1000);
  assert.equal(thresholds.repeatIntervalMs, 60 * 60_000);
});

test('normalizeThresholds enforces critical <= warning and critical PSI >= warning PSI', () => {
  const thresholds = normalizeThresholds({
    warnAvailableGib: 1.5,
    criticalAvailableGib: 2.5,
    warnPsiPercent: 25,
    criticalPsiPercent: 10,
    psiDurationSeconds: 3,
    repeatIntervalMinutes: 5,
  });

  assert.equal(thresholds.warnAvailableBytes, Math.round(1.5 * GIB));
  assert.equal(thresholds.criticalAvailableBytes, thresholds.warnAvailableBytes);
  assert.equal(thresholds.warnPsiPercent, 25);
  assert.equal(thresholds.criticalPsiPercent, 25);
});

test('validateThresholdValues accepts defaults', () => {
  assert.equal(validateThresholdValues(DEFAULT_THRESHOLD_VALUES), null);
});

test('validateThresholdValues rejects critical memory >= warning memory', () => {
  const values: ThresholdValues = {
    ...DEFAULT_THRESHOLD_VALUES,
    warnAvailableGib: 1.0,
    criticalAvailableGib: 1.0,
  };
  assert.match(validateThresholdValues(values) ?? '', /Критический порог памяти/);
});

test('validateThresholdValues rejects critical PSI below warning PSI', () => {
  const values: ThresholdValues = {
    ...DEFAULT_THRESHOLD_VALUES,
    warnPsiPercent: 20,
    criticalPsiPercent: 15,
  };
  assert.match(validateThresholdValues(values) ?? '', /PSI/);
});

test('validateThresholdValues rejects values outside schema limits', () => {
  assert.match(
    validateThresholdValues({ ...DEFAULT_THRESHOLD_VALUES, warnAvailableGib: 0.01 }) ?? '',
    /warnAvailableGib/,
  );
  assert.match(
    validateThresholdValues({ ...DEFAULT_THRESHOLD_VALUES, repeatIntervalMinutes: 61 }) ?? '',
    /repeatIntervalMinutes/,
  );
});

test('readThresholdValues and readThresholds use the settings reader', () => {
  const stored = new Map<string, number>([
    ['warn-available-gib', 2.5],
    ['critical-available-gib', 1.25],
    ['warn-psi-percent', 12],
    ['critical-psi-percent', 40],
    ['psi-duration-seconds', 4],
    ['repeat-interval-minutes', 10],
  ]);

  const settings: SettingsReader = {
    get_double: key => stored.get(key) ?? Number.NaN,
    get_int: key => stored.get(key) ?? Number.NaN,
  };

  assert.deepEqual(readThresholdValues(settings), {
    warnAvailableGib: 2.5,
    criticalAvailableGib: 1.25,
    warnPsiPercent: 12,
    criticalPsiPercent: 40,
    psiDurationSeconds: 4,
    repeatIntervalMinutes: 10,
  });

  const thresholds = readThresholds(settings);
  assert.equal(thresholds.warnAvailableBytes, 2.5 * GIB);
  assert.equal(thresholds.criticalAvailableBytes, 1.25 * GIB);
  assert.equal(thresholds.psiDurationMs, 4000);
  assert.equal(thresholds.repeatIntervalMs, 10 * 60_000);
  assert.equal(thresholds.warnAvailableBytes, 2560 * MIB);
});
