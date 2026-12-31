// Okamžité doručenie: pre každé IMAP konto samostatné spojenie, ktoré drží otvorenú Doručenú poštu v režime IDLE.
// Pri novej správe: udalosť pre rozhranie (obnoviť zoznam a počty) a upozornenie Windows s odosielateľom a predmetom.
import { getMainWindow } from './mainwin';
import { BrowserWindow, Notification } from 'electron';
import type { AccountConfig } from '../core/account';
import * as store from './accounts';
import { log } from './diagnostics';
import { closeClient, connectWatcher } from './mail';
import * as offline from './offline';
import * as prefetch from './prefetch';
import { loadSettings } from './settings';
import { runRules } from './actions';
import { hideNotificationContent } from './applock';
import { maybeAutoReply } from './vacation';

import { tr } from '../core/i18n';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

interface Watch {
  id: string;
  key: string;
  client?: Client;
  stopped: boolean;
  lastUid: number;
  retry?: ReturnType<typeof setTimeout>;
  delay: number;
}

const watches = new Map<string, Watch>();

function send(ev: unknown) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app:event', ev);
}

const mainWindow = getMainWindow;

function notify(acc: AccountConfig, items: Array<{ uid: number; from: string; subject: string }>) {
  const s = loadSettings();
  if (s.notifications === false || !Notification.isSupported()) return;
  const win = mainWindow();
  // upozornenie aj pri otvorenej aplikácii (ako Outlook); blikanie na paneli úloh len keď je okno v pozadí
  if (win && !win.isFocused()) win.flashFrame(true);
  if (hideNotificationContent()) {
    // zamknutý program: bez odosielateľa a predmetu
    const n = new Notification({ title: tr('Orbita'), body: items.length > 1 ? tr('Nová pošta ({0})', items.length) : tr('Nová pošta') });
    n.on('click', () => {
      const w = mainWindow();
      if (w) {
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      }
    });
    n.show();
    return;
  }
  const shown = items.slice(-3);
  for (const m of shown) {
    const n = new Notification({
      title: m.from || acc.name,
      subtitle: acc.name,
      body: `${m.subject || tr('(bez predmetu)')}\n${acc.name}`,
      silent: false,
    });
    n.on('click', () => {
      const w = mainWindow();
      if (w) {
        if (w.isMinimized()) w.restore();
        w.show();
        w.focus();
      }
      send({ type: 'open-message', accountId: acc.id, folder: 'INBOX', uid: m.uid });
    });
    n.show();
  }
  if (items.length > shown.length) {
    new Notification({ title: acc.name, body: tr('Ďalšie nové správy: {0}', items.length - shown.length) }).show();
  }
}

async function fetchNew(w: Watch, acc: AccountConfig) {
  const c = w.client;
  if (!c) return;
  const items: Array<{ uid: number; from: string; subject: string }> = [];
  const forRules: Array<{ uid: number; from: string; to: string; subject: string }> = [];
  const lock = await c.getMailboxLock('INBOX');
  try {
    for await (const m of c.fetch(`${w.lastUid + 1}:*`, { uid: true, envelope: true, flags: true, headers: ['list-id', 'list-unsubscribe', 'precedence', 'auto-submitted'] }, { uid: true })) {
      if (m.uid <= w.lastUid) continue;
      w.lastUid = Math.max(w.lastUid, m.uid);
      const f = m.envelope?.from?.[0];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const to = [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].map((x: any) => `${x.name ?? ''} ${x.address ?? ''}`).join(' ');
      forRules.push({ uid: m.uid, from: `${f?.name ?? ''} ${f?.address ?? ''}`, to, subject: m.envelope?.subject ?? '' });
      if (m.flags?.has('\\Seen')) continue;
      void maybeAutoReply(acc, { fromAddress: f?.address ?? '', subject: m.envelope?.subject ?? '', messageId: m.envelope?.messageId, headers: m.headers ? m.headers.toString() : '' });
      items.push({ uid: m.uid, from: f?.name || f?.address || '', subject: m.envelope?.subject ?? '' });
    }
  } finally {
    lock.release();
  }
  const rules = loadSettings().rules ?? [];
  if (forRules.length && rules.length) {
    const hits = await runRules(acc, 'INBOX', rules, forRules).catch(() => 0);
    if (hits) log(`pravidlá: použité na ${hits} nových správ (${acc.name})`);
  }
  if (!forRules.length) return;
  log(`sledovanie pošty: ${acc.name} – nové správy ${forRules.length} (neprečítané ${items.length})`);
  send({ type: 'mail-changed', accountId: acc.id, folder: 'INBOX', newCount: items.length });
  prefetch.schedule(acc.id);
  if (items.length) notify(acc, items);
}

function schedule(w: Watch) {
  if (w.stopped) return;
  if (w.retry) clearTimeout(w.retry);
  w.retry = setTimeout(() => void start(w), w.delay);
  w.delay = Math.min(w.delay * 2, 5 * 60_000);
}

async function start(w: Watch) {
  w.retry = undefined;
  if (w.stopped) return;
  let acc: AccountConfig;
  try {
    acc = store.getImap(w.id);
  } catch {
    return;
  }
  try {
    const c = await connectWatcher(acc);
    if (w.stopped) return void closeClient(c);
    w.client = c;
    offline.markUp(acc.id);
    const box = await c.mailboxOpen('INBOX', { readOnly: true });
    // pri prvom spojení začíname od aktuálneho stavu (staré správy neohlasovať)
    if (!w.lastUid) w.lastUid = Math.max(0, Number(box.uidNext ?? 1) - 1);
    else await fetchNew(w, acc); // po výpadku dohnať zmeškané
    w.delay = 5000;
    log(`sledovanie pošty: ${acc.name} pripojené (IDLE)`);
    let busy = Promise.resolve();
    const later = (fn: () => Promise<void>) => {
      busy = busy.then(fn).catch((e) => log('sledovanie pošty: chyba', String(e)));
    };
    c.on('exists', (d: { path: string; count: number; prevCount: number }) => {
      if (d.count > d.prevCount) later(() => fetchNew(w, acc));
    });
    c.on('expunge', () => send({ type: 'mail-changed', accountId: acc.id, folder: 'INBOX', newCount: 0 }));
    c.on('flags', () => send({ type: 'mail-changed', accountId: acc.id, folder: 'INBOX', newCount: 0 }));
    // poistka: niektoré servery (staršia Zimbra, firewally) IDLE neohlásia alebo spojenie potichu zaspí –
    // každú minútu sa pozrieť na nové UID priamo
    const poll = setInterval(() => {
      if (w.client !== c || !c.usable) return;
      later(() => fetchNew(w, acc));
    }, 60_000);
    c.on('close', () => {
      clearInterval(poll);
      if (w.client === c) w.client = undefined;
      if (!w.stopped) {
        log(`sledovanie pošty: ${acc.name} odpojené, nové spojenie o ${Math.round(w.delay / 1000)} s`);
        schedule(w);
      }
    });
  } catch (e) {
    log(`sledovanie pošty: ${acc.name} sa nepripojilo`, String((e as Error)?.message ?? e));
    w.client = undefined;
    if (offline.isNetworkError(e)) offline.markDown(w.id);
    schedule(w);
  }
}

function stop(w: Watch) {
  w.stopped = true;
  if (w.retry) clearTimeout(w.retry);
  if (w.client) void closeClient(w.client);
  w.client = undefined;
}

const keyOf = (a: AccountConfig) => JSON.stringify([a.imap, a.username, a.auth ?? 'password', store.hasCredentials(a) ? 1 : 0]);

/** Zladí sledovanie s aktuálnym zoznamom kont (pri štarte a po každej zmene kont). */
export function syncWatchers() {
  const accs = store.loadAccounts().filter((a) => a.kind === 'imap') as AccountConfig[];
  const ids = new Set(accs.map((a) => a.id));
  for (const [id, w] of watches) {
    const a = accs.find((x) => x.id === id);
    if (!ids.has(id) || !a || keyOf(a) !== w.key) {
      stop(w);
      watches.delete(id);
    }
  }
  for (const a of accs) {
    if (watches.has(a.id) || !store.hasCredentials(a)) continue;
    const w: Watch = { id: a.id, key: keyOf(a), stopped: false, lastUid: 0, delay: 5000 };
    watches.set(a.id, w);
    void start(w);
  }
}

export function stopAllWatchers() {
  for (const w of watches.values()) stop(w);
  watches.clear();
}

/** Server je znova dostupný: odpojené sledovanie nečaká na ďalší pokus. */
export function wakeWatcher(accountId: string) {
  const w = watches.get(accountId);
  if (!w || w.client || !w.retry) return;
  clearTimeout(w.retry);
  w.delay = 5000;
  void start(w);
}

/** Po prebudení počítača: spojenia bývajú mŕtve, nadviazať nové hneď. */
export function reconnectWatchers() {
  for (const w of watches.values()) {
    if (w.client) void closeClient(w.client);
    w.client = undefined;
    w.delay = 2000;
    schedule(w);
  }
}

/** Skúšobné upozornenie (Nastavenia → Otestovať upozornenie). */
export function testNotification() {
  if (!Notification.isSupported()) return tr('Systém nepodporuje upozornenia.');
  const n = new Notification({ title: 'MailKlient', body: tr('Takto bude vyzerať upozornenie na novú poštu.') });
  n.show();
  const states = [...watches.values()].map((w) => {
    try {
      return `${store.getImap(w.id).name}: ${w.client ? 'sleduje sa' : tr('nepripojené')}`;
    } catch {
      return '';
    }
  });
  return tr('Upozornenie odoslané. {0}', states.filter(Boolean).join(', ') || tr('Žiadne IMAP konto sa nesleduje.'));
}
