'use strict';

// Start Parlix when the user logs in. Linux uses an XDG autostart entry; Windows and
// macOS use the system's login items.
// The entry always points at the copy of Parlix that is running now, so it follows
// along when an AppImage update changes the file name or the app is moved:
// on every start Parlix rewrites the entry if the path or version has changed.

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { app } = require('electron');

const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const FILE = path.join(configHome, 'autostart', 'parlix.desktop');

const LINUX = process.platform === 'linux';

function supported() {
  return app.isPackaged && ['linux', 'win32', 'darwin'].includes(process.platform);
}

// Path of the program to start: the AppImage file itself, or the installed binary (.deb).
function executable() {
  return process.env.APPIMAGE || process.execPath;
}

function quote(arg) {
  // Desktop Entry spec: quote with "" and escape " ` $ \ inside the quotes, then
  // escape every backslash once more for the string value layer of the file.
  const quoted = `"${arg.replace(/(["`$\\])/g, '\\$1')}"`;
  return quoted.replace(/\\/g, '\\\\');
}

function entry() {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Parlix',
    'Comment=Unofficial desktop client for Facebook Messenger',
    `Exec=${quote(executable())} --autostart`,
    'Icon=parlix',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    `X-Parlix-Version=${app.getVersion()}`,
    '',
  ].join('\n');
}

function read() {
  try {
    return fs.readFileSync(FILE, 'utf8');
  } catch {
    return null;
  }
}

function isEnabled() {
  if (!LINUX) return supported() && app.getLoginItemSettings({ args: ['--autostart'] }).openAtLogin;
  const text = read();
  return !!text && !/^Hidden=true/m.test(text) && !/^X-GNOME-Autostart-enabled=false/m.test(text);
}

function setEnabled(on) {
  if (!supported()) return false;
  if (!LINUX) {
    // Windows registers the current Parlix.exe; it keeps its path across updates.
    app.setLoginItemSettings({ openAtLogin: on, args: ['--autostart'] });
    return isEnabled();
  }
  try {
    if (on) {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.writeFileSync(FILE, entry(), { mode: 0o644 });
    } else if (fs.existsSync(FILE)) {
      fs.unlinkSync(FILE);
    }
  } catch (err) {
    console.error('Autostart:', err);
  }
  return isEnabled();
}

// Keep an existing entry pointing at the running version and location.
function refresh() {
  if (!supported() || !isEnabled()) return;
  if (!LINUX) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--autostart'] });
    return;
  }
  const text = read();
  if (text !== entry()) {
    try {
      fs.writeFileSync(FILE, entry(), { mode: 0o644 });
    } catch (err) {
      console.error('Autostart refresh:', err);
    }
  }
}

module.exports = { supported, isEnabled, setEnabled, refresh, FILE };
