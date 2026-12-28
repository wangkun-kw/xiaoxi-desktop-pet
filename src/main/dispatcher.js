'use strict';

const { getGreeting } = require('./greeting');
const { pickWeighted } = require('./behavior');

const LABELS = {
  greeting: '时间问候',
  original: '原创台词',
  animeGame: '动漫游戏',
  mine: '我的台词',
  egg: '小彩蛋',
  nightEgg: '深夜彩蛋',
};

const MOOD_ACTION = { happy: 'dance', sleepy: 'drowsy', work: 'work' };
const ALLOWED_ACTIONS = new Set(['idle', 'drowsy', 'snore', 'dance', 'run', 'work', 'punch']);

class Dispatcher {
  constructor({ getCatalog, getConfig, rng = Math.random }) {
    this.getCatalog = getCatalog;
    this.getConfig = getConfig;
    this.rng = rng;
    this.recent = new Map();
    this.lastByCategory = new Map();
  }

  _remember(text, now) {
    this.recent.set(text, now + 60_000);
    for (const [key, expires] of this.recent) {
      if (expires <= now) this.recent.delete(key);
    }
  }

  _isRecent(text, now) {
    const expires = this.recent.get(text);
    if (expires === undefined) return false;
    if (expires <= now) {
      this.recent.delete(text);
      return false;
    }
    return true;
  }

  _pickLine(category, lines, now) {
    if (!lines || lines.length === 0) return null;
    const last = this.lastByCategory.get(category);
    let candidates = lines.filter((line) => !this._isRecent(line.text, now));
    if (candidates.length === 0) candidates = lines.slice();
    const withoutLast = candidates.filter((line) => line.text !== last);
    if (withoutLast.length > 0) candidates = withoutLast;
    const picked = pickWeighted(candidates.map((line) => ({ value: line, weight: line.weight || 1 })), this.rng);
    if (!picked) return null;
    this.lastByCategory.set(category, picked.text);
    this._remember(picked.text, now);
    return {
      text: picked.text,
      category,
      categoryLabel: LABELS[category],
      source: picked.source || null,
      action: ALLOWED_ACTIONS.has(picked.action) ? picked.action : MOOD_ACTION[picked.mood] || null,
    };
  }

  _pickEgg(category, lines, now, defaultAction = null) {
    if (!lines || lines.length === 0) return null;
    const last = this.lastByCategory.get(category);
    let candidates = lines.filter((line) => line.text !== last);
    if (candidates.length === 0) candidates = lines.slice();
    const picked = pickWeighted(candidates.map((line) => ({ value: line, weight: line.weight || 1 })), this.rng);
    if (!picked) return null;
    this.lastByCategory.set(category, picked.text);
    this._remember(picked.text, now);
    const action = ALLOWED_ACTIONS.has(picked.action)
      ? picked.action
      : defaultAction || MOOD_ACTION[picked.mood] || null;
    return {
      text: picked.text,
      category,
      categoryLabel: LABELS[category],
      source: null,
      action,
    };
  }

  pick({ now = Date.now(), rapidClicks = 0 } = {}) {
    const config = this.getConfig();
    const catalog = this.getCatalog();
    const hour = new Date(now).getHours();
    const night = hour >= 23 || hour < 5;
    if (rapidClicks >= 3) {
      const egg = this._pickEgg('egg', catalog.eggs?.click3, now, 'dance');
      if (egg) return egg;
    }
    const providers = [];
    providers.push({
      category: 'greeting',
      weight: 35,
      pick: () => {
        let greeting = getGreeting(now, this.rng);
        for (let i = 0; i < 6 && this._isRecent(greeting.text, now); i += 1) {
          greeting = getGreeting(now, this.rng);
        }
        this.lastByCategory.set('greeting', greeting.text);
        this._remember(greeting.text, now);
        return greeting;
      },
    });
    if (config.packOriginal && catalog.original?.length) {
      providers.push({ category: 'original', weight: 30, pick: () => this._pickLine('original', catalog.original, now) });
    }
    if (config.packAnimeGame && catalog.animeGame?.length) {
      providers.push({ category: 'animeGame', weight: 20, pick: () => this._pickLine('animeGame', catalog.animeGame, now) });
    }
    if (config.packMine && catalog.mine?.length) {
      providers.push({ category: 'mine', weight: 20, pick: () => this._pickLine('mine', catalog.mine, now) });
    }
    if (night && catalog.eggs?.night?.length) {
      providers.push({ category: 'nightEgg', weight: 10, pick: () => this._pickEgg('nightEgg', catalog.eggs.night, now) });
    }
    const total = providers.reduce((sum, provider) => sum + provider.weight, 0);
    let threshold = this.rng() * total;
    let chosen = providers[providers.length - 1];
    for (const provider of providers) {
      threshold -= provider.weight;
      if (threshold < 0) {
        chosen = provider;
        break;
      }
    }
    const result = chosen.pick() || getGreeting(now, this.rng);
    if (!config.showSource) result.source = null;
    return result;
  }
}

module.exports = { Dispatcher, LABELS };
