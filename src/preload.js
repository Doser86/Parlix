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
  function isRow(el) {
    const cs = getComputedStyle(el);
    const flexRow = cs.display.includes('flex') && !cs.flexDirection.startsWith('column');
    const grid = cs.display.includes('grid');
    if (!flexRow && !grid) return false;
    const kids = visibleKids(el);
    if (kids.length < 2) return false;
    const vh = window.innerHeight;
    let x = -Infinity;
    for (const k of kids) {
      const r = k.getBoundingClientRect();
      if (r.height < vh * 0.55 || r.left < x - 2) return false;
      x = r.right;
    }
    return true;
  }
  function visibleKids(el) {
    return [...el.children].filter((k) => {
      if (k.dataset && k.dataset.parlixUi) return false;
      const r = k.getBoundingClientRect();
      return r.width >= 60 && r.height > 0 && getComputedStyle(k).position !== 'fixed';
    });
  }
  function findRows(root, depth, out) {
    if (depth > 30 || !root || !root.children) return;
    for (const c of root.children) {
      const r = c.getBoundingClientRect();
      if (r.height < window.innerHeight * 0.55 && !(c.dataset && c.dataset.parlixCol)) continue;
      if (isRow(c)) { out.push(c); return; }
      findRows(c, depth + 1, out);
      if (out.length) return;
    }
  }
  function leafColumns(row, depth = 0) {
    const out = [];
    for (const k of visibleKids(row)) {
      let inner = null;
      if (depth < 4) {
        if (isRow(k)) inner = k;
        else {
          const sub = [];
          findRows(k, 0, sub);
          inner = sub[0];
        }
      }
      if (inner && k.getBoundingClientRect().width > window.innerWidth * 0.4) out.push(...leafColumns(inner, depth + 1));
      else out.push(k);
    }
    return out;
  }
  function detect() {
    const rows = [];
    findRows(document.querySelector('[role="main"]') || document.body, 0, rows);
    if (!rows.length) findRows(document.body, 0, rows);
    if (!rows.length) return [];
    const found = leafColumns(rows[0]).filter((c) => c.getBoundingClientRect().width >= 120);
    return found.length >= 2 && found.length <= 4 ? found : [];
  }

  // ----- applying widths and visibility -----
  // Only touch inline styles we set ourselves, and restore the page's own values after.
  const PROPS = ['width', 'min-width', 'max-width', 'flex-basis', 'flex-grow', 'flex-shrink'];
  const original = new WeakMap();
  function setWidth(el, w) {
    if (!el) return;
    if (!original.has(el)) {
      original.set(el, PROPS.map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]));
    }
    for (const p of ['width', 'min-width', 'max-width', 'flex-basis']) el.style.setProperty(p, w + 'px', 'important');
    el.style.setProperty('flex-grow', '0', 'important');
    el.style.setProperty('flex-shrink', '0', 'important');
  }
  function clearWidth(el) {
    if (!el || !original.has(el)) return;
    for (const [p, v, prio] of original.get(el)) {
      if (v) el.style.setProperty(p, v, prio);
      else el.style.removeProperty(p);
    }
    original.delete(el);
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
  }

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
