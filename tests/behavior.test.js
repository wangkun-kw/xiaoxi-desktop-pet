'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ACTIONS, BehaviorEngine, getDuration, pickWeighted } = require('../src/main/behavior');
const { DEFAULT_CONFIG } = require('../src/main/config');

// Local-time construction keeps these assertions independent of the machine timezone.
const at = (hour, minute = 0) => new Date(2026, 0, 15, hour, minute, 0, 0).getTime();
const DAYTIME = at(10);
const NIGHT = at(23);

function makeConfig(overrides = {}) {
  return {
    ...DEFAULT_CONFIG,
    minGapSec: 10,
    maxGapSec: 10,
    ...overrides,
  };
}

function makeEngine({ now = DAYTIME, rng = () => 0, config = makeConfig() } = {}) {
  return new BehaviorEngine({ config, rng, now });
}

function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('ACTIONS exposes all seven scheduled actions with durations and weights', () => {
  assert.deepEqual(Object.keys(ACTIONS).sort(), ['dance', 'drowsy', 'idle', 'punch', 'run', 'snore', 'work']);

  for (const [id, def] of Object.entries(ACTIONS)) {
    assert.ok(ACTIONS[id] === def);
    assert.equal(typeof def.label, 'string', `${id} has a label`);
    assert.ok(def.label.length > 0, `${id} label is not empty`);
    assert.equal(def.scheduled, true, `${id} is schedulable`);
    assert.ok(def.baseWeight > 0, `${id} has a positive base weight`);
    assert.ok(def.minSec > 0, `${id} has a positive min duration`);
    assert.ok(def.maxSec >= def.minSec, `${id} max duration is not below min duration`);
  }
});

test('pickWeighted selects deterministically from cumulative weights', () => {
  const items = [
    { value: 'a', weight: 1 },
    { value: 'b', weight: 3 },
  ];
  assert.equal(pickWeighted(items, () => 0), 'a');
  assert.equal(pickWeighted(items, () => 0.2), 'a');
  assert.equal(pickWeighted(items, () => 0.3), 'b');
  assert.equal(pickWeighted(items, () => 0.999), 'b');
  assert.equal(pickWeighted(items, () => 0.3), 'b', 'same rng value always yields the same item');

  assert.equal(pickWeighted([], () => 0.5), undefined);
  assert.equal(
    pickWeighted([{ value: 'x', weight: 0 }, { value: 'y', weight: 0 }], () => 0.5),
    'x',
    'zero-weight lists fall back to the first item',
  );
  assert.equal(pickWeighted([{ value: 'only', weight: 5 }], () => 0.999), 'only');
});

test('getDuration stays within each action bounds for deterministic rng streams', () => {
  for (const [id, def] of Object.entries(ACTIONS)) {
    assert.equal(getDuration(id, () => 0), def.minSec * 1000, `${id} min duration`);
    assert.equal(getDuration(id, () => 1), def.maxSec * 1000, `${id} max duration`);

    const rng = seededRng(42 + id.length);
    for (let i = 0; i < 50; i += 1) {
      const duration = getDuration(id, rng);
      assert.ok(Number.isInteger(duration), `${id} duration is an integer number of ms`);
      assert.ok(duration >= def.minSec * 1000, `${id} duration ${duration} >= min`);
      assert.ok(duration <= def.maxSec * 1000, `${id} duration ${duration} <= max`);
    }
  }
  assert.equal(getDuration('not-a-real-action', () => 0), 5000);
});

test('a new engine starts idle and does not act before nextActionAt', () => {
  const engine = makeEngine();
  assert.equal(engine.currentAction, 'idle');
  assert.equal(engine.currentStartedAt, DAYTIME);
  assert.equal(engine.currentEndsAt, Infinity);
  assert.equal(engine.lastInteractionAt, DAYTIME);
  assert.equal(engine.nextActionAt, DAYTIME + 10_000);
  assert.ok(engine.nextActionAt > DAYTIME);
  assert.equal(engine.lastPick, null);
  assert.equal(engine.repeat, 0);
  assert.deepEqual(engine.history, []);

  assert.equal(engine.tick(DAYTIME), null);
  assert.equal(engine.tick(DAYTIME + 9_999), null);
  assert.equal(engine.currentAction, 'idle');
  assert.equal(engine.nextActionAt, DAYTIME + 10_000);
  assert.equal(engine.history.length, 0);
});

test('tick at nextActionAt starts a scheduled action and sets its end time', () => {
  const engine = makeEngine({ rng: () => 0.999 });
  const startAt = engine.nextActionAt;

  const event = engine.tick(startAt);
  assert.ok(event, 'a scheduled action should start');
  assert.equal(event.type, 'action');
  assert.equal(event.action, 'punch');
  assert.equal(event.label, ACTIONS.punch.label);
  assert.equal(event.reason, 'scheduled');
  assert.equal(event.startedAt, startAt);
  assert.equal(event.durationMs, 7_997);

  assert.equal(engine.currentAction, 'punch');
  assert.equal(engine.currentStartedAt, startAt);
  assert.equal(engine.currentEndsAt, startAt + event.durationMs);
  assert.equal(engine.nextActionAt, engine.currentEndsAt + 10_000);
  assert.equal(engine.lastPick, 'punch');
  assert.equal(engine.repeat, 1);
  assert.deepEqual(engine.history, [{ action: 'punch', at: startAt, reason: 'scheduled' }]);
});

test('forceAction returns a manual event and sets currentAction/currentEndsAt', () => {
  const engine = makeEngine({ rng: () => 0.5 });
  const startedAt = DAYTIME + 2_000;
  const event = engine.forceAction('run', startedAt, 4_000);

  assert.equal(event.type, 'action');
  assert.equal(event.action, 'run');
  assert.equal(event.label, ACTIONS.run.label);
  assert.equal(event.durationMs, 4_000);
  assert.equal(event.startedAt, startedAt);
  assert.equal(event.reason, 'manual');
  assert.equal(engine.currentAction, 'run');
  assert.equal(engine.currentStartedAt, startedAt);
  assert.equal(engine.currentEndsAt, startedAt + 4_000);
  assert.equal(engine.nextActionAt, startedAt + 4_000 + 10_000);
  assert.equal(engine.history.length, 1);
  assert.equal(engine.lastPick, null, 'manual actions do not change the scheduled repeat state');

  assert.ok(engine.forceAction('dance', DAYTIME));
  assert.equal(engine.forceAction('not-an-action', DAYTIME), null);
  assert.equal(engine.currentAction, 'dance');
});

test('tick after currentEndsAt finishes the action and returns to idle', () => {
  const engine = makeEngine({ rng: () => 0.5 });
  const startedAt = DAYTIME + 2_000;
  assert.ok(engine.forceAction('run', startedAt, 4_000));

  assert.equal(engine.tick(startedAt + 3_999), null);
  assert.equal(engine.currentAction, 'run');

  const finished = engine.tick(startedAt + 4_000);
  assert.deepEqual(finished, {
    type: 'action',
    action: 'idle',
    label: ACTIONS.idle.label,
    durationMs: null,
    startedAt: startedAt + 4_000,
    reason: 'finished',
  });
  assert.equal(engine.currentAction, 'idle');
  assert.equal(engine.currentStartedAt, startedAt + 4_000);
  assert.equal(engine.currentEndsAt, Infinity);
  assert.equal(engine.tick(startedAt + 4_001), null);
});

test('pickNext never returns lastPick once it has repeated at least twice', () => {
  for (const last of Object.keys(ACTIONS)) {
    for (const repeat of [2, 3, 7]) {
      const engine = makeEngine({ rng: seededRng(12345 + last.length) });
      engine.lastPick = last;
      engine.repeat = repeat;

      for (let i = 0; i < 60; i += 1) {
        const picked = engine.pickNext(DAYTIME);
        assert.notEqual(picked, last, `last=${last} repeat=${repeat} draw=${i}`);
        assert.ok(Object.hasOwn(ACTIONS, picked), `pick ${picked} is a known action`);
        assert.equal(ACTIONS[picked].scheduled, true);
      }
    }
  }
});

test('scheduled ticks do not repeat the same action three times in a row', () => {
  const engine = makeEngine({ rng: () => 0.999 });
  const scheduled = [];

  for (let i = 0; i < 5; i += 1) {
    const startAt = engine.nextActionAt;
    const started = engine.tick(startAt);
    assert.ok(started, `round ${i} should start an action`);
    assert.equal(started.type, 'action');
    assert.equal(started.reason, 'scheduled');
    assert.notEqual(started.action, 'idle');
    scheduled.push(started.action);

    assert.equal(engine.currentAction, started.action);
    assert.equal(engine.currentEndsAt, startAt + started.durationMs);
    assert.equal(engine.nextActionAt, engine.currentEndsAt + 10_000);

    const finished = engine.tick(engine.currentEndsAt);
    assert.equal(finished.reason, 'finished');
    assert.equal(finished.action, 'idle');
    assert.equal(engine.currentAction, 'idle');

    if (i >= 2) {
      const [a, b, c] = scheduled.slice(-3);
      assert.ok(!(a === b && b === c), `three scheduled repeats in a row: ${scheduled.join(',')}`);
    }
  }

  assert.deepEqual(scheduled.slice(0, 3), ['punch', 'punch', 'work']);
  assert.equal(engine.lastPick, scheduled[scheduled.length - 1]);
  assert.deepEqual(engine.history.map((entry) => entry.action), scheduled);
  assert.equal(engine.history.length, 5);
});

test('silent hours turn a running action idle with reason silent and block scheduling', () => {
  const config = makeConfig({ silentHoursEnabled: true, silentStart: '23:00', silentEnd: '07:00' });

  const engine = makeEngine({ now: at(22, 50), config, rng: () => 0.5 });
  assert.ok(engine.forceAction('dance', at(22, 50), 120_000));

  const event = engine.tick(at(23, 30));
  assert.deepEqual(event, {
    type: 'action',
    action: 'idle',
    label: ACTIONS.idle.label,
    durationMs: null,
    startedAt: at(23, 30),
    reason: 'silent',
  });
  assert.equal(engine.currentAction, 'idle');
  assert.equal(engine.currentEndsAt, Infinity);

  assert.equal(engine.tick(at(23, 31)), null);
  assert.equal(engine.tick(at(23, 32)), null);
  assert.equal(engine.currentAction, 'idle');

  const idleEngine = makeEngine({ now: at(23, 0), config, rng: () => 0.5 });
  const dueAt = idleEngine.nextActionAt;
  assert.equal(idleEngine.tick(dueAt), null);
  assert.equal(idleEngine.currentAction, 'idle');
  assert.equal(idleEngine.history.length, 0);
  assert.ok(idleEngine.nextActionAt > dueAt, 'the due time is pushed forward while silent');
});

test('actionPaused stops scheduled actions and turns a running action idle with reason paused', () => {
  const config = makeConfig({ actionPaused: true });

  const idleEngine = makeEngine({ now: DAYTIME, config, rng: () => 0.5 });
  const dueAt = idleEngine.nextActionAt;
  assert.equal(idleEngine.tick(dueAt), null);
  assert.equal(idleEngine.currentAction, 'idle');
  assert.equal(idleEngine.history.length, 0);
  assert.ok(idleEngine.nextActionAt > dueAt);

  const engine = makeEngine({ now: DAYTIME, config, rng: () => 0.5 });
  assert.ok(engine.forceAction('dance', DAYTIME, 5_000));

  const event = engine.tick(DAYTIME + 20_000);
  assert.equal(event.type, 'action');
  assert.equal(event.action, 'idle');
  assert.equal(event.label, ACTIONS.idle.label);
  assert.equal(event.reason, 'paused');
  assert.equal(event.durationMs, null);
  assert.equal(event.startedAt, DAYTIME + 20_000);
  assert.equal(engine.currentAction, 'idle');
  assert.equal(engine.currentEndsAt, Infinity);
  assert.equal(engine.history.length, 1);

  assert.equal(engine.tick(DAYTIME + 20_001), null);
  assert.equal(engine.currentAction, 'idle');
});

test('_weightFor favors work in the daytime and snore at night', () => {
  const engine = makeEngine({ now: DAYTIME });

  engine.notifyInteraction(DAYTIME);
  const workDay = engine._weightFor('work', DAYTIME);
  const snoreDay = engine._weightFor('snore', DAYTIME);

  engine.notifyInteraction(NIGHT);
  const workNight = engine._weightFor('work', NIGHT);
  const snoreNight = engine._weightFor('snore', NIGHT);

  assert.ok(workDay > workNight, `work should weigh more at 10:00 (${workDay}) than at 23:00 (${workNight})`);
  assert.ok(snoreNight > snoreDay, `snore should weigh more at 23:00 (${snoreNight}) than at 10:00 (${snoreDay})`);
  assert.ok(workDay > snoreDay);
  assert.ok(snoreNight > workNight);
});

test('notifyInteraction updates lastInteractionAt and refreshes the idle-time bonus', () => {
  const engine = makeEngine({ now: DAYTIME });
  const tenMinutesLater = DAYTIME + 10 * 60_000;

  const beforeRefresh = engine._weightFor('run', tenMinutesLater);
  engine.notifyInteraction(tenMinutesLater);
  assert.equal(engine.lastInteractionAt, tenMinutesLater);
  const afterRefresh = engine._weightFor('run', tenMinutesLater);

  assert.ok(beforeRefresh > afterRefresh, 'without an interaction the longer idle time raises the weight');
  assert.equal(engine.lastInteractionAt, tenMinutesLater);
});

test('punch is schedulable, manually triggerable, and gets the long-idle bonus', () => {
  const engine = makeEngine({ now: DAYTIME });
  assert.equal(ACTIONS.punch.label, '挥拳');
  assert.ok(ACTIONS.punch.minSec >= 5 && ACTIONS.punch.maxSec <= 8);

  const manual = engine.forceAction('punch', DAYTIME, 6_000);
  assert.equal(manual.action, 'punch');
  assert.equal(manual.reason, 'manual');
  assert.equal(manual.durationMs, 6_000);
  assert.equal(engine.currentAction, 'punch');

  engine.notifyInteraction(DAYTIME);
  const before = engine._weightFor('punch', DAYTIME);
  const later = DAYTIME + 10 * 60_000;
  const longIdle = engine._weightFor('punch', later);
  assert.ok(longIdle > before, 'ten idle minutes raise punch weight');
  engine.notifyInteraction(later);
  assert.ok(engine._weightFor('punch', later) < longIdle, 'the long-idle bonus only applies without recent interaction');
});
