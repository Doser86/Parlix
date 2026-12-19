'use strict';

// Preload for the local Appearance window only. Messenger's pages never get this API.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('parlixSettings', {
  get: () => ipcRenderer.invoke('parlix:appearance-get'),
  set: (values) => ipcRenderer.invoke('parlix:appearance-set', values),
  reset: () => ipcRenderer.invoke('parlix:appearance-reset'),
  resetColumns: () => ipcRenderer.invoke('parlix:columns-reset'),
  testNotification: () => ipcRenderer.invoke('parlix:test-notification'),
});
