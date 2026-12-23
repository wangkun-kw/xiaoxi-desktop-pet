'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sanitizeConfig, DEFAULT_CONFIG } = require('../src/main/config');
const { parseMarkdown, QuoteStore } = require('../src/main/quotes');
const { Dispatcher } = require('../src/main/dispatcher');

test('null numeric config values fall back to defaults instead of clamping to minimum', () => {
  const result = sanitizeConfig({
    petHeight: null,
    minGapSec: null,
    maxGapSec: null,
    bubbleDurationMs: null,
    position: { x: null, y: 10 },
  });
  assert.equal(result.petHeight, DEFAULT_CONFIG.petHeight);
  assert.equal(result.minGapSec, DEFAULT_CONFIG.minGapSec);
  assert.equal(result.maxGapSec, DEFAULT_CONFIG.maxGapSec);
  assert.equal(result.bubbleDurationMs, DEFAULT_CONFIG.bubbleDurationMs);
  assert.equal(result.position, null);
});

test('markdown parser skips multi-line HTML comments', () => {
  const { lines } = parseMarkdown('<!--\nhidden\nstill hidden\n-->\nvisible line\n');
  assert.deepEqual(lines.map((line) => line.text), ['visible line']);
});

test('QuoteStore keeps cached lines across repeated malformed reloads', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoxi-regression-'));
  const builtinDir = path.join(tmp, 'builtin');
  const userDir = path.join(tmp, 'quotes');
  fs.mkdirSync(builtinDir, { recursive: true });
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(builtinDir, 'original.json'), '{"pack":"original","lines":[]}');
  fs.writeFileSync(path.join(builtinDir, 'anime-game.json'), '{"pack":"anime-game","lines":[]}');
  fs.writeFileSync(path.join(builtinDir, 'eggs.json'), '{"lines":[]}');
  const file = path.join(userDir, 'my-quotes.json');
  fs.writeFileSync(file, JSON.stringify({ lines: [{ text: 'good line' }] }));
  const store = new QuoteStore({ builtinDir, userDir }).init();
  try {
    assert.equal(store.getState().mine.length, 1);
    fs.writeFileSync(file, '{bad json');
    store.reload();
    assert.equal(store.getState().mine.length, 1);
    assert.equal(store.getState().mine[0].text, 'good line');
    assert.equal(store.getState().errors.length, 1);
    store.reload();
    assert.equal(store.getState().mine.length, 1);
    assert.equal(store.getState().errors.length, 1);
  } finally {
    store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('dispatcher ignores invalid runtime category names in line action fields', () => {
  const rngValues = [0.9, 0];
  const dispatcher = new Dispatcher({
    getCatalog: () => ({
      original: [{ text: 'line', action: 'egg', mood: null, weight: 1 }],
      animeGame: [],
      mine: [],
      eggs: { click3: [], night: [] },
    }),
    getConfig: () => ({ ...DEFAULT_CONFIG, packOriginal: true }),
    rng: () => rngValues.shift() ?? 0,
  });
  const result = dispatcher.pick({ now: new Date(2026, 0, 15, 10).getTime() });
  assert.equal(result.category, 'original');
  assert.equal(result.action, null);
});
