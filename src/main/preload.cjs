'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('A callback is required.');
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(`scriptmind:${channel}`, listener);
  return () => ipcRenderer.removeListener(`scriptmind:${channel}`, listener);
}

contextBridge.exposeInMainWorld('scriptMind', {
  platform: process.platform,
  listDocuments: () => ipcRenderer.invoke('scriptmind:list'),
  loadDocument: id => ipcRenderer.invoke('scriptmind:load', id),
  saveDocument: document => ipcRenderer.invoke('scriptmind:save', document),
  removeDocument: id => ipcRenderer.invoke('scriptmind:remove', id),
  importDocument: () => ipcRenderer.invoke('scriptmind:import'),
  exportDocument: (document, format) => ipcRenderer.invoke('scriptmind:export', document, format),
  exportPdf: (html, title) => ipcRenderer.invoke('scriptmind:export-pdf', html, title),
  revealLibrary: () => ipcRenderer.invoke('scriptmind:reveal-library'),
  revealExport: file => ipcRenderer.invoke('scriptmind:reveal-export', file),
  onCommand: callback => subscribe('command', callback),
  onBeforeClose: callback => {
    const unsubscribe = subscribe('before-close', callback);
    ipcRenderer.send('scriptmind:listening-for-close');
    return unsubscribe;
  },
  readyToClose: (id, ok) => ipcRenderer.send('scriptmind:ready-to-close', id, ok),
});
