import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatBytes,
  formatPercent,
  availablePercent,
} from '../src/format.ts';
import {
  groupProcesses,
  parseMeminfo,
  parseProcStatus,
  parsePsi,
} from '../src/parsers.ts';

const MEMINFO = `MemTotal:       15713480 kB
MemFree:         1766332 kB
MemAvailable:    7030556 kB
Buffers:          123456 kB
Cached:          5000000 kB
SwapTotal:       8388604 kB
SwapFree:        8388604 kB
`;

const PSI = `some avg10=12.34 avg60=5.67 avg300=1.23 total=2853912
full avg10=0.00 avg60=0.00 avg300=0.00 total=2167878
`;

const STATUS = `Name:\tcodium
Umask:\t0002
State:\tS (sleeping)
Pid:\t70925
Uid:\t1000\t1000\t1000\t1000
VmRSS:\t  699220 kB
`;

test('parseMeminfo reads MemTotal and MemAvailable in bytes', () => {
  const mem = parseMeminfo(MEMINFO);
  assert.equal(mem.totalBytes, 15_713_480 * 1024);
  assert.equal(mem.availableBytes, 7_030_556 * 1024);
});

test('parseMeminfo throws when required fields are missing', () => {
  assert.throws(() => parseMeminfo('MemFree: 100 kB\n'), /MemTotal/);
});

test('parsePsi reads the some line', () => {
  assert.deepEqual(parsePsi(PSI), {
    someAvg10: 12.34,
    someAvg60: 5.67,
    someAvg300: 1.23,
  });
});

test('parsePsi throws when the some line is missing or malformed', () => {
  assert.throws(() => parsePsi('full avg10=1.00 avg60=1.00 avg300=1.00 total=1\n'), /some/);
  assert.throws(() => parsePsi('some avg10=1.00 avg60=1.00\n'), /some/);
});

test('parseProcStatus extracts name, uid and RSS', () => {
  assert.deepEqual(parseProcStatus(STATUS), {
    name: 'codium',
    uid: 1000,
    rssBytes: 699_220 * 1024,
  });
});

test('parseProcStatus returns null without a uid or name', () => {
  assert.equal(parseProcStatus('Name:\tfoo\nVmRSS:\t10 kB\n'), null);
  assert.equal(parseProcStatus('Uid:\t1000\nVmRSS:\t10 kB\n'), null);
});

test('groupProcesses filters by uid, sums by name, sorts and limits', () => {
  const groups = groupProcesses([
    { name: 'chrome', uid: 1000, rssBytes: 500 },
    { name: 'codium', uid: 1000, rssBytes: 400 },
    { name: 'chrome', uid: 1000, rssBytes: 600 },
    { name: 'root-process', uid: 0, rssBytes: 9999 },
    { name: 'zero', uid: 1000, rssBytes: 0 },
    { name: 'codium', uid: 1001, rssBytes: 8888 },
    { name: 'gnome-shell', uid: 1000, rssBytes: 300 },
  ], 1000, 2);

  assert.deepEqual(groups, [
    { name: 'chrome', rssBytes: 1100, count: 2 },
    { name: 'codium', rssBytes: 400, count: 1 },
  ]);
});

test('format helpers produce Russian-formatted values', () => {
  assert.equal(formatBytes(2 * 1024 ** 3), '2,0 ГиБ');
  assert.equal(formatBytes(1536 * 1024 ** 2), '1,5 ГиБ');
  assert.equal(formatBytes(512 * 1024 ** 2), '512 МиБ');
  assert.equal(formatBytes(-10), '0 МиБ');
  assert.equal(formatPercent(12.34), '12,3%');
  assert.equal(availablePercent(7_030_556, 15_713_480), 45);
  assert.equal(availablePercent(1, 0), 0);
  assert.equal(availablePercent(-1, 10), 0);
  assert.equal(availablePercent(11, 10), 100);
});
