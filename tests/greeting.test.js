'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SLOTS, FESTIVALS, timeSlotForHour, getGreeting } = require('../src/main/greeting');

// Local-time construction keeps these assertions independent of the machine timezone.
const at = (hour, minute = 0, month = 0, day = 15) => new Date(2026, month, day, hour, minute, 0, 0).getTime();

test('timeSlotForHour maps every boundary to the expected slot', () => {
  const cases = [
    [5, 'early'],
    [8, 'early'],
    [9, 'morning'],
    [11, 'morning'],
    [12, 'noon'],
    [13, 'noon'],
    [14, 'afternoon'],
    [17, 'afternoon'],
    [18, 'evening'],
    [21, 'evening'],
    [22, 'night'],
    [23, 'night'],
    [0, 'night'],
    [4, 'night'],
  ];
  for (const [hour, id] of cases) {
    const slot = timeSlotForHour(hour);
    assert.ok(slot, `expected a slot for hour ${hour}`);
    assert.equal(slot.id, id, `hour ${hour}`);
  }
});

test('timeSlotForHour wraps hours outside 0..23', () => {
  assert.equal(timeSlotForHour(24).id, 'night');
  assert.equal(timeSlotForHour(24).id, timeSlotForHour(0).id);
  assert.equal(timeSlotForHour(25).id, 'night', '25 wraps to 01:00');
  assert.equal(timeSlotForHour(29).id, 'early', '29 wraps to 05:00');
  assert.equal(timeSlotForHour(33).id, 'morning', '33 wraps to 09:00');
  assert.equal(timeSlotForHour(-1).id, 'night');
  assert.equal(timeSlotForHour(-24).id, 'night');
});

test('getGreeting returns a plain time greeting with the slot lines', () => {
  const now = at(10);
  const morning = SLOTS.find((slot) => slot.id === 'morning');

  const greeting = getGreeting(now, () => 0);
  assert.deepEqual(greeting, {
    text: morning.lines[0],
    category: 'greeting',
    categoryLabel: '时间问候',
    source: null,
    action: null,
  });
  assert.equal(typeof greeting.text, 'string');
  assert.ok(greeting.text.length > 0);
  assert.equal(greeting.category, 'greeting');
  assert.equal(greeting.source, null);
});

test('getGreeting uses deterministic rng selection', () => {
  const now = at(10);
  const morning = SLOTS.find((slot) => slot.id === 'morning');

  const first = getGreeting(now, () => 0);
  const again = getGreeting(now, () => 0);
  const last = getGreeting(now, () => 0.999999);
  const middle = getGreeting(now, () => 0.5);

  assert.deepEqual(first, again);
  assert.equal(first.text, morning.lines[0]);
  assert.equal(last.text, morning.lines[morning.lines.length - 1]);
  assert.equal(middle.text, morning.lines[Math.floor(0.5 * morning.lines.length)]);
  assert.notEqual(first.text, last.text);
});

test('getGreeting follows the local hour when there is no festival', () => {
  const nightSlot = SLOTS.find((slot) => slot.id === 'night');
  const nightGreeting = getGreeting(at(23), () => 0);
  assert.equal(nightGreeting.text, nightSlot.lines[0]);
  assert.equal(nightGreeting.category, 'greeting');
  assert.equal(nightGreeting.categoryLabel, '时间问候');
  assert.equal(nightGreeting.source, null);

  const earlySlot = SLOTS.find((slot) => slot.id === 'early');
  assert.equal(getGreeting(at(5), () => 0).text, earlySlot.lines[0]);
});

test('getGreeting prefers a festival line on festival dates', () => {
  const now = new Date(2026, 0, 1, 10).getTime();
  const newYear = FESTIVALS['01-01'];
  assert.ok(newYear);

  const greeting = getGreeting(now, () => 0);
  assert.equal(greeting.text, newYear.lines[0]);
  assert.equal(greeting.category, 'greeting');
  assert.equal(greeting.categoryLabel, '节日问候');
  assert.equal(greeting.source, null);
  assert.equal(greeting.action, null);
  const morningLines = SLOTS.find((slot) => slot.id === 'morning').lines;
  assert.ok(!morningLines.includes(greeting.text));

  const last = getGreeting(now, () => 0.999999);
  assert.equal(last.text, newYear.lines[newYear.lines.length - 1]);
  assert.equal(last.categoryLabel, '节日问候');

  const christmas = getGreeting(new Date(2026, 11, 25, 20).getTime(), () => 0);
  assert.equal(christmas.text, FESTIVALS['12-25'].lines[0]);
  assert.equal(christmas.categoryLabel, '节日问候');

  const ordinary = getGreeting(new Date(2026, 0, 2, 10).getTime(), () => 0);
  assert.equal(ordinary.categoryLabel, '时间问候');
  assert.equal(ordinary.text, morningLines[0]);
});
