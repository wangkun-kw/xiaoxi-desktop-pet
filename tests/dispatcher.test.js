'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Dispatcher } = require('../src/main/dispatcher');
const { SLOTS } = require('../src/main/greeting');
const { ACTIONS } = require('../src/main/behavior');

// Local-time construction keeps these assertions independent of the machine timezone.
const at = (hour, minute = 0) => new Date(2026, 0, 15, hour, minute, 0, 0).getTime();
const DAYTIME = at(10);
const NIGHT = at(23);

const ALL_PACKS_OFF = Object.freeze({
  packOriginal: false,
  packAnimeGame: false,
  packMine: false,
  showSource: true,
});

function makeConfig(overrides = {}) {
  return { ...ALL_PACKS_OFF, ...overrides };
}

function sequenceRng(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}

function seededRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
  };
}

function makeDispatcher({ catalog = {}, config = makeConfig(), rng = () => 0 } = {}) {
  const fullCatalog = {
    original: [],
    animeGame: [],
    mine: [],
    eggs: { click3: [], night: [] },
    ...catalog,
  };
  return new Dispatcher({
    getCatalog: () => fullCatalog,
    getConfig: () => config,
    rng,
  });
}

test('greeting is always available when the catalog is empty or packs are disabled', () => {
  const morning = SLOTS.find((slot) => slot.id === 'morning');

  const empty = makeDispatcher({ rng: () => 0.42 }).pick({ now: DAYTIME });
  assert.equal(empty.category, 'greeting');
  assert.equal(empty.categoryLabel, '时间问候');
  assert.equal(empty.source, null);
  assert.equal(typeof empty.text, 'string');
  assert.ok(empty.text.length > 0);
  assert.ok(morning.lines.includes(empty.text));

  const disabled = makeDispatcher({
    catalog: {
      original: [{ text: '原始包不该出现', weight: 100 }],
      animeGame: [{ text: '动漫包不该出现' }],
      mine: [{ text: '我的包不该出现' }],
      eggs: { click3: [], night: [{ text: '深夜彩蛋' }] },
    },
    config: makeConfig(),
    rng: () => 0.999,
  }).pick({ now: DAYTIME });
  assert.equal(disabled.category, 'greeting');
  assert.equal(disabled.categoryLabel, '时间问候');
  assert.equal(disabled.source, null);
  assert.ok(morning.lines.includes(disabled.text));
  assert.ok(!['原始包不该出现', '动漫包不该出现', '我的包不该出现', '深夜彩蛋'].includes(disabled.text));
});

test('packOriginal disabled ignores original lines and falls back to greeting', () => {
  const original = [
    { text: '原创一', weight: 5, source: '来源' },
    { text: '原创二', weight: 5, source: '来源' },
  ];
  const result = makeDispatcher({
    catalog: { original },
    config: makeConfig({ packOriginal: false }),
    rng: () => 0.999,
  }).pick({ now: DAYTIME });

  assert.equal(result.category, 'greeting');
  assert.equal(result.categoryLabel, '时间问候');
  assert.ok(!original.some((line) => line.text === result.text));
});

test('enabled mine pack is selected by provider weight and respects per-line weights', () => {
  const mine = [
    { text: '轻台词', weight: 1, source: '小汐', mood: 'happy' },
    { text: '重台词', weight: 3, source: '小汐', mood: 'sleepy' },
  ];
  const config = makeConfig({ packMine: true, showSource: true });
  const pickWith = (lineRng) =>
    makeDispatcher({ catalog: { mine }, config, rng: sequenceRng([0.99, lineRng]) }).pick({ now: DAYTIME });

  const light = pickWith(0.2);
  assert.equal(light.category, 'mine');
  assert.equal(light.categoryLabel, '我的台词');
  assert.equal(light.text, '轻台词');
  assert.equal(light.source, '小汐');

  const heavy = pickWith(0.3);
  assert.equal(heavy.category, 'mine');
  assert.equal(heavy.text, '重台词');
  assert.equal(heavy.source, '小汐');

  const heavyAgain = pickWith(0.9);
  assert.equal(heavyAgain.category, 'mine');
  assert.equal(heavyAgain.text, '重台词');
});

test('showSource false hides the user line source', () => {
  const mine = [{ text: '有来源的台词', source: '小汐', weight: 1 }];

  const hidden = makeDispatcher({
    catalog: { mine },
    config: makeConfig({ packMine: true, showSource: false }),
    rng: sequenceRng([0.99, 0]),
  }).pick({ now: DAYTIME });
  assert.equal(hidden.category, 'mine');
  assert.equal(hidden.text, '有来源的台词');
  assert.equal(hidden.source, null);

  const shown = makeDispatcher({
    catalog: { mine },
    config: makeConfig({ packMine: true, showSource: true }),
    rng: sequenceRng([0.99, 0]),
  }).pick({ now: DAYTIME });
  assert.equal(shown.category, 'mine');
  assert.equal(shown.source, '小汐');
});

test('rapidClicks >= 3 returns a click3 egg with the dance action', () => {
  const catalog = {
    mine: [{ text: '普通台词' }],
    eggs: {
      click3: [{ text: '被戳到了', mood: 'happy' }, { text: '再戳就转圈', action: 'dance' }],
      night: [],
    },
  };
  const config = makeConfig({ packMine: true });

  const first = makeDispatcher({ catalog, config, rng: () => 0 }).pick({ now: DAYTIME, rapidClicks: 3 });
  assert.equal(first.category, 'egg');
  assert.equal(first.categoryLabel, '小彩蛋');
  assert.equal(first.text, '被戳到了');
  assert.equal(first.action, 'dance');
  assert.equal(first.source, null);

  const last = makeDispatcher({ catalog, config, rng: () => 0.999 }).pick({ now: DAYTIME, rapidClicks: 10 });
  assert.equal(last.category, 'egg');
  assert.equal(last.categoryLabel, '小彩蛋');
  assert.equal(last.text, '再戳就转圈');
  assert.equal(last.action, 'dance');

  const notYet = makeDispatcher({ catalog, config, rng: sequenceRng([0.99, 0]) }).pick({
    now: DAYTIME,
    rapidClicks: 2,
  });
  assert.equal(notYet.category, 'mine');
  assert.equal(notYet.text, '普通台词');
});

test('night egg joins the providers at 23:00 but not at 22:00', () => {
  const catalog = {
    original: [{ text: '原创', source: '原创来源' }],
    animeGame: [{ text: '动漫', source: '动漫来源' }],
    mine: [{ text: '我的', source: '我的来源' }],
    eggs: { click3: [], night: [{ text: '夜深了，早点睡', action: 'drowsy' }] },
  };
  const config = makeConfig({ packOriginal: true, packAnimeGame: true, packMine: true });

  const night = makeDispatcher({ catalog, config, rng: () => 0.999 }).pick({ now: NIGHT });
  assert.equal(night.category, 'nightEgg');
  assert.equal(night.categoryLabel, '深夜彩蛋');
  assert.equal(night.text, '夜深了，早点睡');
  assert.equal(night.action, 'drowsy');
  assert.equal(night.source, null);

  const earlyMorning = makeDispatcher({ catalog, config, rng: () => 0.999 }).pick({ now: at(4) });
  assert.equal(earlyMorning.category, 'nightEgg', 'the night provider is also active before 05:00');
  assert.equal(earlyMorning.categoryLabel, '深夜彩蛋');

  const before = makeDispatcher({ catalog, config, rng: () => 0.999 }).pick({ now: at(22) });
  assert.equal(before.category, 'mine', 'without the night provider, rng 0.999 lands on the last provider (mine)');
  assert.equal(before.categoryLabel, '我的台词');
  assert.equal(before.text, '我的');
});

test('night egg lines map their mood to an action when no explicit action is set', () => {
  const catalog = {
    eggs: { click3: [], night: [{ text: '困得睁不开眼', mood: 'sleepy' }] },
  };
  const result = makeDispatcher({ catalog, config: makeConfig(), rng: () => 0.999 }).pick({ now: NIGHT });

  assert.equal(result.category, 'nightEgg');
  assert.equal(result.categoryLabel, '深夜彩蛋');
  assert.equal(result.text, '困得睁不开眼');
  assert.equal(result.action, 'drowsy');
});

test('normal picks always return a valid text, category and action for the catalog', () => {
  const catalog = {
    original: [
      { text: '原创甲', weight: 2, source: '来源甲', mood: 'work' },
      { text: '原创乙', weight: 1, source: '来源乙' },
    ],
    animeGame: [
      { text: '动漫甲', weight: 1, source: '来源丙', mood: 'surprised' },
      { text: '动漫乙', weight: 3, source: null, action: 'run' },
    ],
    mine: [
      { text: '我的甲', weight: 1, source: '我', mood: 'sleepy' },
      { text: '我的乙', weight: 2, source: '我', mood: 'happy' },
    ],
    eggs: {
      click3: [],
      night: [
        { text: '深夜甲', action: 'drowsy' },
        { text: '深夜乙', mood: 'sleepy' },
      ],
    },
  };
  const config = makeConfig({ packOriginal: true, packAnimeGame: true, packMine: true, showSource: true });
  const dispatcher = makeDispatcher({ catalog, config, rng: seededRng(20260115) });
  const labels = {
    greeting: '时间问候',
    original: '原创台词',
    animeGame: '动漫游戏',
    mine: '我的台词',
    egg: '小彩蛋',
    nightEgg: '深夜彩蛋',
  };
  const textsByCategory = {
    original: catalog.original.map((line) => line.text),
    animeGame: catalog.animeGame.map((line) => line.text),
    mine: catalog.mine.map((line) => line.text),
    nightEgg: catalog.eggs.night.map((line) => line.text),
  };

  for (const now of [DAYTIME, NIGHT]) {
    const slot = SLOTS.find((entry) => entry.id === (now === NIGHT ? 'night' : 'morning'));
    const seen = new Set();

    for (let i = 0; i < 80; i += 1) {
      const result = dispatcher.pick({ now, rapidClicks: 0 });
      assert.ok(result, 'pick always returns a result');
      assert.equal(typeof result.text, 'string');
      assert.ok(result.text.trim().length > 0);
      assert.ok(Object.hasOwn(labels, result.category), `known category: ${result.category}`);
      assert.equal(result.categoryLabel, labels[result.category]);
      assert.ok(result.source === null || typeof result.source === 'string');
      assert.ok(
        result.action === undefined || result.action === null || Object.hasOwn(ACTIONS, result.action),
        `valid action: ${String(result.action)}`,
      );

      if (result.category === 'greeting') {
        assert.ok(slot.lines.includes(result.text), `greeting text "${result.text}" belongs to the ${slot.id} slot`);
      } else {
        assert.ok(
          textsByCategory[result.category].includes(result.text),
          `text "${result.text}" belongs to ${result.category}`,
        );
      }
      seen.add(result.category);
    }

    assert.ok(seen.has('greeting'), `greeting should be picked at ${now}`);
    assert.ok(seen.has('original'));
    assert.ok(seen.has('animeGame'));
    assert.ok(seen.has('mine'));
    if (now === NIGHT) assert.ok(seen.has('nightEgg'), 'nightEgg should be picked at 23:00');
    else assert.ok(!seen.has('nightEgg'), 'nightEgg must not be picked at 10:00');
  }
});

test('picks avoid repeating a line within the 60 second dedupe window', () => {
  const mine = [
    { text: '一式', weight: 1, source: null },
    { text: '二式', weight: 1, source: null },
  ];
  const dispatcher = makeDispatcher({
    catalog: { mine },
    config: makeConfig({ packMine: true }),
    rng: sequenceRng([0.99, 0, 0.99, 0, 0.99, 0]),
  });

  const first = dispatcher.pick({ now: DAYTIME });
  const second = dispatcher.pick({ now: DAYTIME + 59_999 });
  const third = dispatcher.pick({ now: DAYTIME + 60_000 });

  assert.equal(first.category, 'mine');
  assert.equal(first.text, '一式');
  assert.equal(second.category, 'mine');
  assert.equal(second.text, '二式', 'rng 0 would pick 一式 again, but it is still recent');
  assert.equal(third.category, 'mine');
  assert.equal(third.text, '一式', '一式 becomes eligible again exactly at +60s');
});

test('mine line moods map to actions, with an explicit action taking precedence', () => {
  const cases = [
    { line: { text: '开心', mood: 'happy' }, expected: 'dance' },
    { line: { text: '困困', mood: 'sleepy' }, expected: 'drowsy' },
    { line: { text: '工作', mood: 'work' }, expected: 'work' },
    { line: { text: '惊喜', mood: 'surprised' }, expected: null },
    { line: { text: '普通' }, expected: null },
    { line: { text: '跑步', mood: 'happy', action: 'run' }, expected: 'run' },
    { line: { text: '出拳', action: 'punch' }, expected: 'punch' },
    { line: { text: '奇怪动作', mood: 'happy', action: 'fly' }, expected: 'dance' },
    { line: { text: '运行时键名', mood: 'happy', action: 'egg' }, expected: 'dance' },
  ];

  for (const { line, expected } of cases) {
    const dispatcher = makeDispatcher({
      catalog: { mine: [{ ...line, weight: 1, source: '我' }] },
      config: makeConfig({ packMine: true }),
      rng: sequenceRng([0.99, 0]),
    });
    const result = dispatcher.pick({ now: DAYTIME });
    assert.equal(result.category, 'mine', line.text);
    assert.equal(result.text, line.text);
    assert.equal(result.action, expected, `action for "${line.text}"`);
  }
});
