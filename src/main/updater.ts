// Automatické aktualizácie (Windows, Squirrel): MailKlient si pri štarte a každé 4 hodiny skontroluje
// release „latest-build“ na GitHube, novú verziu stiahne na pozadí a ponúkne reštart.
// Mac (bez Apple Developer účtu, Squirrel.Mac nejde): samostatná vetva nižšie – stiahne ZIP, po reštarte nahradí aplikáciu.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, autoUpdater, BrowserWindow, net } from 'electron';
import { log } from './diagnostics';

import { tr } from '../core/i18n';
const FEED = 'https://github.com/LUXinoXIX/mailklientos/releases/download/latest-build';
let ready = false;
let started = false;

const emit = (ev: unknown) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('app:event', ev);
};

/** Inštalácia klasickým inštalátorom (Inno Setup): vedľa programu je unins000.exe, nie je tam Squirrel Update.exe. */
const innoMode = () =>
  process.platform === 'win32' &&
  fs.existsSync(path.join(path.dirname(process.execPath), 'unins000.exe')) &&
  !fs.existsSync(path.resolve(path.dirname(process.execPath), '..', 'Update.exe'));
let innoFile = '';

const newer = (a: string, b: string) => {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};

/** Inno: verziu zistí zo súboru RELEASES (ten istý release), nový UniversumEmail-Setup.exe stiahne na pozadí. */
async function checkInno() {
  try {
    const r = await net.fetch(`${FEED}/RELEASES`);
    if (!r.ok) throw new Error(`RELEASES ${r.status}`);
    const m = /mailklient-(\d+\.\d+\.\d+)-full\.nupkg/i.exec(await r.text());
    const latest = m?.[1];
    if (!latest || !newer(latest, app.getVersion())) return emit({ type: 'update', state: 'none' });
    if (ready) return;
    emit({ type: 'update', state: 'downloading' });
    log('aktualizácie (Inno): sťahujem', latest);
    const f = path.join(os.tmpdir(), `UniversumEmail-Setup-${latest}.exe`);
    const d = await net.fetch(`${FEED}/UniversumEmail-Setup.exe`);
    if (!d.ok) throw new Error(tr('inštalátor {0}', d.status));
    fs.writeFileSync(f, Buffer.from(await d.arrayBuffer()));
    innoFile = f;
    ready = true;
    emit({ type: 'update', state: 'ready', version: latest });
  } catch (e) {
    log('aktualizácie (Inno): chyba', String((e as Error)?.message ?? e));
  }
}

// ---------------------------------------------------------------------------
// Mac: aktualizácia bez podpisu Apple. Súbory stiahnuté programom nemajú karanténu, takže ich Gatekeeper neblokuje;
// nová aplikácia je podpísaná ad-hoc ako doteraz. Ak sa nedá zapisovať (DMG, App Translocation, cudzí priečinok),
// ponúkne sa ručné stiahnutie DMG. Windows sa tu nemení.

/** Cesta k bežiacej aplikácii …/Orbita.app */
const macBundle = () => path.resolve(path.dirname(process.execPath), '..', '..');
let macNewApp = '';

function macCanReplace(bundle: string): boolean {
  if (!bundle.endsWith('.app') || /\/AppTranslocation\/|^\/Volumes\//.test(bundle)) return false;
  try {
    fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
    fs.accessSync(bundle, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const macDmgUrl = (v: string) => `${FEED}/UniversumEmail-macOS-${v}.dmg`;

async function checkMac() {
  let known = '';
  try {
    const r = await net.fetch(`${FEED}/RELEASES`);
    if (!r.ok) throw new Error(`RELEASES ${r.status}`);
    const latest = /mailklient-(\d+\.\d+\.\d+)-full\.nupkg/i.exec(await r.text())?.[1];
    if (!latest || !newer(latest, app.getVersion())) return emit({ type: 'update', state: 'none' });
    if (ready) return emit({ type: 'update', state: 'ready', version: latest });
    known = latest;
    const bundle = macBundle();
    if (!macCanReplace(bundle)) {
      log('aktualizácie (Mac): aplikáciu nemožno nahradiť na mieste', bundle);
      return emit({ type: 'update', state: 'manual', version: latest, url: macDmgUrl(latest) });
    }
    emit({ type: 'update', state: 'downloading' });
    log('aktualizácie (Mac): sťahujem', latest);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `orbita-update-${latest}-`));
    const zip = path.join(dir, 'update.zip');
    const d = await net.fetch(`${FEED}/UniversumEmail-macOS-${latest}.zip`);
    if (!d.ok) throw new Error(`ZIP ${d.status}`);
    fs.writeFileSync(zip, Buffer.from(await d.arrayBuffer()));
    const out = path.join(dir, 'app');
    if (spawnSync('/usr/bin/ditto', ['-x', '-k', zip, out]).status !== 0) throw new Error('ditto');
    fs.rmSync(zip, { force: true });
    const name = fs.readdirSync(out).find((f) => f.endsWith('.app'));
    if (!name) throw new Error('v ZIP nie je .app');
    const nu = path.join(out, name);
    // over, že ide naozaj o novú verziu a že podpis (ad-hoc) sedí – inak nič nenahrádzať
    const ver = spawnSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(nu, 'Contents', 'Info.plist')]).stdout?.toString().trim();
    if (ver !== latest) throw new Error(`verzia v ZIP ${ver} ≠ ${latest}`);
    if (spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', nu]).status !== 0) throw new Error('podpis nesedí');
    spawnSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', nu]);
    macNewApp = nu;
    ready = true;
    emit({ type: 'update', state: 'ready', version: latest });
  } catch (e) {
    log('aktualizácie (Mac): chyba', String((e as Error)?.message ?? e));
    if (!known) return emit({ type: 'update', state: 'error' });
    emit({ type: 'update', state: 'manual', version: known, url: macDmgUrl(known) });
  }
}

/** Po ukončení programu: stará aplikácia bokom, nová na jej miesto, spustiť; pri chybe vrátiť starú. */
function installMac() {
  const old = macBundle();
  const dir = path.dirname(path.dirname(macNewApp));
  const bak = path.join(dir, 'old.app');
  const sh = path.join(dir, 'install.sh');
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  fs.writeFileSync(
    sh,
    [
      '#!/bin/sh',
      `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done`,
      `if ! mv ${q(old)} ${q(bak)}; then open ${q(old)}; exit 1; fi`,
      `if /usr/bin/ditto ${q(macNewApp)} ${q(old)}; then rm -rf ${q(bak)} ${q(macNewApp)}; else rm -rf ${q(old)}; mv ${q(bak)} ${q(old)}; fi`,
      `open ${q(old)}`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  log('aktualizácie (Mac): inštalujem', macNewApp, '→', old);
  spawn('/bin/sh', [sh], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.exit(0), 300);
}

export function startUpdater() {
  if (started || !app.isPackaged) return;
  if (process.platform === 'darwin') {
    started = true;
    setTimeout(() => void checkMac(), 60_000);
    setInterval(() => void checkMac(), 4 * 3600_000);
    return;
  }
  if (process.platform !== 'win32') return;
  started = true;
  if (innoMode()) {
    setTimeout(() => void checkInno(), 60_000);
    setInterval(() => void checkInno(), 4 * 3600_000);
    return;
  }
  try {
    autoUpdater.setFeedURL({ url: FEED });
  } catch (e) {
    log('aktualizácie: nastavenie zlyhalo', String(e));
    return;
  }
  autoUpdater.on('error', (e) => log('aktualizácie: chyba', String(e?.message ?? e)));
  autoUpdater.on('update-available', () => {
    log('aktualizácie: sťahujem novú verziu');
    emit({ type: 'update', state: 'downloading' });
  });
  autoUpdater.on('update-not-available', () => emit({ type: 'update', state: 'none' }));
  autoUpdater.on('update-downloaded', (_e, notes, name) => {
    ready = true;
    log('aktualizácie: nová verzia pripravená', String(name ?? ''));
    emit({ type: 'update', state: 'ready', version: String(name ?? '') });
  });
  // po štarte chvíľu počkať (Squirrel pri prvom spustení ešte dokončuje inštaláciu)
  setTimeout(() => check(), 60_000);
  setInterval(() => check(), 4 * 3600_000);
}

export function check() {
  if (!started) return false;
  if (process.platform === 'darwin') {
    void checkMac();
    return true;
  }
  if (innoMode()) {
    void checkInno();
    return true;
  }
  try {
    autoUpdater.checkForUpdates();
    return true;
  } catch (e) {
    log('aktualizácie: kontrola zlyhala', String(e));
    return false;
  }
}

export function installNow() {
  if (!ready) return;
  if (macNewApp) return installMac();
  if (innoFile) {
    // tichá inštalácia na to isté miesto (pre všetkých alebo len pre mňa podľa doterajšej inštalácie), potom sa program spustí sám
    const allUsers = /\\program files/i.test(process.execPath);
    spawn(innoFile, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS', allUsers ? '/ALLUSERS' : '/CURRENTUSER'], { detached: true, stdio: 'ignore' }).unref();
    setTimeout(() => app.exit(0), 500);
    return;
  }
  autoUpdater.quitAndInstall();
}

export const isReady = () => ready;
