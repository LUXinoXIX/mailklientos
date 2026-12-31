// IMAP (imapflow) a SMTP (nodemailer) nad nastaveniami konta z TLS jadra.
// Operácie zdieľajú jedno trvalé spojenie na konto (pool nižšie).
import crypto from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { isGmail, type AccountConfig, type ServerConfig } from '../core/account';
import type { AccountTestResult, DraftRef, FolderInfo, MessageFull, MessageSummary, ReplyInfo, SendInput } from '../core/api';
import {
  explainError, explainVerify, imapflowConnection, isNetworkFailure, nodemailerConnection, probeServer, verifySocket,
  type Protocol,
} from '../core/tls';
import { getPassword } from './accounts';
import * as google from './google';
import * as cache from './cache';
import * as secure from './securemail';
import { parseEvents, parseMethod } from '../core/ical';

import { tr } from '../core/i18n';
import { log } from './diagnostics';
/** Dátum správy ako ISO text; neplatný dátum (poškodená hlavička Date) nesmie zhodiť načítanie celého priečinka
    („Invalid time value“) – skúsi sa ďalší zdroj (čas doručenia na server), inak null. */
export function safeIso(...ds: unknown[]): string | null {
  for (const d of ds) {
    if (d === undefined || d === null || d === '') continue;
    const t = d instanceof Date ? d.getTime() : new Date(d as string | number).getTime();
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return null;
}

export class UserError extends Error {
  /** server sa nedá dosiahnuť (práca bez internetu) */
  offline?: boolean;
  /** zlé alebo chýbajúce prihlásenie */
  auth?: boolean;
  constructor(message: string, public hint?: string, public needsTrust?: boolean) {
    super(message);
  }
}

const withMark = (u: UserError, m: Partial<Pick<UserError, 'offline' | 'auth'>>) => Object.assign(u, m);
/** Preloží chybu knižnice na zrozumiteľnú správu. */
export function toUserError(e: unknown, cfg?: ServerConfig): UserError {
  if (e instanceof UserError) return e;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const err = e as any;
  const text = `${err?.responseText ?? ''} ${err?.response ?? ''} ${err?.message ?? ''}`;
  if (cfg && /gmail|googlemail/i.test(cfg.host) && (err?.authenticationFailed || /AUTHENTICATIONFAILED|invalid credentials|EAUTH|535|534/i.test(`${text} ${err?.code ?? ''}`)))
    return withMark(new UserError(
      tr('Google odmietol prihlásenie.'),
      /application-specific|app password|InvalidSecondFactor/i.test(text)
        ? tr('Gmail vyžaduje heslo pre aplikácie (16 znakov z Google konta → Zabezpečenie → Heslá aplikácií), nie bežné heslo.')
        : tr('Pri hesle pre aplikácie skontroluj, či je správne (bez medzier nevadí). Pri prihlásení cez Google sa prihlás znova v nastaveniach konta.'),
    ), { auth: true });
  if (err?.authenticationFailed || /AUTHENTICATIONFAILED|authentication failed|invalid credentials|EAUTH|535/i.test(`${text} ${err?.code ?? ''}`))
    return withMark(new UserError(tr('Prihlásenie zlyhalo: nesprávne meno alebo heslo.'), tr('Pri Zimbre býva meno celý e-mail alebo len časť pred @.')), { auth: true });
  if (/LOGINDISABLED|PRIVACYREQUIRED/i.test(text))
    return new UserError(tr('Server nepovoľuje prihlásenie bez šifrovania.'), tr('Nastav šifrovanie STARTTLS alebo SSL/TLS.'));
  const code: string | undefined = err?.code;
  if (code && explainVerify(code) && !explainVerify(code).startsWith('Chyba certifikátu'))
    return new UserError(explainVerify(code), tr('V nastaveniach konta daj „Otestovať“ a ak serveru dôveruješ, ulož výnimku pre certifikát.'), true);
  const x = explainError(e, cfg?.security ?? 'ssl');
  return withMark(new UserError(x.message, x.hint), { offline: isNetworkFailure(e) || undefined });
}

/** Pri pinovanom certifikáte overí odtlačok pred spojením (knižnica sama overenie vypína). */
async function ensureTrusted(cfg: ServerConfig, proto: Protocol) {
  if (cfg.tls.certMode !== 'pinned') return;
  const r = await probeServer(cfg, proto);
  if (!r.ok) throw withMark(new UserError(r.message, r.hint, r.needsTrust), { offline: r.offline });
}

function passwordFor(acc: AccountConfig, override?: string) {
  const pw = override || getPassword(acc.id);
  if (!pw) throw withMark(new UserError(tr('Pre konto chýba heslo.'), tr('Otvor nastavenia konta a zadaj heslo.')), { auth: true });
  return pw;
}

/** Prihlasovacie údaje pre IMAP a SMTP: heslo, alebo prístupový token Google (XOAUTH2). */
interface Cred {
  imap: { user: string; pass?: string; accessToken?: string };
  smtp: { user: string; pass?: string; type?: 'OAuth2'; accessToken?: string };
  /** stály kľúč pre trvalé spojenie (nemení sa pri obnove tokenu) */
  key: string;
}

async function credFor(acc: AccountConfig, override?: string): Promise<Cred> {
  const user = acc.username || acc.email;
  if (acc.auth === 'oauth' && !override) {
    const accessToken = await google.accessToken(acc);
    return { imap: { user, accessToken }, smtp: { user, type: 'OAuth2', accessToken }, key: 'oauth' };
  }
  const pass = passwordFor(acc, override);
  return { imap: { user, pass }, smtp: { user, pass }, key: crypto.createHash('sha256').update(pass).digest('hex') };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

function newClient(acc: AccountConfig, cred: Cred): Client {
  const client: Client = new ImapFlow({
    ...imapflowConnection(acc.imap),
    auth: cred.imap,
    logger: false,
    connectionTimeout: 20000,
    greetingTimeout: 15000,
    socketTimeout: 300000,
  });
  client.on('error', () => {
    /* bez tohto by chyba na pozadí zhodila hlavný proces */
  });
  return client;
}

async function closeClient(client: Client) {
  try {
    await client.logout();
  } catch {
    try {
      client.close();
    } catch {
      /* nič */
    }
  }
}

/** Jednorazové spojenie (test konta s novým heslom). */
async function withOneShot<T>(acc: AccountConfig, fn: (c: Client) => Promise<T>, pass: string): Promise<T> {
  await ensureTrusted(acc.imap, 'imap');
  const client = newClient(acc, await credFor(acc, pass));
  try {
    await client.connect();
    const bad = verifySocket(client.socket ?? client._socket, acc.imap.host, acc.imap.tls);
    if (bad) throw new UserError(bad, undefined, true);
    return await fn(client);
  } catch (e) {
    throw toUserError(e, acc.imap);
  } finally {
    await closeClient(client);
  }
}

/** Samostatné spojenie na sledovanie schránky (IDLE). Volajúci ho sám zatvára. */
export async function connectWatcher(acc: AccountConfig): Promise<Client> {
  const cred = await credFor(acc);
  await ensureTrusted(acc.imap, 'imap');
  const client = newClient(acc, cred);
  try {
    await client.connect();
    const bad = verifySocket(client.socket ?? client._socket, acc.imap.host, acc.imap.tls);
    if (bad) throw new UserError(bad, undefined, true);
    return client;
  } catch (e) {
    await closeClient(client);
    throw toUserError(e, acc.imap);
  }
}

export { closeClient };

// ---------------------------------------------------------------------------
// Trvalé spojenia: jedno na konto, znovu použité pre všetky operácie (rýchle otváranie správ).
// Po 5 minútach nečinnosti sa zavrie; pri zmene nastavení alebo hesla sa vytvorí nové.

interface Pooled {
  key: string;
  client: Client;
  ready: Promise<Client>;
  /** spojenie je nadviazané (od tej chvíle sa dá kontrolovať client.usable) */
  ok: boolean;
  idle?: ReturnType<typeof setTimeout>;
}

const pool = new Map<string, Pooled>();
const IDLE_MS = 5 * 60_000;

const poolKey = (acc: AccountConfig, cred: Cred) => JSON.stringify([acc.imap, acc.username, cred.key]);

// Druhé spojenie '#bg' na pozadí (počty neprečítaných, kvóta, hľadanie odpovedí…): kliky používateľa
// (prepnutie priečinka, otvorenie správy) tak nečakajú za pomalými príkazmi na serveri.
const BG = '#bg';

function drop(id: string, p?: Pooled) {
  const cur = pool.get(id);
  if (!cur || (p && cur !== p)) return;
  pool.delete(id);
  if (cur.idle) clearTimeout(cur.idle);
  void closeClient(cur.client);
}

async function pooledClient(acc: AccountConfig, slot = ''): Promise<Pooled> {
  const cred = await credFor(acc);
  const key = poolKey(acc, cred);
  const pid = acc.id + slot;
  let p = pool.get(pid);
  if (p && (p.key !== key || (p.ok && p.client.usable === false))) {
    drop(pid, p);
    p = undefined;
  }
  if (!p) {
    await ensureTrusted(acc.imap, 'imap');
    const client = newClient(acc, cred);
    const entry: Pooled = { key, client, ok: false, ready: Promise.resolve(client) };
    entry.ready = (async () => {
      await client.connect();
      const bad = verifySocket(client.socket ?? client._socket, acc.imap.host, acc.imap.tls);
      if (bad) throw new UserError(bad, undefined, true);
      entry.ok = true;
      return client;
    })();
    client.on('close', () => drop(pid, entry));
    pool.set(pid, entry);
    p = entry;
  }
  if (p.idle) clearTimeout(p.idle);
  try {
    await p.ready;
  } catch (e) {
    drop(pid, p);
    if (acc.auth === 'oauth') google.invalidate(acc.id);
    throw e;
  }
  return p;
}

const isConnectionError = (e: unknown) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const err = e as any;
  return /NoConnection|ECONNRESET|EPIPE|ETIMEDOUT|Socket|Connection not available|closed/i.test(`${err?.code ?? ''} ${err?.message ?? ''}`);
};

export async function withImap<T>(acc: AccountConfig, fn: (c: Client) => Promise<T>, pwOverride?: string): Promise<T> {
  if (pwOverride) return withOneShot(acc, fn, pwOverride);
  return withImapSlot(acc, fn, '');
}

/** Ako withImap, ale cez samostatné spojenie na pozadí (nebrzdí prácu používateľa). */
export function withImapBg<T>(acc: AccountConfig, fn: (c: Client) => Promise<T>): Promise<T> {
  return withImapSlot(acc, fn, BG);
}

async function withImapSlot<T>(acc: AccountConfig, fn: (c: Client) => Promise<T>, slot: string): Promise<T> {
  const pid = acc.id + slot;
  for (let attempt = 0; ; attempt++) {
    let p: Pooled | undefined;
    try {
      p = await pooledClient(acc, slot);
      return await fn(p.client);
    } catch (e) {
      // spojenie medzičasom spadlo (uspatý počítač, server ho zavrel): skúsiť raz znova s novým
      if (p && attempt === 0 && p.ok && (isConnectionError(e) || p.client.usable === false)) {
        drop(pid, p);
        continue;
      }
      throw toUserError(e, acc.imap);
    } finally {
      const cur = pool.get(pid);
      if (cur) {
        if (cur.idle) clearTimeout(cur.idle);
        cur.idle = setTimeout(() => drop(pid, cur), IDLE_MS);
      }
    }
  }
}

/** Zavrie spojenia (pri ukončení aplikácie alebo zmene konta). */
export function closeAllConnections(id?: string) {
  for (const k of [...pool.keys()]) if (!id || k === id || k === id + BG) drop(k);
}

/** Server je nedostupný: mŕtve spojenia hneď ukončiť, aby rozbehnuté operácie nečakali na časový limit (minúty). */
export function abortConnections(id: string) {
  for (const k of [id, id + BG]) {
    const p = pool.get(k);
    if (!p) continue;
    pool.delete(k);
    if (p.idle) clearTimeout(p.idle);
    try {
      p.client.close();
    } catch {
      /* už je zavreté */
    }
  }
}

/** Komu na zobrazenie v zozname: mená (ak chýba meno, adresa); prázdne pole = bez príjemcu */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toDisplay(list: any[] | undefined): string[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (list ?? []).map((x: any) => String(x.name || x.address || '').trim()).filter(Boolean);
}

const SPECIAL_ORDER = ['\\Inbox', '\\Drafts', '\\Sent', '\\Archive', '\\Junk', '\\Trash'];

/** Gmail: slovenské názvy systémových priečinkov (štítkov). */
const GMAIL_NAMES: Record<string, string> = {
  '\\All': tr('Všetky správy'),
  '\\Important': tr('Dôležité'),
  '\\Flagged': tr('S hviezdičkou'),
  '\\Sent': tr('Odoslané'),
  '\\Drafts': 'Koncepty',
  '\\Junk': 'Spam',
  '\\Trash': tr('Kôš'),
};
const GMAIL_ORDER = ['\\Inbox', '\\Flagged', '\\Important', '\\Drafts', '\\Sent', '\\All', '\\Junk', '\\Trash'];

export async function listFolders(acc: AccountConfig): Promise<FolderInfo[]> {
  if (isGmail(acc)) return listGmailFolders(acc);
  return withImap(acc, async (c) => {
    const list: Array<{ path: string; name: string; specialUse?: string; delimiter?: string }> = await c.list();
    const out = list.map((m) => ({
      path: m.path,
      name: m.path.toUpperCase() === 'INBOX' ? tr('Doručená pošta') : m.name,
      specialUse: m.path.toUpperCase() === 'INBOX' ? '\\Inbox' : m.specialUse ?? null,
      depth: m.delimiter ? m.path.split(m.delimiter).length - 1 : 0,
    }));
    const rank = (f: FolderInfo) => {
      const i = f.specialUse ? SPECIAL_ORDER.indexOf(f.specialUse) : -1;
      return i < 0 ? 99 : i;
    };
    return out.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  });
}

/**
 * Gmail: priečinok „[Gmail]“ (alebo „[Google Mail]“) sa nedá otvoriť – skryť ho a jeho systémové priečinky dať na prvú úroveň
 * so slovenskými názvami; vlastné štítky ostávajú (aj vnorené „Práca/Projekt“).
 */
async function listGmailFolders(acc: AccountConfig): Promise<FolderInfo[]> {
  return withImap(acc, async (c) => {
    const list: Array<{ path: string; name: string; specialUse?: string; delimiter?: string; flags?: Set<string> }> = await c.list();
    const out: FolderInfo[] = [];
    for (const m of list) {
      if (m.flags?.has('\\Noselect') || m.flags?.has('\\NonExistent')) continue;
      const sys = /^\[(gmail|google mail)\]\//i.test(m.path);
      // príznaky \All, \Important… priamo zo zoznamu (aj keby server neohlásil SPECIAL-USE)
      const flagUse = [...(m.flags ?? [])].find((f) => GMAIL_NAMES[f]);
      const use = m.path.toUpperCase() === 'INBOX' ? '\\Inbox' : m.specialUse ?? flagUse ?? null;
      out.push({
        path: m.path,
        name: m.path.toUpperCase() === 'INBOX' ? tr('Doručená pošta') : (use && GMAIL_NAMES[use]) || m.name,
        specialUse: use,
        depth: sys ? 0 : m.delimiter ? m.path.split(m.delimiter).length - 1 : 0,
      });
    }
    const rank = (f: FolderInfo) => {
      const i = f.specialUse ? GMAIL_ORDER.indexOf(f.specialUse) : -1;
      return i < 0 ? 99 : i;
    };
    return out.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addr = (a: any) => ({ name: a?.name || a?.address || '', address: a?.address || '' });

const SYSTEM_FLAGS = new Set(['\\Seen', '\\Flagged', '\\Answered', '\\Deleted', '\\Draft', '\\Recent']);

/** Krátky náhľad textu z prvých bajtov tela správy (text/plain, inak HTML bez značiek). */
export function previewFrom(head: string, chunk: Buffer): string {
  const decode = (enc: string, body: string, charset: string) => {
    let buf: Buffer;
    if (/base64/i.test(enc)) buf = Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, '').replace(/=+[^=]*$/, (m) => m.replace(/[^=]/g, '')), 'base64');
    else if (/quoted-printable/i.test(enc)) buf = Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    else buf = Buffer.from(body, 'latin1');
    try {
      return new TextDecoder(charset || 'utf-8').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  };
  const clean = (t: string, html: boolean) =>
    (html ? t.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z]+;/gi, ' ') : t)
      .replace(/^>.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160);
  const raw = chunk.toString('latin1');
  const ct = /content-type:\s*([^;\r\n]+)([^\r\n]*(?:\r?\n[ \t][^\r\n]*)*)/i.exec(head);
  const type = (ct?.[1] ?? 'text/plain').toLowerCase();
  const charset = /charset="?([\w-]+)/i.exec(ct?.[2] ?? '')?.[1] ?? 'utf-8';
  if (type.startsWith('multipart/')) {
    // prvá textová časť
    const parts = raw.split(/\r?\n--[^\r\n]+\r?\n/);
    let html = '';
    for (const p of parts) {
      const i = p.search(/\r?\n\r?\n/);
      if (i < 0) continue;
      const ph = p.slice(0, i);
      const pb = p.slice(i).replace(/^\r?\n\r?\n/, '');
      const pt = /content-type:\s*([^;\r\n]+)/i.exec(ph)?.[1]?.toLowerCase() ?? '';
      const enc = /content-transfer-encoding:\s*([\w-]+)/i.exec(ph)?.[1] ?? '';
      const cs = /charset="?([\w-]+)/i.exec(ph)?.[1] ?? 'utf-8';
      if (pt === 'text/plain') return clean(decode(enc, pb, cs), false);
      if (pt === 'text/html' && !html) html = clean(decode(enc, pb, cs), true);
    }
    return html;
  }
  const enc = /content-transfer-encoding:\s*([\w-]+)/i.exec(head)?.[1] ?? '';
  return clean(decode(enc, raw, charset), type === 'text/html');
}

/**
 * Má správa skutočné prílohy? Podľa štruktúry MIME (bez sťahovania tela), ako spinka v Outlooku:
 * rátajú sa časti s Content-Disposition: attachment a súbory s názvom mimo textu správy;
 * obrázky vložené v texte (Content-ID v multipart/related, inline) a pozvánky text/calendar sa nerátajú.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function hasRealAttachments(node: any, inRelated = false): boolean {
  if (!node) return false;
  const type = String(node.type ?? '').toLowerCase();
  if (Array.isArray(node.childNodes) && node.childNodes.length) {
    const rel = type === 'multipart/related';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return node.childNodes.some((ch: any) => hasRealAttachments(ch, inRelated || rel));
  }
  if (type.startsWith('multipart/')) return false;
  const disp = String(node.disposition ?? '').toLowerCase();
  const name = node.dispositionParameters?.filename ?? node.parameters?.name;
  if (type === 'text/calendar' || type === 'application/ics') return false;
  if (type.startsWith('image/') && node.id && (inRelated || disp === 'inline')) return false;
  if (disp === 'attachment') return true;
  if (type === 'text/plain' || type === 'text/html') return !!name && disp !== 'inline';
  return !!name || type === 'message/rfc822' || type.startsWith('application/');
}

/** background = cez druhé spojenie, aby nebrzdilo prácu používateľa */
export async function listMessages(acc: AccountConfig, folder: string, limit = 50, preview = false, background = false): Promise<MessageSummary[]> {
  return (background ? withImapBg : withImap)(acc, async (c: Client) => {
    const lock = await c.getMailboxLock(folder);
    try {
      cache.checkUidValidity(acc.id, folder, c.mailbox?.uidValidity);
      const total: number = c.mailbox?.exists ?? 0;
      if (!total) {
        cache.removeFolder(acc.id, folder);
        return [];
      }
      const from = Math.max(1, total - limit + 1);
      const recipients = new Map<number, string>();
      const gm = isGmail(acc) ? { threadId: true } : {};
      const q = preview
        ? { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true, headers: ['content-type', 'content-transfer-encoding'], bodyParts: [{ key: 'TEXT', maxLength: 3000 }], ...gm }
        : { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true, ...gm };
      // 1) lacné: len UID a značky správ v okne (žiadne hlavičky ani štruktúra)
      const win: Array<{ uid: number; flags: Set<string> }> = [];
      for await (const m of c.fetch(`${from}:*`, { uid: true, flags: true })) win.push({ uid: m.uid, flags: m.flags ?? new Set() });
      // 2) z cache to, čo už poznáme; zo servera celé len nové (alebo bez náhľadu, keď je náhľad zapnutý)
      const known = cache.cachedByUids(acc.id, folder, win.map((w) => w.uid));
      const need = win.filter((w) => {
        const k = known.get(w.uid);
        return !k || (preview && k.preview == null) || (isGmail(acc) && !k.threadId);
      });
      const fresh = new Map<number, MessageSummary>();
      if (need.length) {
        const range = need.length === win.length ? `${from}:*` : need.map((w) => w.uid).join(',');
        for await (const m of c.fetch(range, q, need.length === win.length ? undefined : { uid: true })) {
          const f = addr(m.envelope?.from?.[0]);
          const flags: Set<string> = m.flags ?? new Set();
          fresh.set(m.uid, {
            accountId: acc.id,
            folder,
            uid: m.uid,
            subject: m.envelope?.subject || tr('(bez predmetu)'),
            fromName: f.name,
            fromAddress: f.address,
            toNames: toDisplay(m.envelope?.to),
            date: safeIso(m.envelope?.date, m.internalDate),
            seen: flags.has('\\Seen'),
            flagged: flags.has('\\Flagged'),
            answered: flags.has('\\Answered'),
            messageId: m.envelope?.messageId || undefined,
            inReplyTo: m.envelope?.inReplyTo || undefined,
            keywords: [...flags].filter((x) => !SYSTEM_FLAGS.has(x)),
            hasAttachments: m.bodyStructure ? hasRealAttachments(m.bodyStructure) : undefined,
            threadId: m.threadId ? String(m.threadId) : undefined,
            // '' = správa bez textu (aby sa náhľad nesťahoval znova)
            preview: preview ? previewFrom(m.headers ? m.headers.toString('latin1') : '', (m.bodyParts?.get('text') ?? m.bodyParts?.get('TEXT') ?? Buffer.alloc(0)) as Buffer) || '' : undefined,
          });
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const rc = [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].map((x: any) => `${x.name ?? ''} ${x.address ?? ''}`).join(' ');
          recipients.set(m.uid, rc);
        }
      }
      // 3) poskladať okno v poradí servera; známym správam aktualizovať značky
      const out: MessageSummary[] = [];
      for (const w of win) {
        const n = fresh.get(w.uid);
        if (n) {
          out.push(n);
          continue;
        }
        const k = known.get(w.uid);
        if (!k) continue;
        out.push({
          ...k,
          seen: w.flags.has('\\Seen'),
          flagged: w.flags.has('\\Flagged'),
          answered: w.flags.has('\\Answered'),
          keywords: [...w.flags].filter((x) => !SYSTEM_FLAGS.has(x)),
        });
      }
      out.reverse();
      if (fresh.size) cache.storeList(acc.id, folder, [...fresh.values()], recipients, false);
      cache.syncWindow(
        acc.id,
        folder,
        out.map((m) => ({ uid: m.uid, seen: m.seen, flagged: m.flagged, answered: !!m.answered, keywords: m.keywords ?? [] })),
      );
      return out;
    } finally {
      lock.release();
    }
  });
}

/** Koncept na úpravu: obsah + prílohy uložené do dočasných súborov (koncept sa pri ďalšom ukladaní nahrádza). */
export async function openDraft(acc: AccountConfig, folder: string, uid: number) {
  const msg = await getMessage(acc, folder, uid);
  const files: Array<{ path: string; filename: string; size: number }> = [];
  if (msg.attachments.length) {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailklient-draft-'));
    for (let i = 0; i < msg.attachments.length; i++) {
      const a = await getAttachment(acc, folder, uid, i);
      const file = path.join(dir, a.filename.replace(/[\\/:*?"<>|]/g, '_'));
      fs.writeFileSync(file, a.content);
      files.push({ path: file, filename: a.filename, size: a.content.length });
    }
  }
  return { msg, files };
}

/** Hľadanie na serveri (IMAP SEARCH): predmet, odosielateľ, príjemca, text. Pre správy, ktoré ešte nie sú v cache. */
export async function searchServer(acc: AccountConfig, folder: string, q: string, limit = 200, field = 'all'): Promise<MessageSummary[]> {
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const crit: Record<string, object> = {
        all: { or: [{ subject: q }, { from: q }, { to: q }, { cc: q }, { body: q }] },
        people: { or: [{ subject: q }, { from: q }, { to: q }, { cc: q }] },
        subject: { subject: q },
        body: { body: q },
        from: { from: q },
        to: { or: [{ to: q }, { cc: q }] },
        // všetky správy s vlajkou v priečinku (karta Označené)
        flagged: { flagged: true },
      };
      // Gmail: hľadanie ako na webe Gmailu (X-GM-RAW) – rozumie aj from:, has:attachment, label:, older_than: …
      const gmail = isGmail(acc) && field !== 'flagged';
      const gq = q.replace(/"/g, ' ');
      const gcrit: Record<string, string> = { all: gq, people: `{subject:(${gq}) from:(${gq}) to:(${gq}) cc:(${gq})}`, subject: `subject:(${gq})`, from: `from:(${gq})`, to: `{to:(${gq}) cc:(${gq})}` };
      const uids: number[] =
        (await c.search(gmail ? { gmraw: gcrit[field] ?? gq } : crit[field] ?? crit.all!, { uid: true })) || [];
      const pick = uids.sort((a, b) => b - a).slice(0, limit);
      if (!pick.length) return [];
      const out: MessageSummary[] = [];
      for await (const m of c.fetch(uidSet(pick), { uid: true, envelope: true, flags: true, internalDate: true, bodyStructure: true, ...(isGmail(acc) ? { threadId: true } : {}) }, { uid: true })) {
        const f = addr(m.envelope?.from?.[0]);
        const flags: Set<string> = m.flags ?? new Set();
        out.push({
          accountId: acc.id, folder, uid: m.uid, subject: m.envelope?.subject || tr('(bez predmetu)'),
          fromName: f.name, fromAddress: f.address, toNames: toDisplay(m.envelope?.to), date: safeIso(m.envelope?.date, m.internalDate),
          seen: flags.has('\\Seen'), flagged: flags.has('\\Flagged'), answered: flags.has('\\Answered'),
          messageId: m.envelope?.messageId || undefined, inReplyTo: m.envelope?.inReplyTo || undefined,
          keywords: [...flags].filter((x) => !SYSTEM_FLAGS.has(x)),
          hasAttachments: m.bodyStructure ? hasRealAttachments(m.bodyStructure) : undefined,
          threadId: m.threadId ? String(m.threadId) : undefined,
        });
      }
      return out.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    } finally {
      lock.release();
    }
  });
}

/** Aktuálna UIDVALIDITY priečinka. */
export async function uidValidity(acc: AccountConfig, folder: string): Promise<string | undefined> {
  return withImap(acc, async (c) => {
    const st = await c.status(folder, { uidValidity: true });
    return st?.uidValidity === undefined ? undefined : String(st.uidValidity);
  });
}

/** UID správ priečinka doručených od daného dňa (na pozadí). */
export async function uidsSince(acc: AccountConfig, folder: string, since: Date): Promise<number[]> {
  return withImapBg(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      cache.checkUidValidity(acc.id, folder, c.mailbox?.uidValidity);
      return (await c.search({ since }, { uid: true })) || [];
    } finally {
      lock.release();
    }
  });
}

/** Zdrojové texty správ bez označenia za prečítané (na pozadí); väčšie ako maxSize bez obsahu. */
export async function fetchSources(acc: AccountConfig, folder: string, uids: number[], maxSize: number): Promise<Array<{ uid: number; source?: Buffer }>> {
  if (!uids.length) return [];
  return withImapBg(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const out: Array<{ uid: number; source?: Buffer }> = [];
      const ok: number[] = [];
      for await (const m of c.fetch(uidSet(uids), { uid: true, size: true }, { uid: true })) {
        if (Number(m.size ?? 0) <= maxSize) ok.push(m.uid);
        else out.push({ uid: m.uid });
      }
      if (ok.length) for await (const m of c.fetch(uidSet(ok), { uid: true, source: true }, { uid: true })) out.push({ uid: m.uid, source: m.source as Buffer });
      return out;
    } finally {
      lock.release();
    }
  });
}

/** Zoznam z lokálnej cache (okamžite, aj bez siete). */
export function listCached(accountId: string, folder: string, limit = 50) {
  return cache.cachedList(accountId, folder, limit);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addrText = (x: any): string => (Array.isArray(x) ? x.map((y) => y.text).join(', ') : x?.text ?? '');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function inviteOf(p: any): MessageFull['invite'] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const part = (p.attachments ?? []).find((a: any) => /^text\/calendar/i.test(a.contentType ?? '') || /\.ics$/i.test(a.filename ?? ''));
  if (!part) return undefined;
  try {
    const ics = (part.content as Buffer).toString('utf8');
    const ev = parseEvents(ics)[0];
    if (!ev) return undefined;
    const method = parseMethod(ics) ?? (/method=([A-Z]+)/i.exec(part.contentType ?? '')?.[1]?.toUpperCase() ?? 'PUBLISH');
    const { exdates: _x, ...event } = ev;
    return { method, event, ics };
  } catch {
    return undefined;
  }
}

const domainOf = (addr?: string) => (addr ?? '').split('@')[1]?.toLowerCase().replace(/>$/, '') ?? '';
const baseDomain = (d: string) => d.split('.').slice(-2).join('.');

/** Overenie odosielateľa: výsledky SPF/DKIM/DMARC zapísané serverom + jednoduché znaky phishingu. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function authOf(p: any): MessageFull['auth'] {
  const h = p.headers as Map<string, unknown>;
  const raw = ([] as unknown[]).concat(h.get('authentication-results') ?? [], h.get('arc-authentication-results') ?? []).map(String).join(' ; ');
  const pick = (k: string) => new RegExp(`\\b${k}=(\\w+)`, 'i').exec(raw)?.[1]?.toLowerCase();
  let spf = pick('spf');
  if (!spf) spf = /^\s*(pass|fail|softfail|neutral|none)/i.exec(String(h.get('received-spf') ?? ''))?.[1]?.toLowerCase();
  const dkim = pick('dkim');
  const dmarc = pick('dmarc');
  const from = p.from?.value?.[0];
  const fromDomain = domainOf(from?.address);
  const warnings: string[] = [];
  if (dmarc === 'fail') warnings.push(tr('Server overil, že správa neprišla od skutočného vlastníka domény odosielateľa (DMARC).'));
  else if (spf === 'fail' && dkim !== 'pass') warnings.push(tr('Server odosielateľa nie je oprávnený posielať poštu za túto doménu (SPF).'));
  if (dkim === 'fail' && dmarc !== 'pass') warnings.push(tr('Podpis správy (DKIM) nesedí – správa mohla byť cestou zmenená.'));
  const name = String(from?.name ?? '');
  const inName = /[\w.+-]+@[\w-]+\.[\w.-]+/.exec(name)?.[0];
  if (inName && inName.toLowerCase() !== String(from?.address ?? '').toLowerCase())
    warnings.push(tr('Meno odosielateľa obsahuje inú adresu ({0}) než skutočný odosielateľ ({1}).', inName, from?.address));
  const replyTo = p.replyTo?.value?.[0]?.address as string | undefined;
  if (replyTo && fromDomain && baseDomain(domainOf(replyTo)) !== baseDomain(fromDomain))
    warnings.push(tr('Odpoveď pôjde na inú doménu ({0}) než od koho správa prišla.', replyTo));
  // odkazy, ktorých text ukazuje inú doménu než skutočný cieľ
  if (typeof p.html === 'string') {
    const re = /<a\b[^>]*href=["']?(https?:\/\/[^"' >]+)[^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(p.html)) && n < 300) {
      n++;
      const shown = m[2]!.replace(/<[^>]+>/g, '').trim();
      const sd = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(shown)?.[1]?.toLowerCase();
      let real = '';
      try {
        real = new URL(m[1]!).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        continue;
      }
      if (sd && /\.[a-z]{2,}$/.test(sd) && baseDomain(sd) !== baseDomain(real)) {
        warnings.push(tr('Odkaz „{0}“ v skutočnosti vedie na {1}.', shown.slice(0, 60), real));
        break;
      }
    }
  }
  const verified = dmarc === 'pass' || (dkim === 'pass' && spf === 'pass');
  return { spf, dkim, dmarc, verified, warnings };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function unsubscribeOf(p: any): MessageFull['unsubscribe'] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const line = (p.headerLines ?? []).find((h: any) => h.key === 'list-unsubscribe')?.line as string | undefined;
  if (!line) return undefined;
  const v = line.replace(/^list-unsubscribe:\s*/i, '').replace(/\r?\n[ \t]+/g, ' ');
  const items = [...v.matchAll(/<([^>]+)>/g)].map((m) => m[1]!.trim());
  const url = items.find((x) => /^https:\/\//i.test(x));
  const mailto = items.find((x) => /^mailto:/i.test(x));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const post = (p.headerLines ?? []).find((h: any) => h.key === 'list-unsubscribe-post')?.line as string | undefined;
  if (!url && !mailto) return undefined;
  return { url, mailto, oneClick: !!post && /one-click/i.test(post) };
}

async function parseFull(acc: AccountConfig, folder: string, uid: number, source: Buffer, flagged: boolean): Promise<MessageFull> {
  // šifrovaná alebo podpísaná správa (PGP/MIME, S/MIME): dešifrovať a overiť podpis
  const sec = await secure.unwrap(source).catch(() => ({ source, info: undefined, signer: undefined }));
  const p = await simpleParser(sec.source);
  if (!sec.info && typeof p.text === 'string' && p.text.includes('-----BEGIN PGP MESSAGE-----')) {
    const plain = await secure.decryptInline(p.text);
    if (plain) {
      p.text = plain;
      p.html = false;
    }
  }
  const f = p.from?.value?.[0];
  secure.checkSigner(sec.info, sec.signer, f?.address ?? '');
  return {
    security: sec.info,
    accountId: acc.id,
    folder,
    uid,
    subject: p.subject || tr('(bez predmetu)'),
    fromName: f?.name || f?.address || '',
    fromAddress: f?.address || '',
    date: safeIso(p.date),
    seen: true,
    flagged,
    messageId: p.messageId || undefined,
    inReplyTo: p.inReplyTo || undefined,
    to: addrText(p.to),
    cc: addrText(p.cc),
    html: typeof p.html === 'string' ? p.html : null,
    text: p.text ?? '',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    invite: inviteOf(p),
    unsubscribe: unsubscribeOf(p),
    auth: authOf(p),
    // index = poradie v pôvodnej správe (getAttachment); inline = obrázok vložený v texte (logo v podpise a pod.)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    attachments: (p.attachments ?? []).map((a: any, index: number) => ({ a, index }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter(({ a }: any) => !/^text\/calendar/i.test(a.contentType ?? ''))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map(({ a, index }: any) => ({
        filename: a.filename || tr('príloha'),
        size: a.size ?? 0,
        contentType: a.contentType,
        index,
        inline: isInlineImage(a, p.html) || undefined,
      })),
  };
}

export async function getMessage(acc: AccountConfig, folder: string, uid: number): Promise<MessageFull> {
  // otvorená už predtým alebo stiahnutá dopredu: z cache (okamžite aj offline); prečítané označí volajúci (ipc mail:get)
  const cached = cache.cachedSource(acc.id, folder, uid);
  if (cached) {
    const row = cache.cachedSummary(acc.id, folder, uid);
    cache.keepSource(acc.id, folder, uid);
    return parseFull(acc, folder, uid, cached, !!row?.flagged);
  }
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const msg = await c.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
      if (!msg?.source) throw new UserError(tr('Správa sa nenašla (mohla byť presunutá alebo zmazaná).'));
      await c.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }).catch((): void => undefined);
      const full = await parseFull(acc, folder, uid, msg.source, !!msg.flags?.has('\\Flagged'));
      cache.updateFlags(acc.id, folder, [uid], { seen: true });
      // text šifrovaných správ sa do lokálneho fulltextu neukladá
      cache.storeBody(acc.id, folder, uid, msg.source, full.security?.encrypted ? '' : `${full.text}`, `${full.to} ${full.cc}`);
      return full;
    } finally {
      lock.release();
    }
  });
}

/** Správa pre nodemailer (odoslanie aj koncept). Obrázky vložené v texte (data:) sa prevedú na prílohy cid. */
function buildMail(acc: AccountConfig, input: SendInput) {
  const from = input.from?.email ? { name: input.from.name || acc.name, address: input.from.email } : { name: acc.name, address: acc.email };
  const headers: Record<string, string> = {};
  if (input.readReceipt && !input.autoReply) headers['Disposition-Notification-To'] = from.address;
  if (input.autoReply) {
    headers['Auto-Submitted'] = 'auto-replied';
    headers['X-Auto-Response-Suppress'] = 'All';
  }
  return {
    from,
    to: input.to || undefined,
    cc: input.cc || undefined,
    bcc: input.bcc || undefined,
    subject: input.subject,
    text: input.text,
    html: input.html || undefined,
    attachDataUrls: true,
    attachments: input.attachments?.map((a) => ({ path: a.path, filename: a.filename })),
    inReplyTo: input.replyMessageId || undefined,
    // preposlanie: odkaz na pôvodnú správu (bez In-Reply-To), aby sa dalo nájsť, kedy a komu bola preposlaná
    references: input.replyMessageId || (input.origin?.kind === 'forward' ? input.origin.messageId : undefined) || undefined,
    priority: input.priority ?? 'normal',
    headers: Object.keys(headers).length ? headers : undefined,
    icalEvent: input.ical ? { method: input.ical.method, content: input.ical.content } : undefined,
  };
}

async function findFolder(c: Client, use: string, names: RegExp): Promise<string | undefined> {
  const list: Array<{ path: string; specialUse?: string }> = await c.list();
  return (list.find((m) => m.specialUse === use) ?? list.find((m) => names.test(m.path)))?.path;
}

/** Uloží koncept do Konceptov (IMAP APPEND) a zmaže predchádzajúcu verziu. */
const DRAFT_HEADER = 'X-Universum-Draft';

/**
 * Uloží koncept a zmaže jeho predchádzajúce verzie. Každá verzia nesie hlavičku X-Universum-Draft s kľúčom
 * rozpísanej správy, takže sa nájdu a zmažú aj staršie verzie, pri ktorých server nevrátil UID (bez UIDPLUS),
 * alebo ktorých mazanie predtým zlyhalo – v Konceptoch tak ostane jediná verzia.
 */
export async function saveDraft(acc: AccountConfig, input: SendInput, prev?: DraftRef): Promise<DraftRef | null> {
  const base = buildMail(acc, input);
  const key = (input.draftKey || '').replace(/[^\w-]/g, '').slice(0, 64);
  const domain = (base.from as { address?: string }).address?.split('@')[1] || 'universum';
  const messageId = `<draft-${crypto.randomUUID()}@${domain}>`;
  // MailComposer vie data: obrázky previesť len pri odosielaní, preto ich tu nechávame v HTML
  const raw: Buffer = await new MailComposer({
    ...base,
    headers: { ...(base.headers as Record<string, string> | undefined), ...(key ? { [DRAFT_HEADER]: key } : {}) },
    messageId,
    attachDataUrls: true,
    date: new Date(),
  })
    .compile()
    .build();
  return withImap(acc, async (c) => {
    let folder = await findFolder(c, '\\Drafts', /^(drafts|koncept|draft|inbox[./]drafts)/i);
    if (!folder) {
      await c.mailboxCreate('Drafts').catch((): void => undefined);
      folder = 'Drafts';
    }
    const res = await c.append(folder, raw, ['\\Seen', '\\Draft']);
    let uid = res?.uid ? Number(res.uid) : 0;
    const stale = new Set<number>();
    if (prev && prev.folder === folder) stale.add(prev.uid);
    const lock = await c.getMailboxLock(folder);
    try {
      // posledné verzie v Konceptoch: nová verzia (ak server nevrátil UID) a staré verzie tej istej správy
      const box = c.mailbox;
      const exists = box && typeof box === 'object' ? box.exists : 0;
      const sameId = (a?: string) => !!a && a.replace(/[<>\s]/g, '').toLowerCase() === messageId.replace(/[<>\s]/g, '').toLowerCase();
      // 1) vyhľadanie na serveri podľa hlavičky (spoľahlivejšie než čítanie hlavičiek – niektoré servery ich vo FETCH nevrátia)
      if (exists > 0 && key) {
        try {
          const keysToFind = new Set([key]);
          if (prev && prev.folder === folder) {
            for await (const m of c.fetch(String(prev.uid), { uid: true, headers: [DRAFT_HEADER] }, { uid: true })) {
              const k = /x-universum-draft:\s*([\w-]+)/i.exec(m.headers ? m.headers.toString('utf8') : '')?.[1];
              if (k) keysToFind.add(k);
            }
          }
          for (const k of keysToFind) {
            const found = await c.search({ header: { [DRAFT_HEADER]: k } }, { uid: true });
            const list = Array.isArray(found) ? found.map(Number) : [];
            // nová verzia má najvyššie UID (ak ho server po APPEND nevrátil)
            if (!uid && k === key && list.length) uid = Math.max(...list);
            for (const u of list) stale.add(u);
          }
        } catch (e) {
          log('koncept: hľadanie verzií', String(e));
        }
      }
      // 2) záloha: posledných 300 správ s hlavičkami
      if (exists > 0 && (key || !uid)) {
        const keys = new Set(key ? [key] : []);
        const seen: { uid: number; key: string }[] = [];
        for await (const m of c.fetch(`${Math.max(1, exists - 299)}:*`, { uid: true, envelope: true, headers: [DRAFT_HEADER] })) {
          if (!uid && sameId(m.envelope?.messageId)) uid = m.uid;
          const h = m.headers ? m.headers.toString('utf8') : '';
          const k = /x-universum-draft:\s*([\w-]+)/i.exec(h)?.[1] ?? '';
          // pri úprave konceptu otvoreného z priečinka zdedíme jeho kľúč, aby sa zmazali aj jeho staršie verzie
          if (prev && m.uid === prev.uid && k) keys.add(k);
          seen.push({ uid: m.uid, key: k });
        }
        for (const m of seen) if (m.key && keys.has(m.key)) stale.add(m.uid);
      }
      if (uid) stale.delete(uid);
      if (stale.size) await removeDrafts(c, folder, [...stale], isGmail(acc));
    } catch (e) {
      log('koncept: upratanie starších verzií', String(e));
    } finally {
      lock.release();
    }
    return uid ? { folder, uid } : null;
  });
}

/** Zmaže verzie konceptu (zámok priečinka už drží volajúci). Gmail: do Koša, inak by ostali vo Všetkých správach. */
async function removeDrafts(c: Client, folder: string, uids: number[], gmail: boolean) {
  const trash = gmail ? await findSpecial(c, '\\Trash', /^\[(gmail|google mail)\]\/(trash|kôš|bin)/i) : undefined;
  const range = uids.join(',');
  if (trash && trash !== folder) await c.messageMove(range, trash, { uid: true });
  else await c.messageDelete(range, { uid: true });
}

async function deleteDraftIn(c: Client, d: DraftRef, gmail = false) {
  const lock = await c.getMailboxLock(d.folder);
  try {
    await removeDrafts(c, d.folder, [d.uid], gmail);
  } catch {
    /* koncept už neexistuje */
  } finally {
    lock.release();
  }
}

export async function deleteDraft(acc: AccountConfig, d: DraftRef) {
  await withImap(acc, (c) => deleteDraftIn(c, d, isGmail(acc)));
  return true as const;
}

/**
 * Obrázok, ktorý je naozaj zobrazený v HTML texte (logo v podpise, vložený obrázok) – nie je to „skutočná“ príloha.
 * Rozhoduje odkaz z HTML: cid:… alebo data: URL, ktorou mailparser odkaz nahradil. Obrázok, na ktorý text
 * neodkazuje (aj keď je v multipart/related – zle poskladané správy), ostáva medzi prílohami, aby sa nestratil.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function isInlineImage(a: any, html: string | false | null | undefined): boolean {
  if (!html || !/^image\//i.test(a.contentType ?? '') || !a.cid) return false;
  if (html.includes(`cid:${a.cid}`)) return true;
  const content = a.content as Buffer | undefined;
  if (!content?.length) return false;
  const head = `data:${a.contentType};base64,${content.subarray(0, 150).toString('base64')}`;
  return html.includes(head);
}

/** Prílohy pôvodnej správy pri preposlaní. */
async function forwardedAttachments(acc: AccountConfig, f: { folder: string; uid: number; asAttachment?: boolean; skip?: number[] }) {
  // správa uložená v počítači (aj keď sa medzitým presunula alebo zmazala na serveri)
  const source =
    cache.cachedSource(acc.id, f.folder, f.uid) ??
    (await withImap(acc, async (c) => {
      const lock = await c.getMailboxLock(f.folder);
      try {
        const msg = await c.fetchOne(String(f.uid), { source: true }, { uid: true });
        return (msg?.source as Buffer | undefined) ?? null;
      } finally {
        lock.release();
      }
    }));
  if (!source) return [];
  const p = await simpleParser(source);
  if (f.asAttachment) {
    // poslať ďalej ako prílohu: celá pôvodná správa (.eml)
    const name = (p.subject || 'sprava').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 80) || 'sprava';
    return [{ filename: `${name}.eml`, content: source, contentType: 'message/rfc822' }];
  }
  const skip = new Set(f.skip ?? []);
  return (p.attachments ?? [])
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map((a: any, index: number) => ({ a, index }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .filter(({ a, index }: { a: any; index: number }) => !skip.has(index) && !isInlineImage(a, p.html))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .map(({ a }: { a: any }) => ({ filename: (a.filename as string) || 'priloha', content: a.content as Buffer, contentType: a.contentType }));
}

export async function sendMail(acc: AccountConfig, input: SendInput) {
  const cred = await credFor(acc);
  await ensureTrusted(acc.smtp, 'smtp');
  const base = buildMail(acc, input);
  let fw = input.forward ? await forwardedAttachments(acc, input.forward) : [];
  // preposlaná pozvánka ide ako kalendárová časť (text/calendar) – pôvodný .ics by bol navyše ako obyčajná príloha
  if (input.ical) fw = fw.filter((a: { filename: string; contentType?: string }) => !/calendar/i.test(String(a.contentType ?? '')) && !/\.ics$/i.test(a.filename));
  const mail = { ...base, attachments: [...(base.attachments ?? []), ...fw] };
  const transport = nodemailer.createTransport({
    ...nodemailerConnection(acc.smtp),
    auth: cred.smtp,
    connectionTimeout: 20000,
    greetingTimeout: 15000,
  });
  let info;
  let secureRaw: Buffer | null = null;
  try {
    if (input.security?.sign || input.security?.encrypt) {
      const messageId = `<${crypto.randomUUID()}@${(mail.from as { address: string }).address.split('@')[1] ?? 'mailklient'}>`;
      const built = await secure.buildSecure({ ...mail, messageId, date: new Date() } as Record<string, unknown>, input.security, (mail.from as { address: string }).address);
      secureRaw = built.raw;
      info = await transport.sendMail({ envelope: { from: (mail.from as { address: string }).address, to: built.recipients }, raw: built.raw });
      info.messageId = messageId;
    } else info = await transport.sendMail(mail);
  } catch (e) {
    if (e instanceof secure.SecureError) throw new UserError(e.message);
    throw toUserError(e, acc.smtp);
  } finally {
    transport.close();
  }
  // Uloženie do Odoslaných (IMAP servery to zvyčajne nerobia samy). Gmail ukladá odoslané správy sám –
  // ďalšia kópia by tam bola dvakrát.
  let savedToSent = isGmail(acc);
  if (!savedToSent) try {
    const raw: Buffer = secureRaw ?? (await new MailComposer({ ...mail, messageId: info.messageId, date: new Date() }).compile().build());
    await withImap(acc, async (c) => {
      const list: Array<{ path: string; specialUse?: string }> = await c.list();
      const sent = list.find((m) => m.specialUse === '\\Sent') ?? list.find((m) => /^(sent|odoslan)/i.test(m.path));
      if (sent) {
        await c.append(sent.path, raw, ['\\Seen']);
        savedToSent = true;
      }
    });
  } catch {
    /* odoslanie prebehlo, uloženie kópie je len doplnok */
  }
  if (input.draft) await deleteDraft(acc, input.draft).catch((): void => undefined);
  return { messageId: String(info.messageId ?? ''), savedToSent };
}

/** Test pred uložením konta: sonda IMAP a SMTP a skúšobné prihlásenie IMAP. */
export async function testAccount(acc: AccountConfig, password?: string): Promise<AccountTestResult> {
  const [imap, smtp] = await Promise.all([probeServer(acc.imap, 'imap'), probeServer(acc.smtp, 'smtp')]);
  const res: AccountTestResult = { imap, smtp };
  if (imap.ok) {
    try {
      await withImap(acc, async () => true, password);
      res.login = { ok: true, message: tr('Prihlásenie do IMAP prebehlo úspešne.') };
    } catch (e) {
      const u = toUserError(e, acc.imap);
      res.login = { ok: false, message: u.message, hint: u.hint };
    }
  }
  return res;
}

// ---------------------------------------------------------------------------
// Štandardné operácie so správami: príznaky, mazanie, presun, prílohy.

const uidSet = (uids: number[]) => uids.map(String).join(',');

/** Nastaví príznaky Prečítané / Označené (vlajka). */
export async function setFlags(acc: AccountConfig, folder: string, uids: number[], flags: { seen?: boolean; flagged?: boolean }) {
  if (!uids.length) return true;
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uidSet(uids);
      if (flags.seen === true) await c.messageFlagsAdd(set, ['\\Seen'], { uid: true });
      if (flags.seen === false) await c.messageFlagsRemove(set, ['\\Seen'], { uid: true });
      if (flags.flagged === true) await c.messageFlagsAdd(set, ['\\Flagged'], { uid: true });
      if (flags.flagged === false) await c.messageFlagsRemove(set, ['\\Flagged'], { uid: true });
      cache.updateFlags(acc.id, folder, uids, flags);
      return true;
    } finally {
      lock.release();
    }
  });
}

/** Kľúčové slová (kategórie, pripnutie) na serveri a v cache. */
export async function setKeywords(acc: AccountConfig, folder: string, uids: number[], add: string[], remove: string[]) {
  if (!uids.length) return true;
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uidSet(uids);
      if (add.length) await c.messageFlagsAdd(set, add, { uid: true });
      if (remove.length) await c.messageFlagsRemove(set, remove, { uid: true });
      for (const uid of uids) {
        const cur = cache.cachedSummary(acc.id, folder, uid)?.keywords ?? [];
        cache.updateKeywords(acc.id, folder, uid, [...new Set([...cur.filter((k) => !remove.includes(k)), ...add])]);
      }
      return true;
    } finally {
      lock.release();
    }
  });
}

/** Modifikované UTF-7 (RFC 3501) pre názvy štítkov, keď server nezapol UTF8=ACCEPT. */
export function utf7Decode(s: string): string {
  return s.replace(/&([^-]*)-/g, (_m, b64: string) => {
    if (!b64) return '&';
    const buf = Buffer.from(b64.replace(/,/g, '/'), 'base64');
    let out = '';
    for (let i = 0; i + 1 < buf.length; i += 2) out += String.fromCharCode((buf[i]! << 8) | buf[i + 1]!);
    return out;
  });
}
export function utf7Encode(s: string): string {
  return s.replace(/&/g, '&-').replace(/[^\x20-\x7e]+/g, (run) => {
    const buf = Buffer.alloc(run.length * 2);
    for (let i = 0; i < run.length; i++) buf.writeUInt16BE(run.charCodeAt(i), i * 2);
    return `&${buf.toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`;
  });
}
const utf8On = (c: Client) => !!c.enabled?.has?.('UTF8=ACCEPT');

/** Gmail: štítky správy (X-GM-LABELS). Systémové majú tvar \\Inbox, \\Important, \\Starred…, vlastné ich názov („Práca/Projekt“). */
export async function gmailLabels(acc: AccountConfig, folder: string, uid: number): Promise<string[]> {
  if (!isGmail(acc)) return [];
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const m = await c.fetchOne(String(uid), { labels: true }, { uid: true });
      const raw = [...((m?.labels as Set<string> | undefined) ?? [])];
      return utf8On(c) ? raw : raw.map((l) => (l.startsWith('\\') ? l : utf7Decode(l)));
    } finally {
      lock.release();
    }
  });
}

/** Gmail: pridať/odobrať štítky (aj viacerým správam). Odobratie štítku aktuálneho priečinka správu z neho presunie. */
export async function gmailSetLabels(acc: AccountConfig, folder: string, uids: number[], add: string[], remove: string[]) {
  if (!uids.length || !isGmail(acc)) return true;
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const set = uidSet(uids);
      const enc = (l: string[]) => (utf8On(c) ? l : l.map((x) => (x.startsWith('\\') ? x : utf7Encode(x))));
      if (add.length) await c.messageFlagsAdd(set, enc(add), { uid: true, useLabels: true });
      if (remove.length) await c.messageFlagsRemove(set, enc(remove), { uid: true, useLabels: true });
      return true;
    } finally {
      lock.release();
    }
  });
}

/** Vytvorí priečinok, ak neexistuje; vráti jeho cestu. */
export async function ensureFolder(acc: AccountConfig, name: string): Promise<string> {
  return withImap(acc, async (c) => {
    const list: Array<{ path: string; name: string }> = await c.list();
    const hit = list.find((m) => m.path === name || m.name === name);
    if (hit) return hit.path;
    await c.mailboxCreate(name).catch((): void => undefined);
    return name;
  });
}

/** Nájde UID správy podľa Message-ID v priečinku (po presune sa UID mení). */
export async function findByMessageId(acc: AccountConfig, folder: string, messageId: string): Promise<number | null> {
  return withImapBg(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const uids: number[] = (await c.search({ header: { 'message-id': messageId } }, { uid: true })) || [];
      return uids.length ? uids[uids.length - 1]! : null;
    } finally {
      lock.release();
    }
  });
}

async function findSpecial(c: Client, use: string, names: RegExp): Promise<string | undefined> {
  const list: Array<{ path: string; specialUse?: string }> = await c.list();
  return (list.find((m) => m.specialUse === use) ?? list.find((m) => names.test(m.path)))?.path;
}

/** Odstráni správy: presun do Odstránených; ak už sú v Odstránených (alebo kôš neexistuje), zmaže natrvalo. */
export async function deleteMessages(acc: AccountConfig, folder: string, uids: number[]) {
  if (!uids.length) return { movedTo: null as string | null };
  return withImap(acc, async (c) => {
    const trash = await findSpecial(c, '\\Trash', /^(trash|deleted|odstr|kôš|kos|inbox[./]trash)/i);
    const lock = await c.getMailboxLock(folder);
    try {
      cache.removeMessages(acc.id, folder, uids);
      if (trash && trash !== folder) {
        await c.messageMove(uidSet(uids), trash, { uid: true });
        return { movedTo: trash as string | null };
      }
      await c.messageDelete(uidSet(uids), { uid: true });
      return { movedTo: null as string | null };
    } finally {
      lock.release();
    }
  });
}

/** Presunie správy do iného priečinka. */
export async function moveMessages(acc: AccountConfig, folder: string, uids: number[], dest: string) {
  if (!uids.length || dest === folder) return true;
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      await c.messageMove(uidSet(uids), dest, { uid: true });
      cache.removeMessages(acc.id, folder, uids);
      return true;
    } finally {
      lock.release();
    }
  });
}

/** Archivovať: presun do priečinka Archív (vytvorí ho, ak neexistuje). */
export async function archiveMessages(acc: AccountConfig, folder: string, uids: number[]) {
  if (!uids.length) return { movedTo: '' };
  return withImap(acc, async (c) => {
    if (isGmail(acc)) {
      // Gmail: archivovať = odobrať štítok priečinka (Doručená pošta…), správa ostane vo Všetkých správach
      const all = await findSpecial(c, '\\All', /^\[(gmail|google mail)\]\/(all mail|všetky)/i);
      if (all && all !== folder) {
        const lock = await c.getMailboxLock(folder);
        try {
          await c.messageMove(uidSet(uids), all, { uid: true });
          cache.removeMessages(acc.id, folder, uids);
          return { movedTo: all };
        } finally {
          lock.release();
        }
      }
    }
    let archive = await findSpecial(c, '\\Archive', /^(archive|archív|archiv)$/i);
    if (!archive) {
      await c.mailboxCreate('Archive').catch((): void => undefined);
      archive = 'Archive';
    }
    const lock = await c.getMailboxLock(folder);
    try {
      await c.messageMove(uidSet(uids), archive, { uid: true });
      cache.removeMessages(acc.id, folder, uids);
      return { movedTo: archive };
    } finally {
      lock.release();
    }
  });
}

/** Obsah prílohy podľa poradia v správe. */
export async function getAttachment(acc: AccountConfig, folder: string, uid: number, index: number) {
  const cached = cache.cachedSource(acc.id, folder, uid);
  if (cached) {
    const p = await simpleParser(cached);
    const a = p.attachments?.[index];
    if (a) return { filename: (a.filename as string) || `priloha-${index + 1}`, content: a.content as Buffer };
  }
  return withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const msg = await c.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg?.source) throw new UserError(tr('Správa sa nenašla.'));
      const p = await simpleParser(msg.source);
      const a = p.attachments?.[index];
      if (!a) throw new UserError(tr('Príloha sa nenašla.'));
      return { filename: (a.filename as string) || `priloha-${index + 1}`, content: a.content as Buffer };
    } finally {
      lock.release();
    }
  });
}

/** Počet neprečítaných v Doručenej pošte (pre pás kont). */
export async function unreadCount(acc: AccountConfig): Promise<number> {
  return withImapBg(acc, async (c) => {
    const st = await c.status('INBOX', { unseen: true });
    return Number(st?.unseen ?? 0);
  });
}

/** Obsadenosť schránky cez IMAP QUOTA (ak ju server podporuje). */
export async function imapQuota(acc: AccountConfig): Promise<{ used: number; limit: number } | null> {
  return withImapBg(acc, async (c) => {
    const q = await c.getQuota('INBOX').catch((): null => null);
    if (!q?.storage) return null;
    return { used: Number(q.storage.used ?? q.storage.usage ?? 0), limit: Number(q.storage.limit ?? 0) };
  });
}

/** Priečinky: nový, premenovať, odstrániť, všetko prečítané, vyprázdniť. */
export async function folderOp(
  acc: AccountConfig,
  op: 'create' | 'rename' | 'delete' | 'markRead' | 'empty' | 'dedupeDrafts',
  path: string,
  name?: string,
): Promise<string> {
  return withImap(acc, async (c) => {
    const list: Array<{ path: string; delimiter?: string }> = await c.list();
    const delim = list.find((m) => m.path === path)?.delimiter ?? list.find((m) => m.delimiter)?.delimiter ?? '/';
    if (op === 'create') {
      const target = path ? `${path}${delim}${name}` : name!;
      await c.mailboxCreate(target);
      return target;
    }
    if (op === 'rename') {
      const parts = path.split(delim);
      parts[parts.length - 1] = name!;
      const target = parts.join(delim);
      await c.mailboxRename(path, target);
      cache.removeFolder(acc.id, path);
      return target;
    }
    if (op === 'delete') {
      await c.mailboxDelete(path);
      cache.removeFolder(acc.id, path);
      return path;
    }
    const lock = await c.getMailboxLock(path);
    try {
      if (!c.mailbox || !c.mailbox.exists) return op === 'dedupeDrafts' ? '0' : path;
      if (op === 'dedupeDrafts') return String(await dedupeDrafts(c, acc, path));
      if (op === 'markRead') await c.messageFlagsAdd('1:*', ['\\Seen']);
      else {
        await c.messageDelete('1:*');
        cache.removeFolder(acc.id, path);
      }
      return path;
    } finally {
      lock.release();
    }
  });
}


/**
 * Koncepty: z verzií tej istej rozpísanej správy (rovnaká hlavička X-Universum-Draft, inak rovnaký predmet
 * a príjemcovia) nechá len najnovšiu. Pre koncepty nahromadené staršími verziami programu. Vráti počet zmazaných.
 */
async function dedupeDrafts(c: Client, acc: AccountConfig, path: string): Promise<number> {
  const groups = new Map<string, number[]>();
  for await (const m of c.fetch('1:*', { uid: true, envelope: true, headers: [DRAFT_HEADER] })) {
    const h = m.headers ? m.headers.toString('utf8') : '';
    const k = /x-universum-draft:\s*([\w-]+)/i.exec(h)?.[1];
    const to = (m.envelope?.to ?? []).map((a: { address?: string }) => (a.address ?? '').toLowerCase()).sort().join(',');
    const subj = (m.envelope?.subject ?? '').trim().toLowerCase();
    // bez predmetu aj príjemcov sa verzie nedajú spoľahlivo spárovať – nechajú sa
    if (!k && !subj && !to) continue;
    const key = k ? `k:${k}` : `s:${subj}|${to}`;
    const g = groups.get(key);
    if (g) g.push(m.uid);
    else groups.set(key, [m.uid]);
  }
  const stale: number[] = [];
  for (const uids of groups.values()) {
    if (uids.length < 2) continue;
    const newest = Math.max(...uids);
    for (const u of uids) if (u !== newest) stale.push(u);
  }
  for (let i = 0; i < stale.length; i += 500) await removeDrafts(c, path, stale.slice(i, i + 500), isGmail(acc));
  if (stale.length) cache.removeFolder(acc.id, path);
  return stale.length;
}

/** Po odoslaní odpovede / preposlania označí pôvodnú správu (\\Answered, $Forwarded) na serveri aj v cache. */
export async function markOrigin(acc: AccountConfig, origin: NonNullable<SendInput['origin']>): Promise<void> {
  if (origin.messageId) forgetReplyInfo(acc.id, origin.messageId);
  const flag = origin.kind === 'reply' ? '\\Answered' : '$Forwarded';
  await withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(origin.folder);
    try {
      await c.messageFlagsAdd(String(origin.uid), [flag], { uid: true });
    } finally {
      lock.release();
    }
  });
  if (origin.kind === 'reply') cache.updateFlags(acc.id, origin.folder, [origin.uid], { answered: true });
  else {
    const kw = cache.cachedSummary(acc.id, origin.folder, origin.uid)?.keywords ?? [];
    if (!kw.includes('$Forwarded')) cache.updateKeywords(acc.id, origin.folder, origin.uid, [...kw, '$Forwarded']);
  }
}

/** Odpovede a preposlania správy z Odoslaných (podľa In-Reply-To a References). */
// výsledky hľadania odpovedí (10 min) a cesta k Odoslaným (30 min) – aby sa pri každom otvorení správy nehľadalo znova
const replyCache = new Map<string, { at: number; data: ReplyInfo[] }>();
const sentPath = new Map<string, { at: number; path: string | null }>();
export function forgetReplyInfo(accountId: string, messageId?: string) {
  for (const k of [...replyCache.keys()]) if (k.startsWith(accountId + '|') && (!messageId || k.endsWith('|' + messageId))) replyCache.delete(k);
}

export async function replyInfo(acc: AccountConfig, messageId: string): Promise<ReplyInfo[]> {
  if (!messageId) return [];
  const ck = `${acc.id}|${messageId}`;
  const hit = replyCache.get(ck);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
  const data = await withImapBg(acc, async (c) => {
    let sp = sentPath.get(acc.id);
    if (!sp || Date.now() - sp.at > 30 * 60_000) {
      sp = { at: Date.now(), path: (await findFolder(c, '\\Sent', /^(sent|odoslan|\[gmail\]\/sent|\[google mail\]\/sent)/i)) ?? null };
      sentPath.set(acc.id, sp);
    }
    const sent = sp.path;
    if (!sent) return [];
    const lock = await c.getMailboxLock(sent, { readOnly: true });
    try {
      const a = ((await c.search({ header: { 'in-reply-to': messageId } }, { uid: true })) || []) as number[];
      const b = ((await c.search({ header: { references: messageId } }, { uid: true })) || []) as number[];
      const uids = [...new Set([...a, ...b])].slice(-20);
      if (!uids.length) return [];
      const out: ReplyInfo[] = [];
      for await (const m of c.fetch(uids.join(','), { envelope: true, internalDate: true }, { uid: true })) {
        const env = m.envelope;
        out.push({
          kind: env?.inReplyTo && env.inReplyTo.includes(messageId) ? 'reply' : 'forward',
          date: safeIso(env?.date, m.internalDate),
          to: (env?.to ?? []).map((x: { name?: string; address?: string }) => x.name || x.address || '').filter(Boolean).join(', '),
          folder: sent,
          uid: m.uid,
        });
      }
      return out.sort((x, y) => (x.date ?? '').localeCompare(y.date ?? ''));
    } finally {
      lock.release();
    }
  });
  replyCache.set(ck, { at: Date.now(), data });
  return data;
}


/** Poslať ďalej ako originál (presmerovanie, „Redirect“): pôvodná správa sa odošle bez zmeny ďalším príjemcom,
    navrch sa pridajú hlavičky Resent-From/To/Date/Message-ID (RFC 5322). Odosielateľ (From) ostáva pôvodný. */
export async function redirectMessage(acc: AccountConfig, folder: string, uid: number, to: string): Promise<void> {
  const rcpts = to.split(/[,;]/).map((x) => (/<([^>]+)>/.exec(x)?.[1] ?? x).trim()).filter((x) => /@/.test(x));
  if (!rcpts.length) throw new UserError(tr('Zadajte aspoň jednu adresu príjemcu.'));
  const source: Buffer = await withImap(acc, async (c) => {
    const lock = await c.getMailboxLock(folder);
    try {
      const m = await c.fetchOne(String(uid), { source: true }, { uid: true });
      if (!m?.source) throw new UserError(tr('Správu sa nepodarilo načítať.'));
      return m.source as Buffer;
    } finally {
      lock.release();
    }
  });
  const domain = acc.email.split('@')[1] ?? 'mailklient';
  const resent = [
    `Resent-From: ${acc.name ? `"${acc.name.replace(/"/g, '')}" ` : ''}<${acc.email}>`,
    `Resent-To: ${rcpts.join(', ')}`,
    `Resent-Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Resent-Message-ID: <${crypto.randomUUID()}@${domain}>`,
  ].join('\r\n');
  const raw = Buffer.concat([Buffer.from(resent + '\r\n'), source]);
  const cred = await credFor(acc);
  await ensureTrusted(acc.smtp, 'smtp');
  const transport = nodemailer.createTransport({ ...nodemailerConnection(acc.smtp), auth: cred.smtp, connectionTimeout: 20000, greetingTimeout: 15000 });
  try {
    await transport.sendMail({ envelope: { from: acc.email, to: rcpts }, raw });
  } catch (e) {
    throw toUserError(e, acc.smtp);
  } finally {
    transport.close();
  }
}
