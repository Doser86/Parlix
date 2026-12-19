'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  shell,
  session,
  ipcMain,
} = require('electron');

const APP_NAME = 'Parlix';
const ASSETS = path.join(__dirname, '..', 'assets');

// Hosts that belong to the chat service and may load inside the app.
const INTERNAL_HOSTS = [
  'facebook.com',
  'messenger.com',
  'fbcdn.net',
  'fbsbx.com',
  'facebook.net',
];

const START_URLS = {
  facebook: 'https://www.facebook.com/messages/',
  messenger: 'https://www.messenger.com/',
};

app.setName(APP_NAME);

// Present a plain Chrome user agent; the service may treat unknown browsers differently.
app.userAgentFallback = app.userAgentFallback
  .replace(/\s?Electron\/\S+/i, '')
  .replace(new RegExp(`\\s?${APP_NAME}\\/\\S+`, 'i'), '');

// ---------- settings ----------

const settingsFile = path.join(app.getPath('userData'), 'settings.json');
const defaults = {
  startPage: 'facebook',
  closeToTray: true,
  startHidden: false,
  bounds: { width: 1100, height: 800 },
};

function loadSettings() {
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    return { ...defaults };
  }
}

let settings = loadSettings();

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
    fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  } catch (err) {
    console.error('Could not save settings:', err);
  }
}

// ---------- helpers ----------

function isInternal(url) {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:') return false;
    return INTERNAL_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function openExternal(url) {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
      shell.openExternal(url);
    }
  } catch {
    /* ignore malformed urls */
  }
}

// Unwrap link-tracking redirects such as l.facebook.com/l.php?u=...
function unwrapRedirect(url) {
  try {
    const u = new URL(url);
    if (/^l(m)?\.(facebook|messenger)\.com$/.test(u.hostname) && u.searchParams.get('u')) {
      return u.searchParams.get('u');
    }
  } catch {
    /* ignore */
  }
  return url;
}

// ---------- window, tray ----------

let mainWindow = null;
let tray = null;
let unread = 0;
let quitting = false;

function trayImage(hasUnread) {
  const file = hasUnread ? 'tray-unread.png' : 'tray.png';
  return nativeImage.createFromPath(path.join(ASSETS, file));
}

function showWindow() {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function toggleWindow() {
  if (!mainWindow) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide();
  else showWindow();
}

function setUnread(count) {
  if (count === unread) return;
  unread = count;
  if (tray) {
    tray.setImage(trayImage(count > 0));
    tray.setToolTip(count > 0 ? `${APP_NAME} (${count})` : APP_NAME);
  }
  app.setBadgeCount(count);
}

function parseUnread(title) {
  const m = /^\((\d+)\)/.exec(title || '');
  return m ? Number(m[1]) : 0;
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Vis Parlix', click: showWindow },
    { type: 'separator' },
    {
      label: 'Startside',
      submenu: [
        {
          label: 'facebook.com/messages',
          type: 'radio',
          checked: settings.startPage === 'facebook',
          click: () => setStartPage('facebook'),
        },
        {
          label: 'messenger.com',
          type: 'radio',
          checked: settings.startPage === 'messenger',
          click: () => setStartPage('messenger'),
        },
      ],
    },
    {
      label: 'Lukk til systemstatusfeltet',
      type: 'checkbox',
      checked: settings.closeToTray,
      click: (item) => {
        settings.closeToTray = item.checked;
        saveSettings();
      },
    },
    {
      label: 'Start skjult',
      type: 'checkbox',
      checked: settings.startHidden,
      click: (item) => {
        settings.startHidden = item.checked;
        saveSettings();
      },
    },
    { type: 'separator' },
    { label: 'Last inn på nytt', click: () => mainWindow && mainWindow.webContents.reload() },
    { label: 'Avslutt', click: quit },
  ]);
}

function setStartPage(key) {
  settings.startPage = key;
  saveSettings();
  if (mainWindow) mainWindow.loadURL(START_URLS[key]);
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  tray = new Tray(trayImage(false));
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', toggleWindow);
}

function buildAppMenu() {
  const template = [
    {
      label: 'Fil',
      submenu: [
        { label: 'Lukk vindu', accelerator: 'CmdOrCtrl+W', click: () => mainWindow && mainWindow.close() },
        { label: 'Avslutt', accelerator: 'CmdOrCtrl+Q', click: quit },
      ],
    },
    {
      label: 'Rediger',
      submenu: [
        { role: 'undo', label: 'Angre' },
        { role: 'redo', label: 'Gjør om' },
        { type: 'separator' },
        { role: 'cut', label: 'Klipp ut' },
        { role: 'copy', label: 'Kopier' },
        { role: 'paste', label: 'Lim inn' },
        { role: 'selectAll', label: 'Merk alt' },
      ],
    },
    {
      label: 'Vis',
      submenu: [
        { role: 'reload', label: 'Last inn på nytt' },
        { role: 'forceReload', label: 'Tving ny innlasting' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Faktisk størrelse' },
        { role: 'zoomIn', label: 'Zoom inn' },
        { role: 'zoomOut', label: 'Zoom ut' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Fullskjerm' },
        { role: 'toggleDevTools', label: 'Utviklerverktøy' },
      ],
    },
    {
      label: 'Hjelp',
      submenu: [
        {
          label: 'Om Parlix',
          click: () => openExternal('https://github.com/Doser86/Parlix'),
        },
        {
          label: 'Rapporter en feil',
          click: () => openExternal('https://github.com/Doser86/Parlix/issues'),
        },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

function wireWebContents(contents) {
  // Links that open a new window: keep call/popup windows from the service inside the
  // app, send everything else to the user's default browser.
  contents.setWindowOpenHandler(({ url }) => {
    const target = unwrapRedirect(url);
    if (isInternal(target)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          icon: path.join(ASSETS, 'icon.png'),
          webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            sandbox: true,
            spellcheck: true,
          },
        },
      };
    }
    openExternal(target);
    return { action: 'deny' };
  });

  contents.on('will-navigate', (event, url) => {
    if (!isInternal(url)) {
      event.preventDefault();
      openExternal(unwrapRedirect(url));
    }
  });
}

function createWindow() {
  const { bounds } = settings;
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 400,
    minHeight: 500,
    show: false,
    autoHideMenuBar: true,
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
    },
  });

  mainWindow.on('page-title-updated', (event, title) => {
    event.preventDefault();
    const count = parseUnread(title);
    setUnread(count);
    mainWindow.setTitle(count > 0 ? `(${count}) ${APP_NAME}` : APP_NAME);
  });

  mainWindow.once('ready-to-show', () => {
    if (!settings.startHidden) mainWindow.show();
  });

  const rememberBounds = () => {
    if (!mainWindow.isMaximized() && !mainWindow.isMinimized() && !mainWindow.isFullScreen()) {
      settings.bounds = mainWindow.getBounds();
    }
  };
  mainWindow.on('resize', rememberBounds);
  mainWindow.on('move', rememberBounds);

  mainWindow.on('close', (event) => {
    saveSettings();
    if (!quitting && settings.closeToTray && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(START_URLS[settings.startPage] || START_URLS.facebook);
}

function quit() {
  quitting = true;
  app.quit();
}

function setupPermissions() {
  const allowed = new Set([
    'notifications',
    'media',
    'mediaKeySystem',
    'clipboard-sanitized-write',
    'fullscreen',
    'display-capture',
  ]);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && isInternal(details.requestingUrl || wc.getURL()));
  });
  ses.setPermissionCheckHandler((wc, permission, origin) => {
    return allowed.has(permission) && isInternal(origin);
  });
  ses.setSpellCheckerLanguages(['nb', 'en-US'].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));

  // Screen sharing in calls: offer the first screen.
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      const { desktopCapturer } = require('electron');
      desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
        callback(sources.length ? { video: sources[0] } : {});
      });
    },
    { useSystemPicker: true },
  );
}

// ---------- app lifecycle ----------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  ipcMain.on('parlix:notification-click', showWindow);

  app.whenReady().then(() => {
    Menu.setApplicationMenu(buildAppMenu());
    setupPermissions();
    createTray();
    createWindow();
  });

  app.on('web-contents-created', (_event, contents) => {
    // Block <webview> and apply the same link rules to the main window and any popups.
    contents.on('will-attach-webview', (event) => event.preventDefault());
    if (contents.getType() === 'window') wireWebContents(contents);
  });

  app.on('before-quit', () => {
    quitting = true;
    saveSettings();
  });

  app.on('window-all-closed', () => {
    // Keep running in the tray unless the user quits.
    if (!settings.closeToTray) app.quit();
  });
}
