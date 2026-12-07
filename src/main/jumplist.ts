// Windows: identita programu na paneli úloh a kontextové menu ikony (Jump List).
// Okno, ikona pripnutá na panel úloh a zástupca v ponuke Štart musia mať rovnaké AppUserModelID,
// inak Windows ukáže prázdnu ikonu a pripnutie po zatvorení programu zmizne.
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import { log } from './diagnostics';
import { tr } from '../core/i18n';

export const APP_USER_MODEL_ID = 'com.squirrel.mailklient.MailKlient';

export const JUMP_ACTIONS = ['mail', 'calendar', 'contacts', 'tasks', 'new-mail', 'new-event', 'new-contact', 'new-task'] as const;
export type JumpAction = (typeof JUMP_ACTIONS)[number];

/** Akcia z príkazového riadka (--jump=calendar), inak null. */
export function jumpFromArgv(argv: readonly string[]): JumpAction | null {
  const v = argv.find((a) => a.startsWith('--jump='))?.slice(7);
  return v && (JUMP_ACTIONS as readonly string[]).includes(v) ? (v as JumpAction) : null;
}

let pending: JumpAction | null = null;
export function setPendingJump(a: JumpAction | null) {
  pending = a;
}
/** Rozhranie si po štarte vyzdvihne akciu, s ktorou bol program spustený z ponuky ikony. */
export function takePendingJump(): JumpAction | null {
  const a = pending;
  pending = null;
  return a;
}

/** Inštalácia cez Squirrel: spúšťať cez Update.exe, lebo priečinok s verziou sa pri aktualizácii mení. */
function launcher(): { program: string; args: (extra: string) => string } {
  const exe = path.basename(process.execPath);
  const update = path.resolve(path.dirname(process.execPath), '..', 'Update.exe');
  if (app.isPackaged && fs.existsSync(update)) {
    return { program: update, args: (extra) => `--processStart "${exe}"${extra ? ` --process-start-args "${extra}"` : ''}` };
  }
  return { program: process.execPath, args: (extra) => extra };
}

function iconPath(name: string) {
  return app.isPackaged ? path.join(process.resourcesPath, 'jump', `${name}.ico`) : path.join(app.getAppPath(), 'assets', 'jump', `${name}.ico`);
}

/** Každé okno dostane rovnakú identitu a príkaz na opätovné spustenie (pre pripnutie na panel úloh). */
export function applyWindowIdentity(win: BrowserWindow) {
  if (process.platform !== 'win32') return;
  try {
    const l = launcher();
    win.setAppDetails({
      appId: APP_USER_MODEL_ID,
      appIconPath: process.execPath,
      appIconIndex: 0,
      relaunchCommand: `"${l.program}" ${l.args('')}`.trim(),
      relaunchDisplayName: 'Universum eMail',
    });
  } catch (e) {
    log('panel úloh: identita okna', String(e));
  }
}

/** Kontextové menu ikony na paneli úloh (pravý klik): otvoriť časť programu alebo rovno vytvoriť položku. */
export function setupJumpList() {
  if (process.platform !== 'win32') return;
  const l = launcher();
  const item = (a: JumpAction, title: string, description: string): Electron.JumpListItem => ({
    type: 'task',
    title,
    description,
    program: l.program,
    args: l.args(`--jump=${a}`),
    iconPath: iconPath(a),
    iconIndex: 0,
  });
  try {
    const r = app.setJumpList([
      {
        type: 'custom',
        name: tr('Otvoriť'),
        items: [
          item('mail', tr('Pošta'), tr('Otvoriť poštu')),
          item('calendar', tr('Kalendár'), tr('Otvoriť kalendár')),
          item('contacts', tr('Kontakty'), tr('Otvoriť kontakty')),
          item('tasks', tr('Úlohy'), tr('Otvoriť úlohy')),
        ],
      },
      {
        type: 'tasks',
        items: [
          item('new-mail', tr('Nová správa'), tr('Napísať novú správu')),
          item('new-event', tr('Nová udalosť'), tr('Pridať udalosť do kalendára')),
          item('new-contact', tr('Nový kontakt'), tr('Pridať kontakt')),
          item('new-task', tr('Nová úloha'), tr('Pridať úlohu')),
        ],
      },
    ]);
    if (r !== 'ok') log('panel úloh: ponuka ikony', r);
  } catch (e) {
    log('panel úloh: ponuka ikony', String(e));
  }
}
