'use strict';

// Updates come from this project's GitHub Releases. electron-updater downloads the new
// version in the background and checks its SHA-512 hash against latest-linux.yml from
// the same release before installing. Supported: AppImage (replaced in place) and .deb
// (installed through the system's password prompt).

const { app, dialog, shell } = require('electron');

const RELEASES_URL = 'https://github.com/Doser86/Parlix/releases/latest';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000; // every 6 hours

let autoUpdater = null;
let state = { status: 'idle', version: null };
let onChange = () => {};
let getWindow = () => null;
let manualCheck = false;

function set(status, version = state.version) {
  state = { status, version };
  onChange(state);
}

function supported() {
  // Updates only work in a packaged AppImage or .deb install.
  return app.isPackaged && (process.env.APPIMAGE || process.platform === 'linux');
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
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  autoUpdater.on('checking-for-update', () => set('checking'));
  autoUpdater.on('update-available', (info) => set('downloading', info.version));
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

  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 10 * 1000);
  setInterval(check, CHECK_EVERY_MS);
}

function checkNow() {
  if (!autoUpdater) {
    shell.openExternal(RELEASES_URL);
    return;
  }
  if (state.status === 'downloaded') return promptRestart(state.version);
  manualCheck = true;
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

module.exports = { init, checkNow, menuItems };
