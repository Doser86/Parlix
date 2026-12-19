'use strict';

// Updates come from this project's GitHub Releases. electron-updater downloads the new
// version in the background and checks its SHA-512 hash against latest*.yml from the
// same release before installing.
//   Linux:   AppImage (replaced in place) and .deb (installed via the password prompt)
//   Windows: NSIS installer, installed silently on restart
//   macOS:   automatic install needs an Apple Developer signature, which Parlix does not
//            have yet, so macOS gets a notification and a link to the download page.

const fs = require('node:fs');
const path = require('node:path');
const { app, dialog, shell, Notification } = require('electron');

const RELEASES_URL = 'https://github.com/Doser86/Parlix/releases/latest';
const CHECK_EVERY_MS = 60 * 60 * 1000; // every hour
const STALE_MS = 20 * 60 * 1000; // also check when the window is opened, at most every 20 min
let lastCheck = 0;

// Small log in ~/.config/Parlix/update.log so update problems can be diagnosed.
function log(...parts) {
  try {
    const file = path.join(app.getPath('userData'), 'update.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 200 * 1024) fs.renameSync(file, file + '.old');
    fs.appendFileSync(file, `${new Date().toISOString()} ${parts.map(String).join(' ')}\n`);
  } catch {
    /* ignore */
  }
}
const logger = { info: (m) => log('INFO', m), warn: (m) => log('WARN', m), error: (m) => log('ERROR', m), debug: () => {} };

function notify(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
  } catch {
    /* ignore */
  }
}

let autoUpdater = null;
let state = { status: 'idle', version: null };
let onChange = () => {};
let getWindow = () => null;
let manualCheck = false;

function set(status, version = state.version) {
  state = { status, version };
  onChange(state);
}

const NOTIFY_ONLY = process.platform === 'darwin';

function supported() {
  return app.isPackaged;
}

async function promptDownload(version) {
  const { response } = await dialog.showMessageBox(getWindow(), {
    type: 'info',
    buttons: ['Senere', 'Åpne nedlastingssiden'],
    defaultId: 1,
    cancelId: 0,
    title: 'Ny versjon',
    message: `Parlix ${version} er tilgjengelig.`,
    detail: 'Last ned og installer den nye versjonen fra GitHub.',
  });
  if (response === 1) shell.openExternal(RELEASES_URL);
}

async function promptRestart(version) {
  const { response } = await dialog.showMessageBox(getWindow(), {
    type: 'info',
    buttons: ['Senere', 'Start på nytt nå'],
    defaultId: 1,
    cancelId: 0,
    title: 'Oppdatering klar',
    message: `Parlix ${version} er lastet ned.`,
    detail: 'Start Parlix på nytt for å ta i bruk den nye versjonen.',
  });
  if (response === 1) install();
}

function install() {
  if (!autoUpdater || state.status !== 'downloaded') return;
  app.removeAllListeners('window-all-closed');
  autoUpdater.quitAndInstall(false, true);
}

function init(opts) {
  onChange = opts.onChange || onChange;
  getWindow = opts.getWindow || getWindow;
  if (!supported()) return;

  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.logger = logger;
  log('INFO', `Parlix ${app.getVersion()} started, updates from GitHub Releases`);
  autoUpdater.autoDownload = !NOTIFY_ONLY;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  autoUpdater.on('checking-for-update', () => set('checking'));
  autoUpdater.on('update-available', (info) => {
    manualCheck = false;
    if (NOTIFY_ONLY) {
      const isNew = state.version !== info.version || state.status !== 'available';
      set('available', info.version);
      if (isNew) {
        notify('Ny versjon av Parlix', `Parlix ${info.version} er klar til nedlasting.`);
        promptDownload(info.version);
      }
      return;
    }
    set('downloading', info.version);
    notify('Ny versjon av Parlix', `Laster ned ${info.version} i bakgrunnen. Du får beskjed når den er klar.`);
  });
  autoUpdater.on('download-progress', () => {
    if (state.status !== 'downloading') set('downloading');
  });
  autoUpdater.on('update-not-available', async () => {
    set('idle');
    if (manualCheck) {
      manualCheck = false;
      await dialog.showMessageBox(getWindow(), {
        type: 'info',
        title: 'Ingen oppdatering',
        message: `Du har nyeste versjon (${app.getVersion()}).`,
      });
    }
  });
  autoUpdater.on('update-downloaded', (info) => {
    manualCheck = false;
    set('downloaded', info.version);
    promptRestart(info.version);
  });
  autoUpdater.on('error', async (err) => {
    console.error('Update error:', err?.message || err);
    log('ERROR', err?.stack || err?.message || err);
    const wasManual = manualCheck;
    manualCheck = false;
    // If a new version was found but could not be installed automatically
    // (for example a .deb without a password prompt), point to the download page.
    if (state.version && state.status === 'downloading') {
      set('available', state.version);
    } else {
      set('idle');
    }
    if (wasManual || state.status === 'available') {
      const { response } = await dialog.showMessageBox(getWindow(), {
        type: 'warning',
        buttons: ['Lukk', 'Åpne nedlastingssiden'],
        defaultId: 1,
        cancelId: 0,
        title: 'Oppdatering',
        message:
          state.status === 'available'
            ? `Parlix ${state.version} er tilgjengelig, men kunne ikke installeres automatisk.`
            : 'Kunne ikke se etter oppdateringer.',
        detail: 'Du kan laste ned den nye versjonen fra GitHub.',
      });
      if (response === 1) shell.openExternal(RELEASES_URL);
    }
  });

  setTimeout(check, 10 * 1000);
  setInterval(check, CHECK_EVERY_MS);
}

function check() {
  if (!autoUpdater || state.status === 'downloading' || state.status === 'downloaded') return;
  if (NOTIFY_ONLY && state.status === 'available') return;
  lastCheck = Date.now();
  autoUpdater.checkForUpdates().catch(() => {});
}

// Called when the window is shown or focused.
function checkIfStale() {
  if (Date.now() - lastCheck > STALE_MS) check();
}

function checkNow() {
  if (!autoUpdater) {
    shell.openExternal(RELEASES_URL);
    return;
  }
  if (state.status === 'downloaded') return promptRestart(state.version);
  if (state.status === 'available') return promptDownload(state.version);
  manualCheck = true;
  lastCheck = Date.now();
  autoUpdater.checkForUpdates().catch(() => {});
}

function menuItems() {
  switch (state.status) {
    case 'downloaded':
      return [{ label: `Start på nytt for å oppdatere til ${state.version}`, click: install }];
    case 'downloading':
      return [{ label: `Laster ned ${state.version || 'oppdatering'} …`, enabled: false }];
    case 'available':
      return [
        { label: `Last ned Parlix ${state.version}`, click: () => shell.openExternal(RELEASES_URL) },
      ];
    case 'checking':
      return [{ label: 'Ser etter oppdateringer …', enabled: false }];
    default:
      return [{ label: 'Se etter oppdateringer', click: checkNow }];
  }
}

module.exports = { init, checkNow, checkIfStale, menuItems };
