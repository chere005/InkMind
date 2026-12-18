'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(`kinomind:${channel}`, listener);
  return () => ipcRenderer.removeListener(`kinomind:${channel}`, listener);
}

contextBridge.exposeInMainWorld('kinoMind', {
  platform: process.platform,
  listDocuments: () => ipcRenderer.invoke('kinomind:list'),
  loadDocument: id => ipcRenderer.invoke('kinomind:load', id),
  saveDocument: document => ipcRenderer.invoke('kinomind:save', document),
  removeDocument: id => ipcRenderer.invoke('kinomind:remove', id),
  importDocument: () => ipcRenderer.invoke('kinomind:import'),
  exportDocument: (document, format) => ipcRenderer.invoke('kinomind:export', document, format),
  exportPdf: (html, title) => ipcRenderer.invoke('kinomind:export-pdf', html, title),
  revealLibrary: () => ipcRenderer.invoke('kinomind:reveal-library'),
  revealExport: file => ipcRenderer.invoke('kinomind:reveal-export', file),
  onCommand: callback => subscribe('command', callback),
  onBeforeClose: callback => {
    const unsubscribe = subscribe('before-close', callback);
    ipcRenderer.send('kinomind:listening-for-close');
    return unsubscribe;
  },
  readyToClose: (id, ok) => ipcRenderer.send('kinomind:ready-to-close', id, ok),
});
