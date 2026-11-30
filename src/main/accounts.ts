// Úložisko kont (JSON v priečinku používateľských dát) a hesiel (Electron safeStorage:
// DPAPI na Windows, Keychain na macOS, libsecret/kwallet na Linuxe).
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { oauthSecretKey, type AccountConfig, type AccountPublic, type AnyAccount } from '../core/account';

import { tr } from '../core/i18n';
const dir = () => app.getPath('userData');
const accountsFile = () => path.join(dir(), 'accounts.json');
const secretsFile = () => path.join(dir(), 'secrets.json');

/** Heslá, ktoré sa nedajú bezpečne uložiť (Linux bez keyringu), držíme len v pamäti. */
const memorySecrets = new Map<string, string>();

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

function writeJson(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

export function canStoreSecrets(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  // Na Linuxe bez keyringu Electron použije "basic_text" = v podstate nešifrované.
  const backend = (safeStorage as unknown as { getSelectedStorageBackend?: () => string }).getSelectedStorageBackend?.();
  return !(process.platform === 'linux' && backend === 'basic_text');
}

export function loadAccounts(): AnyAccount[] {
  // Staršie záznamy (krok 2) nemali kind = vždy IMAP.
  return readJson<AnyAccount[]>(accountsFile(), []).map((a) => ({ ...a, kind: a.kind ?? 'imap' }) as AnyAccount);
}

export function getAccount(id: string): AnyAccount {
  const a = loadAccounts().find((x) => x.id === id);
  if (!a) throw new Error(tr('Konto neexistuje.'));
  return a;
}

/** IMAP konto (pre poštové operácie). */
export function getImap(id: string): AccountConfig {
  const a = getAccount(id);
  if (a.kind !== 'imap') throw new Error(tr('Toto konto nie je IMAP.'));
  return a;
}

export function getPassword(id: string): string | undefined {
  if (memorySecrets.has(id)) return memorySecrets.get(id);
  const s = readJson<Record<string, string>>(secretsFile(), {});
  if (!s[id] || !canStoreSecrets()) return undefined;
  try {
    return safeStorage.decryptString(Buffer.from(s[id], 'base64'));
  } catch {
    return undefined;
  }
}

/** Ľubovoľné tajomstvo v trezore (napr. obnovovací token OAuth pod kľúčom oauth:<id>). */
export const getSecret = (key: string) => getPassword(key);
export const setSecret = (key: string, value: string) => setPassword(key, value);
export const clearSecret = (key: string) => clearPassword(key);

/** Má konto čím sa prihlásiť (heslo alebo token Google)? */
export function hasCredentials(a: AccountConfig): boolean {
  return a.auth === 'oauth' ? !!getPassword(oauthSecretKey(a.id)) : !!getPassword(a.id);
}

function setPassword(id: string, password: string) {
  if (!canStoreSecrets()) {
    memorySecrets.set(id, password);
    return;
  }
  const s = readJson<Record<string, string>>(secretsFile(), {});
  s[id] = safeStorage.encryptString(password).toString('base64');
  writeJson(secretsFile(), s);
}

export const toPublic = (a: AnyAccount): AccountPublic =>
  a.kind === 'imap' ? { ...a, hasPassword: hasCredentials(a) } : ({ ...a, hasPassword: false, webHasPassword: a.host === 'web' && !!getPassword(a.id) } as AccountPublic);

/** Zabudnúť uložené heslo (webmail: voľba „neukladať heslo“). */
export function clearPassword(id: string) {
  memorySecrets.delete(id);
  const s = readJson<Record<string, string>>(secretsFile(), {});
  if (s[id]) {
    delete s[id];
    writeJson(secretsFile(), s);
  }
}

export function publicAccounts(): AccountPublic[] {
  return loadAccounts().map(toPublic);
}

export function saveAccount(acc: AnyAccount, password?: string): AccountPublic {
  const list = loadAccounts();
  const i = list.findIndex((x) => x.id === acc.id);
  if (i >= 0) list[i] = acc;
  else list.push(acc);
  writeJson(accountsFile(), list);
  if (password && (acc.kind === 'imap' || acc.host === 'web')) setPassword(acc.id, password);
  if (acc.kind === 'm365' && acc.host === 'web' && !acc.webUser) clearPassword(acc.id);
  return toPublic(acc);
}

/** Nové poradie kont v páse kont (podľa zoznamu id). */
export function reorderAccounts(ids: string[]) {
  const list = loadAccounts();
  const rank = (id: string) => {
    const i = ids.indexOf(id);
    return i < 0 ? 999 : i;
  };
  writeJson(accountsFile(), [...list].sort((a, b) => rank(a.id) - rank(b.id)));
}

export function deleteAccount(id: string) {
  writeJson(accountsFile(), loadAccounts().filter((x) => x.id !== id));
  const s = readJson<Record<string, string>>(secretsFile(), {});
  delete s[id];
  delete s[oauthSecretKey(id)];
  writeJson(secretsFile(), s);
  memorySecrets.delete(id);
  memorySecrets.delete(oauthSecretKey(id));
}
