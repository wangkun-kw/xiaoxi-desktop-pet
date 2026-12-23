'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  MAX_LINES_PER_FILE,
  MAX_TEXT_LENGTH,
  parseJsonText,
  parseMarkdown,
  parseEggs,
  QuoteStore,
} = require('../src/main/quotes');

test('parseJsonText accepts an array or an object with a lines array', () => {
  const fromArray = parseJsonText(
    JSON.stringify([
      { text: ' 第一句 ', tags: ['元气', 7, ' 可爱 ', ''], source: '  小汐  ', mood: 'happy', weight: 2 },
      { text: '第二句', mood: 'unknown', weight: -5 },
    ]),
  );
  assert.equal(fromArray.pack, '我的台词');
  assert.deepEqual(fromArray.warnings, []);
  assert.equal(fromArray.lines.length, 2);
  assert.deepEqual(fromArray.lines[0], {
    text: '第一句',
    tags: ['元气', '可爱'],
    source: '小汐',
    mood: 'happy',
    weight: 2,
  });
  assert.equal(fromArray.lines[1].text, '第二句');
  assert.deepEqual(fromArray.lines[1].tags, []);
  assert.equal(fromArray.lines[1].source, null);
  assert.equal(fromArray.lines[1].mood, null);
  assert.equal(fromArray.lines[1].weight, 0.1);

  const fromObject = parseJsonText(
    JSON.stringify({
      pack: '  我的专属包  ',
      lines: [
        {
          text: '对象里的台词',
          source: '  ',
          weight: '3.5',
          tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
        },
      ],
    }),
    '备用包',
  );
  assert.equal(fromObject.pack, '我的专属包');
  assert.equal(fromObject.lines.length, 1);
  assert.equal(fromObject.lines[0].text, '对象里的台词');
  assert.equal(fromObject.lines[0].source, null, 'blank source becomes null');
  assert.equal(fromObject.lines[0].weight, 3.5);
  assert.equal(fromObject.lines[0].mood, null);
  assert.deepEqual(fromObject.lines[0].tags, ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);

  assert.equal(parseJsonText(JSON.stringify([{ text: '只有数组' }]), '备用包').pack, '备用包');
  assert.equal(parseJsonText(JSON.stringify({ pack: '   ', lines: [] }), '备用包').pack, '备用包');
  assert.equal(parseJsonText(JSON.stringify({ lines: [] }), '备用包').pack, '备用包');
});

test('parseJsonText clamps weights to 0.1..10 and keeps only whitelisted moods', () => {
  const { lines } = parseJsonText(
    JSON.stringify([
      { text: '零', weight: 0 },
      { text: '负', weight: -5 },
      { text: '高', weight: 100 },
      { text: '字符串', weight: '2.5' },
      { text: '非法', weight: 'abc' },
      { text: '缺省' },
      { text: '恰好下限', weight: 0.1 },
      { text: '恰好上限', weight: 10 },
    ]),
  );
  assert.deepEqual(
    lines.map((line) => line.weight),
    [0.1, 0.1, 10, 2.5, 1, 1, 0.1, 10],
  );

  const moods = ['happy', 'sleepy', 'surprised', 'work', 'angry', null, 42];
  const parsedMoods = parseJsonText(
    JSON.stringify(moods.map((mood, index) => ({ text: `心情${index}`, mood }))),
  ).lines;
  assert.deepEqual(
    parsedMoods.map((line) => line.mood),
    ['happy', 'sleepy', 'surprised', 'work', null, null, null],
  );
});

test('parseJsonText throws on invalid JSON and on a missing lines array', () => {
  assert.throws(() => parseJsonText('{ not json'), /JSON 格式错误/);
  for (const bad of ['{}', '{"lines": "nope"}', 'null', '42', '"只是字符串"']) {
    assert.throws(() => parseJsonText(bad), /JSON 需要是数组或包含 lines 数组/, bad);
  }
  assert.deepEqual(parseJsonText('{"lines": []}'), {
    pack: '我的台词',
    lines: [],
    warnings: [],
    enabled: true,
  });
});

test('parseJsonText reads the enabled flag and defaults it to true', () => {
  assert.equal(parseJsonText('[]').enabled, true);
  assert.equal(parseJsonText('{"lines": [], "enabled": true}').enabled, true);
  assert.equal(parseJsonText('{"lines": [], "enabled": false}').enabled, false);
  assert.equal(parseJsonText('{"lines": [], "enabled": "no"}').enabled, true);
});

test('parseJsonText skips invalid items and lines longer than 120 characters', () => {
  const exact = '台'.repeat(MAX_TEXT_LENGTH);
  const tooLong = '台'.repeat(MAX_TEXT_LENGTH + 1);
  const { lines, warnings } = parseJsonText(
    JSON.stringify([
      null,
      42,
      '文字',
      {},
      { text: 123 },
      { text: '   ' },
      { text: tooLong },
      { text: exact },
      { text: '  保留  ' },
    ]),
  );

  assert.equal(MAX_TEXT_LENGTH, 120);
  assert.deepEqual(
    lines.map((line) => line.text),
    [exact, '保留'],
  );
  assert.ok(warnings.length > 0, 'skipped lines should be reported as warnings');
  assert.ok(warnings.every((warning) => /跳过/.test(warning)));
});

test('parseJsonText caps a file at 2000 lines and reports a warning', () => {
  const raw = Array.from({ length: MAX_LINES_PER_FILE + 5 }, (_, index) => ({ text: `第${index}句` }));
  const { lines, warnings } = parseJsonText(JSON.stringify(raw));

  assert.equal(MAX_LINES_PER_FILE, 2000);
  assert.equal(lines.length, MAX_LINES_PER_FILE);
  assert.equal(lines[0].text, '第0句');
  assert.equal(lines[1999].text, '第1999句');
  assert.ok(warnings.some((warning) => warning.includes('2000')), 'warning should mention the 2000-line cap');
});

test('parseMarkdown parses inline tags and source and skips headings, comments and quotes', () => {
  const markdown = [
    '# 我的台词',
    '## 分类',
    '### 备注',
    '<!-- 多行注释开始',
    '注释里的隐藏台词',
    '-->',
    '<!-- 单行注释 -->',
    '> 引用的一段话',
    '',
    '   ',
    '今天也要加油鸭！ #加油',
    '命运，从来不会停下脚步。 #游戏 —《作品名》',
    '普通台词 -- 某人',
    '#行首标签 开场 #自信',
    '没有标签也没有来源',
  ].join('\n');

  const { pack, lines, warnings } = parseMarkdown(markdown, '我的 Markdown');
  assert.equal(pack, '我的 Markdown');
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    lines.map((line) => line.text),
    ['今天也要加油鸭！', '命运，从来不会停下脚步。', '普通台词', '开场', '没有标签也没有来源'],
  );

  assert.deepEqual(lines[0].tags, ['加油']);
  assert.equal(lines[0].source, null);

  assert.deepEqual(lines[1].tags, ['游戏']);
  assert.equal(lines[1].source, '《作品名》');

  assert.deepEqual(lines[2].tags, []);
  assert.equal(lines[2].source, '某人');

  assert.deepEqual(lines[3].tags, ['行首标签', '自信']);
  assert.equal(lines[3].source, null);

  assert.deepEqual(lines[4].tags, []);
  assert.equal(lines[4].source, null);

  assert.equal(parseMarkdown('一句台词').pack, '我的台词');
});

test('parseMarkdown skips lines longer than 120 characters with a warning', () => {
  const { lines, warnings } = parseMarkdown(`${'长'.repeat(MAX_TEXT_LENGTH + 1)}\n有效台词`);
  assert.deepEqual(
    lines.map((line) => line.text),
    ['有效台词'],
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /跳过/);
});

test('parseEggs groups click3 and night lines and keeps their action', () => {
  const result = parseEggs({
    lines: [
      { text: '被戳三次', condition: 'click3', action: 'dance', mood: 'happy', source: ' 小汐 ' },
      { text: '再戳一下', condition: 'click3' },
      { text: '夜深了', condition: 'night', action: 'drowsy', mood: 'sleepy' },
      { text: '半夜别熬', condition: 'night', action: 42 },
      { text: '其他条件', condition: 'other', action: 'run' },
      { text: '没有条件', action: 'run' },
      { text: '', condition: 'click3' },
      null,
    ],
  });

  assert.deepEqual(
    result.click3.map((line) => line.text),
    ['被戳三次', '再戳一下'],
  );
  assert.deepEqual(
    result.night.map((line) => line.text),
    ['夜深了', '半夜别熬'],
  );

  assert.equal(result.click3[0].action, 'dance');
  assert.equal(result.click3[0].mood, 'happy');
  assert.equal(result.click3[0].source, '小汐');
  assert.equal(result.click3[1].action, null);
  assert.equal(result.night[0].action, 'drowsy');
  assert.equal(result.night[0].mood, 'sleepy');
  assert.equal(result.night[1].action, null, 'non-string actions are dropped');

  assert.deepEqual(parseEggs(null), { click3: [], night: [] });
  assert.deepEqual(parseEggs({}), { click3: [], night: [] });
  assert.deepEqual(parseEggs({ lines: 'nope' }), { click3: [], night: [] });
});

function createFixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoxi-test-'));
  const builtinDir = path.join(tmp, 'builtin');
  const userDir = path.join(tmp, 'user');
  const templateDir = path.join(tmp, 'templates');
  fs.mkdirSync(builtinDir, { recursive: true });
  fs.mkdirSync(templateDir, { recursive: true });

  fs.writeFileSync(
    path.join(builtinDir, 'original.json'),
    JSON.stringify({ pack: '原创', lines: [{ text: '原创台词一', mood: 'happy', weight: 2 }] }),
  );
  fs.writeFileSync(
    path.join(builtinDir, 'anime-game.json'),
    JSON.stringify([{ text: '动漫台词一', source: '某番' }]),
  );
  fs.writeFileSync(
    path.join(builtinDir, 'eggs.json'),
    JSON.stringify({
      lines: [
        { text: '戳戳彩蛋', condition: 'click3', action: 'dance' },
        { text: '深夜彩蛋', condition: 'night', action: 'drowsy' },
      ],
    }),
  );

  fs.writeFileSync(path.join(templateDir, 'README.md'), '# 我的台词说明\n');
  fs.writeFileSync(
    path.join(templateDir, 'my-quotes.example.json'),
    JSON.stringify({ pack: '示例', lines: [{ text: '示例台词' }] }),
  );
  fs.writeFileSync(path.join(templateDir, 'my-quotes.example.md'), '示例 Markdown 台词 #示例 — 小汐\n');

  const fixture = { tmp, builtinDir, userDir, templateDir, store: null };
  t.after(() => {
    if (fixture.store) fixture.store.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  return fixture;
}

function createStore(fixture, hooks = {}) {
  fixture.store = new QuoteStore({
    builtinDir: fixture.builtinDir,
    userDir: fixture.userDir,
    templateDir: fixture.templateDir,
    ...hooks,
  });
  return fixture.store;
}

test('QuoteStore.init seeds user files from templates and loads builtin data', (t) => {
  const fixture = createFixture(t);
  const reloads = [];
  const errors = [];
  const store = createStore(fixture, {
    onReload: (state) => reloads.push(state),
    onError: (error) => errors.push(error),
  });

  assert.equal(store.init(), store);

  for (const name of ['README.md', 'my-quotes.example.json', 'my-quotes.example.md']) {
    assert.ok(fs.existsSync(path.join(fixture.userDir, name)), `${name} should be copied into the user dir`);
  }
  assert.equal(fs.readFileSync(path.join(fixture.userDir, 'README.md'), 'utf8'), '# 我的台词说明\n');
  const editablePath = path.join(fixture.userDir, 'my-quotes.json');
  assert.ok(fs.existsSync(editablePath), 'my-quotes.json should be created');
  assert.deepEqual(JSON.parse(fs.readFileSync(editablePath, 'utf8')), {
    pack: '我的台词',
    enabled: true,
    lines: [],
  });

  const state = store.getState();
  assert.equal(state.original.length, 1);
  assert.equal(state.original[0].text, '原创台词一');
  assert.equal(state.original[0].mood, 'happy');
  assert.equal(state.original[0].weight, 2);
  assert.equal(state.animeGame.length, 1);
  assert.equal(state.animeGame[0].text, '动漫台词一');
  assert.equal(state.animeGame[0].source, '某番');
  assert.deepEqual(
    state.eggs.click3.map((line) => line.text),
    ['戳戳彩蛋'],
  );
  assert.equal(state.eggs.click3[0].action, 'dance');
  assert.deepEqual(
    state.eggs.night.map((line) => line.text),
    ['深夜彩蛋'],
  );
  assert.equal(state.eggs.night[0].action, 'drowsy');
  assert.deepEqual(state.mine, [], 'README and example files must not be loaded as user lines');
  assert.deepEqual(state.errors, []);
  assert.equal(state.fileCount, 1, 'only the editable my-quotes.json is a loaded user file');
  assert.ok(state.updatedAt > 0);
  assert.equal(reloads.length, 1);
  assert.equal(errors.length, 0);
  assert.deepEqual(store.stats(), {
    original: 1,
    animeGame: 1,
    mine: 0,
    errors: [],
    fileCount: 1,
    updatedAt: state.updatedAt,
  });
});

test('QuoteStore.reload loads valid JSON and Markdown user files', (t) => {
  const fixture = createFixture(t);
  const store = createStore(fixture);
  store.init();

  const editablePath = path.join(fixture.userDir, 'my-quotes.json');
  fs.writeFileSync(
    editablePath,
    JSON.stringify({
      pack: '我的台词',
      enabled: true,
      lines: [{ text: '用户 JSON 台词', source: '我', mood: 'sleepy', weight: 2 }],
    }),
  );
  fs.writeFileSync(path.join(fixture.userDir, 'extra.md'), '用户 Markdown 台词 #日常 — 小汐\n');

  const state = store.reload();
  assert.equal(state.fileCount, 2);
  assert.equal(state.mine.length, 2);
  assert.deepEqual(state.errors, []);
  assert.equal(state.original[0].text, '原创台词一', 'builtin packs are reloaded alongside user files');
  assert.equal(state.animeGame[0].text, '动漫台词一');

  const byText = new Map(state.mine.map((line) => [line.text, line]));
  assert.deepEqual([...byText.keys()].sort(), ['用户 JSON 台词', '用户 Markdown 台词'].sort());
  assert.equal(byText.get('用户 JSON 台词').source, '我');
  assert.equal(byText.get('用户 JSON 台词').mood, 'sleepy');
  assert.equal(byText.get('用户 JSON 台词').weight, 2);
  assert.equal(byText.get('用户 Markdown 台词').source, '小汐');
  assert.deepEqual(byText.get('用户 Markdown 台词').tags, ['日常']);
});

test('QuoteStore.reload keeps the previous cached lines when a user JSON file becomes malformed', (t) => {
  const fixture = createFixture(t);
  const store = createStore(fixture);
  store.init();

  const editablePath = path.join(fixture.userDir, 'my-quotes.json');
  fs.writeFileSync(
    editablePath,
    JSON.stringify({ pack: '我的台词', lines: [{ text: '好台词一' }, { text: '好台词二' }] }),
  );
  fs.writeFileSync(path.join(fixture.userDir, 'extra.md'), 'Markdown 台词 #日常\n');

  let state = store.reload();
  assert.equal(state.mine.length, 3);
  assert.deepEqual(state.errors, []);

  fs.writeFileSync(editablePath, '{ "lines": [ { "text": "断掉的 JSON" ');
  state = store.reload();
  assert.equal(state.errors.length, 1);
  assert.equal(state.errors[0].file, 'my-quotes.json');
  assert.match(state.errors[0].message, /JSON/);
  assert.equal(state.fileCount, 2);
  assert.equal(state.mine.length, 3);
  assert.deepEqual(
    state.mine.map((line) => line.text).sort(),
    ['Markdown 台词', '好台词一', '好台词二'].sort(),
  );

  state = store.reload();
  assert.equal(state.errors.length, 1);
  assert.equal(state.fileCount, 2);
  assert.equal(state.mine.length, 3, 'a second failed reload must keep the cached lines too');
  assert.deepEqual(
    state.mine.map((line) => line.text).sort(),
    ['Markdown 台词', '好台词一', '好台词二'].sort(),
  );

  fs.writeFileSync(
    editablePath,
    JSON.stringify({ pack: '我的台词', lines: [{ text: '修复后的台词' }] }),
  );
  state = store.reload();
  assert.deepEqual(state.errors, []);
  assert.deepEqual(
    state.mine.map((line) => line.text).sort(),
    ['Markdown 台词', '修复后的台词'].sort(),
  );
});

test('QuoteStore.reload skips a user JSON file whose enabled flag is false', (t) => {
  const fixture = createFixture(t);
  const store = createStore(fixture);
  store.init();

  fs.writeFileSync(
    path.join(fixture.userDir, 'my-quotes.json'),
    JSON.stringify({ pack: '我的台词', enabled: false, lines: [{ text: '停用的台词' }] }),
  );
  fs.writeFileSync(path.join(fixture.userDir, 'active.md'), '启用的 Markdown 台词 #日常\n');

  const state = store.reload();
  assert.deepEqual(state.errors, []);
  assert.equal(state.fileCount, 2);
  assert.deepEqual(
    state.mine.map((line) => line.text),
    ['启用的 Markdown 台词'],
  );

  fs.writeFileSync(
    path.join(fixture.userDir, 'my-quotes.json'),
    JSON.stringify({ pack: '我的台词', enabled: true, lines: [{ text: '重新启用的台词' }] }),
  );
  const reenabled = store.reload();
  assert.deepEqual(
    reenabled.mine.map((line) => line.text).sort(),
    ['启用的 Markdown 台词', '重新启用的台词'].sort(),
  );
});

test('QuoteStore.close closes the watcher and is safe to call twice', (t) => {
  const fixture = createFixture(t);
  const store = createStore(fixture);
  store.init();

  assert.ok(store.watcher);
  store.close();
  assert.equal(store.watcher, null);
  assert.doesNotThrow(() => store.close());
  assert.equal(store.watcher, null);
});
