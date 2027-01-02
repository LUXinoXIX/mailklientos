// O programe: verzia, autori, použité technológie a licencie.
import { kb } from '../platform';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface } from '@fluentui/react-components';
import { useEffect, useRef, useState } from 'react';
import icon from '../app-icon.svg';
import supportQr from '../support-qr.png';

import { tr } from '../../core/i18n';
import { checkForUpdatesUi } from '../updatecheck';
const SUPPORT_URL = 'https://buymeacoffee.com/viaimagia.com';

const TECH: Array<[string, string]> = [
  ['Electron', tr('okno aplikácie (Chromium + Node.js)')],
  ['React, Fluent UI', tr('rozhranie vo vzhľade Microsoft 365')],
  ['TipTap', tr('editor správ, podpisov a šablón')],
  ['imapflow, nodemailer, mailparser', tr('IMAP, SMTP a čítanie správ')],
  [tr('SQLite (vstavané v Node.js)'), tr('lokálna cache a fulltext')],
  ['OpenPGP.js, node-forge', tr('šifrovanie a podpis PGP a S/MIME')],
  ['@xmldom/xmldom', tr('CalDAV a CardDAV (kalendár, kontakty)')],
  ['DOMPurify', tr('bezpečné zobrazenie HTML správ')],
  ['Zimbra SOAP', tr('adresár firmy, filtre, neprítomnosť na serveri')],
];

export function AboutDialog(props: { onClose: () => void }) {
  const [updText, setUpdText] = useState('');
  useEffect(() => () => stopUpd.current?.(), []);
  const stopUpd = useRef<(() => void) | null>(null);
  const [info, setInfo] = useState<{ version: string; electron: string; chrome: string; node: string; platform: string } | null>(null);
  useEffect(() => {
    void window.mailApi?.appInfo().then((r) => r.ok && setInfo(r.data));
  }, []);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface className="about-surface" style={{ maxWidth: 640 }}>
        <DialogBody>
          <DialogContent>
            <div className="about-head">
              <img src={icon} width={84} height={84} alt="" />
              <div>
                <div className="about-name">{tr('Orbita')}</div>
                <div className="about-ver">
                  {tr('verzia')}{' '}{info?.version ?? '–'}
                  {info && ` · Electron ${info.electron} · Chromium ${info.chrome.split('.')[0]} · ${info.platform}`}
                </div>
              </div>
            </div>
            <div className="about-sec">{tr('Autori')}</div>
            <div>{tr('VIAIMAGIA.COM – zadanie, návrh a testovanie')}</div>
            <div>{tr('Claude (Anthropic) – návrh architektúry a vývoj')}</div>
            <div className="about-support">
              <img src={supportQr} width={104} height={104} alt={tr('QR kód na podporu vývoja – buymeacoffee.com/viaimagia.com')} />
              <div>
                <div className="about-support-t">{tr('Páči sa vám program? Podporte vývoj kávou ☕')}</div>
                <div className="muted small">{tr('Naskenujte QR kód telefónom alebo otvorte odkaz:')}</div>
                <button className="link about-support-l" onClick={() => void window.mailApi?.webOpenOutside(SUPPORT_URL)}>
                  buymeacoffee.com/viaimagia.com
                </button>
              </div>
            </div>
            <div className="about-sec">{tr('Použité technológie (open source)')}</div>
            <div className="about-tech">
              {TECH.map(([n, d]) => (
                <div key={n}><b>{n}</b> <span className="muted">– {d}</span></div>
              ))}
            </div>
            <div className="about-sec">{tr('Zdrojový kód')}</div>
            <div className="muted small">{tr('github.com/LUXinoXIX/mailklientos · knižnice tretích strán podliehajú svojim licenciám (MIT, Apache 2.0, LGPL, BSD).')}</div>
            <div className="about-sec">{tr('Ochranné známky')}</div>
            <div className="muted small about-tm">{tr('Orbita je nezávislý open-source projekt a nie je prepojený so spoločnosťami Synacor, Microsoft, Google ani Apple, ani nimi schválený či sponzorovaný. Zimbra je registrovaná ochranná známka spoločnosti Synacor, Inc. Microsoft, Outlook, Microsoft 365, Teams a Edge sú ochranné známky skupiny spoločností Microsoft; Gmail a Google sú ochranné známky Google LLC; Apple, Mac a iCloud sú ochranné známky Apple Inc. Názvy sa používajú len na označenie služieb, s ktorými program spolupracuje.')}</div>
          </DialogContent>
          <DialogActions fluid>
            <div className="about-upd" role="status" aria-live="polite">{updText}</div>
            <Button appearance="primary" style={{ whiteSpace: 'nowrap' }} onClick={() => { stopUpd.current?.(); stopUpd.current = checkForUpdatesUi(setUpdText); }}>{tr('Skontrolovať aktualizácie')}</Button>
            <Button onClick={props.onClose}>{tr('Zavrieť')}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl+N', tr('Nová správa')],
  ['Ctrl+R', tr('Odpovedať')],
  ['Ctrl+Shift+R', tr('Odpovedať všetkým')],
  ['Ctrl+F', tr('Preposlať')],
  ['Ctrl+Enter', tr('Odoslať (pri písaní)')],
  ['Ctrl+Q / Ctrl+U', tr('Označiť ako prečítané / neprečítané')],
  ['Insert', 'Vlajka'],
  ['Delete', tr('Odstrániť')],
  ['Ctrl+P', tr('Tlačiť')],
  ['Ctrl+E', tr('Hľadať')],
  ['F9', tr('Odoslať a prijať')],
  ['Enter / dvojklik', tr('Otvoriť správu v okne (Shift = na karte)')],
  ['Alt+↑ / Alt+↓', tr('Predchádzajúca / nasledujúca správa (v okne správy)')],
  ['Ctrl+1 … 4', tr('Pošta, Kalendár, Kontakty, Úlohy')],
];

export function ShortcutsDialog(props: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface style={{ maxWidth: 480 }}>
        <DialogBody>
          <DialogContent>
            <div className="about-name" style={{ fontSize: 18, marginBottom: 10 }}>{tr('Klávesové skratky')}</div>
            <table className="keys">
              <tbody>
                {SHORTCUTS.map(([k, d]) => (
                  <tr key={k}><td><kbd>{kb(k)}</kbd></td><td>{d}</td></tr>
                ))}
              </tbody>
            </table>
          </DialogContent>
          <DialogActions><Button onClick={props.onClose}>{tr('Zavrieť')}</Button></DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
