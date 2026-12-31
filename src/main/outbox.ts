// Pošta na odoslanie: 10 s na späťvzatie („Zrušiť odoslanie“) a naplánované odoslanie („Odoslať neskôr“).
// Fronta je v userData/outbox.json, takže naplánované správy prežijú reštart (odošlú sa, keď MailKlient beží).
import { markOriginAfterSend } from './replymark';
import { hideNotificationContent } from './applock';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, Notification } from 'electron';
import type { OutboxItem, SendInput } from '../core/api';
import * as store from './accounts';
import { log } from './diagnostics';
import * as mail from './mail';
import * as offline from './offline';
import { addFollowUp } from './extras';

import { tr } from '../core/i18n';
const file = () => path.join(app.getPath('userData'), 'outbox.json');
const load = (): OutboxItem[] => {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) as OutboxItem[];
  } catch {
    return [];
  }
};
const save = (l: OutboxItem[]) => fs.writeFileSync(file(), JSON.stringify(l, null, 2), 'utf8');
const emit = (ev: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app:event', ev);
};

export function queue(accountId: string, input: SendInput, sendAt: Date, kind: 'undo' | 'later'): OutboxItem {
  const item: OutboxItem = { id: crypto.randomUUID(), accountId, input, sendAt: sendAt.toISOString(), subject: input.subject, to: input.to, kind };
  save([...load(), item]);
  emit({ type: 'outbox-changed' });
  // hlavné okno ukáže „Odosiela sa… Späť“ aj vtedy, keď sa správa odoslala zo samostatného okna (to sa hneď zavrie)
  emit({ type: 'outbox-queued', item });
  return item;
}

/** Zruší odoslanie; vráti správu, aby sa dala znova otvoriť na úpravu. */
export function cancel(id: string): OutboxItem | null {
  const l = load();
  const it = l.find((x) => x.id === id) ?? null;
  if (it) save(l.filter((x) => x.id !== id));
  emit({ type: 'outbox-changed' });
  return it;
}

export const list = () => load().filter((x) => x.kind === 'later');
export const waitingCount = () => load().filter((x) => x.waiting).length;

// ---- čakanie na pripojenie ----
const filesDir = () => path.join(app.getPath('userData'), 'outbox-files');
/** Prílohy odloženej správy skopírovať k programu – do pripojenia by ich používateľ mohol presunúť alebo zmazať. */
function keepAttachments(it: OutboxItem): OutboxItem {
  const list = it.input.attachments ?? [];
  if (!list.length) return it;
  const dir = path.join(filesDir(), it.id);
  try {
    fs.mkdirSync(dir, { recursive: true });
    const attachments = list.map((a, i) => {
      if (a.path.startsWith(dir)) return a;
      const filename = a.filename ?? path.basename(a.path);
      const to = path.join(dir, `${i}${path.extname(a.path).slice(0, 20)}`);
      fs.copyFileSync(a.path, to);
      return { ...a, path: to, filename };
    });
    return { ...it, input: { ...it.input, attachments } };
  } catch (e) {
    log('prílohy odloženej správy sa nepodarilo skopírovať', String(e));
    return it;
  }
}
const dropAttachments = (id: string) => fs.rmSync(path.join(filesDir(), id), { recursive: true, force: true });
/** Kópie príloh správ, ktoré už vo fronte nie sú (vrátené na úpravu), po týždni zmazať. */
function cleanAttachments() {
  try {
    const keep = new Set(load().map((x) => x.id));
    for (const d of fs.readdirSync(filesDir())) if (!keep.has(d) && Date.now() - fs.statSync(path.join(filesDir(), d)).mtimeMs > 7 * 86400_000) dropAttachments(d);
  } catch {
    /* priečinok ešte nie je */
  }
}
/** Správa ostane vo fronte a odošle sa hneď po pripojení. */
function holdOffline(it: OutboxItem) {
  const held: OutboxItem = { ...keepAttachments(it), kind: 'later', retry: true, waiting: true };
  save([...load().filter((x) => x.id !== it.id), held]);
  emit({ type: 'outbox-waiting', id: it.id, subject: it.subject });
  emit({ type: 'outbox-changed' });
  emit({ type: 'offline-changed' });
}

const sending = new Set<string>();
const accountOf = (id: string) => {
  try {
    return store.getImap(id);
  } catch {
    return null;
  }
};
async function tick() {
  const now = Date.now();
  for (const it of load()) {
    if (Date.parse(it.sendAt) > now || sending.has(it.id)) continue;
    // bez pripojenia sa neskúša (ani neohlasuje chyba) – počká na pripojenie
    if (offline.isDown(it.accountId)) {
      if (!it.waiting) holdOffline(it);
      continue;
    }
    sending.add(it.id);
    try {
      const acc = store.getImap(it.accountId);
      // pred odoslaním vyradiť z fronty (aby sa pri páde neodoslala dvakrát)
      save(load().filter((x) => x.id !== it.id));
      const r = await mail.sendMail(acc, it.input);
      void markOriginAfterSend(it.input);
      dropAttachments(it.id);
      if (it.input.followUpDays && r.messageId) {
        addFollowUp({ accountId: it.accountId, messageId: r.messageId, subject: it.subject, to: it.to, due: new Date(Date.now() + it.input.followUpDays * 86400_000).toISOString() });
      }
      emit({ type: 'outbox-sent', id: it.id, subject: it.subject, savedToSent: r.savedToSent });
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      // výpadok siete: počkať na pripojenie; ak pošta (IMAP) funguje a nejde len odosielanie, platí bežná chyba nižšie
      if (offline.isNetworkError(e)) {
        // späť do fronty hneď – kontrola spojenia môže trvať aj 20 s a pri páde by sa správa stratila
        save([...load(), it]);
        const acc = accountOf(it.accountId);
        const down = acc && !(await offline.check(acc));
        if (!load().some((x) => x.id === it.id)) continue; // používateľ ju medzitým zrušil
        if (down) {
          holdOffline(it);
          continue;
        }
      }
      log('odoslanie z fronty zlyhalo', it.subject, msg);
      // vrátiť do fronty o 5 minút, používateľa upozorniť
      save([...load().filter((x) => x.id !== it.id), { ...it, sendAt: new Date(Date.now() + 5 * 60_000).toISOString(), kind: 'later', retry: true, waiting: undefined }]);
      emit({ type: 'outbox-failed', id: it.id, subject: it.subject, error: msg });
      if (Notification.isSupported()) new Notification({ title: tr('Správu sa nepodarilo odoslať'), body: hideNotificationContent() ? tr('Skúsim znova o 5 minút.') : tr('{0}\n{1}\nSkúsim znova o 5 minút.', it.subject, msg) }).show();
    } finally {
      sending.delete(it.id);
      emit({ type: 'outbox-changed' });
      emit({ type: 'offline-changed' });
    }
  }
}

/** „Odoslať a prijať“: neodoslané správy (po chybe) skúsiť hneď, naplánované nechať na svoj čas. */
export async function flushRetries(): Promise<number> {
  const l = load();
  const n = l.filter((x) => x.retry).length;
  if (n) save(l.map((x) => (x.retry ? { ...x, sendAt: new Date().toISOString() } : x)));
  await tick();
  return n;
}

export function startOutbox() {
  // po výpadku skúsiť hneď aj správy, ktorých odoslanie zlyhalo tesne pred ním
  offline.onUp((id, wasDown) => {
    if (wasDown && load().some((x) => x.retry && x.accountId === id)) save(load().map((x) => (x.retry && x.accountId === id ? { ...x, sendAt: new Date().toISOString() } : x)));
  });
  cleanAttachments();
  setInterval(() => void tick(), 2000);
}
