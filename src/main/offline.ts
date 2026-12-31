// Práca bez internetu: stav pripojenia kont a zmeny správ (prečítané, vlajka, kategória, presun, odstránenie),
// ktoré sa urobili bez siete. Zmena sa hneď prejaví v lokálnej cache a na server sa pošle po pripojení v pôvodnom poradí.
// Zmeny sú v userData/offline-ops.json, takže prežijú aj reštart programu.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, net } from 'electron';
import type { AccountConfig } from '../core/account';
import type { OfflineState } from '../core/api';
import { probeServer } from '../core/tls';
import * as store from './accounts';
import * as cache from './cache';
import { log } from './diagnostics';
import * as mail from './mail';

export type Change =
  | { kind: 'flags'; seen?: boolean; flagged?: boolean }
  | { kind: 'keywords'; add: string[]; remove: string[] }
  | { kind: 'move'; dest: string }
  | { kind: 'delete' }
  | { kind: 'archive' };
interface Op {
  id: string;
  accountId: string;
  folder: string;
  uids: number[];
  /** UID platia len pri rovnakej UIDVALIDITY priečinka – inak by sa zmena týkala iných správ */
  uidValidity?: string;
  change: Change;
  tries: number;
}

const file = () => path.join(app.getPath('userData'), 'offline-ops.json');
let ops: Op[] | null = null;
function load(): Op[] {
  if (ops) return ops;
  try {
    ops = JSON.parse(fs.readFileSync(file(), 'utf8')) as Op[];
  } catch {
    ops = [];
  }
  return ops;
}
function save(l: Op[]) {
  ops = l;
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(l), 'utf8');
  fs.renameSync(tmp, file());
}
const emit = (ev: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app:event', ev);
};

// ---- stav pripojenia ----
const down = new Set<string>();
const upHooks: Array<(accountId: string, wasDown: boolean) => void> = [];
/** zavolá sa, keď je server konta dostupný (po výpadku aj po prvom spojení) */
export const onUp = (fn: (accountId: string, wasDown: boolean) => void) => void upHooks.push(fn);
export const isDown = (accountId: string) => down.has(accountId);
/** chyba znamená, že sa server nedá dosiahnuť (nie zlé heslo, certifikát ani odmietnutý príkaz) */
export const isNetworkError = (e: unknown) => (e instanceof mail.UserError && !!e.offline) || (!net.isOnline() && !(e instanceof mail.UserError && (e.auth || e.needsTrust)));

export function markDown(accountId: string) {
  if (down.has(accountId)) return;
  down.add(accountId);
  log('offline: server konta nie je dostupný');
  mail.abortConnections(accountId);
  emit({ type: 'offline-changed' });
}
export function markUp(accountId: string) {
  const wasDown = down.delete(accountId);
  if (wasDown) {
    log('offline: server konta je znova dostupný');
    emit({ type: 'offline-changed' });
  }
  for (const fn of upHooks) fn(accountId, wasDown);
}

/** Skúsi server konta novým spojením bez prihlásenia (staré môže byť mŕtve); vráti true, ak je dostupný. */
export async function check(acc: AccountConfig): Promise<boolean> {
  const r = net.isOnline() ? await probeServer(acc.imap, 'imap', 10_000) : { ok: false, offline: true };
  if (!r.ok && r.offline) {
    markDown(acc.id);
    return false;
  }
  if (isDown(acc.id)) markUp(acc.id);
  return true;
}

export const pending = (accountId?: string) => load().filter((o) => !accountId || o.accountId === accountId).length;

export function state(waiting: number): OfflineState {
  const names = store.loadAccounts().filter((a) => down.has(a.id)).map((a) => a.name);
  return { down: names, changes: pending(), waiting };
}

/** Odstránené konto: jeho odložené zmeny už nemajú kam ísť. */
export function forget(accountId: string) {
  down.delete(accountId);
  if (pending(accountId)) save(load().filter((o) => o.accountId !== accountId));
  emit({ type: 'offline-changed' });
}

// ---- zmeny správ ----
type ChangeResult = { movedTo: string | null };

async function run(acc: AccountConfig, folder: string, uids: number[], c: Change): Promise<ChangeResult> {
  switch (c.kind) {
    case 'flags':
      await mail.setFlags(acc, folder, uids, { seen: c.seen, flagged: c.flagged });
      return { movedTo: null };
    case 'keywords':
      await mail.setKeywords(acc, folder, uids, c.add, c.remove);
      return { movedTo: null };
    case 'move':
      await mail.moveMessages(acc, folder, uids, c.dest);
      return { movedTo: c.dest };
    case 'delete':
      return mail.deleteMessages(acc, folder, uids);
    case 'archive':
      return mail.archiveMessages(acc, folder, uids);
  }
}

/** Prejav zmeny v lokálnej cache (kým sa nepošle na server). */
function applyLocal(acc: AccountConfig, folder: string, uids: number[], c: Change): ChangeResult {
  const special = (use: string, fallback: string) => cache.cachedFolders(acc.id)?.find((f) => f.specialUse === use)?.path ?? fallback;
  if (c.kind === 'flags') {
    cache.updateFlags(acc.id, folder, uids, { seen: c.seen, flagged: c.flagged });
    return { movedTo: null };
  }
  if (c.kind === 'keywords') {
    for (const uid of uids) {
      const cur = cache.cachedSummary(acc.id, folder, uid)?.keywords ?? [];
      cache.updateKeywords(acc.id, folder, uid, [...new Set([...cur.filter((k) => !c.remove.includes(k)), ...c.add])]);
    }
    return { movedTo: null };
  }
  cache.removeMessages(acc.id, folder, uids);
  if (c.kind === 'move') return { movedTo: c.dest };
  if (c.kind === 'archive') return { movedTo: special('\\Archive', 'Archive') };
  const trash = special('\\Trash', 'Trash');
  return { movedTo: trash === folder ? null : trash };
}

/** Vykoná zmenu na serveri; bez pripojenia ju odloží. Poradie zmien konta sa zachová. */
export async function apply(acc: AccountConfig, folder: string, uids: number[], change: Change): Promise<ChangeResult> {
  if (!uids.length || (change.kind === 'move' && change.dest === folder)) return { movedTo: null };
  if (!isDown(acc.id)) {
    if (pending(acc.id)) await flush(acc);
    if (!pending(acc.id)) {
      try {
        return await run(acc, folder, uids, change);
      } catch (e) {
        if (!isNetworkError(e)) throw e;
        markDown(acc.id);
      }
    }
  }
  save([...load(), { id: crypto.randomUUID(), accountId: acc.id, folder, uids, uidValidity: cache.uidValidityOf(acc.id, folder), change, tries: 0 }]);
  const r = applyLocal(acc, folder, uids, change);
  emit({ type: 'offline-changed' });
  return r;
}

const flushing = new Map<string, Promise<void>>();
/** Pošle odložené zmeny konta na server (naraz beží len jedno odosielanie na konto). */
export function flush(acc: AccountConfig): Promise<void> {
  const cur = flushing.get(acc.id);
  if (cur) return cur;
  if (!pending(acc.id)) return Promise.resolve();
  const p = doFlush(acc).finally(() => flushing.delete(acc.id));
  flushing.set(acc.id, p);
  return p;
}

async function doFlush(acc: AccountConfig) {
  const touched = new Set<string>();
  let dropped = 0;
  const remove = (id: string) => save(load().filter((o) => o.id !== id));
  for (;;) {
    const op = load().find((o) => o.accountId === acc.id);
    if (!op) break;
    try {
      const v = op.uidValidity ? await mail.uidValidity(acc, op.folder) : undefined;
      if (v && v !== op.uidValidity) {
        log('offline: priečinok bol na serveri obnovený, odložená zmena sa nepoužije');
        dropped++;
      } else await run(acc, op.folder, op.uids, op.change);
      remove(op.id);
      touched.add(op.folder);
    } catch (e) {
      if (isNetworkError(e)) {
        markDown(acc.id);
        break;
      }
      // prihlásenie alebo certifikát: zmeny počkajú, kým sa konto opraví
      if (e instanceof mail.UserError && (e.auth || e.needsTrust)) break;
      log('offline: zmenu sa nepodarilo urobiť na serveri', op.change.kind, String((e as Error)?.message ?? e));
      if (op.tries >= 2) {
        remove(op.id);
        touched.add(op.folder);
        dropped++;
        continue;
      }
      save(load().map((o) => (o.id === op.id ? { ...o, tries: o.tries + 1 } : o)));
      break;
    }
  }
  if (dropped) emit({ type: 'offline-dropped', count: dropped });
  for (const folder of touched) emit({ type: 'mail-changed', accountId: acc.id, folder, newCount: 0 });
  emit({ type: 'offline-changed' });
}

const imapAccounts = () => store.loadAccounts().filter((a) => a.kind === 'imap') as AccountConfig[];

/** Sleduje sieť počítača a skúša nedostupné servery. reconnect / wake = znovu pripojiť sledovanie pošty (všetkých / jedného konta). */
export function startOffline(reconnect: () => void, wake: (accountId: string) => void) {
  onUp((id) => {
    wake(id);
    const acc = imapAccounts().find((a) => a.id === id);
    if (acc) void flush(acc);
  });
  let online = net.isOnline();
  setInterval(() => {
    const now = net.isOnline();
    if (now === online) return;
    online = now;
    if (now) reconnect();
    else for (const a of imapAccounts()) markDown(a.id);
  }, 3000);
  setInterval(() => {
    if (!net.isOnline()) return;
    for (const a of imapAccounts()) {
      if (isDown(a.id)) void check(a);
      else if (pending(a.id)) void flush(a);
    }
  }, 30_000);
}
