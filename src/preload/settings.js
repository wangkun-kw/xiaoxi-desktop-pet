'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel) {
  return (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('settingsApi', {
  get: () => ipcRenderer.invoke('settings:get'),
  update: (patch) => ipcRenderer.invoke('settings:update', patch),
  openQuotesFolder: () => ipcRenderer.invoke('quotes:open-folder'),
  reloadQuotes: () => ipcRenderer.invoke('quotes:reload'),
  resetPosition: () => ipcRenderer.invoke('pet:reset-position'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  getUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  onStats: subscribe('settings:stats'),
  onConfig: subscribe('settings:config'),
  onUpdateStatus: subscribe('settings:update-status'),
});
