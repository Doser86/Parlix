'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  dialog,
  Notification,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  shell,
  session,
  ipcMain,
  nativeTheme,
} = require('electron');
const updater = require('./updater');
const contextMenu = require('./context-menu');
const autostart = require('./autostart');

const APP_NAME = 'Parlix';
const ASSETS = path.join(__dirname, '..', 'assets');

// Only these sites may be shown as a page inside the app or receive permissions
// (notifications, microphone, camera). Content hosts such as fbcdn.net and fbsbx.com
// are deliberately left out: they serve user-uploaded files, so a link to one must
// never open as a page with app privileges. They still load as images and media
// inside Messenger, because these rules only apply to page navigation.
const INTERNAL_HOSTS = ['facebook.com', 'messenger.com'];

const START_URLS = {
  facebook: 'https://www.facebook.com/messages/',
  messenger: 'https://www.messenger.com/',
};

app.setName(APP_NAME);
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
// Windows needs this for notifications to show the right name and icon.
if (IS_WIN) app.setAppUserModelId('io.github.doser86.parlix');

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
  // Appearance
  theme: 'system', // 'system' | 'light' | 'dark'
  zoom: 1,
  hideFacebookHeader: false,
  customCss: '',
  // Columns
  resizableColumns: true,
  showInfoPanel: true,
  messengerOnly: true,
  notifications: true,
  notificationSound: true,
  notificationPreview: true,
};

// Settings the Settings window may read and change. Each has a validator.
const MAX_CSS = 20000;
const bool = (v) => (typeof v === 'boolean' ? v : undefined);
const VALIDATORS = {
  theme: (v) => (['system', 'light', 'dark'].includes(v) ? v : undefined),
  zoom: (v) => {
    const z = Number(v);
    return Number.isFinite(z) ? Math.min(1.6, Math.max(0.7, Math.round(z * 100) / 100)) : undefined;
  },
  hideFacebookHeader: bool,
  customCss: (v) => (typeof v === 'string' ? v.slice(0, MAX_CSS) : undefined),
  closeToTray: bool,
  startHidden: bool,
  resizableColumns: bool,
  showInfoPanel: bool,
  messengerOnly: bool,
  notifications: bool,
  notificationSound: bool,
  notificationPreview: bool,
  startPage: (v) => (v === 'facebook' || v === 'messenger' ? v : undefined),
};
const PREF_KEYS = Object.keys(VALIDATORS);

// Hides Facebook's top navigation bar on facebook.com/messages. Facebook may change
// its markup at any time, so this can stop working without notice.
const HIDE_HEADER_CSS = `
  div[role="banner"] { display: none !important; }
  :root { --header-height: 0px !important; }
`;

function loadSettings() {
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) };
  } catch {
    return { ...defaults };
  }
}

let settings = loadSettings();
for (const k of PREF_KEYS) {
  const v = VALIDATORS[k](settings[k]);
  settings[k] = v === undefined ? defaults[k] : v;
}
// The "hide menu bar" option (0.2.x) was removed: the menu bar is always shown.
delete settings.showMenuBar;

// Apply validated values from the Settings window (unknown keys are ignored).
function updatePrefs(values) {
  for (const k of PREF_KEYS) {
    if (!(k in values)) continue;
    const v = VALIDATORS[k](values[k]);
    if (v !== undefined) settings[k] = v;
  }
}

function prefs() {
  return {
    ...Object.fromEntries(PREF_KEYS.map((k) => [k, settings[k]])),
    autostart: autostart.isEnabled(),
    autostartSupported: autostart.supported(),
    version: app.getVersion(),
  };
}

function layoutSettings() {
  return { resizableColumns: settings.resizableColumns, showInfoPanel: settings.showInfoPanel };
}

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

// ---------- appearance ----------

const insertedCss = new WeakMap(); // webContents -> [keys]

async function applyAppearanceTo(contents) {
  if (!contents || contents.isDestroyed()) return;
  const url = contents.getURL();
  if (!isInternal(url)) return;

  contents.setZoomFactor(settings.zoom);

  for (const key of insertedCss.get(contents) || []) {
    contents.removeInsertedCSS(key).catch(() => {});
  }
  const keys = [];
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* ignore */
  }
  if (settings.hideFacebookHeader && (host === 'facebook.com' || host.endsWith('.facebook.com'))) {
    keys.push(await contents.insertCSS(HIDE_HEADER_CSS, { cssOrigin: 'user' }));
  }
  if (settings.customCss.trim()) {
    keys.push(await contents.insertCSS(settings.customCss, { cssOrigin: 'user' }));
  }
  insertedCss.set(contents, keys);
}

function applyAppearanceEverywhere() {
  nativeTheme.themeSource = settings.theme;
  for (const w of BrowserWindow.getAllWindows()) applyAppearanceTo(w.webContents);
}

function setZoom(z) {
  updatePrefs({ zoom: z });
  saveSettings();
  applyAppearanceEverywhere();
}

// Push changed settings out to every part of the app.
function settingsChanged() {
  saveSettings();
  applyAppearanceEverywhere();
  for (const w of BrowserWindow.getAllWindows()) {
    if (w !== settingsWindow) w.webContents.send('parlix:layout-settings', layoutSettings());
  }
  refreshMenus();
}

let settingsWindow = null;

function openSettings() {
  if (settingsWindow) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    title: 'Innstillinger – Parlix',
    width: 560,
    height: 820,
    minWidth: 440,
    minHeight: 500,
    parent: mainWindow || undefined,
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  settingsWindow.setMenu(null);
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

function fromSettingsWindow(event) {
  return settingsWindow && !settingsWindow.isDestroyed() && event.sender === settingsWindow.webContents;
}

ipcMain.handle('parlix:appearance-get', (event) => (fromSettingsWindow(event) ? prefs() : null));
ipcMain.handle('parlix:appearance-set', (event, values) => {
  if (!fromSettingsWindow(event) || !values || typeof values !== 'object') return prefs();
  if (typeof values.autostart === 'boolean') autostart.setEnabled(values.autostart);
  updatePrefs(values);
  settingsChanged();
  return prefs();
});
ipcMain.handle('parlix:appearance-reset', (event) => {
  if (!fromSettingsWindow(event)) return prefs();
  for (const k of ['theme', 'zoom', 'hideFacebookHeader', 'customCss', 'resizableColumns', 'showInfoPanel']) {
    settings[k] = defaults[k];
  }
  settingsChanged();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('parlix:layout-reset');
  return prefs();
});
ipcMain.handle('parlix:columns-reset', (event) => {
  if (fromSettingsWindow(event)) resetColumns();
});
// Read-only: Messenger's page asks which column options are on.
ipcMain.handle('parlix:layout-settings', () => layoutSettings());

function resetColumns() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('parlix:layout-reset');
}

// ---------- notifications ----------
// Only Messenger notifies: the page reports unread conversations from the chat list
// (see preload.js), and Parlix shows its own notification when a new message arrives.
// Facebook's own notifications and web push are blocked in the page.

let lastNotifiedKey = '';

function showNotification(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({
    title,
    body,
    icon: path.join(ASSETS, 'icon.png'),
    silent: !settings.notificationSound,
  });
  n.on('click', showWindow);
  n.show();
}

// The first report after start is the baseline: chats that were already unread then
// don't trigger notifications.
let baselined = false;

// Hard limit so Parlix can never flood the desktop: at most one notification every
// 5 seconds and 4 per minute. Anything above that is dropped.
const sentAt = [];
function allowNotification() {
  const now = Date.now();
  while (sentAt.length && now - sentAt[0] > 60000) sentAt.shift();
  if (sentAt.length >= 4) return false;
  if (sentAt.length && now - sentAt[sentAt.length - 1] < 5000) return false;
  sentAt.push(now);
  return true;
}

ipcMain.on('parlix:unread', (event, data) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !data) return;
  const count = Number(data.count) || 0;
  const before = unread;
  setUnread(count);
  mainWindow.setTitle(count > 0 ? `(${count}) ${APP_NAME}` : APP_NAME);
  const latest = data.latest;
  if (!baselined) {
    baselined = true;
    lastNotifiedKey = latest ? latest.key : '';
    return;
  }
  if (!latest || !latest.key || latest.key === lastNotifiedKey) return;
  lastNotifiedKey = latest.key;
  if (count < before) return; // a chat was read; the next unread one moved to the top
  if (!settings.notifications) return;
  if (mainWindow.isVisible() && mainWindow.isFocused()) return;
  if (!allowNotification()) return;
  if (settings.notificationPreview) {
    showNotification(latest.name || 'Ny melding', latest.text || 'Ny melding i Messenger');
  } else {
    showNotification('Ny melding i Messenger', count === 1 ? 'Du har 1 ulest samtale.' : `Du har ${count} uleste samtaler.`);
  }
});

ipcMain.handle('parlix:test-notification', (event) => {
  if (!fromSettingsWindow(event)) return false;
  if (!Notification.isSupported()) return false;
  showNotification('Alex Example', 'Varsler virker. Slik ser en ny melding ut.');
  return true;
});

// ---------- window, tray ----------

let mainWindow = null;
let tray = null;
let unread = 0;
let quitting = false;

function trayImage(hasUnread) {
  const file = hasUnread ? 'tray-unread.png' : 'tray.png';
  const img = nativeImage.createFromPath(path.join(ASSETS, file));
  // macOS menu bar icons are 18 pt; Windows and Linux use the 32 px image (+ @2x).
  return IS_MAC ? img.resize({ width: 18, height: 18 }) : img;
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
  if (IS_WIN && mainWindow) {
    mainWindow.setOverlayIcon(
      count > 0 ? nativeImage.createFromPath(path.join(ASSETS, 'tray-unread.png')).resize({ width: 16, height: 16 }) : null,
      count > 0 ? `${count} uleste` : '',
    );
  }
}


function prefToggle(label, key) {
  return {
    label,
    type: 'checkbox',
    checked: settings[key],
    click: (item) => {
      settings[key] = item.checked;
      settingsChanged();
    },
  };
}

function autostartToggle() {
  return {
    label: 'Start når PC-en starter',
    type: 'checkbox',
    enabled: autostart.supported(),
    checked: autostart.isEnabled(),
    click: (item) => {
      autostart.setEnabled(item.checked);
      refreshMenus();
    },
  };
}

function startPageMenu() {
  return {
    label: 'Startside',
    submenu: [
      { label: 'facebook.com/messages', type: 'radio', checked: settings.startPage === 'facebook', click: () => setStartPage('facebook') },
      { label: 'messenger.com', type: 'radio', checked: settings.startPage === 'messenger', click: () => setStartPage('messenger') },
    ],
  };
}

async function copyLayoutDebug() {
  if (!mainWindow) return;
  const { clipboard } = require('electron');
  let info = 'Ingen data';
  try {
    info = (await mainWindow.webContents.executeJavaScript('window.__parlixLayoutDebug ? window.__parlixLayoutDebug() : null')) || info;
  } catch {
    /* ignore */
  }
  clipboard.writeText(`Parlix ${app.getVersion()} (${process.platform})\n${info}`);
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'Kopiert',
    message: 'Kolonne-info er kopiert.',
    detail: 'Den inneholder bare størrelser og plassering, ingen navn eller meldinger. Lim den inn der du rapporterer problemet.',
  });
}

function showAbout() {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'Om Parlix',
    icon: nativeImage.createFromPath(path.join(ASSETS, 'icon.png')),
    message: `Parlix ${app.getVersion()}`,
    detail:
      'Uoffisiell skrivebordsklient for Facebook Messenger.\n' +
      'Ikke tilknyttet Meta.\n\n' +
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\n` +
      'Lisens: MIT\n' +
      'github.com/Doser86/Parlix',
    buttons: ['Lukk', 'Åpne prosjektsiden'],
    defaultId: 0,
    cancelId: 0,
  }).then(({ response }) => {
    if (response === 1) openExternal('https://github.com/Doser86/Parlix');
  });
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Vis Parlix', click: showWindow },
    { label: 'Gå til chattene', click: goToChats },
    { label: 'Innstillinger …', click: openSettings },
    { type: 'separator' },
    autostartToggle(),
    prefToggle('Start skjult', 'startHidden'),
    prefToggle('Lukk til systemstatusfeltet', 'closeToTray'),
    { type: 'separator' },
    ...updater.menuItems(),
    { label: `Versjon ${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: 'Avslutt', click: quit },
  ]);
}

function setStartPage(key) {
  settings.startPage = key;
  saveSettings();
  if (mainWindow) mainWindow.loadURL(START_URLS[key]);
  refreshMenus();
}

function createTray() {
  tray = new Tray(trayImage(false));
  tray.setToolTip(APP_NAME);
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', toggleWindow);
}

function refreshMenus() {
  Menu.setApplicationMenu(buildAppMenu());
  if (tray) tray.setContextMenu(buildTrayMenu());
}

function buildAppMenu() {
  const macAppMenu = IS_MAC
    ? [
        {
          label: APP_NAME,
          submenu: [
            { label: `Om Parlix`, click: showAbout },
            { type: 'separator' },
            { label: 'Innstillinger …', accelerator: 'Cmd+,', click: openSettings },
            { type: 'separator' },
            { role: 'hide', label: 'Skjul Parlix' },
            { role: 'hideOthers', label: 'Skjul andre' },
            { role: 'unhide', label: 'Vis alle' },
            { type: 'separator' },
            { label: 'Avslutt Parlix', accelerator: 'Cmd+Q', click: quit },
          ],
        },
      ]
    : [];
  const template = [
    ...macAppMenu,
    {
      label: '&Fil',
      submenu: [
        { label: 'Innstillinger …', accelerator: 'CmdOrCtrl+,', click: openSettings },
        { type: 'separator' },
        autostartToggle(),
        prefToggle('Start skjult', 'startHidden'),
        prefToggle('Lukk til systemstatusfeltet', 'closeToTray'),
        startPageMenu(),
        { type: 'separator' },
        { label: 'Lukk vindu', accelerator: 'CmdOrCtrl+W', click: () => mainWindow && mainWindow.close() },
        { label: 'Avslutt', accelerator: 'CmdOrCtrl+Q', click: quit },
      ],
    },
    {
      label: '&Rediger',
      submenu: [
        { role: 'undo', label: 'Angre' },
        { role: 'redo', label: 'Gjør om' },
        { type: 'separator' },
        { role: 'cut', label: 'Klipp ut' },
        { role: 'copy', label: 'Kopier' },
        { role: 'paste', label: 'Lim inn' },
        { role: 'pasteAndMatchStyle', label: 'Lim inn som ren tekst' },
        { role: 'selectAll', label: 'Merk alt' },
      ],
    },
    {
      label: '&Vis',
      submenu: [
        { label: 'Gå til chattene', accelerator: 'CmdOrCtrl+Shift+M', click: goToChats },
        { label: 'Tilbake', accelerator: 'Alt+Left', click: () => mainWindow && mainWindow.webContents.navigationHistory.canGoBack() && mainWindow.webContents.navigationHistory.goBack() },
        prefToggle('Bare Messenger (resten av Facebook i nettleseren)', 'messengerOnly'),
        { type: 'separator' },
        { role: 'reload', label: 'Last inn på nytt' },
        { role: 'forceReload', label: 'Tving ny innlasting' },
        { type: 'separator' },
        { label: 'Faktisk størrelse', accelerator: 'CmdOrCtrl+0', click: () => setZoom(1) },
        { label: 'Zoom inn', accelerator: 'CmdOrCtrl+=', click: () => setZoom(settings.zoom + 0.1) },
        { label: 'Zoom inn', accelerator: 'CmdOrCtrl+Plus', visible: false, click: () => setZoom(settings.zoom + 0.1) },
        { label: 'Zoom ut', accelerator: 'CmdOrCtrl+-', click: () => setZoom(settings.zoom - 0.1) },
        { type: 'separator' },
        prefToggle('Justerbare kolonner', 'resizableColumns'),
        prefToggle('Vis infopanelet automatisk', 'showInfoPanel'),
        { label: 'Tilbakestill kolonnebredder', click: resetColumns },
        { type: 'separator' },
        prefToggle('Skjul Facebook-menyen øverst', 'hideFacebookHeader'),
        { role: 'togglefullscreen', label: 'Fullskjerm' },
        // Developer tools are only in development builds. Scammers trick people into
        // pasting code into the console ("self-XSS") to take over their account.
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools', label: 'Utviklerverktøy' }]),
      ],
    },
    {
      label: 'Vin&du',
      submenu: [
        { role: 'minimize', label: 'Minimer' },
        { label: 'Maksimer', click: () => mainWindow && (mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize()) },
        {
          label: 'Alltid øverst',
          type: 'checkbox',
          checked: !!(mainWindow && mainWindow.isAlwaysOnTop()),
          click: (item) => mainWindow && mainWindow.setAlwaysOnTop(item.checked),
        },
      ],
    },
    {
      label: '&Hjelp',
      submenu: [
        { label: 'Se etter oppdateringer', click: () => updater.checkNow() },
        { type: 'separator' },
        { label: 'Prosjektsiden på GitHub', click: () => openExternal('https://github.com/Doser86/Parlix') },
        { label: 'Rapporter en feil', click: () => openExternal('https://github.com/Doser86/Parlix/issues') },
        { label: 'Kopier kolonne-info (feilsøking)', click: copyLayoutDebug },
        { label: 'Sikkerhet og personvern', click: () => openExternal('https://github.com/Doser86/Parlix/blob/main/SECURITY.md') },
        { type: 'separator' },
        { label: `Om Parlix (versjon ${app.getVersion()})`, click: showAbout },
      ],
    },
  ];
  return Menu.buildFromTemplate(template);
}

// ---------- keep the main window on Messenger ----------
// Parts of facebook.com that belong in Parlix. Everything else (feed, Reels,
// Marketplace, profiles, groups ...) opens in the normal browser, and Parlix goes
// back to the chats.
const FB_KEEP = [
  /^\/messages(\/|$)/,
  /^\/t\//,
  /^\/(login|login\.php|logout\.php|checkpoint|two_step_verification|two_factor|auth|recover|cookie|privacy\/consent|consent|dialog|groupcall|videocall|rtc|messenger_media|photo\.php|ajax)(\/|$|\?)/,
];

function goToChats() {
  if (!mainWindow) return;
  showWindow();
  mainWindow.loadURL(START_URLS[settings.startPage] || START_URLS.facebook);
}

function keepOnMessenger(contents, url) {
  if (!settings.messengerOnly || !mainWindow || contents !== mainWindow.webContents) return;
  let u;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (!(u.hostname === 'facebook.com' || u.hostname.endsWith('.facebook.com'))) return;
  if (FB_KEEP.some((re) => re.test(u.pathname))) return;
  // The start page of facebook.com (feed or login): just go to the chats.
  if (u.pathname === '/' || u.pathname === '/home.php') {
    if (!u.search.includes('next=')) goToChats();
    return;
  }
  openExternal(url);
  if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  else goToChats();
}

function wireWebContents(contents) {
  contents.on('did-navigate', (_e, url) => keepOnMessenger(contents, url));
  contents.on('did-navigate-in-page', (_e, url, isMainFrame) => {
    if (isMainFrame) keepOnMessenger(contents, url);
  });
  contextMenu.attach(contents, { unwrapRedirect, openSettings });
  contents.on('dom-ready', () => applyAppearanceTo(contents));
  // Keep the chosen size when the user zooms with Ctrl +/-.
  contents.on('zoom-changed', () => {
    setTimeout(() => {
      if (contents.isDestroyed() || !isInternal(contents.getURL())) return;
      settings.zoom = Math.round(contents.getZoomFactor() * 100) / 100;
      saveSettings();
    }, 0);
  });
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

  // Top-level navigation and server redirects must stay on the service's own sites.
  const guard = (event, url) => {
    if (!isInternal(url)) {
      event.preventDefault();
      openExternal(unwrapRedirect(url));
    }
  };
  contents.on('will-navigate', guard);
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame) guard(event, event.url);
  });

  // Block developer tools in released builds (see app menu).
  if (app.isPackaged) {
    contents.on('devtools-opened', () => contents.closeDevTools());
  }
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
    autoHideMenuBar: false,
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: true,
      // Keep Messenger fully running while the window is hidden in the tray, so new
      // messages arrive (and notify) right away.
      backgroundThrottling: false,
    },
  });

  // Facebook's page title counts all Facebook notifications, so it is not used for the
  // unread count; the Messenger chat list is (see 'parlix:unread').
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
    mainWindow.setTitle(unread > 0 ? `(${unread}) ${APP_NAME}` : APP_NAME);
  });

  mainWindow.on('show', () => updater.checkIfStale());
  mainWindow.on('focus', () => updater.checkIfStale());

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
  // Everything not listed here is refused (location, USB, serial, MIDI, external
  // protocols and so on). Grants apply only to the service's own top-level pages,
  // never to embedded third-party frames.
  const allowed = new Set(['media', 'clipboard-sanitized-write', 'fullscreen']);
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && isInternal(details.requestingUrl || ''));
  });
  ses.setPermissionCheckHandler((wc, permission, origin) => {
    return allowed.has(permission) && isInternal(origin);
  });
  ses.setSpellCheckerLanguages(['nb', 'en-US'].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));

  // Downloads (Save image as ...): always ask where to save.
  ses.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({ title: 'Lagre som' });
  });

  // Screen sharing in calls: never share without asking the user first.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!isInternal(request.securityOrigin || request.frame?.url || '')) return callback({});
    const parent = BrowserWindow.getFocusedWindow() || mainWindow;
    const { response } = await dialog.showMessageBox(parent, {
      type: 'question',
      buttons: ['Avbryt', 'Del skjermen'],
      defaultId: 0,
      cancelId: 0,
      title: 'Del skjerm',
      message: 'Samtalen ber om å få se skjermen din.',
      detail: 'Alt som vises på skjermen blir synlig for de andre i samtalen.',
    });
    if (response !== 1) return callback({});
    const { desktopCapturer } = require('electron');
    const sources = await desktopCapturer.getSources({ types: ['screen'] });
    callback(sources.length ? { video: sources[0] } : {});
  });
}

// ---------- app lifecycle ----------

// ---------- single instance ----------
// Only one Parlix runs at a time. If a newer version is started while an older one is
// still running (for example right after installing an update), the older one steps
// aside and the newer one takes over.

function newer(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

async function waitForLock(timeoutMs) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    if (app.requestSingleInstanceLock({ version: app.getVersion() })) return true;
  }
  return false;
}

let gotLock = app.requestSingleInstanceLock({ version: app.getVersion() });

if (!gotLock) {
  // Give an older running copy up to 15 s to quit, then take over; otherwise just exit
  // (the running copy has been brought to the front).
  waitForLock(15000).then((ok) => {
    if (ok) startApp();
    else app.quit();
  });
} else {
  startApp();
}

function startApp() {
  // macOS: clicking the Dock icon brings the window back.
  app.on('activate', showWindow);

  app.on('second-instance', (_e, argv, _cwd, data) => {
    if (data && data.version && newer(data.version, app.getVersion())) {
      // A newer Parlix was just started: hand over to it.
      quitting = true;
      saveSettings();
      app.releaseSingleInstanceLock();
      app.quit();
      return;
    }
    if (argv.includes('--settings')) openSettings();
    else showWindow();
  });

  ipcMain.on('parlix:notification-click', showWindow);

  app.whenReady().then(() => {
    nativeTheme.themeSource = settings.theme;
    autostart.refresh();
    Menu.setApplicationMenu(buildAppMenu());
    setupPermissions();
    createTray();
    createWindow();
    if (process.argv.includes('--settings')) openSettings();
    updater.init({
      getWindow: () => mainWindow,
      onChange: refreshMenus,
    });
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
