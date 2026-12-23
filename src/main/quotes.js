'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MAX_LINES_PER_FILE = 2000;
const MAX_TEXT_LENGTH = 120;
const ALLOWED_MOODS = new Set(['happy', 'sleepy', 'surprised', 'work']);

function textLength(value) {
  return Array.from(value).length;
}

function normalizeLine(item) {
  if (!item || typeof item !== 'object' || typeof item.text !== 'string') return null;
  const text = item.text.trim();
  if (!text || textLength(text) > MAX_TEXT_LENGTH) return null;
  const tags = Array.isArray(item.tags)
    ? item.tags.filter((tag) => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean).slice(0, 8)
    : [];
  const source = typeof item.source === 'string' && item.source.trim()
    ? item.source.trim().slice(0, 80)
    : null;
  const mood = ALLOWED_MOODS.has(item.mood) ? item.mood : null;
  const weightNumber = Number(item.weight);
  const weight = Number.isFinite(weightNumber) ? Math.min(10, Math.max(0.1, weightNumber)) : 1;
  return { text, tags, source, mood, weight };
}

function parseMarkdown(text, fallbackPack = '我的台词') {
  const lines = [];
  const warnings = [];
  let inComment = false;
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim();
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    if (line.startsWith('<!--')) {
      if (!line.includes('-->')) inComment = true;
      continue;
    }
    if (!line || line.startsWith('# ') || line.startsWith('##') || line.startsWith('>')) continue;
    let source = null;
    const sourceMatch = line.match(/\s+(?:—|–|--)\s*(.+)$/);
    if (sourceMatch) {
      source = sourceMatch[1].trim().slice(0, 80);
      line = line.slice(0, sourceMatch.index);
    }
    const tags = [];
    line = line.replace(/\s*#([^\s#]+)/g, (_, tag) => {
      tags.push(tag);
      return '';
    });
    const normalized = normalizeLine({ text: line.trim(), tags, source });
    if (!normalized) {
      if (line.trim()) warnings.push('跳过超过 120 字或格式不正确的台词');
      continue;
    }
    if (lines.length >= MAX_LINES_PER_FILE) {
      warnings.push(`超过单文件 ${MAX_LINES_PER_FILE} 条上限，其余已忽略`);
      break;
    }
    lines.push(normalized);
  }
  return { pack: fallbackPack, lines, warnings };
}

function parseJsonText(text, fallbackPack = '我的台词') {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式错误');
  }
  const rawLines = Array.isArray(data) ? data : data && Array.isArray(data.lines) ? data.lines : null;
  if (!rawLines) throw new Error('JSON 需要是数组或包含 lines 数组');
  const lines = [];
  const warnings = [];
  for (const raw of rawLines) {
    const normalized = normalizeLine(raw);
    if (!normalized) {
      warnings.push('跳过超过 120 字或格式不正确的台词');
      continue;
    }
    if (lines.length >= MAX_LINES_PER_FILE) {
      warnings.push(`超过单文件 ${MAX_LINES_PER_FILE} 条上限，其余已忽略`);
      break;
    }
    lines.push(normalized);
  }
  const pack = !Array.isArray(data) && typeof data.pack === 'string' && data.pack.trim()
    ? data.pack.trim().slice(0, 60)
    : fallbackPack;
  const enabled = !Array.isArray(data) && typeof data.enabled === 'boolean' ? data.enabled : true;
  return { pack, lines, warnings, enabled };
}

function parseEggs(data) {
  const result = { click3: [], night: [] };
  if (!data || !Array.isArray(data.lines)) return result;
  for (const raw of data.lines) {
    const normalized = normalizeLine(raw);
    if (!normalized) continue;
    const line = {
      ...normalized,
      action: typeof raw.action === 'string' ? raw.action : null,
    };
    if (raw.condition === 'click3') result.click3.push(line);
    else if (raw.condition === 'night') result.night.push(line);
  }
  return result;
}

class QuoteStore {
  constructor({ builtinDir, userDir, templateDir, onReload = () => {}, onError = () => {} }) {
    this.builtinDir = builtinDir;
    this.userDir = userDir;
    this.templateDir = templateDir;
    this.onReload = onReload;
    this.onError = onError;
    this.fileCache = new Map();
    this.watcher = null;
    this.timer = null;
    this.state = {
      original: [],
      animeGame: [],
      mine: [],
      eggs: { click3: [], night: [] },
      errors: [],
      fileCount: 0,
      updatedAt: 0,
    };
  }

  ensureUserFiles() {
    fs.mkdirSync(this.userDir, { recursive: true });
    if (this.templateDir && fs.existsSync(this.templateDir)) {
      for (const name of ['README.md', 'my-quotes.example.json', 'my-quotes.example.md']) {
        const from = path.join(this.templateDir, name);
        const to = path.join(this.userDir, name);
        if (fs.existsSync(from) && !fs.existsSync(to)) {
          try {
            fs.copyFileSync(from, to);
          } catch (error) {
            this.onError(error);
          }
        }
      }
    }
    const editable = path.join(this.userDir, 'my-quotes.json');
    if (!fs.existsSync(editable)) {
      fs.writeFileSync(
        editable,
        `${JSON.stringify({ pack: '我的台词', enabled: true, lines: [] }, null, 2)}\n`,
        'utf8',
      );
    }
  }

  _loadBuiltin(filename, errors) {
    try {
      const text = fs.readFileSync(path.join(this.builtinDir, filename), 'utf8');
      return parseJsonText(text, filename).lines;
    } catch (error) {
      errors.push({ file: filename, message: error.message });
      return [];
    }
  }

  reload() {
    const errors = [];
    const original = this._loadBuiltin('original.json', errors);
    const animeGame = this._loadBuiltin('anime-game.json', errors);
    let eggs = { click3: [], night: [] };
    try {
      const text = fs.readFileSync(path.join(this.builtinDir, 'eggs.json'), 'utf8');
      eggs = parseEggs(JSON.parse(text));
    } catch (error) {
      errors.push({ file: 'eggs.json', message: error.message });
    }
    const mine = [];
    let fileCount = 0;
    let names = [];
    try {
      names = fs.readdirSync(this.userDir).filter((name) => {
        const lower = name.toLowerCase();
        return (lower.endsWith('.json') || lower.endsWith('.md'))
          && !lower.includes('.example.')
          && lower !== 'readme.md'
          && !name.startsWith('.');
      }).sort();
    } catch (error) {
      errors.push({ file: 'quotes', message: error.message });
    }
    const nextCache = new Map();
    for (const name of names) {
      fileCount += 1;
      try {
        const text = fs.readFileSync(path.join(this.userDir, name), 'utf8');
        const parsed = name.toLowerCase().endsWith('.md')
          ? parseMarkdown(text, '我的台词')
          : parseJsonText(text, '我的台词');
        const enabled = parsed.enabled !== false;
        nextCache.set(name, enabled ? parsed.lines : []);
        if (enabled) mine.push(...parsed.lines);
      } catch (error) {
        errors.push({ file: name, message: error.message });
        if (this.fileCache.has(name)) {
          const cached = this.fileCache.get(name);
          nextCache.set(name, cached);
          mine.push(...cached);
        }
      }
    }
    this.fileCache = nextCache;
    this.state = {
      original,
      animeGame,
      mine: mine.slice(0, 5000),
      eggs,
      errors,
      fileCount,
      updatedAt: Date.now(),
    };
    this.onReload(this.state);
    return this.state;
  }

  init() {
    this.ensureUserFiles();
    this.reload();
    this.watch();
    return this;
  }

  watch() {
    try {
      this.watcher = fs.watch(this.userDir, () => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          try {
            this.reload();
          } catch (error) {
            this.onError(error);
          }
        }, 300);
      });
      this.watcher.on('error', (error) => this.onError(error));
    } catch (error) {
      this.onError(error);
    }
  }

  close() {
    clearTimeout(this.timer);
    if (this.watcher) {
      try {
        this.watcher.close();
      } catch {
        // ignore watcher close errors on shutdown
      }
      this.watcher = null;
    }
  }

  getState() {
    return this.state;
  }

  stats() {
    const s = this.state;
    return {
      original: s.original.length,
      animeGame: s.animeGame.length,
      mine: s.mine.length,
      errors: s.errors,
      fileCount: s.fileCount,
      updatedAt: s.updatedAt,
    };
  }
}

module.exports = {
  MAX_LINES_PER_FILE,
  MAX_TEXT_LENGTH,
  normalizeLine,
  parseMarkdown,
  parseJsonText,
  parseEggs,
  QuoteStore,
};
