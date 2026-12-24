'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  screen,
  shell,
  nativeImage,
  dialog,
} = require('electron');
const { autoUpdater } = require('electron-updater');
const {
  DEFAULT_CONFIG,
  mergeConfig,
  computeWindowSize,
  clampToWorkArea,
} = require('./config');
const { ACTIONS, BehaviorEngine } = require('./behavior');
const { QuoteStore } = require('./quotes');
const { Dispatcher } = require('./dispatcher');

const ROOT = path.join(__dirname, '..', '..');
const APP_ID = 'com.wangkun.xiaoxi.pet';
const PET_HTML = path.join(__dirname, '..', 'renderer', 'pet.html');
const SETTINGS_HTML = path.join(__dirname, '..', 'renderer', 'settings.html');

let configStore = null;
let config = { ...DEFAULT_CONFIG };
let quotes = null;
let dispatcher = null;
let engine = null;
let petWindow = null;
let settingsWindow = null;
let tray = null;
let schedulerTimer = null;
let dragState = null;
let dragTimer = null;
let inertiaTimer = null;
let lastClickAt = 0;
let clickStreak = 0;
let isQuitting = false;
let updateCheckBusy = false;
let updateDownloadBusy = false;
let updateDownloadedInfo = null;
let updateStatus = { state: 'idle', message: '尚未检查更新' };
let lastUpdateErrorAt = 0;

const LATEST_RELEASE_URL = 'https://github.com/wangkun-kw/xiaoxi-desktop-pet/releases/latest';

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.setName('小汐桌宠');
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

function logError(error) {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'main.log'),
      `[${new Date().toISOString()}] ${error && error.stack ? error.stack : String(error)}\n`,
      'utf8',
    );
  } catch {
    // never let logging crash the pet
  }
}

class ConfigStore {
  constructor(file) {
    this.file = file;
    this.data = this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.file)) {
        return mergeConfig(DEFAULT_CONFIG, JSON.parse(fs.readFileSync(this.file, 'utf8')));
      }
    } catch (error) {
      logError(error);
    }
    return { ...DEFAULT_CONFIG };
  }

  get() {
    return this.data;
  }

  set(patch) {
    this.data = mergeConfig(this.data, patch);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (error) {
      logError(error);
    }
    return this.data;
  }
}

function visualConfig() {
  return {
    petHeight: config.petHeight,
    soundEnabled: config.soundEnabled,
    showSource: config.showSource,
    bubbleDurationMs: config.bubbleDurationMs,
  };
}

function currentActionEvent() {
  const remaining = Number.isFinite(engine.currentEndsAt)
    ? Math.max(0, engine.currentEndsAt - Date.now())
    : null;
  return {
    type: 'action',
    action: engine.currentAction,
    label: ACTIONS[engine.currentAction]?.label || '',
    durationMs: remaining,
    startedAt: engine.currentStartedAt,
    reason: 'sync',
  };
}

function defaultPosition(width, height) {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - width - 18, y: wa.y + wa.height - height - 10 };
}

function resolveInitialBounds() {
  const size = computeWindowSize(config.petHeight);
  const raw = config.position || defaultPosition(size.width, size.height);
  const display = screen.getDisplayNearestPoint({
    x: raw.x + size.width / 2,
    y: raw.y + size.height / 2,
  });
  const pos = clampToWorkArea(raw.x, raw.y, size.width, size.height, display.workArea);
  return { ...size, ...pos };
}

function sendToPet(channel, payload) {
  if (petWindow && !petWindow.isDestroyed()) petWindow.webContents.send(channel, payload);
}

function applyAlwaysOnTop() {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (config.alwaysOnTop) petWindow.setAlwaysOnTop(true, 'screen-saver');
  else petWindow.setAlwaysOnTop(false);
}

function applyAutoLaunch() {
  try {
    if (!app.isPackaged) return;
    const exePath = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    app.setLoginItemSettings({ openAtLogin: config.autoLaunch, path: exePath });
  } catch (error) {
    logError(error);
  }
}

function createPetWindow() {
  const bounds = resolveInitialBounds();
  petWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    useContentSize: true,
    transparent: true,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: config.alwaysOnTop,
    hasShadow: false,
    backgroundColor: '#00000000',
    show: false,
    focusable: false,
    icon: path.join(ROOT, 'assets', 'tray', 'tray@2x.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'pet.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  applyAlwaysOnTop();
  petWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  petWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  petWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  petWindow.once('ready-to-show', () => {
    if (!petWindow || petWindow.isDestroyed()) return;
    petWindow.showInactive();
    petWindow.setIgnoreMouseEvents(true, { forward: true });
  });
  petWindow.on('closed', () => {
    petWindow = null;
  });
  petWindow.loadFile(PET_HTML);
}

function openSettings() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 600,
    height: 800,
    minWidth: 480,
    minHeight: 560,
    title: '小汐桌宠 · 设置',
    icon: path.join(ROOT, 'assets', 'tray', 'tray@2x.png'),
    backgroundColor: '#f2f8fe',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  settingsWindow.once('ready-to-show', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.show();
  });
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
  settingsWindow.loadFile(SETTINGS_HTML);
}

function petIsVisible() {
  return Boolean(petWindow && !petWindow.isDestroyed() && petWindow.isVisible());
}

function togglePetVisibility() {
  if (!petWindow || petWindow.isDestroyed()) return;
  if (petWindow.isVisible()) petWindow.hide();
  else petWindow.showInactive();
  refreshTrayMenu();
}

function showPet() {
  if (!petWindow || petWindow.isDestroyed()) return;
  petWindow.showInactive();
  refreshTrayMenu();
}

function triggerAction(action) {
  if (!engine) return;
  const event = engine.forceAction(action, Date.now());
  if (event) sendToPet('pet:action', event);
}

function buildContextMenu() {
  const actionItems = Object.entries(ACTIONS).map(([id, def]) => ({
    label: def.label,
    click: () => triggerAction(id),
  }));
  return Menu.buildFromTemplate([
    { label: '小汐今天做什么？', submenu: actionItems },
    { type: 'separator' },
    { label: '设置…', click: openSettings },
    { label: '检查更新…', click: () => { checkForUpdates().catch(logError); } },
    { label: '台词文件夹…', click: () => openQuotesFolder() },
    { type: 'separator' },
    { label: '隐藏小汐', click: togglePetVisibility },
    { label: '退出', click: quitApp },
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  const actionItems = Object.entries(ACTIONS).map(([id, def]) => ({
    label: def.label,
    click: () => triggerAction(id),
  }));
  const menu = Menu.buildFromTemplate([
    { label: petIsVisible() ? '隐藏小汐' : '显示小汐', click: togglePetVisibility },
    { label: '让她做点什么', submenu: actionItems },
    { type: 'separator' },
    { label: '设置…', click: openSettings },
    { label: '检查更新…', click: () => { checkForUpdates().catch(logError); } },
    { label: '台词文件夹…', click: () => openQuotesFolder() },
    { label: '静音（打鼾音效）', type: 'checkbox', checked: !config.soundEnabled, click: (item) => updateConfig({ soundEnabled: !item.checked }) },
    { label: '暂停随机动作', type: 'checkbox', checked: config.actionPaused, click: (item) => updateConfig({ actionPaused: item.checked }) },
    { label: '开机自启', type: 'checkbox', checked: config.autoLaunch, click: (item) => updateConfig({ autoLaunch: item.checked }) },
    { type: 'separator' },
    { label: '退出', click: quitApp },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'tray', 'tray.png'));
  tray = new Tray(icon);
  tray.setToolTip('小汐桌宠');
  tray.on('click', togglePetVisibility);
  tray.on('double-click', openSettings);
  refreshTrayMenu();
}

function notifySettings() {
  if (!settingsWindow || settingsWindow.isDestroyed()) return;
  settingsWindow.webContents.send('settings:config', config);
  settingsWindow.webContents.send('settings:stats', quotes.stats());
}

function applyPetSize() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const old = petWindow.getBounds();
  const size = computeWindowSize(config.petHeight);
  if (old.width === size.width && old.height === size.height) return;
  const nx = old.x + Math.round((old.width - size.width) / 2);
  const ny = old.y + (old.height - size.height);
  const display = screen.getDisplayNearestPoint({ x: nx + size.width / 2, y: ny + size.height / 2 });
  const pos = clampToWorkArea(nx, ny, size.width, size.height, display.workArea);
  petWindow.setBounds({ x: pos.x, y: pos.y, width: size.width, height: size.height });
  config = configStore.set({ position: pos });
}

function updateConfig(patch) {
  const safe = {};
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    if (key === 'position') continue;
    if (patch && Object.prototype.hasOwnProperty.call(patch, key)) safe[key] = patch[key];
  }
  const oldHeight = config.petHeight;
  config = configStore.set(safe);
  if (engine) engine.setConfig(config);
  if (oldHeight !== config.petHeight) applyPetSize();
  applyAlwaysOnTop();
  applyAutoLaunch();
  sendToPet('pet:config', visualConfig());
  refreshTrayMenu();
  notifySettings();
  return { config, stats: quotes ? quotes.stats() : null };
}

async function openQuotesFolder() {
  try {
    const error = await shell.openPath(quotes.userDir);
    if (error) logError(new Error(error));
    return !error;
  } catch (error) {
    logError(error);
    return false;
  }
}

function resetPosition() {
  if (!petWindow || petWindow.isDestroyed()) return { config };
  const size = computeWindowSize(config.petHeight);
  const pos = defaultPosition(size.width, size.height);
  petWindow.setBounds({ ...pos, width: size.width, height: size.height });
  config = configStore.set({ position: pos });
  sendToPet('pet:config', visualConfig());
  notifySettings();
  return { config };
}

function savePetPosition() {
  if (!petWindow || petWindow.isDestroyed()) return;
  const b = petWindow.getBounds();
  config = configStore.set({ position: { x: b.x, y: b.y } });
}

function cancelInertia() {
  if (inertiaTimer) clearInterval(inertiaTimer);
  inertiaTimer = null;
}

function finishDrag() {
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = null;
  const state = dragState;
  dragState = null;
  if (!state || !state.dragging || !petWindow || petWindow.isDestroyed()) return;
  const vx = Math.max(-2.4, Math.min(2.4, state.vx));
  const vy = Math.max(-2.4, Math.min(2.4, state.vy));
  if (Math.hypot(vx, vy) < 0.03) {
    savePetPosition();
    sendToPet('pet:drag-state', false);
    return;
  }
  let x = petWindow.getX();
  let y = petWindow.getY();
  const bounds = petWindow.getBounds();
  let vxNow = vx;
  let vyNow = vy;
  const startedAt = Date.now();
  inertiaTimer = setInterval(() => {
    if (!petWindow || petWindow.isDestroyed()) {
      cancelInertia();
      return;
    }
    const step = 16;
    x += vxNow * step;
    y += vyNow * step;
    vxNow *= 0.86;
    vyNow *= 0.86;
    const display = screen.getDisplayNearestPoint({
      x: Math.round(x + bounds.width / 2),
      y: Math.round(y + bounds.height / 2),
    });
    const clamped = clampToWorkArea(x, y, bounds.width, bounds.height, display.workArea);
    if (clamped.x !== Math.round(x)) vxNow = 0;
    if (clamped.y !== Math.round(y)) vyNow = 0;
    x = clamped.x;
    y = clamped.y;
    petWindow.setPosition(Math.round(x), Math.round(y), false);
    if (Math.hypot(vxNow, vyNow) < 0.03 || Date.now() - startedAt > 1300) {
      cancelInertia();
      savePetPosition();
      sendToPet('pet:drag-state', false);
    }
  }, 16);
}

function dragTick() {
  if (!dragState || !petWindow || petWindow.isDestroyed()) return;
  const cursor = screen.getCursorScreenPoint();
  const now = Date.now();
  const dt = Math.max(1, now - dragState.lastTime);
  if (!dragState.dragging) {
    const moved = Math.hypot(cursor.x - dragState.startX, cursor.y - dragState.startY);
    if (moved >= 4) {
      dragState.dragging = true;
      sendToPet('pet:drag-state', true);
    }
  }
  if (dragState.dragging) {
    const dx = cursor.x - dragState.lastX;
    const dy = cursor.y - dragState.lastY;
    dragState.vx = dragState.vx * 0.55 + (dx / dt) * 0.45;
    dragState.vy = dragState.vy * 0.55 + (dy / dt) * 0.45;
    const x = Math.round(cursor.x - dragState.offsetX);
    const y = Math.round(cursor.y - dragState.offsetY);
    const bounds = petWindow.getBounds();
    if (bounds.x !== x || bounds.y !== y) petWindow.setPosition(x, y, false);
  }
  dragState.lastX = cursor.x;
  dragState.lastY = cursor.y;
  dragState.lastTime = now;
}

function beginDrag(payload) {
  if (!petWindow || petWindow.isDestroyed()) return;
  cancelInertia();
  const cursor = screen.getCursorScreenPoint();
  dragState = {
    offsetX: Number(payload && payload.offsetX) || 0,
    offsetY: Number(payload && payload.offsetY) || 0,
    startX: cursor.x,
    startY: cursor.y,
    lastX: cursor.x,
    lastY: cursor.y,
    lastTime: Date.now(),
    vx: 0,
    vy: 0,
    dragging: false,
  };
  if (petWindow.setIgnoreMouseEvents) petWindow.setIgnoreMouseEvents(false);
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = setInterval(dragTick, 16);
}

function handlePetClick() {
  if (!dispatcher || !engine) return null;
  const now = Date.now();
  clickStreak = now - lastClickAt <= 1800 ? clickStreak + 1 : 1;
  lastClickAt = now;
  engine.notifyInteraction(now);
  const result = dispatcher.pick({ now, rapidClicks: clickStreak });
  if (clickStreak >= 3) clickStreak = 0;
  if (result && result.action && engine.currentAction !== 'work') {
    const duration = result.action === 'dance' ? 8000 : undefined;
    const event = engine.forceAction(result.action, now, duration);
    if (event) sendToPet('pet:action', event);
  }
  return result;
}

function startScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(() => {
    const event = engine.tick(Date.now());
    if (event) sendToPet('pet:action', event);
  }, 1000);
}

function quitApp() {
  isQuitting = true;
  app.quit();
}

function isPortableBuild() {
  return Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
}

function getUpdateStatus() {
  return {
    ...updateStatus,
    currentVersion: app.getVersion(),
    portable: isPortableBuild(),
  };
}

function setUpdateStatus(patch) {
  updateStatus = { ...updateStatus, ...patch };
  if (process.env.XIAOXI_SMOKE_UPDATE_OUT) {
    try {
      fs.writeFileSync(process.env.XIAOXI_SMOKE_UPDATE_OUT, JSON.stringify(getUpdateStatus(), null, 2));
    } catch (error) {
      logError(error);
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings:update-status', getUpdateStatus());
  }
  if (tray) {
    tray.setToolTip(
      updateStatus.state === 'downloading'
        ? `小汐桌宠 · 正在下载更新 ${updateStatus.percent || 0}%`
        : '小汐桌宠',
    );
  }
}

function reportUpdateError(error) {
  const now = Date.now();
  updateCheckBusy = false;
  updateDownloadBusy = false;
  const message = error && error.message ? String(error.message) : String(error);
  setUpdateStatus({ state: 'error', message: `更新失败：${message}` });
  logError(error);
  if (now - lastUpdateErrorAt < 2000) return;
  lastUpdateErrorAt = now;
  dialog.showMessageBox({
    type: 'error',
    title: '更新失败',
    message: '检查或下载更新失败',
    detail: `${message}\n\n请确认网络可以访问 GitHub，然后稍后重试。`,
    buttons: ['好的'],
  }).catch(() => {});
}

function installDownloadedUpdate() {
  if (!updateDownloadedInfo) return false;
  try {
    isQuitting = true;
    setUpdateStatus({ state: 'installing', message: '正在安装更新并退出…' });
    autoUpdater.quitAndInstall(true, true);
    return true;
  } catch (error) {
    isQuitting = false;
    reportUpdateError(error);
    return false;
  }
}

async function downloadAvailableUpdate() {
  if (updateDownloadBusy) return;
  updateDownloadBusy = true;
  setUpdateStatus({ state: 'downloading', percent: 0, message: '正在准备下载更新…' });
  try {
    await autoUpdater.downloadUpdate();
  } catch (error) {
    reportUpdateError(error);
  }
}

function setupAutoUpdater() {
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('checking-for-update', () => {
    updateCheckBusy = true;
    setUpdateStatus({ state: 'checking', message: '正在检查最新版本…' });
  });
  autoUpdater.on('update-available', async (info) => {
    updateCheckBusy = false;
    setUpdateStatus({
      state: 'available',
      version: info.version,
      message: `发现新版本 v${info.version}`,
    });
    try {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: '发现新版本',
        message: `发现新版本 v${info.version}`,
        detail: '是否现在下载更新？',
        buttons: ['下载并安装', '稍后'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) await downloadAvailableUpdate();
    } catch (error) {
      reportUpdateError(error);
    }
  });
  autoUpdater.on('update-not-available', async () => {
    updateCheckBusy = false;
    setUpdateStatus({
      state: 'not-available',
      message: `当前已是最新版本 v${app.getVersion()}`,
    });
    try {
      await dialog.showMessageBox({
        type: 'info',
        title: '检查更新',
        message: '当前已是最新版本',
        detail: `已安装 v${app.getVersion()}，无需更新。`,
        buttons: ['好的'],
      });
    } catch {
      // ignore dialog errors
    }
  });
  autoUpdater.on('download-progress', (progress) => {
    updateDownloadBusy = true;
    updateDownloadedInfo = null;
    const percent = Math.round(progress.percent || 0);
    setUpdateStatus({
      state: 'downloading',
      percent,
      message: `正在下载更新 ${percent}%`,
    });
  });
  autoUpdater.on('update-downloaded', async (info) => {
    updateDownloadBusy = false;
    updateDownloadedInfo = info;
    setUpdateStatus({
      state: 'downloaded',
      version: info.version,
      message: `更新 v${info.version} 已下载`,
    });
    try {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        title: '更新已就绪',
        message: `新版本 v${info.version} 已下载完成`,
        detail: '现在退出并安装更新吗？安装过程中可能会请求管理员权限。',
        buttons: ['立即安装并重启', '稍后'],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) installDownloadedUpdate();
    } catch (error) {
      reportUpdateError(error);
    }
  });
  autoUpdater.on('error', (error) => {
    reportUpdateError(error);
  });
}

async function checkForUpdates() {
  if (isPortableBuild()) {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: '便携版更新',
      message: '便携版不支持自动覆盖更新',
      detail: '会自动打开 GitHub Releases 最新版页面，下载新的便携版替换当前文件即可。',
      buttons: ['打开下载页面', '取消'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      shell.openExternal(LATEST_RELEASE_URL).catch(logError);
    }
    return getUpdateStatus();
  }
  if (!app.isPackaged) {
    setUpdateStatus({ state: 'dev', message: '开发模式下不检查更新' });
    await dialog.showMessageBox({
      type: 'info',
      title: '检查更新',
      message: '开发模式下不检查更新',
      detail: '请使用打包后的安装版测试更新功能。',
      buttons: ['好的'],
    });
    return getUpdateStatus();
  }
  if (updateDownloadedInfo) {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      title: '更新已下载',
      message: `新版本 v${updateDownloadedInfo.version} 已下载完成`,
      detail: '是否现在退出并安装更新？',
      buttons: ['立即安装并重启', '稍后'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) installDownloadedUpdate();
    return getUpdateStatus();
  }
  if (updateCheckBusy || updateDownloadBusy) return getUpdateStatus();
  updateCheckBusy = true;
  setUpdateStatus({ state: 'checking', message: '正在检查最新版本…' });
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    reportUpdateError(error);
  }
  return getUpdateStatus();
}

function registerIpc() {
  ipcMain.on('pet:ready', (event) => {
    if (!petWindow || event.sender !== petWindow.webContents) return;
    event.sender.send('pet:init', { config: visualConfig(), action: currentActionEvent() });
  });
  ipcMain.on('pet:set-ignore', (event, ignore) => {
    if (!petWindow || event.sender !== petWindow.webContents) return;
    petWindow.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
  });
  ipcMain.on('pet:drag-begin', (event, payload) => {
    if (!petWindow || event.sender !== petWindow.webContents) return;
    beginDrag(payload);
  });
  ipcMain.on('pet:drag-end', (event) => {
    if (!petWindow || event.sender !== petWindow.webContents) return;
    finishDrag();
  });
  ipcMain.handle('pet:clicked', (event) => {
    if (!petWindow || event.sender !== petWindow.webContents) return null;
    return handlePetClick();
  });
  ipcMain.on('pet:context-menu', (event) => {
    if (!petWindow || event.sender !== petWindow.webContents) return;
    buildContextMenu().popup({ window: petWindow });
  });
  ipcMain.handle('settings:get', () => ({
    config,
    stats: quotes.stats(),
    currentAction: engine.currentAction,
    version: app.getVersion(),
    dataDir: app.getPath('userData'),
    quotesDir: quotes.userDir,
    updateStatus: getUpdateStatus(),
  }));
  ipcMain.handle('settings:update', (_event, patch) => updateConfig(patch));
  ipcMain.handle('quotes:open-folder', () => openQuotesFolder());
  ipcMain.handle('quotes:reload', () => {
    quotes.reload();
    return quotes.stats();
  });
  ipcMain.handle('pet:reset-position', () => resetPosition());
  ipcMain.handle('update:get-status', () => getUpdateStatus());
  ipcMain.handle('update:check', () => checkForUpdates());
}

function setupSmoke() {
  const out = process.env.XIAOXI_SMOKE_CAPTURE;
  petWindow.webContents.once('did-finish-load', () => {
    const action = process.env.XIAOXI_SMOKE_ACTION;
    if (action) setTimeout(() => triggerAction(action), 350);
    if (process.env.XIAOXI_SMOKE_BUBBLE === '1') {
      setTimeout(() => {
        const quote = dispatcher.pick({ now: Date.now(), rapidClicks: 0 });
        if (quote) sendToPet('pet:quote', quote);
      }, 500);
    }
    setTimeout(async () => {
      try {
        const image = await petWindow.webContents.capturePage();
        fs.writeFileSync(out, image.toPNG());
      } catch (error) {
        logError(error);
      } finally {
        isQuitting = true;
        app.quit();
      }
    }, action || process.env.XIAOXI_SMOKE_BUBBLE === '1' ? 1900 : 1200);
  });
}

async function initApp() {
  await app.whenReady();
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  configStore = new ConfigStore(path.join(userData, 'config.json'));
  config = configStore.get();
  quotes = new QuoteStore({
    builtinDir: path.join(ROOT, 'content', 'quotes'),
    userDir: path.join(userData, 'quotes'),
    templateDir: path.join(ROOT, 'quotes'),
    onReload: () => {
      if (settingsWindow && !settingsWindow.isDestroyed()) {
        settingsWindow.webContents.send('settings:stats', quotes.stats());
      }
    },
    onError: logError,
  });
  quotes.init();
  dispatcher = new Dispatcher({
    getCatalog: () => quotes.getState(),
    getConfig: () => config,
  });
  engine = new BehaviorEngine({ config });
  setupAutoUpdater();
  registerIpc();
  createPetWindow();
  createTray();
  startScheduler();
  applyAutoLaunch();
  if (process.env.XIAOXI_SMOKE_CAPTURE) setupSmoke();
  if (process.env.XIAOXI_SMOKE_UPDATE === '1') {
    setTimeout(() => { checkForUpdates().catch(logError); }, 600);
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showPet());
  app.on('before-quit', () => {
    isQuitting = true;
    if (schedulerTimer) clearInterval(schedulerTimer);
    if (dragTimer) clearInterval(dragTimer);
    cancelInertia();
    if (quotes) quotes.close();
  });
  app.on('window-all-closed', () => {
    // Keep running in the tray until the user explicitly quits.
    if (isQuitting) app.quit();
  });
  app.on('activate', () => showPet());
  initApp().catch((error) => {
    logError(error);
    app.quit();
  });
}
