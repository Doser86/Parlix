'use strict';

// Runs sandboxed before Messenger's page loads.
// 1. Wraps the page's Notification API so that clicking a desktop notification brings
//    the Parlix window to the front.
// 2. Adds adjustable column widths and a closable info panel on the right.
// The page only gets read access to Parlix's layout settings and a "focus window" call.

const { contextBridge, ipcRenderer, webFrame } = require('electron');

let layoutListener = null;
let resetListener = null;

contextBridge.exposeInMainWorld('__parlix', {
  focus: () => ipcRenderer.send('parlix:notification-click'),
  unread: (count, latest) => {
    if (typeof count !== 'number') return;
    const clean = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
    ipcRenderer.send('parlix:unread', {
      count: Math.max(0, Math.min(999, Math.floor(count))),
      latest: latest ? { key: clean(latest.key), name: clean(latest.name), text: clean(latest.text) } : null,
    });
  },
  layoutSettings: () => ipcRenderer.invoke('parlix:layout-settings'),
  onLayoutSettings: (cb) => {
    if (typeof cb === 'function') layoutListener = cb;
  },
  onLayoutReset: (cb) => {
    if (typeof cb === 'function') resetListener = cb;
  },
});

ipcRenderer.on('parlix:layout-settings', (_e, s) => layoutListener && layoutListener(s));
ipcRenderer.on('parlix:layout-reset', () => resetListener && resetListener());

// Facebook's own notifications are blocked: they include everything from Facebook
// (likes, comments, groups ...), and Parlix only notifies about Messenger. Parlix
// shows its own notifications for new messages (see the unread watcher below).
// Facebook still sees notifications as allowed, so it doesn't nag about turning them on.
webFrame.executeJavaScript(`
  (() => {
    if (window.__parlixSilenced) return;
    window.__parlixSilenced = true;
    class SilentNotification extends EventTarget {
      constructor(title, options) {
        super();
        this.title = String(title || '');
        Object.assign(this, { body: '', tag: '', data: null, icon: '', silent: true }, options || {});
        this.onclick = this.onclose = this.onerror = this.onshow = null;
      }
      close() {}
      static get permission() { return 'granted'; }
      static requestPermission(cb) { if (typeof cb === 'function') cb('granted'); return Promise.resolve('granted'); }
      static get maxActions() { return 0; }
    }
    window.Notification = SilentNotification;
    try {
      const proto = window.ServiceWorkerRegistration && ServiceWorkerRegistration.prototype;
      if (proto) {
        proto.showNotification = function () { return Promise.resolve(); };
        proto.getNotifications = function () { return Promise.resolve([]); };
      }
    } catch (e) {}
    try {
      // No web push from Facebook, ever.
      const pm = window.PushManager && PushManager.prototype;
      if (pm) {
        pm.subscribe = function () { return Promise.reject(new DOMException('Push er slått av i Parlix', 'NotAllowedError')); };
        pm.getSubscription = function () { return Promise.resolve(null); };
        pm.permissionState = function () { return Promise.resolve('denied'); };
      }
    } catch (e) {}
  })();
`);

webFrame.executeJavaScript(`(${layoutScript.toString()})();`);

// ---------------------------------------------------------------------------
// Everything below runs in the page. It finds Messenger's columns by their position
// on screen (tall boxes side by side) rather than by Facebook's internal class names,
// which change often.
function layoutScript() {
  if (window.__parlixLayout) return;
  window.__parlixLayout = true;

  const KEY = 'parlix:layout';
  const MIN = 220;
  let settings = { resizableColumns: true, showInfoPanel: true };
  let state = load();
  let cols = [];
  let lastPath = location.pathname;
  let dragging = null;

  function load() {
    try {
      return { left: null, right: null, rightHidden: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
    } catch (e) {
      return { left: null, right: null, rightHidden: false };
    }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }

  // ----- column detection -----
  // Sample three points (left, middle, right) across the page and find, for each one,
  // the outermost box that contains that point but none of the points in the other
  // columns. That box is the column. This does not depend on Facebook's markup.
  const isOurs = (el) => el && el.dataset && el.dataset.parlixUi;
  const inside = (r, [x, y]) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

  function leafAt([x, y]) {
    let el = document.elementFromPoint(x, y);
    while (el && isOurs(el)) el = el.parentElement;
    return el;
  }

  function detect() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const y = vh * 0.6;
    const pts = [0.06, 0.5, 0.94].map((f) => [vw * f, y]);
    const leaves = pts.map(leafAt);
    if (leaves.some((l) => !l)) return [];

    // Group points that already fall in the same element.
    const group = pts.map((_, i) => i);
    for (let i = 0; i < pts.length; i++) {
      for (let j = 0; j < pts.length; j++) {
        if (i !== j && group[j] === j && inside(leaves[i].getBoundingClientRect(), pts[j])) group[j] = group[i];
      }
    }
    const cols = [];
    for (let i = 0; i < pts.length; i++) {
      if (group[i] !== i) continue;
      const others = pts.filter((_, j) => group[j] !== i);
      let node = leaves[i];
      while (node.parentElement && node.parentElement !== document.body && node.parentElement !== document.documentElement) {
        const r = node.parentElement.getBoundingClientRect();
        if (others.some((p) => inside(r, p))) break;
        node = node.parentElement;
      }
      cols.push(node);
    }
    const ok = cols.length >= 2 && cols.every((c) => {
      const r = c.getBoundingClientRect();
      return r.height >= vh * 0.5 && r.width >= 150;
    });
    if (!ok) return [];
    return [...new Set(cols)].sort((p, q) => p.getBoundingClientRect().left - q.getBoundingClientRect().left);
  }

  // ----- applying widths and visibility -----
  // Only touch inline styles we set ourselves, and restore the page's own values after.
  const PROPS = ['width', 'min-width', 'max-width', 'flex-basis', 'flex-grow', 'flex-shrink'];
  const original = new WeakMap();
  function remember(el) {
    if (!original.has(el)) {
      original.set(el, PROPS.map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]));
    }
  }
  const innerChain = new WeakMap(); // column -> inner boxes we stretched
  function setWidth(el, w) {
    if (!el) return;
    remember(el);
    // Inner boxes that are exactly as wide as the column often carry their own fixed
    // width; let them follow the column instead.
    if (!innerChain.has(el)) {
      const chain = [];
      const cw = el.getBoundingClientRect().width;
      let node = el;
      for (let d = 0; d < 6; d++) {
        const next = [...node.children].find((k) => !isOurs(k) && Math.abs(k.getBoundingClientRect().width - cw) < 3);
        if (!next) break;
        chain.push(next);
        node = next;
      }
      innerChain.set(el, chain);
    }
    for (const p of ['width', 'min-width', 'max-width', 'flex-basis']) el.style.setProperty(p, w + 'px', 'important');
    el.style.setProperty('flex-grow', '0', 'important');
    el.style.setProperty('flex-shrink', '0', 'important');
    for (const k of innerChain.get(el)) {
      remember(k);
      k.style.setProperty('width', '100%', 'important');
      k.style.setProperty('min-width', '0', 'important');
      k.style.setProperty('max-width', 'none', 'important');
    }
  }
  function restore(el) {
    if (!el || !original.has(el)) return;
    for (const [p, v, prio] of original.get(el)) {
      if (v) el.style.setProperty(p, v, prio);
      else el.style.removeProperty(p);
    }
    original.delete(el);
  }
  function clearWidth(el) {
    if (!el) return;
    for (const k of innerChain.get(el) || []) restore(k);
    innerChain.delete(el);
    restore(el);
  }
  const hidden = new WeakSet();
  function hide(el) {
    if (!el) return;
    el.style.setProperty('display', 'none', 'important');
    hidden.add(el);
  }
  function unhide(el) {
    if (!el || !hidden.has(el)) return;
    el.style.removeProperty('display');
    hidden.delete(el);
  }
  function rightCol() { return cols.length >= 3 ? cols[cols.length - 1] : null; }
  function middleCol() { return cols.length >= 3 ? cols[cols.length - 2] : cols[1]; }

  function apply() {
    const left = cols[0];
    const right = rightCol();
    if (settings.resizableColumns && left && state.left) setWidth(left, state.left);
    else clearWidth(left);
    if (right) {
      if (state.rightHidden) hide(right);
      else unhide(right);
      if (settings.resizableColumns && state.right && !state.rightHidden) setWidth(right, state.right);
      else if (!state.rightHidden) clearWidth(right);
    }
    position();
  }

  // ----- UI: drag handles and info-panel buttons -----
  const ui = {};
  function make(tag, css, attrs) {
    const el = document.createElement(tag);
    el.dataset.parlixUi = '1';
    el.style.cssText = css;
    Object.assign(el, attrs || {});
    document.documentElement.appendChild(el);
    return el;
  }
  function ensureUi() {
    if (ui.h1 && ui.h1.isConnected) return;
    const handle = 'position:fixed;top:0;width:8px;margin-left:-4px;cursor:col-resize;z-index:2147483646;display:none;background:transparent;';
    ui.h1 = make('div', handle, { title: 'Dra for å endre bredde' });
    ui.h2 = make('div', handle, { title: 'Dra for å endre bredde' });
    const btn = 'position:fixed;z-index:2147483646;display:none;width:28px;height:28px;border-radius:50%;border:0;cursor:pointer;' +
      'font:600 15px/28px system-ui,sans-serif;text-align:center;padding:0;background:rgba(127,127,127,.18);color:inherit;';
    ui.close = make('button', btn, { title: 'Lukk infopanelet', textContent: '×' });
    ui.open = make('button', btn, { title: 'Vis infopanelet', textContent: 'i' });
    for (const h of [ui.h1, ui.h2]) {
      h.addEventListener('mouseenter', () => (h.style.background = 'rgba(45,212,191,.45)'));
      h.addEventListener('mouseleave', () => { if (!dragging) h.style.background = 'transparent'; });
    }
    ui.h1.addEventListener('mousedown', (e) => startDrag(e, 'left'));
    ui.h2.addEventListener('mousedown', (e) => startDrag(e, 'right'));
    ui.h1.addEventListener('dblclick', () => { state.left = null; save(); apply(); });
    ui.h2.addEventListener('dblclick', () => { state.right = null; save(); apply(); });
    ui.close.addEventListener('click', () => { state.rightHidden = true; save(); apply(); });
    ui.open.addEventListener('click', () => { state.rightHidden = false; save(); scan(true); });
  }

  function startDrag(e, which) {
    e.preventDefault();
    const col = which === 'left' ? cols[0] : rightCol();
    if (!col) return;
    const startX = e.clientX;
    const startW = col.getBoundingClientRect().width;
    dragging = which;
    document.documentElement.style.cursor = 'col-resize';
    document.documentElement.style.userSelect = 'none';
    const move = (ev) => {
      const dx = ev.clientX - startX;
      const max = window.innerWidth * (which === 'left' ? 0.6 : 0.5);
      const w = Math.round(Math.min(max, Math.max(MIN, which === 'left' ? startW + dx : startW - dx)));
      state[which] = w;
      setWidth(col, w);
      position();
    };
    const up = () => {
      dragging = null;
      document.documentElement.style.cursor = '';
      document.documentElement.style.userSelect = '';
      ui.h1.style.background = ui.h2.style.background = 'transparent';
      window.removeEventListener('mousemove', move, true);
      window.removeEventListener('mouseup', up, true);
      save();
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  }

  function position() {
    ensureUi();
    const left = cols[0];
    const right = rightCol();
    const mid = middleCol();
    const show = (el, on) => (el.style.display = on ? 'block' : 'none');

    if (settings.resizableColumns && left) {
      const r = left.getBoundingClientRect();
      Object.assign(ui.h1.style, { left: r.right + 'px', top: r.top + 'px', height: r.height + 'px' });
      show(ui.h1, r.height > 0);
    } else show(ui.h1, false);

    if (settings.resizableColumns && right && !state.rightHidden) {
      const r = right.getBoundingClientRect();
      Object.assign(ui.h2.style, { left: r.left + 'px', top: r.top + 'px', height: r.height + 'px' });
      show(ui.h2, r.height > 0);
    } else show(ui.h2, false);

    if (right && !state.rightHidden) {
      const r = right.getBoundingClientRect();
      Object.assign(ui.close.style, { left: r.right - 36 + 'px', top: r.top + 8 + 'px' });
      show(ui.close, r.width > 0);
      show(ui.open, false);
    } else if (state.rightHidden && mid && onChat()) {
      const r = mid.getBoundingClientRect();
      Object.assign(ui.open.style, { left: r.right - 36 + 'px', top: r.top + 8 + 'px' });
      show(ui.open, true);
      show(ui.close, false);
    } else {
      show(ui.open, false);
      show(ui.close, false);
    }
  }

  function onChat() {
    return /\/(messages\/(e2ee\/)?t|t)\//.test(location.pathname);
  }

  // ----- keep up with the page -----
  function scan(force) {
    if (dragging) return;
    // Opening another chat: apply the "show info panel automatically" choice.
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      state.rightHidden = !settings.showInfoPanel;
      save();
    }
    const right = rightCol();
    if (right && state.rightHidden) unhide(right);
    const next = detect();
    const changed = force || next.length !== cols.length || next.some((c, i) => c !== cols[i]);
    if (changed) {
      for (const c of cols) if (!next.includes(c)) { clearWidth(c); unhide(c); }
      cols = next;
    }
    apply();
    readUnread();
  }

  // ----- Messenger-only unread count -----
  // Counts unread conversations in the chat list by their blue "unread" dot, so the
  // tray icon and notifications only reflect Messenger, never the rest of Facebook.
  function isUnreadDot(el) {
    const r = el.getBoundingClientRect();
    if (r.width < 6 || r.width > 18 || Math.abs(r.width - r.height) > 2) return false;
    const cs = getComputedStyle(el);
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(cs.backgroundColor);
    if (!m) return false;
    const rr = +m[1], gg = +m[2], bb = +m[3];
    const blue = bb > 170 && rr < 90 && gg < 170 && bb - rr > 100;
    return blue && parseFloat(cs.borderTopLeftRadius) >= r.width / 3;
  }
  function chatRows() {
    const root = cols[0] || document;
    const seen = new Set();
    return [...root.querySelectorAll('a[href*="/t/"]')].filter((a) => {
      const href = a.getAttribute('href') || '';
      if (!/\/(messages\/(e2ee\/)?)?t\/[^/]+/.test(href) || seen.has(href)) return false;
      seen.add(href);
      return a.getBoundingClientRect().height > 30;
    });
  }
  let lastUnreadKey = '';
  function readUnread() {
    const rows = chatRows();
    if (!rows.length) return;
    const unreadRows = rows.filter((a) => [...a.querySelectorAll('*')].some(isUnreadDot));
    const first = unreadRows[0];
    let latest = null;
    if (first) {
      const lines = (first.innerText || '').split('\n').map((t) => t.trim()).filter(Boolean);
      const text = (lines[1] || '').replace(/\s*·\s*\d+\s*\S{1,4}$/, '');
      latest = { key: (first.getAttribute('href') || '') + '|' + text, name: lines[0] || '', text };
    }
    const key = unreadRows.length + '|' + (latest ? latest.key : '');
    if (key === lastUnreadKey) return;
    lastUnreadKey = key;
    try { window.__parlix.unread(unreadRows.length, latest); } catch (e) {}
  }

  // Diagnostics without personal content: only sizes, positions, tag names and roles.
  window.__parlixLayoutDebug = () => {
    const desc = (el) => {
      const r = el.getBoundingClientRect();
      return { tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '', x: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), kids: el.children.length };
    };
    return JSON.stringify({
      version: 1,
      viewport: [window.innerWidth, window.innerHeight],
      path: location.pathname.replace(/\/\d+/g, '/N'),
      settings,
      state,
      found: detect().map(desc),
      roles: [...document.querySelectorAll('[role=main],[role=navigation],[role=complementary]')].map(desc),
    }, null, 1);
  };

  let timer = null;
  const schedule = () => { if (!timer) timer = setTimeout(() => { timer = null; scan(); }, 400); };

  function start() {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    setInterval(schedule, 1500);
    scan(true);
  }

  try {
    window.__parlix.onLayoutSettings((s) => { settings = { ...settings, ...s }; scan(true); });
    window.__parlix.onLayoutReset(() => { state = { left: null, right: null, rightHidden: false }; save(); scan(true); });
    window.__parlix.layoutSettings().then((s) => { if (s) settings = { ...settings, ...s }; scan(true); });
  } catch (e) {}

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
