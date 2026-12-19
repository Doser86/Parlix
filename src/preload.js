'use strict';

// Runs sandboxed before the page loads. It wraps the page's Notification API so that
// clicking a desktop notification brings the Parlix window to the front.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('__parlix', {
  focus: () => ipcRenderer.send('parlix:notification-click'),
});

webFrame.executeJavaScript(`
  (() => {
    const Native = window.Notification;
    if (!Native || Native.__parlixWrapped) return;
    class ParlixNotification extends Native {
      constructor(title, options) {
        super(title, options);
        this.addEventListener('click', () => {
          try { window.__parlix.focus(); } catch (e) {}
        });
      }
      static get permission() { return Native.permission; }
      static requestPermission(cb) { return Native.requestPermission(cb); }
    }
    ParlixNotification.__parlixWrapped = true;
    window.Notification = ParlixNotification;
  })();
`);
