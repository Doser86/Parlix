'use strict';

const api = window.parlixSettings;
const $ = (id) => document.getElementById(id);
const MAX_CSS = 20000;

function flash(msg) {
  $('status').textContent = msg;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => ($('status').textContent = ''), 2000);
}

function render(a) {
  for (const b of $('theme').querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === a.theme);
  $('zoom').value = Math.round(a.zoom * 100);
  $('zoomVal').textContent = `${Math.round(a.zoom * 100)} %`;
  for (const cb of document.querySelectorAll('input[data-key]')) cb.checked = !!a[cb.dataset.key];
  $('autostart').disabled = !a.autostartSupported;
  if (!a.autostartSupported) $('autostartHint').textContent = 'Bare tilgjengelig i den installerte versjonen.';
  if (document.activeElement !== $('css')) $('css').value = a.customCss;
  $('ver').textContent = `Parlix ${a.version}`;
}

async function save(values) {
  render(await api.set(values));
  flash('Lagret');
}

$('theme').addEventListener('click', (e) => {
  const v = e.target.dataset && e.target.dataset.v;
  if (v) save({ theme: v });
});

$('zoom').addEventListener('input', () => {
  $('zoomVal').textContent = `${$('zoom').value} %`;
});
$('zoom').addEventListener('change', () => save({ zoom: Number($('zoom').value) / 100 }));

for (const cb of document.querySelectorAll('input[data-key]')) {
  cb.addEventListener('change', () => save({ [cb.dataset.key]: cb.checked }));
}

$('testNotif').addEventListener('click', async () => {
  const ok = await api.testNotification();
  flash(ok ? 'Testvarsel sendt' : 'Systemet støtter ikke varsler');
});

$('resetCols').addEventListener('click', async () => {
  await api.resetColumns();
  flash('Kolonnebredder tilbakestilt');
});

$('css').addEventListener('input', () => ($('cssErr').textContent = ''));
$('apply').addEventListener('click', () => {
  const css = $('css').value;
  if (css.length > MAX_CSS) {
    $('cssErr').textContent = `For lang: maks ${MAX_CSS} tegn.`;
    return;
  }
  save({ customCss: css });
});

$('reset').addEventListener('click', async () => {
  render(await api.reset());
  flash('Tilbakestilt');
});

api.get().then(render);
