'use strict';

// Right-click menu for every Parlix window. Electron has none by default.

const { app, Menu, clipboard, shell } = require('electron');

function safeExternal(url) {
  try {
    const { protocol } = new URL(url);
    if (protocol === 'https:' || protocol === 'http:' || protocol === 'mailto:') {
      shell.openExternal(url);
    }
  } catch {
    /* ignore malformed urls */
  }
}

function attach(contents, { unwrapRedirect, openSettings }) {
  contents.on('context-menu', (_event, p) => {
    const items = [];
    const sep = () => {
      if (items.length && items[items.length - 1].type !== 'separator') items.push({ type: 'separator' });
    };

    // Spelling suggestions
    if (p.isEditable && p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 5)) {
        items.push({ label: s, click: () => contents.replaceMisspelling(s) });
      }
      if (!p.dictionarySuggestions.length) items.push({ label: 'Ingen forslag', enabled: false });
      items.push({
        label: 'Legg til i ordboken',
        click: () => contents.session.addWordToSpellCheckerDictionary(p.misspelledWord),
      });
      sep();
    }

    // Links
    if (p.linkURL) {
      const target = unwrapRedirect(p.linkURL);
      items.push({ label: 'Åpne lenken i nettleseren', click: () => safeExternal(target) });
      items.push({ label: 'Kopier lenkeadressen', click: () => clipboard.writeText(target) });
      sep();
    }

    // Images
    if (p.mediaType === 'image' && p.srcURL) {
      items.push({ label: 'Lagre bildet som …', click: () => contents.downloadURL(p.srcURL) });
      items.push({ label: 'Kopier bildet', click: () => contents.copyImageAt(p.x, p.y) });
      items.push({ label: 'Kopier bildeadressen', click: () => clipboard.writeText(p.srcURL) });
      sep();
    }

    // Video / audio
    if ((p.mediaType === 'video' || p.mediaType === 'audio') && p.srcURL && !p.srcURL.startsWith('blob:')) {
      items.push({ label: 'Lagre som …', click: () => contents.downloadURL(p.srcURL) });
      sep();
    }

    // Text editing
    const f = p.editFlags;
    if (p.isEditable) {
      items.push({ label: 'Angre', role: 'undo', enabled: f.canUndo });
      items.push({ label: 'Gjør om', role: 'redo', enabled: f.canRedo });
      sep();
      items.push({ label: 'Klipp ut', role: 'cut', enabled: f.canCut });
      items.push({ label: 'Kopier', role: 'copy', enabled: f.canCopy });
      items.push({ label: 'Lim inn', role: 'paste', enabled: f.canPaste });
      items.push({ label: 'Lim inn som ren tekst', role: 'pasteAndMatchStyle', enabled: f.canPaste });
      items.push({ label: 'Merk alt', role: 'selectAll', enabled: f.canSelectAll });
      sep();
    } else if (p.selectionText && p.selectionText.trim()) {
      const text = p.selectionText.trim();
      items.push({ label: 'Kopier', role: 'copy' });
      items.push({
        label: `Søk etter «${text.length > 30 ? text.slice(0, 30) + '…' : text}»`,
        click: () => safeExternal(`https://duckduckgo.com/?q=${encodeURIComponent(text)}`),
      });
      sep();
    }

    // Always available
    items.push({ label: 'Gå til chattene', click: () => contents.loadURL('https://www.facebook.com/messages/') });
    items.push({ label: 'Tilbake', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() });
    items.push({ label: 'Last inn på nytt', click: () => contents.reload() });
    sep();
    items.push({ label: 'Innstillinger …', click: openSettings });

    if (!app.isPackaged) {
      sep();
      items.push({ label: 'Inspiser', click: () => contents.inspectElement(p.x, p.y) });
    }

    Menu.buildFromTemplate(items).popup();
  });
}

module.exports = { attach };
