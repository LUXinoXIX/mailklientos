// Pomocník: návod pre používateľa ako HTML v samostatnom okne (pribalený v programe, funguje bez internetu).
// Slovenský pre slovenské a české rozhranie, anglický pre ostatné jazyky.
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import { lang, tr } from '../core/i18n';

let win: BrowserWindow | null = null;

/** Priečinok s návodom: v nainštalovanom programe resources/help, pri vývoji assets/help. */
export function helpDir(): string {
  const packed = path.join(process.resourcesPath ?? '', 'help');
  if (app.isPackaged && fs.existsSync(packed)) return packed;
  return path.join(app.getAppPath(), 'assets', 'help');
}

export const helpLang = (): 'sk' | 'en' => (lang() === 'sk' || lang() === 'cs' ? 'sk' : 'en');

const insideHelp = (url: string) => {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:') return false;
    const p = path.resolve(decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, '$1')));
    return p.startsWith(path.resolve(helpDir()));
  } catch {
    return false;
  }
};

/** Otvorí (alebo prenesie dopredu) okno Pomocníka na zvolenej kapitole. */
export function openHelp(chapter?: string, dark?: boolean, language?: 'sk' | 'en') {
  const l = language ?? helpLang();
  const file = path.join(helpDir(), l, 'index.html');
  if (!fs.existsSync(file)) throw new Error(tr('Pomocník sa nenašiel v inštalácii programu.'));
  const opts = { hash: chapter && /^[a-z0-9-]+$/.test(chapter) ? chapter : '', query: { theme: dark ? 'dark' : 'light' } };
  if (win && !win.isDestroyed()) {
    void win.loadFile(file, opts);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    title: tr('Orbita – Pomocník'),
    backgroundColor: dark ? '#1f2124' : '#ffffff',
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  // len stránky Pomocníka; webové odkazy v prehliadači, nič iné sa neotvorí
  win.webContents.on('will-navigate', (e, url) => {
    if (insideHelp(url)) return;
    e.preventDefault();
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadFile(file, opts);
}
