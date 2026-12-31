import { attachmentRisk } from '../core/attrisk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { accountPartition, type AccountConfig, type AnyAccount, type ServerConfig } from '../core/account';
import type { DraftRef, PickedFile, Result, SendInput } from '../core/api';
import type { AppSettings, LauncherItem, RuleAction, Task } from '../core/settings';
import { autodetect, probeServer, type Protocol } from '../core/tls';
import * as store from './accounts';
import { autoconfig } from './autoconfig';
import * as mail from './mail';
import * as offline from './offline';
import * as prefetch from './prefetch';
import * as settings from './settings';
import * as web from './webviews';
import * as diag from './diagnostics';
import { markOriginAfterSend } from './replymark';
import { reconnectWatchers, syncWatchers, testNotification } from './watch';
import * as cache from './cache';
import { applyActions, runRulesOnFolder } from './actions';
import { snooze } from './snooze';
import * as outbox from './outbox';
import * as updater from './updater';
import * as io from './importexport';
import * as cstore from './cryptostore';
import * as zimbra from './zimbra';
import * as tasksync from './tasksync';
import * as extras from './extras';
import * as cal from './calendar';
import * as dav from './dav';
import * as localbook from './localcontacts';
import * as recent from './recent';
import * as meeting from './meeting';
import * as localcal from './localcal';
import * as backup from './backup';
import * as applock from './applock';
import * as weather from './weather';
import * as google from './google';
import * as help from './help';
import type { CalEvent, Contact } from '../core/ical';

import { tr, isLang } from '../core/i18n';
import { takePendingJump } from './jumplist';
/** Každá odpoveď ide ako { ok, data } alebo { ok:false, error, hint } – žiadne surové výnimky do UI. */
function handle<A extends unknown[], T>(channel: string, fn: (...args: A) => Promise<T> | T) {
  ipcMain.handle(channel, async (_e, ...args): Promise<Result<T>> => {
    const t0 = Date.now();
    try {
      return { ok: true, data: await fn(...(args as A)) };
    } catch (e) {
      const u = mail.toUserError(e);
      console.error(`[ipc ${channel}]`, e);
      return { ok: false, error: u.message, hint: u.hint, needsTrust: u.needsTrust };
    } finally {
      // pomalé operácie do záznamu chýb (diagnostika spomalení; bez obsahu správ – len kanál, priečinok a čas)
      const ms = Date.now() - t0;
      if (ms > 1500 && !SLOW_OK.test(channel)) diag.log(`pomalé: ${channel} ${slowArg(args)} ${ms} ms`);
    }
  });
}

/** kanály, ktoré čakajú na používateľa (dialógy, odosielanie, tlač) – tie sa nemerajú */
const SLOW_OK = /pick|save|export|import|send|print|pdf|preview|open|backup|setLanguage|oauth|google|meeting|teams|lock|recover|test|trust/i;
/** z argumentov len priečinok (reťazec bez @) – žiadne adresy ani texty */
const slowArg = (args: unknown[]) => {
  const f = args.find((a, i) => i > 0 && typeof a === 'string' && !a.includes('@') && a.length < 80);
  return f ? `[${f}]` : '';
};

/** Jednoduché volanie bez návratovej hodnoty (vložené weby). */
function on<A extends unknown[]>(channel: string, fn: (...args: A) => unknown) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      await fn(...(args as A));
    } catch (e) {
      console.error(`[ipc ${channel}]`, e);
    }
  });
}

const winOf = () => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
/** Spustiteľné a maskované prílohy sa z programu neotvárajú (len uložiť) – poistka aj mimo rozhrania. */
function blockDangerous(filename: string) {
  const r = attachmentRisk(filename);
  if (r.level === 'blocked') throw new mail.UserError(tr('Prílohu „{0}“ program neotvorí: {1} Ak ju naozaj potrebuješ, ulož ju a nechaj skontrolovať antivírusom.', filename, r.reasons.join(' ')));
}
const safeName = (n: string) => n.replace(/[\u202a-\u202e\u2066-\u2069\u200b-\u200f]/g, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 180) || 'priloha';

let openComposeWindow: ((q: Record<string, string>) => void) | undefined;
/** main.ts odovzdá funkciu na otvorenie okna písania (samostatné okno konceptu). */
export function setComposeWindowFactory(f: (q: Record<string, string>) => void) {
  openComposeWindow = f;
}

export function registerIpc() {
  handle('app:newWindow', () => openComposeWindow?.({ second: '1' }));
  handle('app:openHelp', (chapter?: string, dark?: boolean) => help.openHelp(chapter, dark));
  // kontá
  handle('accounts:list', () => ({ accounts: store.publicAccounts(), canStoreSecrets: store.canStoreSecrets() }));
  handle('accounts:save', (acc: AnyAccount, password?: string) => {
    mail.closeAllConnections(acc.id);
    cal.forget(acc.id);
    zimbra.forget(acc.id);
    const r = store.saveAccount(acc, password);
    syncWatchers();
    return r;
  });
  handle('accounts:delete', async (id: string) => {
    const acc = store.loadAccounts().find((a) => a.id === id);
    if (acc?.kind === 'imap' && acc.auth === 'oauth') await google.signOut(id).catch((): void => undefined);
    store.deleteAccount(id);
    // upratovanie nesmie zabrániť odstráneniu (pri vloženom Outlooku nie je IMAP spojenie ani cache)
    const tidy = (what: string, f: () => unknown) => {
      try {
        f();
      } catch (err) {
        diag.log(`odstránenie konta – ${what}:`, String(err));
      }
    };
    tidy('spojenia', () => mail.closeAllConnections(id));
    tidy('cache', () => cache.removeFolder(id));
    tidy('offline', () => offline.forget(id));
    tidy(tr('kalendáre'), () => localcal.forgetAccount(id));
    tidy('sledovanie', () => syncWatchers());
    if (acc?.kind === 'm365') await web.clearPartition(accountPartition(id));
    return true as const;
  });
  handle('accounts:reorder', (ids: string[]) => {
    store.reorderAccounts(ids);
    return true as const;
  });
  handle('server:probe', (cfg: ServerConfig, proto: Protocol) => probeServer(cfg, proto));
  handle('server:autodetect', (host: string, proto: Protocol) => autodetect(host, proto));
  handle('server:autoconfig', (email: string) => autoconfig(email));
  handle('account:test', (acc: AccountConfig, password?: string) => mail.testAccount(acc, password));
  // Google (Gmail): prihlásenie OAuth, štítky
  handle('google:signIn', async (id: string, hint?: string) => {
    const g = await google.signIn(id, hint);
    mail.closeAllConnections(id);
    cal.forget(id);
    dav.forgetDiscovery(id);
    syncWatchers();
    return g;
  });
  handle('google:cancel', () => {
    google.cancelSignIn();
    return true as const;
  });
  handle('google:signOut', async (id: string) => {
    await google.signOut(id);
    mail.closeAllConnections(id);
    syncWatchers();
    return true as const;
  });
  handle('google:grant', (id: string) => google.grant(id));
  handle('gmail:labels', (id: string, folder: string, uid: number) => mail.gmailLabels(store.getImap(id), folder, uid));
  handle('gmail:setLabels', (id: string, folder: string, uids: number[], add: string[], remove: string[]) =>
    mail.gmailSetLabels(store.getImap(id), folder, uids, add, remove).then((r) => {
      if (remove.some((l) => l.toLowerCase() === folder.toLowerCase() || (l === '\\Inbox' && folder.toUpperCase() === 'INBOX'))) cache.removeMessages(id, folder, uids);
      return r;
    }));

  // pošta
  handle('mail:folders', async (id: string) => {
    // bez pripojenia posledný známy zoznam priečinkov (aj po štarte programu)
    const saved = cache.cachedFolders(id);
    if (saved && offline.isDown(id)) return saved;
    try {
      const list = await mail.listFolders(store.getImap(id));
      cache.storeFolders(id, list);
      return list;
    } catch (e) {
      if (!offline.isNetworkError(e)) throw e;
      offline.markDown(id);
      if (saved) return saved;
      throw e;
    }
  });
  handle('mail:list', async (id: string, folder: string, limit?: number, preview?: boolean) => {
    const acc = store.getImap(id);
    // najprv poslať zmeny urobené bez siete – inak by zoznam zo servera na chvíľu vrátil starý stav
    if (offline.pending(id)) await offline.flush(acc);
    try {
      const list = await mail.listMessages(acc, folder, limit, preview);
      if (offline.isDown(id)) offline.markUp(id);
      return list;
    } catch (e) {
      if (offline.isNetworkError(e)) offline.markDown(id);
      throw e;
    }
  });
  handle('mail:listCached', (id: string, folder: string, limit?: number) => mail.listCached(id, folder, limit));
  handle('mail:flaggedAll', (limit?: number) => cache.flaggedAll(limit ?? 12));
  handle('mail:search', (q: string, accountId?: string, folder?: string, field?: string) => cache.search(q, { account: accountId, folder, field }));
  handle('mail:searchServer', (id: string, folder: string, q: string, field?: string) => mail.searchServer(store.getImap(id), folder, q, 200, field));
  handle('mail:keywords', async (id: string, folder: string, uids: number[], add: string[], remove: string[]) => {
    await offline.apply(store.getImap(id), folder, uids, { kind: 'keywords', add, remove });
    return true as const;
  });
  handle('mail:thread', (id: string, messageId: string) => cache.threadOf(id, messageId));
  handle('mail:actions', async (id: string, folder: string, uids: number[], actions: RuleAction[]) => {
    await applyActions(store.getImap(id), folder, uids, actions);
    return true as const;
  });
  handle('mail:snooze', (id: string, folder: string, uid: number, messageId: string, subject: string, until: string) =>
    snooze(id, folder, uid, messageId, subject, until));
  handle('rules:run', (id: string, folder: string) => runRulesOnFolder(store.getImap(id), folder, settings.loadSettings().rules ?? []));
  handle('mail:openDraft', (id: string, folder: string, uid: number) => mail.openDraft(store.getImap(id), folder, uid));
  handle('outbox:queue', (id: string, input: SendInput, sendAt: string, kind: 'undo' | 'later') => outbox.queue(id, input, new Date(sendAt), kind));
  handle('outbox:cancel', (outId: string) => outbox.cancel(outId));
  handle('outbox:list', () => outbox.list());
  handle('offline:state', () => offline.state(outbox.waitingCount()));
  handle('window:message', (id: string, folder: string, uid: number) => {
    openComposeWindow?.({ view: '1', acc: id, folder, uid: String(uid) });
    return true as const;
  });
  handle('window:reply', (id: string, folder: string, uid: number, mode: string) => {
    openComposeWindow?.({ compose: '1', mode, acc: id, folder, uid: String(uid) });
    return true as const;
  });
  // zmena správy v inom okne → ostatné okná obnovia zoznam
  handle('mail:changed', (id: string, folder: string) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app:event', { type: 'mail-changed', accountId: id, folder, newCount: 0 });
    return true as const;
  });
  handle('mail:folderOp', (id: string, op: 'create' | 'rename' | 'delete' | 'markRead' | 'empty' | 'dedupeDrafts', path: string, name?: string) =>
    mail.folderOp(store.getImap(id), op, path, name),
  );
  handle('mail:sendReceive', async () => {
    reconnectWatchers();
    return { retried: await outbox.flushRetries() };
  });
  handle('window:compose', (id: string, folder: string, uid: number) => {
    openComposeWindow?.({ compose: '1', acc: id, folder, uid: String(uid) });
    return true as const;
  });
  handle('dav:collections', (id: string) => cal.collections(store.getImap(id), true));
  handle('cal:events', (id: string, ids: string[], from: string, to: string) => cal.events(store.getImap(id), ids, from, to));
  handle('cal:save', (id: string, calendarId: string, e: CalEvent, invite: boolean) => cal.save(store.getImap(id), calendarId, e, invite));
  handle('cal:delete', (id: string, e: CalEvent, notify: boolean) => cal.remove(store.getImap(id), e, notify));
  handle('cal:addLocal', (id: string, name: string, color?: string) => localcal.addLocal(store.getImap(id).id, name, color));
  handle('cal:subscribe', (id: string, url: string, name?: string, color?: string) => localcal.subscribe(store.getImap(id).id, url, name, color));
  handle('cal:rename', (calId: string, name: string, color?: string) => localcal.rename(calId, name, color));
  handle('cal:removeCal', (calId: string) => localcal.removeCal(calId));
  handle('rss:fetch', (url: string) => localcal.fetchFeedText(url));
  handle('ics:upcoming', (url: string, count: number, maxAgeMin?: number) => localcal.upcoming(url, count, maxAgeMin));
  handle('cal:subInfo', (calId: string) => localcal.subInfo(calId));
  handle('cal:import', async (id: string, calendarId: string) => {
    const text = await localcal.pickIcs(winOf());
    return text === null ? null : cal.importIcs(store.getImap(id), calendarId, text);
  });
  handle('cal:respond', (id: string, folder: string, uid: number, ps: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') => cal.respond(store.getImap(id), folder, uid, ps));
  handle('meet:teams', (accountId: string) => meeting.openTeamsForLink(accountId));
  handle('meet:teamsClose', () => meeting.closeTeamsWindow());
  handle('meet:jitsi', (url: string) => meeting.openJitsi(url));
  handle('clipboard:read', () => meeting.readClipboardText());
  handle('recent:list', () => recent.list());
  handle('recent:add', (items: { name?: string; email: string }[], migrate?: boolean) => recent.add(items, !!migrate));
  handle('recent:remove', (emails: string[]) => recent.remove(emails));
  handle('local:list', () => localbook.list());
  handle('local:put', (items: Contact[]) => localbook.put(items));
  handle('local:remove', (uids: string[]) => localbook.remove(uids));
  handle('contacts:pickImport', () => localbook.pickImport(winOf()));
  handle('contacts:saveExport', (name: string, text: string) => localbook.saveExport(winOf(), name, text));
  handle('card:list', (id: string) => cal.contactList(store.getImap(id)));
  handle('card:save', (id: string, bookId: string, c: Contact) => cal.contactSave(store.getImap(id), bookId, c));
  handle('card:delete', async (id: string, href: string) => {
    await dav.deleteContact(store.getImap(id), href);
    return true as const;
  });
  handle('io:messageAsFile', (id: string, folder: string, uid: number, subject: string) => io.messageAsFile(store.getImap(id), folder, uid, subject));
  handle('io:exportEml', (id: string, folder: string, uid: number, subject: string) => io.exportEml(store.getImap(id), folder, uid, subject));
  handle('io:exportMbox', (id: string, folder: string) => io.exportMbox(store.getImap(id), folder));
  handle('io:importFiles', (id: string, folder: string) => io.importFiles(store.getImap(id), folder));
  handle('io:importThunderbird', (id: string) => io.importThunderbird(store.getImap(id)));
  handle('crypto:summary', () => cstore.summary());
  handle('crypto:pgpGenerate', (name: string, email: string, pass: string) => cstore.pgpGenerate(name, email, pass));
  handle('crypto:pick', async (kind: 'pgp' | 'p12' | 'cert') => {
    const w = winOf();
    const filters =
      kind === 'pgp' ? [{ name: tr('Kľúč PGP'), extensions: ['asc', 'gpg', 'pgp', 'key', 'txt'] }]
      : kind === 'p12' ? [{ name: tr('Certifikát s kľúčom'), extensions: ['p12', 'pfx'] }]
      : [{ name: tr('Certifikát'), extensions: ['cer', 'crt', 'pem', 'der'] }];
    const opts = { title: tr('Vyberte súbor'), properties: ['openFile'] as Array<'openFile'>, filters };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? '' : r.filePaths[0] ?? '';
  });
  handle('crypto:pgpImportFile', (file: string, pass?: string) => cstore.pgpImport(fs.readFileSync(file, 'utf8'), pass));
  handle('crypto:pgpImportText', (text: string, pass?: string) => cstore.pgpImport(text, pass));
  handle('crypto:smimeImportFile', (file: string, pass: string) => {
    try {
      return cstore.smimeImportP12(fs.readFileSync(file), pass);
    } catch (e) {
      throw new mail.UserError(/password|MAC|Invalid/i.test(String((e as Error).message)) ? tr('Nesprávne heslo k súboru .p12.') : (e as Error).message);
    }
  });
  handle('crypto:certImportFile', (file: string) => cstore.smimeImportCert(fs.readFileSync(file)));
  handle('crypto:pgpExport', async (fp: string) => {
    const w = winOf();
    const opts = { title: tr('Uložiť verejný kľúč'), defaultPath: path.join(os.homedir(), 'Documents', `verejny-kluc-${fp.slice(-8)}.asc`) };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return '';
    fs.writeFileSync(r.filePath, cstore.pgpExportPublic(fp), 'utf8');
    return r.filePath;
  });
  handle('crypto:remove', (kind: 'pgpOwn' | 'pgpContacts' | 'smimeOwn' | 'smimeContacts', id: string) => {
    cstore.remove(kind, id);
    return true as const;
  });
  // Zimbra
  const zacc = (id: string) => store.getImap(id);
  handle('zimbra:check', (id: string) => zimbra.isZimbra(zacc(id)));
  handle('zimbra:version', (id: string) => zimbra.serverVersion(zacc(id)));
  handle('zimbra:gal', (id: string, q: string) => zimbra.galSearch(zacc(id), q));
  handle('zimbra:galAuto', (id: string, q: string) => zimbra.galAutocomplete(zacc(id), q));
  handle('zimbra:freeBusy', (id: string, emails: string[], from: number, to: number) => zimbra.freeBusy(zacc(id), emails, from, to));
  handle('zimbra:resources', (id: string) => zimbra.resources(zacc(id)));
  handle('zimbra:shares', (id: string) => zimbra.shares(zacc(id)));
  handle('zimbra:mount', (id: string, sh: zimbra.Share, name: string) => zimbra.mountShare(zacc(id), sh, name));
  handle('zimbra:getOoo', (id: string) => zimbra.getOoo(zacc(id)));
  handle('zimbra:setOoo', (id: string, o: zimbra.ServerOoo) => zimbra.setOoo(zacc(id), o));
  handle('zimbra:getFilters', (id: string) => zimbra.getFilters(zacc(id)));
  handle('zimbra:setFilters', (id: string, r: zimbra.ServerRule[]) => zimbra.setFilters(zacc(id), r));
  handle('zimbra:signatures', (id: string) => zimbra.getSignatures(zacc(id)));
  handle('zimbra:saveSignature', (id: string, sig: { id?: string; name: string; html: string; text: string }) => zimbra.saveSignature(zacc(id), sig));
  handle('zimbra:identities', (id: string) => zimbra.getIdentities(zacc(id)));
  handle('zimbra:tags', (id: string) => zimbra.tags(zacc(id)));
  handle('zimbra:briefcase', (id: string, q: string) => zimbra.briefcase(zacc(id), q));
  handle('zimbra:download', (id: string, d: zimbra.BriefcaseDoc) => zimbra.downloadDoc(zacc(id), d));
  handle('zimbra:quota', async (id: string) => {
    const acc = zacc(id);
    if (await zimbra.isZimbra(acc)) {
      const q = await zimbra.quota(acc).catch(() => null);
      if (q && q.limit) return q;
    }
    return mail.imapQuota(acc).catch(() => null);
  });
  handle('zimbra:changePassword', async (id: string, oldPass: string, newPass: string) => {
    const acc = zacc(id);
    await zimbra.changePassword(acc, oldPass, newPass);
    mail.closeAllConnections(id);
    store.saveAccount(store.getAccount(id), newPass);
    syncWatchers();
    return true as const;
  });
  handle('zimbra:getWB', (id: string) => zimbra.getWhiteBlack(zacc(id)));
  handle('zimbra:setWB', (id: string, w: string[], b: string[]) => zimbra.setWhiteBlack(zacc(id), w, b));
  handle('zimbra:block', (id: string, email: string) => zimbra.blockSender(zacc(id), email));
  handle('tasks:sync', (tasks: Task[]) => tasksync.syncTasks(tasks));
  handle('tasks:delete', (t: Task) => tasksync.deleteRemote(t));
  handle('app:info', () => ({ version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, platform: `${process.platform} ${process.arch}` }));
  handle('mail:print', (id: string, folder: string, uid: number, pdf: boolean) => extras.printMessage(store.getImap(id), folder, uid, pdf));
  handle('mail:previewFile', (file: string, filename?: string) => extras.previewLocalFile(file, filename));
  handle('mail:preview', (id: string, folder: string, uid: number, index: number) => extras.previewAttachment(store.getImap(id), folder, uid, index));
  handle('mail:unsubscribe', (id: string, u: { url?: string; mailto?: string; oneClick?: boolean }) => extras.unsubscribe(store.getImap(id), u));
  handle('app:unread', (total: number, badge?: string) => {
    extras.setUnread(total, badge);
    return true as const;
  });
  handle('web:openOffice', async (url: string) => {
    if (!/^https:\/\//i.test(url)) throw new mail.UserError(tr('Neplatná adresa dokumentu.'));
    const app = /\.xlsx?(\b|$)|excel|:x:/i.test(url) ? 'ms-excel' : /\.pptx?(\b|$)|powerpoint|:p:/i.test(url) ? 'ms-powerpoint' : 'ms-word';
    await shell.openExternal(`${app}:ofe|u|${url}`);
    return true as const;
  });
  handle('diag:testNotification', () => testNotification());
  handle('update:check', () => updater.check());
  handle('update:install', () => {
    updater.installNow();
    return true as const;
  });
  handle('mail:get', async (id: string, folder: string, uid: number) => {
    const acc = store.getImap(id);
    const notSaved = () => new mail.UserError(tr('Táto správa ešte nie je uložená v počítači.'), tr('Otvorí sa po pripojení k internetu.'));
    if (offline.isDown(id) && !cache.cachedSource(id, folder, uid)) throw notSaved();
    const full = await mail.getMessage(acc, folder, uid).catch((e) => {
      if (!offline.isNetworkError(e)) throw e;
      offline.markDown(id);
      throw notSaved();
    });
    // správa z počítača: prečítané označiť na serveri (bez siete neskôr)
    if (cache.cachedSummary(id, folder, uid)?.seen === false) void offline.apply(acc, folder, [uid], { kind: 'flags', seen: true }).catch((): void => undefined);
    return full;
  });
  handle('mail:send', async (id: string, msg: SendInput) => {
    const r = await mail.sendMail(store.getImap(id), msg);
    void markOriginAfterSend(msg);
    return r;
  });
  handle('weather:search', (q: string) => weather.searchPlace(q));
  handle('weather:forecast', (lat: number, lon: number) => weather.forecast(lat, lon));
  handle('mail:redirect', (id: string, folder: string, uid: number, to: string) => mail.redirectMessage(store.getImap(id), folder, uid, to));
  handle('mail:replyInfo', (id: string, messageId: string) => mail.replyInfo(store.getImap(id), messageId));
  handle('mail:flags', async (id: string, folder: string, uids: number[], flags: { seen?: boolean; flagged?: boolean }) => {
    await offline.apply(store.getImap(id), folder, uids, { kind: 'flags', ...flags });
    return true as const;
  });
  handle('mail:delete', (id: string, folder: string, uids: number[]) => offline.apply(store.getImap(id), folder, uids, { kind: 'delete' }));
  handle('mail:move', async (id: string, folder: string, uids: number[], dest: string) => {
    await offline.apply(store.getImap(id), folder, uids, { kind: 'move', dest });
    return true as const;
  });
  handle('mail:saveDraft', (id: string, msg: SendInput, prev?: DraftRef) => mail.saveDraft(store.getImap(id), msg, prev));
  handle('mail:deleteDraft', (id: string, d: DraftRef) => mail.deleteDraft(store.getImap(id), d));
  handle('mail:unread', (id: string) => mail.unreadCount(store.getImap(id)));
  handle('mail:archive', (id: string, folder: string, uids: number[]) => 
    offline.apply(store.getImap(id), folder, uids, { kind: 'archive' }).then((r) => ({ movedTo: r.movedTo ?? '' })));
  handle('mail:attachment-open', async (id: string, folder: string, uid: number, index: number) => {
    const a = await mail.getAttachment(store.getImap(id), folder, uid, index);
    blockDangerous(a.filename);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailklient-'));
    const file = path.join(dir, safeName(a.filename));
    fs.writeFileSync(file, a.content);
    const err = await shell.openPath(file);
    if (err) throw new mail.UserError(tr('Prílohu sa nepodarilo otvoriť: {0}', err));
    return true as const;
  });
  handle('mail:attachment-save', async (id: string, folder: string, uid: number, index: number) => {
    const a = await mail.getAttachment(store.getImap(id), folder, uid, index);
    const w = winOf();
    const opts = { title: tr('Uložiť prílohu'), defaultPath: path.join(os.homedir(), 'Downloads', safeName(a.filename)) };
    const r = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, a.content);
    return r.filePath;
  });
  // Uložiť všetky prílohy správy do zvoleného priečinka (rovnaké názvy → „názov (2).ext“)
  handle('mail:attachments-save-all', async (id: string, folder: string, uid: number, indexes: number[]) => {
    const w = winOf();
    const opts: Electron.OpenDialogOptions = { title: tr('Uložiť všetky prílohy do priečinka'), defaultPath: path.join(os.homedir(), 'Downloads'), properties: ['openDirectory', 'createDirectory'] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = r.filePaths[0];
    const acc = store.getImap(id);
    let count = 0;
    for (const i of indexes) {
      const a = await mail.getAttachment(acc, folder, uid, i);
      const name = safeName(a.filename);
      const ext = path.extname(name);
      const base = name.slice(0, name.length - ext.length);
      let file = path.join(dir, name);
      for (let n = 2; fs.existsSync(file); n++) file = path.join(dir, `${base} (${n})${ext}`);
      fs.writeFileSync(file, a.content);
      count++;
    }
    return { dir, count };
  });
  handle('files:openFolder', (dir: string) => shell.openPath(dir));
  handle('files:pick', async (): Promise<PickedFile[]> => {
    const w = winOf();
    const opts: Electron.OpenDialogOptions = { title: tr('Priložiť súbory'), properties: ['openFile', 'multiSelections'] };
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled) return [];
    return r.filePaths.map((p) => ({ path: p, filename: path.basename(p), size: fs.statSync(p).size }));
  });

  // nastavenia a spúšťače
  handle('settings:get', () => settings.loadSettings());
  handle('settings:save', (s: AppSettings) => {
    const before = settings.loadSettings().offlineDays;
    const r = settings.saveSettings(s);
    if (before !== s.offlineDays) prefetch.applyDays();
    // viac hlavných okien: ostatné si načítajú nové nastavenia (inak by ich pri ďalšom uložení prepísali starými)
    const from = winOf();
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && w !== from) w.webContents.send('app:event', { type: 'settings-changed' });
    return r;
  });
  handle('signatures:outlook', () => settings.outlookSignatures());
  handle('launcher:pick', () => settings.pickProgram(winOf()));
  handle('app:takeJump', async () => takePendingJump());
  handle('app:setLanguage', async (l: string) => {
    if (!isLang(l)) throw new mail.UserError('?');
    settings.saveSettings({ ...settings.loadSettings(), language: l });
    setTimeout(() => {
      app.relaunch();
      app.exit(0);
    }, 150);
  });
  handle('web:pickHtml', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: tr('Vyber lokálnu stránku'),
      properties: ['openFile'],
      filters: [{ name: tr('Stránky HTML'), extensions: ['html', 'htm', 'xhtml'] }, { name: tr('Ďalšie (PDF, SVG, text)'), extensions: ['pdf', 'svg', 'txt'] }],
    };
    const w = winOf();
    const r = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
    const f = r.canceled ? undefined : r.filePaths[0];
    if (!f) return null;
    return { url: pathToFileURL(f).toString(), name: path.basename(f).replace(/\.[^.]+$/, '') };
  });
  handle('launcher:run', (l: LauncherItem) => settings.runLauncher(l));
  handle('launcher:icon', (target: string) => settings.programIcon(target));
  handle('launcher:pickIcon', () => settings.pickLauncherIcon(winOf()));
  handle('lock:status', () => applock.status());
  handle('lock:now', () => applock.lockNow());
  handle('lock:unlock', (s: string) => applock.unlock(s));
  handle('lock:touchId', () => applock.unlockTouchId());
  handle('lock:set', (k: 'pin' | 'password', s: string, c?: string) => applock.setSecret(k, s, c));
  handle('lock:disable', (c: string) => applock.disable(c));
  handle('lock:options', (o: Partial<import('../core/api').LockOptions>) => applock.setOptions(o));
  handle('lock:recoverAccount', (id: string, pw: string) => applock.recoverWithAccount(id, pw));
  handle('lock:recoverCode', (code: string) => applock.recoverWithCode(code));
  handle('lock:reset', (t: string, k: 'pin' | 'password', s: string) => applock.resetWith(t, k, s));
  handle('backup:export', (parts: backup.BackupParts) => backup.exportBackup(winOf(), parts));
  handle('backup:pick', () => backup.pickBackup(winOf()));
  handle('backup:apply', (token: string, parts: backup.BackupParts & { settings: boolean }) => backup.applyBackup(token, parts));

  ipcMain.handle('app:openExternal', async (_e, url: string) => {
    if (/^(https?|mailto):/i.test(url)) await shell.openExternal(url);
  });

  // stabilita vykresľovania a záznam chýb
  handle('diag:gpuDisabled', () => diag.gpuDisabled());
  handle('diag:gpuForced', () => diag.gpuForced());
  on('diag:setGpuForced', (on: boolean) => diag.setGpuForced(on));
  on('diag:setGpuDisabled', (off: boolean) => diag.setGpuDisabled(off));
  on('diag:openLog', () => diag.openLog());
  on('diag:log', (msg: string) => diag.log('renderer:', String(msg).slice(0, 2000)));

  // vložené weby
  on('web:clear', (partition: string) => web.clearPartition(partition));
  on('web:openOutside', (url: string) => web.openOutside(url));
}

