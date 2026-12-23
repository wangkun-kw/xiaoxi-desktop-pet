'use strict';

/*
 * 小汐桌宠 · 设置页脚本
 * 仅使用 window.settingsApi（由 preload 暴露）；不依赖任何外部库或网络资源。
 *
 * API 约定：
 *   get()                    -> { config, stats, currentAction, version, dataDir, quotesDir }
 *   update(patch)            -> { config, stats }
 *   openQuotesFolder()       -> boolean
 *   reloadQuotes()           -> stats
 *   resetPosition()          -> { config }
 *   onStats(cb)              -> unsubscribe（可选）
 *   onConfig(cb)             -> unsubscribe（可选）
 */
(() => {
  const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
  const SAVE_DEBOUNCE_MS = 250;
  const PACK_KEYS = ['packOriginal', 'packAnimeGame', 'packMine'];
  const EDITABLE_KEYS = [
    'petHeight',
    'alwaysOnTop',
    'soundEnabled',
    'autoLaunch',
    'showSource',
    'actionPaused',
    'silentHoursEnabled',
    'silentStart',
    'silentEnd',
    'minGapSec',
    'maxGapSec',
    'packOriginal',
    'packAnimeGame',
    'packMine',
    'bubbleDurationMs',
  ];
  // 与 src/main/config.js 的 DEFAULT_CONFIG 保持一致；仅用于加载前占位与容错。
  const DEFAULTS = {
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
  };
  const REQUIRED_API_METHODS = ['get', 'update', 'openQuotesFolder', 'reloadQuotes', 'resetPosition'];
  const RANGE_OUTPUT_IDS = {
    petHeight: 'petHeightValue',
    bubbleDurationMs: 'bubbleDurationMsValue',
    minGapSec: 'minGapSecValue',
    maxGapSec: 'maxGapSecValue',
  };

  const state = {
    config: { ...DEFAULTS },
    saved: { ...DEFAULTS },
    stats: null,
    version: '',
    quotesDir: '',
    loaded: false,
    loading: false,
    apiReady: false,
    saving: false,
    savingPromise: null,
    saveQueued: false,
    saveTimer: null,
    lastSavedAt: 0,
    statusKind: 'idle',
    actionLock: false,
    alertKind: null,
    errorSignature: null,
    toastTimer: null,
    unsubs: [],
  };

  const refs = {};
  const controls = Object.create(null);
  const outputs = Object.create(null);

  /* ---------------- 基础工具 ---------------- */

  function $(id) {
    return document.getElementById(id);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function snapToStep(value, min, max, step, base) {
    const clamped = Math.min(max, Math.max(min, value));
    const snapped = base + Math.round((clamped - base) / step) * step;
    return Math.min(max, Math.max(min, snapped));
  }

  function cloneConfig(config) {
    return { ...config, position: config.position ? { ...config.position } : null };
  }

  function normalizeConfig(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const numberOr = (key, fallback) => {
      const n = Number(source[key]);
      return Number.isFinite(n) ? n : fallback;
    };
    const boolOr = (key) => (typeof source[key] === 'boolean' ? source[key] : DEFAULTS[key]);
    const timeOr = (key) => (TIME_RE.test(source[key]) ? source[key] : DEFAULTS[key]);

    const petHeight = snapToStep(Math.round(numberOr('petHeight', DEFAULTS.petHeight)), 140, 380, 4, 140);
    const minGapSec = snapToStep(Math.round(numberOr('minGapSec', DEFAULTS.minGapSec)), 10, 300, 5, 10);
    let maxGapSec = snapToStep(Math.round(numberOr('maxGapSec', DEFAULTS.maxGapSec)), 10, 600, 5, 10);
    if (maxGapSec < minGapSec) maxGapSec = minGapSec;
    const bubbleDurationMs = snapToStep(Math.round(numberOr('bubbleDurationMs', DEFAULTS.bubbleDurationMs)), 2000, 15000, 500, 2000);

    let position = null;
    const rawPosition = source.position;
    if (rawPosition && typeof rawPosition === 'object') {
      const x = Number(rawPosition.x);
      const y = Number(rawPosition.y);
      if (Number.isFinite(x) && Number.isFinite(y)) position = { x, y };
    }

    return {
      petHeight,
      alwaysOnTop: boolOr('alwaysOnTop'),
      soundEnabled: boolOr('soundEnabled'),
      autoLaunch: boolOr('autoLaunch'),
      showSource: boolOr('showSource'),
      actionPaused: boolOr('actionPaused'),
      silentHoursEnabled: boolOr('silentHoursEnabled'),
      silentStart: timeOr('silentStart'),
      silentEnd: timeOr('silentEnd'),
      minGapSec,
      maxGapSec,
      packOriginal: boolOr('packOriginal'),
      packAnimeGame: boolOr('packAnimeGame'),
      packMine: boolOr('packMine'),
      bubbleDurationMs,
      position,
    };
  }

  function normalizeStats(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const count = (value) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    };
    const errors = Array.isArray(source.errors)
      ? source.errors
          .filter((item) => item && typeof item === 'object')
          .map((item) => ({
            file: item.file !== undefined && item.file !== null && String(item.file) ? String(item.file) : '未知文件',
            message: item.message !== undefined && item.message !== null && String(item.message) ? String(item.message) : '未知错误',
          }))
      : [];
    const updatedAt = Number(source.updatedAt);
    return {
      original: count(source.original),
      animeGame: count(source.animeGame),
      mine: count(source.mine),
      errors,
      fileCount: count(source.fileCount),
      updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
    };
  }

  function diffConfig(current, saved) {
    const patch = {};
    for (const key of EDITABLE_KEYS) {
      if (!Object.is(current[key], saved[key])) patch[key] = current[key];
    }
    return patch;
  }

  function hasPendingChanges() {
    return Object.keys(diffConfig(state.config, state.saved)).length > 0;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatTime(date) {
    const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function formatClock(timestamp) {
    const d = new Date(timestamp);
    if (!Number.isFinite(d.getTime())) return '';
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function formatRangeValue(key, value) {
    if (key === 'petHeight') return `${value} px`;
    if (key === 'bubbleDurationMs') return `${(value / 1000).toFixed(1)} 秒`;
    return `${value} 秒`;
  }

  function formatRangeAria(key, value) {
    if (key === 'petHeight') return `${value} 像素`;
    if (key === 'bubbleDurationMs') return `${Number((value / 1000).toFixed(1))} 秒`;
    return `${value} 秒`;
  }

  function truncate(text, maxLength) {
    const value = String(text);
    return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
  }

  function errorMessage(error) {
    let message = '';
    if (error && typeof error === 'object' && 'message' in error) message = String(error.message || '');
    else if (typeof error === 'string') message = error;
    else if (error !== undefined && error !== null) message = String(error);
    message = message
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    return message || '未知错误';
  }

  function getApi() {
    const api = window.settingsApi;
    if (!api || typeof api !== 'object') return null;
    for (const name of REQUIRED_API_METHODS) {
      if (typeof api[name] !== 'function') return null;
    }
    return api;
  }

  function isLocked() {
    return !state.apiReady || !state.loaded || state.loading;
  }

  /* ---------------- DOM 引用 ---------------- */

  function cacheRefs() {
    refs.page = document.querySelector('.page');
    refs.saveStatus = $('saveStatus');
    refs.saveStatusText = $('saveStatusText');
    refs.version = $('version');
    refs.alertBanner = $('alertBanner');
    refs.alertText = $('alertText');
    refs.alertAction = $('alertAction');
    refs.packSummary = $('packSummary');
    refs.quotesMeta = $('quotesMeta');
    refs.quotesDir = $('quotesDir');
    refs.quoteErrors = $('quoteErrors');
    refs.quoteErrorsCount = $('quoteErrorsCount');
    refs.quoteErrorsList = $('quoteErrorsList');
    refs.silentTimes = $('silentTimes');
    refs.silentHint = $('silentHint');
    refs.packEmptyHint = $('packEmptyHint');
    refs.packOriginalCount = $('packOriginalCount');
    refs.packAnimeGameCount = $('packAnimeGameCount');
    refs.packMineCount = $('packMineCount');
    refs.openQuotesBtn = $('openQuotesBtn');
    refs.reloadQuotesBtn = $('reloadQuotesBtn');
    refs.resetPositionBtn = $('resetPositionBtn');
    refs.toastRegion = $('toastRegion');

    for (const key of EDITABLE_KEYS) {
      const el = $(key);
      if (el && el.tagName === 'INPUT') controls[key] = el;
    }
    for (const key of Object.keys(RANGE_OUTPUT_IDS)) {
      outputs[key] = $(RANGE_OUTPUT_IDS[key]);
    }
  }

  /* ---------------- 状态与表单同步 ---------------- */

  function setControlValue(key, value) {
    const el = controls[key];
    if (!el) return;
    if (el.type === 'checkbox') {
      const next = Boolean(value);
      if (el.checked !== next) el.checked = next;
    } else {
      const next = String(value);
      if (el.value !== next) el.value = next;
    }
  }

  function syncAllControls() {
    if (controls.maxGapSec) controls.maxGapSec.min = String(state.config.minGapSec);
    for (const key of EDITABLE_KEYS) setControlValue(key, state.config[key]);
    refreshDerivedUi();
  }

  function refreshDerivedUi() {
    refreshGapUi();
    refreshRangeUi();
    refreshSilentUi();
    refreshPackUi();
    refreshDisabledState();
  }

  function refreshGapUi() {
    if (controls.maxGapSec) controls.maxGapSec.min = String(state.config.minGapSec);
    setControlValue('minGapSec', state.config.minGapSec);
    setControlValue('maxGapSec', state.config.maxGapSec);
  }

  function refreshRangeUi() {
    for (const key of Object.keys(RANGE_OUTPUT_IDS)) {
      const el = controls[key];
      if (!el) continue;
      const out = outputs[key];
      const value = Number(state.config[key]);
      const min = Number(el.min);
      const max = Number(el.max);
      const ratio = max > min ? clamp((value - min) / (max - min), 0, 1) : 0;
      el.style.setProperty('--fill', `${(ratio * 100).toFixed(2)}%`);
      if (out) out.textContent = formatRangeValue(key, value);
      el.setAttribute('aria-valuetext', formatRangeAria(key, value));
    }
  }

  function refreshSilentUi() {
    const enabled = Boolean(state.config.silentHoursEnabled);
    const start = state.config.silentStart;
    const end = state.config.silentEnd;
    if (refs.silentTimes) refs.silentTimes.classList.toggle('is-off', !enabled);
    const hint = refs.silentHint;
    if (!hint) return;
    hint.classList.remove('is-warn');
    if (!enabled) {
      hint.textContent = '开启后，小汐在设定时段内不会主动切换随机动作；支持跨零点时段。';
    } else if (start === end) {
      hint.textContent = '开始与结束时间相同，静默时段不会生效，请调整时间。';
      hint.classList.add('is-warn');
    } else if (start > end) {
      hint.textContent = `安静时段：${start} 至次日 ${end}（跨零点），期间不主动切换随机动作。`;
    } else {
      hint.textContent = `安静时段：${start} 至 ${end}，期间不主动切换随机动作。`;
    }
  }

  function refreshPackUi() {
    if (!refs.packSummary) return;
    if (!state.loaded || !state.apiReady) {
      refs.packSummary.textContent = '—';
      if (refs.packEmptyHint) refs.packEmptyHint.hidden = true;
      return;
    }
    const enabled = PACK_KEYS.filter((key) => Boolean(state.config[key])).length;
    const summary = `已启用 ${enabled} / 3`;
    if (refs.packSummary.textContent !== summary) refs.packSummary.textContent = summary;
    if (refs.packEmptyHint) refs.packEmptyHint.hidden = enabled !== 0;
  }

  function refreshDisabledState() {
    const locked = isLocked();
    for (const key of EDITABLE_KEYS) {
      const el = controls[key];
      if (!el) continue;
      const silentOff = (key === 'silentStart' || key === 'silentEnd') && !state.config.silentHoursEnabled;
      const disabled = locked || silentOff;
      if (el.disabled !== disabled) el.disabled = disabled;
    }
    refreshActionButtons();
  }

  function refreshActionButtons() {
    const disabled = isLocked() || state.actionLock;
    for (const btn of [refs.openQuotesBtn, refs.reloadQuotesBtn, refs.resetPositionBtn]) {
      if (btn && btn.disabled !== disabled) btn.disabled = disabled;
    }
  }

  /* ---------------- 状态、提示与横幅 ---------------- */

  function setStatus(kind, message) {
    const unchanged = state.statusKind === kind && refs.saveStatusText && refs.saveStatusText.textContent === message;
    state.statusKind = kind;
    if (refs.saveStatus) refs.saveStatus.dataset.kind = kind;
    if (refs.saveStatusText && !unchanged) refs.saveStatusText.textContent = message;
  }

  function showIdleStatus() {
    if (state.lastSavedAt) setStatus('saved', `已保存 ${formatTime(new Date(state.lastSavedAt))}`);
    else setStatus('idle', '设置自动保存');
  }

  function showAlert(kind, message, actionLabel) {
    const label = actionLabel || '重试';
    const banner = refs.alertBanner;
    const unchanged =
      banner &&
      !banner.hidden &&
      state.alertKind === kind &&
      refs.alertText &&
      refs.alertText.textContent === message &&
      refs.alertAction &&
      refs.alertAction.textContent === label;
    state.alertKind = kind;
    if (!banner || unchanged) return;
    if (refs.alertText) refs.alertText.textContent = message;
    if (refs.alertAction) refs.alertAction.textContent = label;
    banner.hidden = false;
  }

  function clearAlert() {
    state.alertKind = null;
    if (refs.alertBanner) refs.alertBanner.hidden = true;
  }

  function clearAlertIf(kind) {
    if (state.alertKind === kind) clearAlert();
  }

  function showToast(message, tone) {
    const region = refs.toastRegion;
    if (!region) return;
    if (state.toastTimer !== null) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    region.textContent = '';
    const toast = document.createElement('div');
    toast.className = `toast toast--${tone === 'error' ? 'error' : 'success'}`;
    toast.textContent = message;
    region.appendChild(toast);
    // 强制一次布局，让入场过渡在 Chromium 中稳定触发。
    void toast.offsetWidth;
    toast.classList.add('is-visible');
    state.toastTimer = setTimeout(() => {
      state.toastTimer = null;
      toast.classList.remove('is-visible');
      setTimeout(() => {
        if (toast.parentNode === region) region.removeChild(toast);
      }, 240);
    }, 3400);
  }

  /* ---------------- 统计信息与错误列表 ---------------- */

  function updateStats(raw) {
    state.stats = normalizeStats(raw);
    renderStats();
  }

  function renderStats() {
    const stats = state.stats;
    if (!stats) {
      if (refs.packOriginalCount) refs.packOriginalCount.textContent = '—';
      if (refs.packAnimeGameCount) refs.packAnimeGameCount.textContent = '—';
      if (refs.packMineCount) refs.packMineCount.textContent = '—';
      if (refs.quotesMeta) refs.quotesMeta.textContent = '尚未读取';
      renderErrors([]);
      refreshPackUi();
      return;
    }
    if (refs.packOriginalCount) refs.packOriginalCount.textContent = String(stats.original);
    if (refs.packAnimeGameCount) refs.packAnimeGameCount.textContent = String(stats.animeGame);
    if (refs.packMineCount) refs.packMineCount.textContent = String(stats.mine);
    if (refs.quotesMeta) {
      const parts = [`共 ${stats.fileCount} 个文件`];
      if (stats.updatedAt > 0) {
        const clock = formatClock(stats.updatedAt);
        if (clock) parts.push(`更新于 ${clock}`);
      }
      refs.quotesMeta.textContent = parts.join(' · ');
    }
    renderErrors(stats.errors);
    refreshPackUi();
  }

  function renderErrors(errors) {
    const list = refs.quoteErrorsList;
    const box = refs.quoteErrors;
    const count = refs.quoteErrorsCount;
    const items = Array.isArray(errors) ? errors : [];
    // 相同错误列表不重复改写 DOM，避免 role="alert" 在保存等无关更新时反复播报。
    const signature = JSON.stringify(items.map((error) => [error.file, error.message]));
    if (signature === state.errorSignature) return;
    state.errorSignature = signature;
    if (list) list.textContent = '';
    if (items.length === 0) {
      if (box) box.hidden = true;
      if (count) count.textContent = '0';
      return;
    }
    for (const error of items) {
      if (!list) break;
      const item = document.createElement('li');
      item.className = 'error-item';
      const file = document.createElement('span');
      file.className = 'error-file';
      file.textContent = error.file;
      const message = document.createElement('span');
      message.className = 'error-message';
      message.textContent = error.message;
      item.appendChild(file);
      item.appendChild(message);
      list.appendChild(item);
    }
    if (count) count.textContent = String(items.length);
    if (box) box.hidden = false;
  }

  function renderVersion() {
    if (!refs.version) return;
    const raw = String(state.version || '').trim();
    refs.version.textContent = raw ? (/^v/i.test(raw) ? raw : `v${raw}`) : 'v1.0.0';
  }

  function renderQuotesDir() {
    if (!refs.quotesDir) return;
    const dir = String(state.quotesDir || '');
    refs.quotesDir.textContent = dir || '暂未获取到台词文件夹路径';
    if (dir) refs.quotesDir.title = dir;
    else refs.quotesDir.removeAttribute('title');
  }

  /* ---------------- 实时更新订阅 ---------------- */

  function unsubscribeLive() {
    while (state.unsubs.length) {
      const off = state.unsubs.pop();
      try {
        if (typeof off === 'function') off();
      } catch (error) {
        /* 可选订阅取消失败时忽略 */
      }
    }
  }

  function subscribeLive(api) {
    unsubscribeLive();
    if (typeof api.onStats === 'function') {
      try {
        const off = api.onStats((payload) => {
          const stats = payload && typeof payload === 'object' && payload.stats && typeof payload.stats === 'object' ? payload.stats : payload;
          if (stats && typeof stats === 'object' && state.loaded) updateStats(stats);
        });
        if (typeof off === 'function') state.unsubs.push(off);
      } catch (error) {
        /* onStats 是可选能力，不可用时忽略 */
      }
    }
    if (typeof api.onConfig === 'function') {
      try {
        const off = api.onConfig((payload) => {
          const config = payload && typeof payload === 'object' && payload.config && typeof payload.config === 'object' ? payload.config : payload;
          if (config && typeof config === 'object') handleLiveConfig(config);
        });
        if (typeof off === 'function') state.unsubs.push(off);
      } catch (error) {
        /* onConfig 是可选能力，不可用时忽略 */
      }
    }
  }

  function handleLiveConfig(raw) {
    if (!state.loaded || !state.apiReady) return;
    const previousSaved = state.saved;
    const nextSaved = normalizeConfig({ ...previousSaved, ...raw });
    // 本窗口里尚未保存的编辑优先，不被外部广播覆盖。
    const locallyTouched = new Set(Object.keys(diffConfig(state.config, previousSaved)));
    for (const key of EDITABLE_KEYS) {
      if (!locallyTouched.has(key)) state.config[key] = nextSaved[key];
    }
    state.config.position = nextSaved.position;
    state.saved = nextSaved;
    syncAllControls();
  }

  /* ---------------- 保存流程 ---------------- */

  function scheduleSave() {
    if (state.saveTimer !== null) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      state.saveTimer = null;
      flushSave();
    }, SAVE_DEBOUNCE_MS);
  }

  function flushSave() {
    if (state.saveTimer !== null) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    if (!state.apiReady || !state.loaded) return Promise.resolve(false);
    if (state.saving) {
      state.saveQueued = true;
      return state.savingPromise || Promise.resolve(false);
    }
    const patch = diffConfig(state.config, state.saved);
    const keys = Object.keys(patch);
    if (keys.length === 0) {
      if (state.statusKind === 'pending' || state.statusKind === 'saving') showIdleStatus();
      return Promise.resolve(true);
    }
    const api = getApi();
    if (!api) return Promise.resolve(false);

    state.saving = true;
    state.saveQueued = false;
    setStatus('saving', '正在保存…');
    const sentValues = { ...patch };

    const run = async () => {
      let ok = false;
      try {
        const result = await api.update(patch);
        const returnedConfig = result && result.config && typeof result.config === 'object' ? result.config : null;
        const nextSaved = normalizeConfig(returnedConfig ? { ...state.saved, ...returnedConfig } : { ...state.saved, ...patch });

        // 请求期间没有被再次改动的字段，以主进程返回的净化结果为准。
        for (const key of keys) {
          if (Object.is(state.config[key], sentValues[key])) state.config[key] = nextSaved[key];
        }
        const pendingBeforeSync = new Set(Object.keys(diffConfig(state.config, state.saved)));
        for (const key of EDITABLE_KEYS) {
          if (!keys.includes(key) && !pendingBeforeSync.has(key)) state.config[key] = nextSaved[key];
        }
        state.config.position = nextSaved.position;
        state.saved = nextSaved;

        if (result && result.stats && typeof result.stats === 'object') updateStats(result.stats);

        const remaining = new Set(Object.keys(diffConfig(state.config, state.saved)));
        // 仍在编辑中的控件保持不动，避免光标或拖动被重置。
        for (const key of EDITABLE_KEYS) {
          if (!remaining.has(key)) setControlValue(key, state.config[key]);
        }
        refreshDerivedUi();

        state.lastSavedAt = Date.now();
        clearAlertIf('save');
        if (remaining.size === 0) setStatus('saved', `已保存 ${formatTime(new Date(state.lastSavedAt))}`);
        else setStatus('saving', '正在保存…');
        ok = true;
      } catch (error) {
        const message = errorMessage(error);
        setStatus('error', `保存失败：${truncate(message, 100)}`);
        showAlert('save', `保存失败：${message}。更改还没有写入，可以点击重试。`, '重试保存');
        ok = false;
      } finally {
        state.saving = false;
        state.savingPromise = null;
        if (ok && state.saveQueued && hasPendingChanges()) {
          state.saveQueued = false;
          if (state.saveTimer === null) scheduleSave();
        } else if (!ok) {
          state.saveQueued = false;
        }
      }
      return ok;
    };

    const promise = run();
    state.savingPromise = promise;
    return promise;
  }

  async function ensureSaved() {
    if (state.saveTimer !== null) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (state.saving && state.savingPromise) {
        await state.savingPromise;
        continue;
      }
      if (!hasPendingChanges()) return true;
      if (!state.apiReady || !state.loaded) return false;
      const ok = await flushSave();
      if (!ok && hasPendingChanges()) return false;
    }
    return !hasPendingChanges() && !state.saving;
  }

  /* ---------------- 用户编辑处理 ---------------- */

  function handleControlEvent(event) {
    const el = event.target;
    if (!el || el.tagName !== 'INPUT' || !el.id) return;
    const key = el.id;
    if (!Object.prototype.hasOwnProperty.call(controls, key) || controls[key] !== el) return;
    if (!state.loaded || !state.apiReady || state.loading) return;

    if (el.type === 'checkbox') {
      const next = Boolean(el.checked);
      if (state.config[key] === next) return;
      state.config[key] = next;
      commitLocalEdit();
      return;
    }

    if (el.type === 'time') {
      const value = String(el.value || '');
      if (!TIME_RE.test(value)) {
        // 输入到一半的非法时间不保存；失焦/确认时还原为上一个有效值。
        if (event.type === 'change') el.value = String(state.config[key]);
        return;
      }
      if (state.config[key] === value) return;
      state.config[key] = value;
      commitLocalEdit();
      return;
    }

    if (el.type === 'range') {
      const raw = Number(el.value);
      if (!Number.isFinite(raw)) return;
      if (key === 'minGapSec' || key === 'maxGapSec') {
        const changed = applyGapValue(key, raw);
        if (changed) commitLocalEdit();
        else refreshDerivedUi();
        return;
      }
      let next;
      if (key === 'petHeight') next = snapToStep(Math.round(raw), 140, 380, 4, 140);
      else if (key === 'bubbleDurationMs') next = snapToStep(Math.round(raw), 2000, 15000, 500, 2000);
      else return;
      if (Number(el.value) !== next) el.value = String(next);
      if (state.config[key] === next) return;
      state.config[key] = next;
      commitLocalEdit();
    }
  }

  function applyGapValue(key, raw) {
    const prevMin = state.config.minGapSec;
    const prevMax = state.config.maxGapSec;
    if (key === 'minGapSec') {
      const nextMin = snapToStep(Math.round(raw), 10, 300, 5, 10);
      state.config.minGapSec = nextMin;
      if (state.config.maxGapSec < nextMin) state.config.maxGapSec = nextMin;
    } else {
      let nextMax = snapToStep(Math.round(raw), 10, 600, 5, 10);
      if (nextMax < state.config.minGapSec) nextMax = state.config.minGapSec;
      state.config.maxGapSec = nextMax;
    }
    return state.config.minGapSec !== prevMin || state.config.maxGapSec !== prevMax;
  }

  function commitLocalEdit() {
    syncAllControls();
    setStatus('pending', '正在保存…');
    scheduleSave();
  }

  /* ---------------- 按钮操作 ---------------- */

  async function runAction(button, label, task) {
    if (state.actionLock) return;
    state.actionLock = true;
    if (button) {
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
    }
    refreshActionButtons();
    try {
      await task();
    } catch (error) {
      const message = errorMessage(error);
      setStatus('error', `${label}失败：${truncate(message, 100)}`);
      showToast(`${label}失败：${message}`, 'error');
    } finally {
      if (button) {
        button.classList.remove('is-busy');
        button.removeAttribute('aria-busy');
      }
      state.actionLock = false;
      refreshActionButtons();
    }
  }

  function handleOpenQuotes() {
    const api = getApi();
    if (!api) return;
    return runAction(refs.openQuotesBtn, '打开台词文件夹', async () => {
      if (!(await ensureSaved())) {
        showToast('设置尚未保存，请先处理保存问题', 'error');
        return;
      }
      const opened = await api.openQuotesFolder();
      if (opened === false) throw new Error('请检查台词文件夹路径是否存在或是否被占用');
      showToast('已打开台词文件夹');
    });
  }

  function handleReloadQuotes() {
    const api = getApi();
    if (!api) return;
    return runAction(refs.reloadQuotesBtn, '重新加载台词', async () => {
      if (!(await ensureSaved())) {
        showToast('设置尚未保存，请先处理保存问题', 'error');
        return;
      }
      const result = await api.reloadQuotes();
      const nextStats = result && typeof result === 'object' && result.stats && typeof result.stats === 'object' ? result.stats : result;
      if (nextStats && typeof nextStats === 'object') updateStats(nextStats);
      const errorCount = state.stats ? state.stats.errors.length : 0;
      if (errorCount > 0) {
        setStatus('error', `已重新加载，但有 ${errorCount} 个台词文件读取失败`);
        showToast(`已重新加载，但有 ${errorCount} 个台词文件读取失败`, 'error');
      } else {
        state.lastSavedAt = Date.now();
        setStatus('saved', `已保存 ${formatTime(new Date(state.lastSavedAt))}`);
        showToast('台词已重新加载');
      }
    });
  }

  function handleResetPosition() {
    const api = getApi();
    if (!api) return;
    return runAction(refs.resetPositionBtn, '回到右下角', async () => {
      if (!(await ensureSaved())) {
        showToast('设置尚未保存，请先处理保存问题', 'error');
        return;
      }
      const result = await api.resetPosition();
      const returned = result && result.config && typeof result.config === 'object' ? result.config : null;
      if (returned) {
        const previousSaved = state.saved;
        const nextSaved = normalizeConfig({ ...previousSaved, ...returned });
        const pendingKeys = new Set(Object.keys(diffConfig(state.config, previousSaved)));
        for (const key of EDITABLE_KEYS) {
          if (!pendingKeys.has(key)) state.config[key] = nextSaved[key];
        }
        state.config.position = nextSaved.position;
        state.saved = nextSaved;
        if (!state.saving) syncAllControls();
      }
      state.lastSavedAt = Date.now();
      setStatus('saved', `已保存 ${formatTime(new Date(state.lastSavedAt))}`);
      showToast('小汐已回到桌面右下角');
    });
  }

  function handleAlertAction() {
    if (state.alertKind === 'service' || state.alertKind === 'load') {
      loadSettings();
      return;
    }
    if (state.alertKind === 'save') {
      clearAlert();
      if (hasPendingChanges() && !state.saving) {
        setStatus('saving', '正在保存…');
        flushSave();
      } else {
        showIdleStatus();
      }
    }
  }

  function handlePageHide() {
    unsubscribeLive();
    if (state.saveTimer !== null) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
    }
    if (!state.apiReady || !state.loaded) return;
    const patch = diffConfig(state.config, state.saved);
    if (Object.keys(patch).length === 0) return;
    const api = getApi();
    if (!api) return;
    try {
      // 关闭窗口时尽力把尚未落盘的修改发出去；失败也不阻塞关闭。
      const pending = api.update(patch);
      if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    } catch (error) {
      /* 忽略关闭阶段的错误 */
    }
  }

  /* ---------------- 加载 ---------------- */

  function markUnavailable() {
    state.stats = null;
    state.quotesDir = '';
    renderStats();
    if (refs.quotesDir) {
      refs.quotesDir.textContent = '设置服务不可用，暂时无法读取台词文件夹路径。';
      refs.quotesDir.removeAttribute('title');
    }
  }

  async function loadSettings() {
    if (state.loading) return;
    state.loading = true;
    state.loaded = false;
    state.apiReady = false;
    unsubscribeLive();
    state.stats = null;
    renderStats();
    refreshDisabledState();
    setStatus('pending', '正在读取设置…');

    const api = getApi();
    if (!api) {
      state.loading = false;
      markUnavailable();
      showAlert('service', '无法连接设置服务。请关闭设置窗口后从托盘菜单重新打开；若仍然失败，请重启小汐桌宠。', '重新检测');
      setStatus('error', '设置服务不可用');
      refreshDisabledState();
      return;
    }

    try {
      const data = await api.get();
      if (!data || typeof data !== 'object') throw new Error('设置服务返回了无效数据');
      state.version = typeof data.version === 'string' ? data.version : '';
      state.quotesDir = typeof data.quotesDir === 'string' ? data.quotesDir : '';
      state.loaded = true;
      state.apiReady = true;
      state.loading = false;
      const next = normalizeConfig(data.config);
      state.saved = next;
      state.config = cloneConfig(next);
      state.lastSavedAt = 0;
      updateStats(data.stats && typeof data.stats === 'object' ? data.stats : {});
      renderVersion();
      renderQuotesDir();
      syncAllControls();
      clearAlert();
      setStatus('idle', '设置自动保存');
      subscribeLive(api);
    } catch (error) {
      state.loading = false;
      state.loaded = false;
      state.apiReady = false;
      markUnavailable();
      const message = errorMessage(error);
      showAlert('load', `读取设置失败：${message}`, '重试');
      setStatus('error', `读取失败：${truncate(message, 90)}`);
      refreshDisabledState();
    }
  }

  /* ---------------- 初始化 ---------------- */

  function bindEvents() {
    if (refs.page) {
      refs.page.addEventListener('input', handleControlEvent);
      refs.page.addEventListener('change', handleControlEvent);
    }
    if (refs.alertAction) refs.alertAction.addEventListener('click', handleAlertAction);
    if (refs.openQuotesBtn) refs.openQuotesBtn.addEventListener('click', handleOpenQuotes);
    if (refs.reloadQuotesBtn) refs.reloadQuotesBtn.addEventListener('click', handleReloadQuotes);
    if (refs.resetPositionBtn) refs.resetPositionBtn.addEventListener('click', handleResetPosition);
    window.addEventListener('pagehide', handlePageHide);
  }

  function boot() {
    cacheRefs();
    bindEvents();
    refreshDisabledState();
    loadSettings();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
