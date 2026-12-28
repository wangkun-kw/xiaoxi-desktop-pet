'use strict';

const { isWithinSilentHours } = require('./config');

const ACTIONS = Object.freeze({
  idle: { label: '待机', scheduled: true, baseWeight: 8, minSec: 3, maxSec: 8 },
  drowsy: { label: '打瞌睡', scheduled: true, baseWeight: 18, minSec: 6, maxSec: 12 },
  snore: { label: '打鼾', scheduled: true, baseWeight: 14, minSec: 8, maxSec: 20 },
  dance: { label: '跳舞', scheduled: true, baseWeight: 16, minSec: 8, maxSec: 15 },
  run: { label: '跑步', scheduled: true, baseWeight: 14, minSec: 5, maxSec: 10 },
  work: { label: '工作', scheduled: true, baseWeight: 18, minSec: 10, maxSec: 30 },
  punch: { label: '挥拳', scheduled: true, baseWeight: 10, minSec: 5, maxSec: 8 },
});

function pickWeighted(items, rng = Math.random) {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const total = items.reduce((sum, item) => sum + Math.max(0, item.weight || 0), 0);
  if (total <= 0) return items[0].value;
  let threshold = rng() * total;
  for (const item of items) {
    threshold -= Math.max(0, item.weight || 0);
    if (threshold < 0) return item.value;
  }
  return items[items.length - 1].value;
}

function getDuration(action, rng = Math.random) {
  const def = ACTIONS[action];
  if (!def) return 5000;
  return Math.round((def.minSec + (def.maxSec - def.minSec) * rng()) * 1000);
}

class BehaviorEngine {
  constructor({ config, rng = Math.random, now = Date.now() }) {
    this.config = config;
    this.rng = rng;
    this.lastInteractionAt = now;
    this.currentAction = 'idle';
    this.currentStartedAt = now;
    this.currentEndsAt = Infinity;
    this.nextActionAt = now + this._gap();
    this.lastPick = null;
    this.repeat = 0;
    this.history = [];
  }

  setConfig(config) {
    this.config = config;
  }

  _gap() {
    const min = Math.max(1, Number(this.config.minGapSec) || 30);
    const max = Math.max(min, Number(this.config.maxGapSec) || min);
    return Math.round((min + (max - min) * this.rng()) * 1000);
  }

  _weightFor(action, now) {
    const def = ACTIONS[action];
    let weight = def.baseWeight;
    const hour = new Date(now).getHours();
    const night = hour >= 22 || hour < 5;
    if (night) {
      weight *= { drowsy: 1.8, snore: 2, dance: 0.8, run: 0.7, work: 0.9 }[action] || 1;
    }
    if (hour >= 9 && hour < 18) {
      weight *= { work: 1.6, dance: 0.9 }[action] || 1;
    }
    if (hour >= 12 && hour < 14) {
      weight *= { drowsy: 1.2, idle: 1.1 }[action] || 1;
    }
    const idleMs = Math.max(0, now - this.lastInteractionAt);
    if (idleMs >= 10 * 60 * 1000) {
      weight *= { run: 1.5, dance: 1.3, work: 1.2, punch: 1.15 }[action] || 1;
    }
    if (action === this.lastPick) weight *= 0.5;
    return Math.max(0.01, weight);
  }

  pickNext(now = Date.now()) {
    const all = Object.keys(ACTIONS).filter((key) => ACTIONS[key].scheduled);
    const candidates = all.filter((action) => !(this.repeat >= 2 && action === this.lastPick));
    return pickWeighted(
      candidates.map((action) => ({ value: action, weight: this._weightFor(action, now) })),
      this.rng,
    );
  }

  startAction(action, now, { reason = 'scheduled', durationMs } = {}) {
    const def = ACTIONS[action];
    if (!def) return null;
    const explicit = Number.isFinite(durationMs) && durationMs > 0;
    const duration = action === 'idle' && reason === 'manual'
      ? 60000
      : explicit
        ? Math.round(durationMs)
        : getDuration(action, this.rng);
    if (reason === 'scheduled') {
      this.repeat = action === this.lastPick ? this.repeat + 1 : 1;
      this.lastPick = action;
    }
    this.currentAction = action;
    this.currentStartedAt = now;
    this.currentEndsAt = now + duration;
    this.nextActionAt = this.currentEndsAt + this._gap();
    const event = {
      type: 'action',
      action,
      label: def.label,
      durationMs: duration,
      startedAt: now,
      reason,
    };
    this.history.push({ action, at: now, reason });
    if (this.history.length > 100) this.history.shift();
    return event;
  }

  forceAction(action, now = Date.now(), durationMs) {
    return this.startAction(action, now, { reason: 'manual', durationMs });
  }

  _goIdle(now, reason) {
    this.currentAction = 'idle';
    this.currentStartedAt = now;
    this.currentEndsAt = Infinity;
    return { type: 'action', action: 'idle', label: ACTIONS.idle.label, durationMs: null, startedAt: now, reason };
  }

  tick(now = Date.now()) {
    if (this.config.actionPaused || isWithinSilentHours(this.config, now)) {
      if (this.currentAction !== 'idle') {
        return this._goIdle(now, this.config.actionPaused ? 'paused' : 'silent');
      }
      if (now >= this.nextActionAt) this.nextActionAt = now + 30000;
      return null;
    }
    if (this.currentAction !== 'idle' && now >= this.currentEndsAt) {
      return this._goIdle(now, 'finished');
    }
    if (this.currentAction === 'idle' && now >= this.nextActionAt) {
      const picked = this.pickNext(now);
      return this.startAction(picked, now, { reason: 'scheduled' });
    }
    return null;
  }

  notifyInteraction(now = Date.now()) {
    this.lastInteractionAt = now;
  }
}

module.exports = { ACTIONS, BehaviorEngine, getDuration, pickWeighted };
