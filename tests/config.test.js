'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_CONFIG,
  sanitizeConfig,
  mergeConfig,
  computeWindowSize,
  clampToWorkArea,
  normalizePosition,
  isWithinSilentHours,
} = require('../src/main/config');

// Local-time construction keeps these assertions independent of the machine timezone.
const at = (hour, minute = 0, day = 15) => new Date(2026, 0, day, hour, minute, 0, 0).getTime();

test('DEFAULT_CONFIG exposes the full documented shape and defaults', () => {
  assert.deepEqual(DEFAULT_CONFIG, {
    petHeight: 260,
    alwaysOnTop: true,
    soundEnabled: false,
    autoLaunch: false,
    showSource: true,
    actionPaused: false,
    silentHoursEnabled: false,
    silentStart: '23:00',
    silentEnd: '07:00',
    minGapSec: 30,
    maxGapSec: 120,
    packOriginal: true,
    packAnimeGame: false,
    packMine: true,
    bubbleDurationMs: 5000,
    position: null,
  });
});

test('sanitizeConfig clamps numeric settings and falls back on non-numeric values', () => {
  const low = sanitizeConfig({ petHeight: 10, minGapSec: 1, maxGapSec: 2, bubbleDurationMs: 100 });
  assert.equal(low.petHeight, 140);
  assert.equal(low.minGapSec, 10);
  assert.equal(low.maxGapSec, 10, 'maxGapSec must not drop below the clamped minGapSec');
  assert.equal(low.bubbleDurationMs, 2000);

  const high = sanitizeConfig({ petHeight: 999, minGapSec: 500, maxGapSec: 9999, bubbleDurationMs: 99999 });
  assert.equal(high.petHeight, 380);
  assert.equal(high.minGapSec, 300);
  assert.equal(high.maxGapSec, 600);
  assert.equal(high.bubbleDurationMs, 15000);

  const rounded = sanitizeConfig({
    petHeight: 260.6,
    minGapSec: 20.4,
    maxGapSec: 60.6,
    bubbleDurationMs: 3000.7,
  });
  assert.equal(rounded.petHeight, 261);
  assert.equal(rounded.minGapSec, 20);
  assert.equal(rounded.maxGapSec, 61);
  assert.equal(rounded.bubbleDurationMs, 3001);

  const inverted = sanitizeConfig({ minGapSec: 200, maxGapSec: 100 });
  assert.equal(inverted.minGapSec, 200);
  assert.equal(inverted.maxGapSec, 200, 'maxGapSec is raised to minGapSec');

  const invalid = sanitizeConfig({
    petHeight: 'tall',
    minGapSec: 'soon',
    maxGapSec: 'later',
    bubbleDurationMs: 'later',
  });
  assert.equal(invalid.petHeight, DEFAULT_CONFIG.petHeight);
  assert.equal(invalid.minGapSec, DEFAULT_CONFIG.minGapSec);
  assert.equal(invalid.maxGapSec, DEFAULT_CONFIG.maxGapSec);
  assert.equal(invalid.bubbleDurationMs, DEFAULT_CONFIG.bubbleDurationMs);

  const blank = sanitizeConfig({
    petHeight: null,
    minGapSec: '',
    maxGapSec: null,
    bubbleDurationMs: null,
  });
  assert.equal(blank.petHeight, DEFAULT_CONFIG.petHeight);
  assert.equal(blank.minGapSec, DEFAULT_CONFIG.minGapSec);
  assert.equal(blank.maxGapSec, DEFAULT_CONFIG.maxGapSec);
  assert.equal(blank.bubbleDurationMs, DEFAULT_CONFIG.bubbleDurationMs);
});

test('sanitizeConfig keeps valid HH:MM times and falls back for invalid ones', () => {
  const valid = sanitizeConfig({ silentStart: '22:30', silentEnd: '06:45' });
  assert.equal(valid.silentStart, '22:30');
  assert.equal(valid.silentEnd, '06:45');

  for (const key of ['silentStart', 'silentEnd']) {
    for (const good of ['00:00', '09:05', '23:59']) {
      assert.equal(sanitizeConfig({ [key]: good })[key], good, `${key} accepts ${good}`);
    }
    for (const bad of ['24:00', '9:00', '12:60', '07:00 ', '', 'noon', null, undefined, 930]) {
      assert.equal(
        sanitizeConfig({ [key]: bad })[key],
        DEFAULT_CONFIG[key],
        `${key} falls back for ${String(bad)}`,
      );
    }
  }
});

test('sanitizeConfig preserves boolean flags and ignores non-boolean values', () => {
  const flags = [
    'alwaysOnTop',
    'soundEnabled',
    'autoLaunch',
    'showSource',
    'actionPaused',
    'silentHoursEnabled',
    'packOriginal',
    'packAnimeGame',
    'packMine',
  ];
  for (const key of flags) {
    const flipped = !DEFAULT_CONFIG[key];
    assert.equal(sanitizeConfig({ [key]: flipped })[key], flipped, `${key} accepts booleans`);
    for (const weird of ['false', 0, 1, null, undefined, {}, []]) {
      assert.equal(
        sanitizeConfig({ [key]: weird })[key],
        DEFAULT_CONFIG[key],
        `${key} ignores non-boolean ${JSON.stringify(weird)}`,
      );
    }
  }
});

test('sanitizeConfig normalizes positions and rejects invalid ones', () => {
  assert.deepEqual(sanitizeConfig({ position: { x: 12.6, y: -20.4 } }).position, { x: 13, y: -20 });
  assert.deepEqual(sanitizeConfig({ position: { x: '100', y: '-50' } }).position, { x: 100, y: -50 });
  assert.deepEqual(sanitizeConfig({ position: { x: 999999, y: -999999 } }).position, {
    x: 100000,
    y: -100000,
  });

  for (const bad of [
    null,
    false,
    '100,200',
    [],
    {},
    { x: 'abc', y: 10 },
    { x: 10 },
    { x: Infinity, y: 0 },
    { x: null, y: 0 },
    { x: '', y: 0 },
    { x: true, y: 0 },
  ]) {
    assert.equal(
      sanitizeConfig({ position: bad }).position,
      null,
      `invalid position should normalize to null: ${JSON.stringify(bad)}`,
    );
  }
  assert.equal(sanitizeConfig({ position: { x: NaN, y: 0 } }).position, null);
  assert.deepEqual(normalizePosition({ x: -1.2, y: 3.6 }), { x: -1, y: 4 });
  assert.equal(normalizePosition(undefined), null);
});

test('mergeConfig applies a patch over a base config and re-sanitizes the result', () => {
  const base = {
    petHeight: 300,
    alwaysOnTop: false,
    soundEnabled: true,
    silentStart: '22:30',
    silentEnd: '06:30',
    position: { x: 10, y: 20 },
    maxGapSec: 90,
    packAnimeGame: true,
  };
  const merged = mergeConfig(base, { petHeight: 999, actionPaused: true, packOriginal: false });

  assert.equal(merged.petHeight, 380);
  assert.equal(merged.alwaysOnTop, false);
  assert.equal(merged.soundEnabled, true);
  assert.equal(merged.silentStart, '22:30');
  assert.equal(merged.silentEnd, '06:30');
  assert.equal(merged.maxGapSec, 90);
  assert.equal(merged.packAnimeGame, true);
  assert.equal(merged.packOriginal, false);
  assert.equal(merged.actionPaused, true);
  assert.equal(merged.minGapSec, DEFAULT_CONFIG.minGapSec);
  assert.deepEqual(merged.position, { x: 10, y: 20 });
  assert.deepEqual(Object.keys(merged).sort(), Object.keys(DEFAULT_CONFIG).sort());

  assert.deepEqual(mergeConfig(DEFAULT_CONFIG, {}), DEFAULT_CONFIG);
  assert.equal(DEFAULT_CONFIG.petHeight, 260, 'mergeConfig must not mutate the defaults');
});

test('computeWindowSize derives a width/height that fits the pet and its bubble', () => {
  for (const petHeight of [140, 260, 380]) {
    const size = computeWindowSize(petHeight);
    assert.equal(size.petHeight, petHeight);
    assert.equal(size.height, petHeight + 126);
    assert.ok(size.width >= 300);
    assert.ok(Math.abs(size.petWidth - petHeight * (1664 / 2464)) <= 1);
    assert.equal(size.width, Math.max(300, size.petWidth + 96));
  }

  assert.deepEqual(computeWindowSize(260), { petHeight: 260, petWidth: 176, width: 300, height: 386 });
  assert.equal(computeWindowSize(380).width, 353);
  assert.equal(computeWindowSize(50).petHeight, 140);
  assert.equal(computeWindowSize(999).petHeight, 380);
  assert.equal(computeWindowSize(undefined).petHeight, DEFAULT_CONFIG.petHeight);
  assert.equal(computeWindowSize('nope').petHeight, DEFAULT_CONFIG.petHeight);
});

test('clampToWorkArea keeps the window inside a normal work area', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1080 };
  const width = 300;
  const height = 386;

  assert.deepEqual(clampToWorkArea(100, 80, width, height, area), { x: 100, y: 80 });
  assert.deepEqual(clampToWorkArea(-50, -20, width, height, area), { x: 0, y: 0 });
  assert.deepEqual(clampToWorkArea(5000, 5000, width, height, area), { x: 1620, y: 694 });
  assert.deepEqual(clampToWorkArea(10.6, 20.4, width, height, area), { x: 11, y: 20 });
});

test('clampToWorkArea handles negative-origin and too-small work areas', () => {
  const left = { x: -1920, y: 0, width: 1920, height: 1040 };
  assert.deepEqual(clampToWorkArea(-500, 80, 300, 386, left), { x: -500, y: 80 });
  assert.deepEqual(clampToWorkArea(100, 80, 300, 386, left), { x: -300, y: 80 });
  assert.deepEqual(clampToWorkArea(-9999, 9999, 300, 386, left), { x: -1920, y: 654 });

  const tiny = { x: 10, y: 20, width: 200, height: 100 };
  assert.deepEqual(clampToWorkArea(999, -999, 300, 386, tiny), { x: 10, y: 20 });
  const tinyLeft = { x: -1920, y: -100, width: 200, height: 100 };
  assert.deepEqual(clampToWorkArea(0, 0, 300, 386, tinyLeft), { x: -1920, y: -100 });
});

test('isWithinSilentHours is disabled when silentHoursEnabled is false', () => {
  assert.equal(
    isWithinSilentHours({ ...DEFAULT_CONFIG, silentHoursEnabled: false }, at(23, 30)),
    false,
  );
  assert.equal(
    isWithinSilentHours(
      { ...DEFAULT_CONFIG, silentHoursEnabled: false, silentStart: '00:00', silentEnd: '23:59' },
      at(12, 0),
    ),
    false,
  );
});

test('isWithinSilentHours handles a same-day range with an exclusive end', () => {
  const config = { ...DEFAULT_CONFIG, silentHoursEnabled: true, silentStart: '09:00', silentEnd: '12:00' };
  assert.equal(isWithinSilentHours(config, at(8, 59)), false);
  assert.equal(isWithinSilentHours(config, at(9, 0)), true);
  assert.equal(isWithinSilentHours(config, at(11, 59)), true);
  assert.equal(isWithinSilentHours(config, at(12, 0)), false);
  assert.equal(isWithinSilentHours(config, at(0, 0)), false);
});

test('isWithinSilentHours handles overnight ranges across midnight', () => {
  const config = { ...DEFAULT_CONFIG, silentHoursEnabled: true, silentStart: '23:00', silentEnd: '07:00' };
  assert.equal(isWithinSilentHours(config, at(22, 59)), false);
  assert.equal(isWithinSilentHours(config, at(23, 0)), true);
  assert.equal(isWithinSilentHours(config, at(23, 30)), true);
  assert.equal(isWithinSilentHours(config, at(0, 0)), true);
  assert.equal(isWithinSilentHours(config, at(4, 0)), true);
  assert.equal(isWithinSilentHours(config, at(6, 59)), true);
  assert.equal(isWithinSilentHours(config, at(7, 0)), false);
  assert.equal(isWithinSilentHours(config, at(12, 0)), false);

  const withMinutes = { ...DEFAULT_CONFIG, silentHoursEnabled: true, silentStart: '22:30', silentEnd: '05:15' };
  assert.equal(isWithinSilentHours(withMinutes, at(22, 29)), false);
  assert.equal(isWithinSilentHours(withMinutes, at(22, 30)), true);
  assert.equal(isWithinSilentHours(withMinutes, at(5, 14)), true);
  assert.equal(isWithinSilentHours(withMinutes, at(5, 15)), false);
});
