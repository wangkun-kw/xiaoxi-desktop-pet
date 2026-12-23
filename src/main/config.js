'use strict';

const DEFAULT_CONFIG = Object.freeze({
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

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function normalizePosition(value) {
  if (!value || typeof value !== 'object') return null;
  const x = numericOr(value.x, NaN);
  const y = numericOr(value.y, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x: Math.round(clamp(x, -100000, 100000)), y: Math.round(clamp(y, -100000, 100000)) };
}

function numericOr(value, fallback) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeConfig(input = {}, base = DEFAULT_CONFIG) {
  const source = input && typeof input === 'object' ? input : {};
  const merged = { ...base, ...source };
  const petHeight = Math.round(clamp(numericOr(merged.petHeight, base.petHeight), 140, 380));
  const minGapSec = Math.round(clamp(numericOr(merged.minGapSec, base.minGapSec), 10, 300));
  const maxGapSec = Math.round(clamp(numericOr(merged.maxGapSec, Math.max(minGapSec, base.maxGapSec)), minGapSec, 600));
  const bool = (key) => (typeof merged[key] === 'boolean' ? merged[key] : base[key]);
  return {
    petHeight,
    alwaysOnTop: bool('alwaysOnTop'),
    soundEnabled: bool('soundEnabled'),
    autoLaunch: bool('autoLaunch'),
    showSource: bool('showSource'),
    actionPaused: bool('actionPaused'),
    silentHoursEnabled: bool('silentHoursEnabled'),
    silentStart: TIME_RE.test(merged.silentStart) ? merged.silentStart : base.silentStart,
    silentEnd: TIME_RE.test(merged.silentEnd) ? merged.silentEnd : base.silentEnd,
    minGapSec,
    maxGapSec: Math.max(minGapSec, maxGapSec),
    packOriginal: bool('packOriginal'),
    packAnimeGame: bool('packAnimeGame'),
    packMine: bool('packMine'),
    bubbleDurationMs: Math.round(clamp(numericOr(merged.bubbleDurationMs, base.bubbleDurationMs), 2000, 15000)),
    position: normalizePosition(source.position !== undefined ? source.position : base.position),
  };
}

function mergeConfig(base, patch) {
  return sanitizeConfig({ ...base, ...patch }, DEFAULT_CONFIG);
}

function computeWindowSize(petHeight) {
  const h = Math.round(clamp(Number(petHeight) || DEFAULT_CONFIG.petHeight, 140, 380));
  const petWidth = Math.round(h * (1664 / 2464));
  return {
    petHeight: h,
    petWidth,
    width: Math.max(300, petWidth + 96),
    height: h + 126,
  };
}

function clampToWorkArea(x, y, width, height, workArea) {
  const maxX = workArea.x + workArea.width - width;
  const maxY = workArea.y + workArea.height - height;
  return {
    x: Math.round(maxX < workArea.x ? workArea.x : clamp(x, workArea.x, maxX)),
    y: Math.round(maxY < workArea.y ? workArea.y : clamp(y, workArea.y, maxY)),
  };
}

function minutesOfDay(time) {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + m;
}

function isWithinSilentHours(config, now = Date.now()) {
  if (!config.silentHoursEnabled) return false;
  const start = minutesOfDay(config.silentStart);
  const end = minutesOfDay(config.silentEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return false;
  const d = new Date(now);
  const current = d.getHours() * 60 + d.getMinutes();
  return start < end ? current >= start && current < end : current >= start || current < end;
}

module.exports = {
  DEFAULT_CONFIG,
  sanitizeConfig,
  mergeConfig,
  computeWindowSize,
  clampToWorkArea,
  normalizePosition,
  isWithinSilentHours,
};
