// Pošta na čítanie bez internetu: správy za posledných N dní (Doručená pošta a Odoslané) sa na pozadí stiahnu do cache.
// Správy sa sťahujú bez označenia za prečítané a neoverujú sa ani nedešifrujú (to až pri otvorení).
import { simpleParser } from 'mailparser';
import type { AccountConfig } from '../core/account';
import { OFFLINE_DAYS_DEFAULT } from '../core/settings';
import * as store from './accounts';
import * as cache from './cache';
import { log } from './diagnostics';
import * as mail from './mail';
import * as offline from './offline';
import { loadSettings } from './settings';

const MAX_SIZE = 15 * 1024 * 1024;
const PER_RUN = 300;
const CHUNK = 5;

const days = () => loadSettings().offlineDays ?? OFFLINE_DAYS_DEFAULT;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isEncrypted = (src: Buffer) => /^content-type:\s*(multipart\/encrypted|application\/(x-)?pkcs7-mime)/im.test(src.subarray(0, 20_000).toString('latin1')) || src.includes('-----BEGIN PGP MESSAGE-----');

/** Stiahne chýbajúce správy priečinka; vráti počet a či ešte niečo ostalo. */
async function prefetchFolder(acc: AccountConfig, folder: string, since: Date, max: number): Promise<{ count: number; more: boolean }> {
  const uids = await mail.uidsSince(acc, folder, since);
  if (!uids.length) return { count: 0, more: false };
  // správy, ktoré zoznam v počítači ešte nepozná (priečinok sa zatiaľ neotvoril alebo má veľa správ)
  if (cache.unknownUids(acc.id, folder, uids).length) await mail.listMessages(acc, folder, Math.min(3000, uids.length + 50), false, true);
  const missing = cache.uidsWithoutSource(acc.id, folder, uids).sort((a, b) => b - a);
  let count = 0;
  for (let i = 0; i < Math.min(missing.length, max); i += CHUNK) {
    if (offline.isDown(acc.id) || !days()) return { count, more: false };
    for (const m of await mail.fetchSources(acc, folder, missing.slice(i, Math.min(i + CHUNK, max)), MAX_SIZE)) {
      if (!m.source) {
        cache.skipSource(acc.id, folder, m.uid);
        continue;
      }
      let text = '';
      let recipients: string | undefined;
      try {
        const p = await simpleParser(m.source);
        recipients = [p.to, p.cc].flat().map((x) => x?.text ?? '').join(' ').trim();
        // text šifrovaných správ sa do lokálneho fulltextu neukladá
        if (!isEncrypted(m.source)) text = p.text ?? '';
      } catch {
        /* poškodená správa: uloží sa len zdroj */
      }
      cache.storeBody(acc.id, folder, m.uid, m.source, text, recipients || cache.recipientsOf(acc.id, folder, m.uid), true);
      count++;
    }
    await wait(150);
  }
  return { count, more: missing.length > max };
}

async function prefetchAccount(acc: AccountConfig) {
  const n = days();
  if (!n || offline.isDown(acc.id)) return;
  await offline.flush(acc);
  const since = new Date(Date.now() - n * 86400_000);
  const sent = cache.cachedFolders(acc.id)?.find((f) => f.specialUse === '\\Sent')?.path;
  let left = PER_RUN;
  let more = false;
  for (const folder of ['INBOX', ...(sent ? [sent] : [])]) {
    if (left <= 0) {
      more = true;
      break;
    }
    const r = await prefetchFolder(acc, folder, since, left);
    left -= r.count;
    more ||= r.more;
    if (r.count) log(`offline: stiahnuté správy ${r.count}`);
  }
  if (more) schedule(acc.id, 20_000);
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let chain: Promise<void> = Promise.resolve();

/** Naplánuje sťahovanie konta (kontá idú po jednom, aby nebrzdili počítač ani server). */
export function schedule(accountId: string, delay = 15_000) {
  if (timers.has(accountId)) return;
  timers.set(
    accountId,
    setTimeout(() => {
      timers.delete(accountId);
      chain = chain
        .then(() => prefetchAccount(store.getImap(accountId)))
        .catch((e) => {
          if (offline.isNetworkError(e)) offline.markDown(accountId);
          else log('offline: sťahovanie správ zlyhalo', String((e as Error)?.message ?? e));
        });
    }, delay),
  );
}

/** Po zmene nastavenia: staršie stiahnuté správy uvoľniť, chýbajúce stiahnuť. */
export function applyDays() {
  const n = days();
  cache.purgePrefetched(n ? new Date(Date.now() - n * 86400_000).toISOString() : null);
  if (n) for (const a of store.loadAccounts()) if (a.kind === 'imap' && store.hasCredentials(a as AccountConfig)) schedule(a.id, 3000);
}

export function startPrefetch() {
  offline.onUp((id) => schedule(id));
  setInterval(applyDays, 30 * 60_000);
}
