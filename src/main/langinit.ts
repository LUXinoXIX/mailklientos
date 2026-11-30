// Jazyk rozhrania sa nastaví hneď pri štarte, ešte pred načítaním ostatných modulov hlavného procesu
// (texty na úrovni modulov, menu, upozornenia). Musí byť prvý import v main.ts.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { setLang } from '../core/i18n';

try {
  const s = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')) as { language?: string };
  setLang(s.language);
} catch {
  setLang('sk');
}
