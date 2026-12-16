'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(`inkmind:${channel}`, listener);
  return () => ipcRenderer.removeListener(`inkmind:${channel}`, listener);
}

contextBridge.exposeInMainWorld('scriptMind', {
  platform: process.platform,
  listDocuments: () => ipcRenderer.invoke('inkmind:list'),
  loadDocument: id => ipcRenderer.invoke('inkmind:load', id),
  saveDocument: document => ipcRenderer.invoke('inkmind:save', document),
  removeDocument: id => ipcRenderer.invoke('inkmind:remove', id),
  importDocument: () => ipcRenderer.invoke('inkmind:import'),
  exportDocument: (document, format) => ipcRenderer.invoke('inkmind:export', document, format),
  exportPdf: (html, title) => ipcRenderer.invoke('inkmind:export-pdf', html, title),
  revealLibrary: () => ipcRenderer.invoke('inkmind:reveal-library'),
  revealExport: file => ipcRenderer.invoke('inkmind:reveal-export', file),
  onCommand: callback => subscribe('command', callback),
  onBeforeClose: callback => {
    const unsubscribe = subscribe('before-close', callback);
    ipcRenderer.send('inkmind:listening-for-close');
    return unsubscribe;
  },
  readyToClose: (id, ok) => ipcRenderer.send('inkmind:ready-to-close', id, ok),
});
