// Systémové menu na pravý klik pre text, polia na písanie, odkazy a obrázky
// (aj v tele správy a vo vložených weboch). Vlastné menu (správy, priečinky) robí rozhranie.
import { clipboard, Menu, shell, type MenuItemConstructorOptions, type WebContents } from 'electron';

import { tr } from '../core/i18n';
export function attachContextMenu(wc: WebContents, opts: { web?: boolean } = {}) {
  wc.on('context-menu', (_e, p) => {
    const t: MenuItemConstructorOptions[] = [];
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 6)) t.push({ label: s, click: () => wc.replaceMisspelling(s) });
      if (!p.dictionarySuggestions.length) t.push({ label: tr('Žiadne návrhy'), enabled: false });
      t.push({ label: tr('Pridať do slovníka'), click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
      t.push({ type: 'separator' });
    }
    if (p.linkURL) {
      const mail = p.linkURL.startsWith('mailto:');
      if (!mail) t.push({ label: tr('Otvoriť odkaz v prehliadači'), click: () => void shell.openExternal(p.linkURL) });
      t.push({ label: mail ? tr('Kopírovať e-mailovú adresu') : tr('Kopírovať odkaz'), click: () => clipboard.writeText(mail ? p.linkURL.slice(7).split('?')[0]! : p.linkURL) });
      t.push({ type: 'separator' });
    }
    if (p.mediaType === 'image' && p.srcURL) {
      t.push({ label: tr('Kopírovať obrázok'), click: () => wc.copyImageAt(p.x, p.y) });
      if (/^https?:/.test(p.srcURL)) t.push({ label: tr('Uložiť obrázok…'), click: () => wc.downloadURL(p.srcURL) });
      t.push({ type: 'separator' });
    }
    if (p.isEditable) {
      t.push(
        { label: tr('Späť'), role: 'undo', enabled: p.editFlags.canUndo },
        { type: 'separator' },
        { label: tr('Vystrihnúť'), role: 'cut', enabled: p.editFlags.canCut },
        { label: tr('Kopírovať'), role: 'copy', enabled: p.editFlags.canCopy },
        { label: tr('Prilepiť'), role: 'paste', enabled: p.editFlags.canPaste },
        { label: tr('Prilepiť ako čistý text'), role: 'pasteAndMatchStyle', enabled: p.editFlags.canPaste },
        { type: 'separator' },
        { label: tr('Vybrať všetko'), role: 'selectAll' },
      );
    } else if (p.selectionText.trim()) {
      t.push({ label: tr('Kopírovať'), role: 'copy' }, { label: tr('Vybrať všetko'), role: 'selectAll' });
      const q = p.selectionText.trim().slice(0, 100);
      t.push({ label: tr('Hľadať na webe „{0}“', q.length > 30 ? `${q.slice(0, 30)}…` : q), click: () => void shell.openExternal(`https://www.bing.com/search?q=${encodeURIComponent(q)}`) });
    } else if (opts.web) {
      t.push(
        { label: tr('Späť'), enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Dopredu', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: tr('Obnoviť'), click: () => wc.reload() },
        { type: 'separator' },
        { label: tr('Kopírovať adresu stránky'), click: () => clipboard.writeText(wc.getURL()) },
        { label: tr('Otvoriť v prehliadači'), click: () => void shell.openExternal(wc.getURL()) },
      );
    } else {
      t.push({ label: tr('Vybrať všetko'), role: 'selectAll' });
    }
    while (t.length && t[t.length - 1]!.type === 'separator') t.pop();
    if (t.length) Menu.buildFromTemplate(t).popup();
  });
}
