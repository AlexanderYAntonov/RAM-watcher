import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_THRESHOLD_VALUES,
  GIB,
  MIB,
  normalizeThresholds,
} from '../src/config.ts';
import {
  HYSTERESIS_BYTES,
  MemoryMonitor,
  type Sample,
} from '../src/monitor.ts';

const T0 = 1_000_000;
const TOTAL = 16 * GIB;
const thresholds = normalizeThresholds(DEFAULT_THRESHOLD_VALUES);

function sample(overrides: Partial<Sample> = {}): Sample {
  return {
    totalBytes: TOTAL,
    availableBytes: 8 * GIB,
    psiSomeAvg10: 0,
    nowMs: T0,
    ...overrides,
  };
}

test('stays quiet while memory is fine', () => {
  const monitor = new MemoryMonitor(thresholds);
  const update = monitor.update(sample());

  assert.deepEqual(update, { action: 'none', level: 'ok', previousLevel: 'ok' });
  assert.equal(monitor.level, 'ok');
  assert.equal(monitor.isShown, false);
});

test('shows warning at the threshold, does not duplicate, and respects dismissal interval', () => {
  const monitor = new MemoryMonitor(thresholds);

  assert.equal(monitor.update(sample({ availableBytes: 2 * GIB })).action, 'show');
  assert.equal(monitor.level, 'warning');
  assert.equal(monitor.isShown, true);

  assert.equal(monitor.update(sample({ availableBytes: 1.9 * GIB, nowMs: T0 + 1000 })).action, 'none');

  monitor.dismiss(T0 + 2000);
  assert.equal(monitor.isShown, false);

  assert.equal(monitor.update(sample({ availableBytes: 1.8 * GIB, nowMs: T0 + 299_999 })).action, 'none');
  assert.equal(monitor.update(sample({ availableBytes: 1.8 * GIB, nowMs: T0 + 302_000 })).action, 'show');
  assert.equal(monitor.isShown, true);
});

test('escalation to critical is shown immediately even after dismissal', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ availableBytes: 1.8 * GIB }));
  monitor.dismiss(T0 + 1000);

  const update = monitor.update(sample({ availableBytes: 0.9 * GIB, nowMs: T0 + 2000 }));
  assert.deepEqual(update, { action: 'show', level: 'critical', previousLevel: 'warning' });
});

test('escalation from critical to warning updates the open dialog without reopening', () => {
  const monitor = new MemoryMonitor(thresholds);
  assert.equal(monitor.update(sample({ availableBytes: 0.5 * GIB })).action, 'show');
  assert.equal(monitor.level, 'critical');

  assert.deepEqual(
    monitor.update(sample({ availableBytes: 1.5 * GIB, nowMs: T0 + 1000 })),
    { action: 'update', level: 'warning', previousLevel: 'critical' },
  );
  assert.equal(monitor.isShown, true);

  assert.equal(monitor.update(sample({ availableBytes: 0.5 * GIB, nowMs: T0 + 2000 })).action, 'update');
  assert.equal(monitor.level, 'critical');
  assert.equal(monitor.isShown, true);
});

test('recovery requires hysteresis and resets the episode', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ availableBytes: 1.5 * GIB }));
  monitor.dismiss(T0 + 1000);

  const justAbove = 2 * GIB + 100 * MIB;
  assert.deepEqual(
    monitor.update(sample({ availableBytes: justAbove, nowMs: T0 + 2000 })),
    { action: 'none', level: 'warning', previousLevel: 'warning' },
  );

  const aboveHysteresis = 2 * GIB + HYSTERESIS_BYTES + 1;
  assert.deepEqual(
    monitor.update(sample({ availableBytes: aboveHysteresis, nowMs: T0 + 3000 })),
    { action: 'none', level: 'ok', previousLevel: 'warning' },
  );

  // A new episode is shown immediately, without waiting for the old snooze.
  assert.equal(
    monitor.update(sample({ availableBytes: 1.5 * GIB, nowMs: T0 + 4000 })).action,
    'show',
  );
});

test('open dialog is closed when memory recovers', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ availableBytes: 1.5 * GIB }));

  assert.deepEqual(
    monitor.update(sample({ availableBytes: 3 * GIB, nowMs: T0 + 1000 })),
    { action: 'hide', level: 'ok', previousLevel: 'warning' },
  );
  assert.equal(monitor.isShown, false);
  assert.equal(monitor.level, 'ok');
});

test('PSI must stay above threshold for the configured duration', () => {
  const monitor = new MemoryMonitor(thresholds);

  assert.equal(monitor.update(sample({ psiSomeAvg10: 10, nowMs: T0 })).action, 'none');
  assert.equal(monitor.update(sample({ psiSomeAvg10: 11, nowMs: T0 + 1000 })).action, 'none');
  assert.equal(monitor.update(sample({ psiSomeAvg10: 12, nowMs: T0 + 2000 })).action, 'none');
  assert.deepEqual(
    monitor.update(sample({ psiSomeAvg10: 12, nowMs: T0 + 3000 })),
    { action: 'show', level: 'warning', previousLevel: 'ok' },
  );
});

test('PSI timer resets when pressure briefly drops', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ psiSomeAvg10: 15, nowMs: T0 }));
  monitor.update(sample({ psiSomeAvg10: 15, nowMs: T0 + 1000 }));
  monitor.update(sample({ psiSomeAvg10: 9.9, nowMs: T0 + 2000 }));
  assert.equal(monitor.update(sample({ psiSomeAvg10: 15, nowMs: T0 + 3000 })).action, 'none');
  assert.equal(monitor.update(sample({ psiSomeAvg10: 15, nowMs: T0 + 5000 })).action, 'none');
  assert.equal(monitor.update(sample({ psiSomeAvg10: 15, nowMs: T0 + 6000 })).action, 'show');
});

test('PSI critical level requires its own hold duration', () => {
  const monitor = new MemoryMonitor(thresholds);
  assert.equal(monitor.update(sample({ psiSomeAvg10: 35, nowMs: T0 })).action, 'none');
  assert.equal(monitor.update(sample({ psiSomeAvg10: 35, nowMs: T0 + 2999 })).action, 'none');
  assert.deepEqual(
    monitor.update(sample({ psiSomeAvg10: 35, nowMs: T0 + 3000 })),
    { action: 'show', level: 'critical', previousLevel: 'ok' },
  );
});

test('critical memory wins over warning, and recovery from critical requires hysteresis', () => {
  const monitor = new MemoryMonitor(thresholds);
  assert.deepEqual(
    monitor.update(sample({ availableBytes: 1 * GIB, nowMs: T0 })),
    { action: 'show', level: 'critical', previousLevel: 'ok' },
  );

  // Above critical but still below warning: downgrade to warning.
  assert.deepEqual(
    monitor.update(sample({ availableBytes: 1.5 * GIB, nowMs: T0 + 1000 })),
    { action: 'update', level: 'warning', previousLevel: 'critical' },
  );

  // Above warning but inside hysteresis: stay in warning.
  assert.equal(
    monitor.update(sample({ availableBytes: 2 * GIB + 100 * MIB, nowMs: T0 + 2000 })).action,
    'none',
  );
  assert.equal(monitor.level, 'warning');

  assert.equal(
    monitor.update(sample({ availableBytes: 2 * GIB + HYSTERESIS_BYTES, nowMs: T0 + 3000 })).action,
    'hide',
  );
});

test('dismiss on a hidden monitor is ignored', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.dismiss(T0);

  assert.equal(monitor.update(sample({ availableBytes: 1.5 * GIB, nowMs: T0 + 10 })).action, 'show');
});

test('threshold changes take effect on the next sample', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ availableBytes: 3 * GIB }));

  monitor.setThresholds(normalizeThresholds({
    ...DEFAULT_THRESHOLD_VALUES,
    warnAvailableGib: 4,
    criticalAvailableGib: 2,
  }));

  assert.deepEqual(
    monitor.update(sample({ availableBytes: 3 * GIB, nowMs: T0 + 1000 })),
    { action: 'show', level: 'warning', previousLevel: 'ok' },
  );
});

test('PSI warning still recovers when available memory is high', () => {
  const monitor = new MemoryMonitor(thresholds);
  monitor.update(sample({ psiSomeAvg10: 20, nowMs: T0 }));
  assert.equal(monitor.update(sample({ psiSomeAvg10: 20, nowMs: T0 + 3000 })).action, 'show');

  assert.deepEqual(
    monitor.update(sample({ psiSomeAvg10: 5, nowMs: T0 + 4000 })),
    { action: 'hide', level: 'ok', previousLevel: 'warning' },
  );
});
