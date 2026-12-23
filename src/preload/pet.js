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

contextBridge.exposeInMainWorld('petApi', {
  ready: () => ipcRenderer.send('pet:ready'),
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:set-ignore', Boolean(ignore)),
  dragBegin: (payload) => ipcRenderer.send('pet:drag-begin', payload),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  clicked: () => ipcRenderer.invoke('pet:clicked'),
  contextMenu: () => ipcRenderer.send('pet:context-menu'),
  onInit: subscribe('pet:init'),
  onAction: subscribe('pet:action'),
  onConfig: subscribe('pet:config'),
  onDragState: subscribe('pet:drag-state'),
  onQuote: subscribe('pet:quote'),
});
