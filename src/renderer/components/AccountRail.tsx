// Pás kont úplne vľavo: „Všetky doručené“, kontá (ikona s iniciálami, neprečítané), pridať konto.
// Poradie sa mení ťahaním, pravé tlačidlo = nastavenia konta.
import { Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from '@fluentui/react-components';
import { useState } from 'react';
import type { AccountPublic } from '../../core/account';
import { AddIcon, AllInboxIcon, HomeIcon, InfoIcon, PinIcon, SettingsIcon } from '../icons';
import appIcon from '../app-glyph.svg';
import { SUMMARY } from './SummaryPage';
import { accountColor } from '../theme';
import { AccountIconContent } from './AccountIcon';

import { tr, locale, LANGS, lang } from '../../core/i18n';
import { openHelp } from '../help';
export const ALL = 'all';

export const initials = (name: string) =>
  name
    .split(/[\s.@_\-–—]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';


export function AccountRail(props: {
  accounts: AccountPublic[];
  active: string;
  unread: Record<string, number>;
  showAll: boolean;
  onSelect: (id: string) => void;
  onAdd: () => void;
  onEdit: (a: AccountPublic) => void;
  onReorder: (ids: string[]) => void;
  onSettings: () => void;
  onSignatures: () => void;
  gpuOff: boolean;
  onToggleGpu: () => void;
  notifications: boolean;
  /** zobraziť položku Súhrn (úvodná stránka) */
  showSummary: boolean;
  onToggleSummary: () => void;
  onCrypto: () => void;
  onAbout: () => void;
  onTransfer?: (mode: 'export' | 'import') => void;
  onLockSettings?: () => void;
  /** krátke označenie typu konta na ikone (Z, IMAP, 365) */
  kindOf?: (a: AccountPublic) => string;
  onTestNotification: () => void;
  onZimbra?: () => void;
  onToggleNotifications: () => void;
  gpuForced: boolean;
  onToggleGpuForced: () => void;
  onOpenLog: () => void;
  /** Ponuka je otvorená: vložené weby sa musia skryť, inak by ju prekryli. */
  onMenuOpen: (open: boolean) => void;
  /** zoznam kont s menami natrvalo rozbalený (pripnutý) */
  pinned: boolean;
  onPin: (v: boolean) => void;
  /** výber vzhľadu priamo v ozubenom kolieske */
  themes?: { id: string; name: string }[];
  theme?: string;
  onTheme?: (id: string) => void;
  onEditThemes?: () => void;
  accountAccent?: boolean;
  onAccountAccent?: (v: boolean) => void;
  font?: 'auto' | 'inter' | 'system';
  onFont?: (f: 'auto' | 'inter' | 'system') => void;
  zoom?: number;
  /** koľko dní pošty držať v počítači (0 = vypnuté) */
  offlineDays?: number;
  onOfflineDays?: (d: number) => void;
  onZoom?: (z: number) => void;
}) {
  const [drag, setDrag] = useState<string | null>(null);
  const totalUnread = Object.values(props.unread).reduce((a, b) => a + b, 0);

  // ťahanie kont: pustenie na hornú polovicu = pred konto, na dolnú = za konto
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const drop = (targetId: string, after: boolean) => {
    setOver(null);
    if (!drag || drag === targetId) return setDrag(null);
    const ids = props.accounts.map((a) => a.id).filter((id) => id !== drag);
    const at = ids.indexOf(targetId);
    ids.splice(after ? at + 1 : at, 0, drag);
    if (ids.join() !== props.accounts.map((a) => a.id).join()) props.onReorder(ids);
    setDrag(null);
  };
  const half = (e: React.DragEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientY > r.top + r.height / 2;
  };

  const settingsMenu = (
      <Menu positioning="after-bottom" onOpenChange={(_, d) => props.onMenuOpen(d.open)}>
        <MenuTrigger disableButtonEnhancement>
          <Tooltip content={tr('Nastavenia')} relationship="label" positioning="after">
            <button className="acc-tool" aria-label={tr('Nastavenia')}>
              <SettingsIcon />
            </button>
          </Tooltip>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <MenuItem>{tr('Jazyk')}{lang() === 'en' ? '' : ' / Language'}</MenuItem>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {LANGS.map((l) => (
                    <MenuItem
                      key={l.id}
                      dir={l.rtl ? 'rtl' : 'ltr'}
                      icon={l.id === lang() ? <span aria-hidden="true">✓</span> : <span />}
                      onClick={() => {
                        if (l.id === lang()) return;
                        try {
                          localStorage.setItem('uiLang', l.id);
                        } catch {
                          /* */
                        }
                        void window.mailApi?.setLanguage(l.id);
                      }}
                    >
                      {l.name}
                    </MenuItem>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
            {props.themes && props.onTheme && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem>{tr('Vzhľad (téma)')}</MenuItem>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {props.themes.map((t) => (
                      <MenuItem key={t.id} icon={t.id === props.theme ? <span aria-hidden="true">✓</span> : <span />} onClick={() => props.onTheme!(t.id)}>
                        {t.name}
                      </MenuItem>
                    ))}
                    {props.onAccountAccent && (
                      <>
                        <MenuDivider />
                        <MenuItem icon={props.accountAccent !== false ? <span aria-hidden="true">✓</span> : <span />} onClick={() => props.onAccountAccent!(props.accountAccent === false)}>
                          {tr('Farby podľa konta')}
                        </MenuItem>
                      </>
                    )}
                    {props.onEditThemes && <MenuItem onClick={props.onEditThemes}>{tr('Vlastné témy…')}</MenuItem>}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            {props.onFont && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem>{tr('Písmo')}</MenuItem>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {([
                      ['auto', tr('Podľa témy (Orbita: Inter)')],
                      ['inter', 'Inter'],
                      ['system', tr('Systémové (Segoe UI / San Francisco)')],
                    ] as const).map(([id, label]) => (
                      <MenuItem key={id} icon={(props.font ?? 'auto') === id ? <span aria-hidden="true">✓</span> : <span />} onClick={() => props.onFont!(id)}>
                        {label}
                      </MenuItem>
                    ))}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            {props.onZoom && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem secondaryContent={`${Math.round((props.zoom ?? 1) * 100)} %`}>{tr('Veľkosť zobrazenia')}</MenuItem>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {[0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5, 1.75].map((z) => (
                      <MenuItem key={z} icon={Math.abs((props.zoom ?? 1) - z) < 0.01 ? <span aria-hidden="true">✓</span> : <span />} secondaryContent={z === 1 ? 'Ctrl+0' : undefined} onClick={() => props.onZoom!(z)}>
                        {Math.round(z * 100)} %
                      </MenuItem>
                    ))}
                    <MenuDivider />
                    <MenuItem disabled>{tr('Väčšie / menšie: Ctrl + / Ctrl −')}</MenuItem>
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            {props.onOfflineDays && (
              <Menu>
                <MenuTrigger disableButtonEnhancement>
                  <MenuItem>{tr('Pošta bez internetu')}</MenuItem>
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {[7, 30, 90, 0].map((n) => (
                      <MenuItem key={n} icon={props.offlineDays === n ? <span aria-hidden="true">✓</span> : <span />} onClick={() => props.onOfflineDays!(n)}>
                        {n ? tr('Sťahovať správy za posledné dni: {0}', n) : tr('Nesťahovať (len otvorené správy)')}
                      </MenuItem>
                    ))}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
            <MenuItem onClick={props.onSettings}>{tr('Nastavenia konta…')}</MenuItem>
            <MenuItem onClick={props.onAdd}>{tr('Pridať konto…')}</MenuItem>
            <MenuItem onClick={props.onSignatures}>{tr('Podpisy…')}</MenuItem>
            <MenuItem onClick={props.onCrypto}>{tr('Šifrovanie (PGP, S/MIME)…')}</MenuItem>
            {props.onZimbra && <MenuItem onClick={props.onZimbra}>{tr('Zimbra: neprítomnosť, filtre, zdieľania, heslo…')}</MenuItem>}
            <MenuItem onClick={props.onTestNotification}>{tr('Otestovať upozornenie')}</MenuItem>
            <MenuItem onClick={props.onToggleNotifications}>
              {props.notifications ? tr('Vypnúť upozornenia na novú poštu') : tr('Zapnúť upozornenia na novú poštu')}
            </MenuItem>
            <MenuItem onClick={() => void window.mailApi?.newWindow()} secondaryContent="Ctrl+Shift+N">{tr('Nové okno')}
            </MenuItem>
            {props.onLockSettings && (
              <>
                <MenuItem onClick={props.onLockSettings}>{tr('Zámok programu…')}</MenuItem>
                <MenuItem onClick={() => void window.mailApi?.lockNow()} secondaryContent="Ctrl+L">{tr('Zamknúť teraz')}
                </MenuItem>
              </>
            )}
            {props.onTransfer && (
              <>
                <MenuItem onClick={() => props.onTransfer?.('export')}>{tr('Exportovať nastavenia…')}</MenuItem>
                <MenuItem onClick={() => props.onTransfer?.('import')}>{tr('Importovať nastavenia…')}</MenuItem>
              </>
            )}
            <MenuItem onClick={props.onToggleSummary}>{props.showSummary ? tr('Vypnúť úvodnú stránku Súhrn') : tr('Zapnúť úvodnú stránku Súhrn')}</MenuItem>
            <MenuDivider />
            <MenuItem onClick={() => openHelp()} secondaryContent="F1">{tr('Pomocník')}</MenuItem>
            <MenuItem onClick={props.onAbout}>{tr('O programe')}</MenuItem>
            <MenuDivider />
            <MenuItem onClick={props.onToggleGpu}>
              {props.gpuOff ? tr('Zapnúť hardvérovú akceleráciu (reštart)') : tr('Vypnúť hardvérovú akceleráciu, ak obraz bliká (reštart)')}
            </MenuItem>
            <MenuItem onClick={props.onToggleGpuForced}>
              {props.gpuForced ? tr('Zrušiť vynútenie grafickej karty (reštart)') : tr('Vynútiť grafickú kartu bez sandboxu – test proti blikaniu (reštart)')}
            </MenuItem>
            <MenuItem onClick={props.onOpenLog}>{tr('Otvoriť záznam chýb')}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
  );
  const [open, setOpen] = useState(false);
  const expanded = props.pinned || open;
  const kindWord = (a: AccountPublic) => {
    if (a.short) return a.short;
    const k = props.kindOf?.(a) ?? '';
    return k === 'Z' ? 'ZIMBRA' : k === 'OS' ? 'MSO' : k === '365' ? 'MS365' : k === 'WEB' ? 'WEBMAIL' : k;
  };
  const setFly = (v: boolean) => {
    setOpen(v);
    if (!props.pinned) props.onMenuOpen(v);
  };
  const pick = (id: string) => {
    props.onSelect(id);
    if (!props.pinned) setFly(false);
  };
  const fmt = (n: number) => (n > 9999 ? '9999+' : n.toLocaleString(locale()));
  const dragProps = (a: AccountPublic) => ({
    draggable: true,
    'data-drop': over?.id === a.id ? (over.after ? 'after' : 'before') : undefined,
    onDragStart: (e: React.DragEvent) => {
      setDrag(a.id);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', a.id);
    },
    onDragEnd: () => {
      setDrag(null);
      setOver(null);
    },
    onDragOver: (e: React.DragEvent) => {
      if (!drag) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const after = half(e);
      if (over?.id !== a.id || over.after !== after) setOver({ id: a.id, after });
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      drop(a.id, half(e));
    },
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      props.onEdit(a);
    },
  });

  // rozbalený zoznam kont s menami (B): pripnutý v rozložení alebo vysúvaný nad obsahom
  const list = (
    <nav className={`acc-list ${props.pinned ? 'docked' : 'flyout'}`} aria-label={tr('Kontá')}>
      <div className="acc-list-head">
        <button className="acc-tool sm" onClick={() => (props.pinned ? props.onPin(false) : setFly(false))} aria-label={tr('Zbaliť zoznam kont')} title={tr('Zbaliť')}>
          «
        </button>
        <img src={appIcon} className="acc-list-logo" alt="" aria-hidden="true" />
        <span className="acc-list-title">{tr('Kontá')}</span>
        <button
          className={`acc-tool sm pin ${props.pinned ? 'on' : ''}`}
          onClick={() => {
            props.onPin(!props.pinned);
            setOpen(false);
            props.onMenuOpen(false);
          }}
          aria-pressed={props.pinned}
          title={props.pinned ? tr('Odopnúť (zoznam sa bude vysúvať)') : tr('Pripnúť zoznam natrvalo')}
          aria-label={props.pinned ? tr('Odopnúť zoznam kont') : tr('Pripnúť zoznam kont')}
        >
          <PinIcon />
        </button>
      </div>
      {props.showSummary && (
        <button className={`acc-row ${props.active === SUMMARY ? 'on' : ''}`} onClick={() => pick(SUMMARY)} aria-pressed={props.active === SUMMARY}>
          <HomeIcon className="acc-row-ico" />
          <span className="n">{tr('Súhrn')}</span>
        </button>
      )}
      {props.showAll && (
        <button className={`acc-row ${props.active === ALL ? 'on' : ''}`} onClick={() => pick(ALL)} aria-pressed={props.active === ALL}>
          <AllInboxIcon className="acc-row-ico" />
          <span className="n">{tr('Všetky doručené')}</span>
          {totalUnread > 0 && <span className="c">{fmt(totalUnread)}</span>}
        </button>
      )}
      {props.showAll && <div className="acc-list-sep" />}
      {props.accounts.map((a) => {
        const on = props.active === a.id;
        const color = accountColor(a.color);
        const n = props.unread[a.id] ?? 0;
        return (
          <button
            key={a.id}
            className={`acc-row ${on ? 'on' : ''} ${drag === a.id ? 'dragging' : ''}`}
            style={on ? { boxShadow: `inset 3px 0 0 ${color}` } : undefined}
            title={`${a.name} – ${a.email}`}
            onClick={() => pick(a.id)}
            aria-pressed={on}
            {...dragProps(a)}
          >
            <span className="acc-dot" style={{ background: color }} />
            <span className="n">{a.name}</span>
            <span className="k">{kindWord(a)}</span>
            {n > 0 && <span className="c">{fmt(n)}</span>}
          </button>
        );
      })}
      <button className="acc-row add" onClick={props.onAdd}>
        <AddIcon className="acc-row-ico" />
        <span className="n">{tr('Pridať konto')}</span>
      </button>
      <div className="grow" />
      <div className="acc-list-tools">
        <button className="acc-tool" aria-label={tr('O programe')} title={tr('O programe')} onClick={props.onAbout}>
          <InfoIcon />
        </button>
        {settingsMenu}
      </div>
    </nav>
  );

  if (props.pinned) return list;

  return (
    <div className="acc-wrap">
    <nav className="acc-rail" aria-label={tr('Kontá')}>
      <div className="acc-logo" title={tr('Orbita')} aria-hidden="true">
        <img src={appIcon} alt="" />
      </div>
      <Tooltip content={tr('Rozbaliť zoznam kont')} relationship="label" positioning="after">
        <button className="acc-tool sm" aria-label={tr('Rozbaliť zoznam kont')} aria-expanded={open} onClick={() => setFly(!open)}>
          »
        </button>
      </Tooltip>
      {props.showSummary && (
        <Tooltip content={tr('Súhrn – prehľad kont, dnešných stretnutí a úloh')} relationship="label" positioning="after">
          <button className={`acc-btn ${props.active === SUMMARY ? 'on' : ''}`} onClick={() => props.onSelect(SUMMARY)} aria-pressed={props.active === SUMMARY}>
            <span className="acc-sq all"><HomeIcon /></span>
            <span className="acc-label">{tr('Súhrn')}</span>
          </button>
        </Tooltip>
      )}
      {props.showAll && (
        <Tooltip content={tr('Všetky doručené{0}', totalUnread ? tr(' · {0} neprečítaných', fmt(totalUnread)) : '')} relationship="label" positioning="after">
          <button className={`acc-btn ${props.active === ALL ? 'on' : ''}`} onClick={() => props.onSelect(ALL)} aria-pressed={props.active === ALL}>
            <span className="acc-sq all">
              <AllInboxIcon />
              {totalUnread > 0 && <span className="acc-new" />}
            </span>
            <span className="acc-label">{tr('Všetky')}</span>
          </button>
        </Tooltip>
      )}
      {props.showAll && <div className="acc-sep" />}
      {props.accounts.map((a) => {
        const on = props.active === a.id;
        const color = accountColor(a.color);
        const n = props.unread[a.id] ?? 0;
        return (
          <Tooltip key={a.id} content={`${a.name} – ${a.email}${n ? tr(' · {0} neprečítaných', fmt(n)) : ''}`} relationship="label" positioning="after">
            <button className={`acc-btn ${on ? 'on' : ''} ${drag === a.id ? 'dragging' : ''}`} onClick={() => props.onSelect(a.id)} aria-pressed={on} {...dragProps(a)}>
              <span className="acc-sq" style={on ? { background: color, color: '#fff', borderColor: color } : { borderInlineStartColor: color }}>
                <AccountIconContent cfg={a} fallback={initials(a.name)} />
                {n > 0 && <span className="acc-new" style={{ background: on ? '#fff' : color }} />}
              </span>
              <span className="acc-label">{kindWord(a) || a.name}</span>
            </button>
          </Tooltip>
        );
      })}
      <Tooltip content={tr('Pridať konto')} relationship="label" positioning="after">
        <button className="acc-add" onClick={props.onAdd} aria-label={tr('Pridať konto')}>
          <AddIcon />
        </button>
      </Tooltip>
      <div className="grow" />
      <Tooltip content={tr('O programe')} relationship="label" positioning="after">
        <button className="acc-tool" aria-label={tr('O programe')} onClick={props.onAbout}>
          <InfoIcon />
        </button>
      </Tooltip>
      {settingsMenu}
    </nav>
    {open && (
      <>
        <div className="acc-backdrop" onClick={() => setFly(false)} />
        {list}
      </>
    )}
    </div>
  );
}
