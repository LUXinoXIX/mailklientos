// Horný pruh (vo farbe konta), ribbon pre IMAP kontá a pás modulov podľa typu konta.
import { kb } from '../platform';
import {
  Button, Checkbox, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Input, Menu, MenuDivider, MenuGroupHeader, MenuItem, MenuItemCheckbox, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, SearchBox, Select, Tab, TabList, Toolbar, ToolbarButton,
  ToolbarDivider, Tooltip,
} from '@fluentui/react-components';
import { useEffect, useState, type ReactNode } from 'react';
import type { FolderInfo } from '../../core/api';
import {
  ArchiveIcon, AttachIcon, CalendarIcon, SignatureIcon, CloudIcon, ComposeIcon, ContactsIcon, DeleteIcon, ExcelIcon, FlagIcon, ForwardIcon, MailIcon,
  MarkReadIcon, MarkUnreadIcon, MoveIcon, PanelIcon, PowerPointIcon, ReplyAllIcon, ReplyIcon, SettingsIcon, SyncIcon,
  SendReceiveIcon, HomeIcon, AllInboxIcon, GlobeIcon, EditSmallIcon, TasksIcon, TeamsIcon, WordIcon, TagIcon, LoopIcon, TemplateIcon, FileIcon, LockIcon, ServerIcon, CopilotIcon, PlannerIcon, OneNoteIcon, SharePointIcon, FormsIcon, PinIcon, SnoozeIcon, QuickStepIcon, RulesIcon, ConversationIcon, SearchSmallIcon,
  CalendarSmallIcon, TasksSmallIcon, MoreIcon,
} from '../icons';
import { BUILTIN_THEMES, onColor, type ThemeDef, type ThemeKey } from '../theme';
import { SEARCH_FIELDS, type Category, type QuickStep, type SearchField, type Signature, type Template } from '../../core/settings';
import type { OrganizeTab } from './OrganizeDialog';
import type { ComposerHandle, ComposerState } from './Composer';

import { tr } from '../../core/i18n';
import { openHelp } from '../help';
export function TopBar(props: {
  title: string;
  subtitle: string;
  color: string;
  search?: string;
  onSearch?: (v: string) => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  /** typ konta: ZIMBRA / IMAP / OUTLOOK WEB */
  kind?: string;
  /** podrobnosti k typu konta (napr. celá verzia servera Zimbra) */
  kindTitle?: string;
  searchOptions?: {
    field: SearchField;
    onField: (f: SearchField) => void;
    serverAuto: boolean;
    onServerAuto: (v: boolean) => void;
    history: string[];
    onHistory: (q: string) => void;
    onClearHistory: () => void;
    onSaveFolder?: () => void;
  };
}) {
  const so = props.searchOptions;
  return (
    <header className="topbar" style={{ background: props.color, color: onColor(props.color) }}>
      <div className="topbar-title">
        <div className="topbar-name">
          {props.title}
          {props.kind && <span className="kind-badge" title={props.kindTitle ?? 'Typ konta'}>{props.kind}</span>}
        </div>
        <div className="topbar-sub">{props.subtitle}</div>
      </div>
      {props.onSearch ? (
        <div className="topbar-searchwrap">
          <SearchBox
            className="topbar-search"
            placeholder={so && so.field !== 'all' ? tr('Hľadať: {0}', SEARCH_FIELDS.find((x) => x.id === so.field)?.label.toLowerCase()) : tr('Hľadať v pošte (predmet, odosielateľ, text)')}
            value={props.search ?? ''}
            onChange={(_, d) => props.onSearch!(d.value)}
            appearance="filled-lighter"
          />
          {so && <SearchOptions so={so} />}
        </div>
      ) : (
        <div />
      )}
      <div className="topbar-tools">
        <Tooltip content={props.rightOpen ? tr('Skryť pravý panel') : tr('Pravý panel: weby a programy')} relationship="label">
          <button className={`topbar-btn ${props.rightOpen ? 'on' : ''}`} onClick={props.onToggleRight} aria-pressed={props.rightOpen}>
            <PanelIcon /> <span>{tr('Pravý panel')}</span>
          </button>
        </Tooltip>
      </div>
    </header>
  );
}

type SearchOpts = NonNullable<Parameters<typeof TopBar>[0]['searchOptions']>;

/** Šípka vedľa poľa hľadania: nedávne hľadania, kde hľadať, server, priečinok hľadania. */
function SearchOptions({ so }: { so: SearchOpts }) {
  return (
            <Menu
              positioning="below-end"
              checkedValues={{ field: [so.field], server: so.serverAuto ? ['on'] : [] }}
              onCheckedValueChange={(_, d) => {
                if (d.name === 'field' && d.checkedItems[0]) so.onField(d.checkedItems[0] as SearchField);
                if (d.name === 'server') so.onServerAuto(d.checkedItems.includes('on'));
              }}
            >
              <MenuTrigger disableButtonEnhancement>
                <button className="topbar-search-opt" aria-label={tr('Možnosti hľadania')} title={tr('Možnosti hľadania')}>▾</button>
              </MenuTrigger>
              <MenuPopover style={{ minWidth: 380, maxWidth: 'none' }}>
                <MenuList>
                  <Menu>
                    <MenuTrigger disableButtonEnhancement>
                      <MenuItem disabled={!so.history.length}>{tr('Nedávne hľadania')}</MenuItem>
                    </MenuTrigger>
                    <MenuPopover>
                      <MenuList>
                        {so.history.map((q) => (
                          <MenuItem key={q} onClick={() => so.onHistory(q)}>{q}</MenuItem>
                        ))}
                        <MenuDivider />
                        <MenuItem onClick={so.onClearHistory}>{tr('Vymazať históriu')}</MenuItem>
                      </MenuList>
                    </MenuPopover>
                  </Menu>
                  <MenuDivider />
                  {SEARCH_FIELDS.map((f) => (
                    <MenuItemRadio key={f.id} name="field" value={f.id}>{f.label}</MenuItemRadio>
                  ))}
                  <MenuDivider />
                  <MenuItemCheckbox name="server" value="on">{tr('Hľadať aj na serveri (celý priečinok)')}</MenuItemCheckbox>
                  <MenuDivider />
                  <MenuItem disabled={!so.onSaveFolder} onClick={() => so.onSaveFolder?.()}>{tr('Vytvoriť priečinok hľadania…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
  );
}

/**
 * Téma Orbita: namiesto farebného pruhu a ribbonu jeden riadok – veľké pole hľadania (Ctrl+K),
 * tlačidlá s ikonami a ponuka ⋯ (vrátane zapnutia ribbonu).
 */
export function OrbitaBar(props: {
  search?: string;
  onSearch?: (v: string) => void;
  searchOptions?: SearchOpts;
  /** vľavo namiesto hľadania (vložený Outlook / webmail) */
  title?: ReactNode;
  onSendReceive?: () => void;
  onRefresh?: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  ribbon: boolean;
  onToggleRibbon: () => void;
  /** doplnky vpravo (napr. pás s automatickou odpoveďou) */
  extra?: ReactNode;
  menu?: ReactNode;
  /** počas písania bez ribbonu: zobraziť / skryť možnosti správy */
  composeOptions?: { on: boolean; toggle: () => void };
}) {
  const so = props.searchOptions;
  useEffect(() => {
    if (!props.onSearch) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.ob-search input')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props.onSearch]);
  return (
    <header className="ob-bar">
      {props.onSearch ? (
        <div className="ob-searchwrap">
          <SearchBox
            className="ob-search"
            placeholder={so && so.field !== 'all' ? tr('Hľadať: {0}', SEARCH_FIELDS.find((x) => x.id === so.field)?.label.toLowerCase()) : tr('Hľadať v pošte, kontaktoch a kalendári')}
            value={props.search ?? ''}
            onChange={(_, d) => props.onSearch!(d.value)}
            contentAfter={<kbd className="ob-kbd">{kb('Ctrl K')}</kbd>}
          />
          {so && <SearchOptions so={so} />}
        </div>
      ) : (
        <div className="ob-title">{props.title}</div>
      )}
      {props.onSendReceive && (
        <Button icon={<SendReceiveIcon />} onClick={props.onSendReceive} className="ob-btn">
          {tr('Odoslať a prijať')}
        </Button>
      )}
      {props.composeOptions && (
        <Button appearance={props.composeOptions.on ? 'secondary' : 'subtle'} icon={<SettingsIcon />} onClick={props.composeOptions.toggle} aria-pressed={props.composeOptions.on} className="ob-btn-flat">
          {tr('Možnosti správy')}
        </Button>
      )}
      <div className="ob-spacer" />
      {props.extra}
      {props.onRefresh && (
        <Tooltip content={tr('Obnoviť')} relationship="label">
          <Button appearance="subtle" icon={<SyncIcon />} onClick={props.onRefresh} aria-label={tr('Obnoviť')} />
        </Tooltip>
      )}
      <Tooltip content={props.rightOpen ? tr('Skryť pravý panel') : tr('Pravý panel: weby a programy')} relationship="label">
        <Button appearance={props.rightOpen ? 'secondary' : 'subtle'} className={props.rightOpen ? 'ob-on' : ''} icon={<PanelIcon />} onClick={props.onToggleRight} aria-pressed={props.rightOpen} aria-label={tr('Pravý panel')} />
      </Tooltip>
      <Menu positioning="below-end">
        <MenuTrigger disableButtonEnhancement>
          <Tooltip content={tr('Ďalšie')} relationship="label">
            <Button appearance="subtle" icon={<MoreIcon />} aria-label={tr('Ďalšie')} />
          </Tooltip>
        </MenuTrigger>
        <MenuPopover>
          <MenuList>
            {props.menu}
            {props.menu && <MenuDivider />}
            <MenuItem onClick={props.onToggleRibbon} secondaryContent={props.ribbon ? '✓' : undefined}>{tr('Zobraziť pás s nástrojmi (ribbon)')}</MenuItem>
            <MenuDivider />
            <MenuItem onClick={() => openHelp()} secondaryContent="F1">{tr('Pomocník')}</MenuItem>
          </MenuList>
        </MenuPopover>
      </Menu>
    </header>
  );
}

/** Odoslať neskôr: zajtra ráno, pondelok ráno, vlastný čas. */
function SendLaterMenu(props: { onPick: (d: Date) => void }) {
  const [custom, setCustom] = useState('');
  const at = (days: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const nextMonday = () => {
    const d = at(1, 8);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    return d;
  };
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <ToolbarButton icon={<SnoozeIcon />}>{tr('Odoslať neskôr')}</ToolbarButton>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem onClick={() => props.onPick(at(1, 8))}>{tr('Zajtra o 8:00')}</MenuItem>
          <MenuItem onClick={() => props.onPick(at(1, 13))}>{tr('Zajtra o 13:00')}</MenuItem>
          <MenuItem onClick={() => props.onPick(nextMonday())}>{tr('Budúci pondelok o 8:00')}</MenuItem>
          <div className="snooze-custom" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label={tr('Dátum a čas odoslania')} />
            <Button size="small" disabled={!custom} onClick={() => custom && props.onPick(new Date(custom))}>{tr('Naplánovať')}</Button>
          </div>
          <div className="muted small pad">{tr('Program Orbita musí byť v tom čase spustený.')}</div>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** Úloha zo správy s termínom (ako vlajky s termínom v Outlooku). */
function TaskMenu(props: { disabled: boolean; onTask: (due?: string) => void }) {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const plus = (n: number) => iso(new Date(Date.now() + n * 86400000));
  const weekday = (target: number, next: boolean) => {
    const d = new Date();
    let add = (target - d.getDay() + 7) % 7;
    if (next) add = add === 0 ? 7 : add + (add < 7 && target === 1 ? 0 : 0);
    if (next && add <= 0) add += 7;
    return iso(new Date(d.getFullYear(), d.getMonth(), d.getDate() + add));
  };
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <ToolbarButton icon={<TasksIcon />} disabled={props.disabled}>{tr('Úloha')}</ToolbarButton>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem onClick={() => props.onTask(plus(0))}>{tr('Dnes')}</MenuItem>
          <MenuItem onClick={() => props.onTask(plus(1))}>{tr('Zajtra')}</MenuItem>
          <MenuItem onClick={() => props.onTask(weekday(5, false))}>{tr('Tento týždeň (piatok)')}</MenuItem>
          <MenuItem onClick={() => props.onTask(weekday(1, true))}>{tr('Budúci týždeň (pondelok)')}</MenuItem>
          <MenuItem onClick={() => props.onTask(undefined)}>{tr('Bez termínu')}</MenuItem>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

/** Odložiť: rýchle voľby ako v Outlooku + vlastný dátum a čas. */
function SnoozeMenu(props: { disabled: boolean; onSnooze: (d: Date) => void }) {
  const [custom, setCustom] = useState('');
  const at = (days: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const laterToday = () => new Date(Date.now() + 3 * 3600_000);
  const nextMonday = () => {
    const d = at(1, 8);
    while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
    return d;
  };
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <ToolbarButton icon={<SnoozeIcon />} disabled={props.disabled}>{tr('Odložiť')}</ToolbarButton>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          <MenuItem onClick={() => props.onSnooze(laterToday())}>{tr('O 3 hodiny')}</MenuItem>
          <MenuItem onClick={() => props.onSnooze(at(1, 8))}>{tr('Zajtra o 8:00')}</MenuItem>
          <MenuItem onClick={() => props.onSnooze(nextMonday())}>{tr('Budúci pondelok o 8:00')}</MenuItem>
          <div className="snooze-custom" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} aria-label={tr('Vlastný dátum a čas')} />
            <Button size="small" disabled={!custom} onClick={() => custom && props.onSnooze(new Date(custom))}>{tr('Odložiť')}</Button>
          </div>
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

export type RibbonTab = 'home' | 'message' | 'insert' | 'view';

export interface RibbonComposer {
  state: ComposerState;
  signatures: Signature[];
  templates: Template[];
  onManageTemplates: () => void;
  onManageCrypto: () => void;
  run: (fn: (h: ComposerHandle) => void) => void;
}

export function Ribbon(props: {
  tab: RibbonTab;
  onTab: (t: RibbonTab) => void;
  hasMessage: boolean;
  seen: boolean;
  flagged: boolean;
  canMove: boolean;
  folders: FolderInfo[];
  onCompose: () => void;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: (mode?: 'inline' | 'attachment' | 'redirect') => void;
  onDelete: () => void;
  onArchive: () => void;
  onMove: (dest: string) => void;
  onToggleSeen: () => void;
  onToggleFlag: () => void;
  categories: Category[];
  keywords: string[];
  onCategory: (id: string, on: boolean) => void;
  pinned: boolean;
  onTogglePin: () => void;
  onTask: (due?: string) => void;
  onIo: (k: 'eml' | 'mbox' | 'import' | 'thunderbird' | 'update' | 'print' | 'pdf' | 'backup' | 'restore' | 'shortcuts') => void;
  onZimbra?: (tab?: 'ooo' | 'filters' | 'shares' | 'spam' | 'sync' | 'password') => void;
  onSnooze: (until: Date) => void;
  quickSteps: QuickStep[];
  onQuickStep: (q: QuickStep) => void;
  onOrganize: (tab: OrganizeTab) => void;
  conversations: boolean;
  onConversations: (v: boolean) => void;
  density: 'comfortable' | 'compact';
  onDensity: (d: 'comfortable' | 'compact') => void;
  previewLine: boolean;
  onPreviewLine: (v: boolean) => void;
  runInBackground: boolean;
  onRunInBackground: (v: boolean) => void;
  openMode: 'window' | 'tab';
  onOpenMode: (v: 'window' | 'tab') => void;
  onSendReceive: () => void;
  /** náhľad kalendára / úloh vedľa čítacieho panela (len pošta IMAP/Zimbra) */
  myDay?: { calendar: boolean; tasks: boolean };
  onMyDay?: (v: { calendar: boolean; tasks: boolean }) => void;
  /** úvodná stránka Súhrn zapnutá */
  summaryEnabled?: boolean;
  onToggleSummary?: () => void;
  allInboxes?: boolean;
  onToggleAllInboxes?: () => void;
  onRefresh: () => void;
  onEditAccount?: () => void;
  onSignatures: () => void;
  theme: ThemeKey;
  onTheme: (t: ThemeKey) => void;
  customThemes: ThemeDef[];
  onEditThemes: () => void;
  rightOpen: boolean;
  onToggleRight: () => void;
  compact: boolean;
  onCompact: (v: boolean) => void;
  gpuOff: boolean;
  onToggleGpu: () => void;
  onOpenLog: () => void;
  composer?: RibbonComposer;
}) {
  const p = props;
  const c = p.composer;
  const sz = p.compact ? 'small' : 'medium';
  return (
    <div className={`ribbon ${p.compact ? 'ribbon-compact' : ''}`}>
      <TabList className="ribbon-tabs" size="small" selectedValue={p.tab} onTabSelect={(_, d) => p.onTab(d.value as RibbonTab)}>
        <Tab value="home">{tr('Domov')}</Tab>
        {c && <Tab value="message">{tr('Správa')}</Tab>}
        {c && <Tab value="insert">{tr('Vložiť')}</Tab>}
        <Tab value="view">{tr('Zobrazenie')}</Tab>
      </TabList>
      <Toolbar size={sz} className="ribbon-bar">
        {c && p.tab === 'message' ? (
          <>
            <ToolbarButton appearance="primary" disabled={c.state.sending} onClick={() => c.run((h) => h.send())}>{tr('Odoslať')}</ToolbarButton>
            <SendLaterMenu onPick={(d) => c.run((h) => h.sendLater(d))} />
            <ToolbarButton onClick={() => c.run((h) => h.saveDraft())}>{tr('Uložiť koncept')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.discard())}>{tr('Zahodiť')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.popOut())}>{tr('Samostatné okno')}</ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton icon={<AttachIcon />} onClick={() => c.run((h) => h.attach())}>{tr('Priložiť súbor')}</ToolbarButton>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<SignatureIcon />}>{tr('Podpis')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {c.signatures.map((s) => (
                    <MenuItem key={s.id} onClick={() => c.run((h) => h.setSignature(s.id))}>{s.name}</MenuItem>
                  ))}
                  <MenuItem onClick={() => c.run((h) => h.setSignature(null))}>{tr('(bez podpisu)')}</MenuItem>
                  <MenuItem onClick={p.onSignatures}>{tr('Upraviť podpisy…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<TemplateIcon />}>{tr('Šablóny')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {c.templates.map((t) => (
                    <MenuItem key={t.id} onClick={() => c.run((h) => h.insertTemplate(t.id))}>{t.name}</MenuItem>
                  ))}
                  {!c.templates.length && <MenuItem disabled>{tr('Zatiaľ žiadne')}</MenuItem>}
                  <MenuItem onClick={() => c.run((h) => h.saveAsTemplate())}>{tr('Uložiť túto správu ako šablónu')}</MenuItem>
                  <MenuItem onClick={c.onManageTemplates}>{tr('Spravovať šablóny…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarDivider />
            <ToolbarButton onClick={() => c.run((h) => h.setPriority(c.state.priority === 'high' ? 'normal' : 'high'))} aria-pressed={c.state.priority === 'high'}>
              {c.state.priority === 'high' ? '✓ ' : ''}{tr('Vysoká dôležitosť')}
            </ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.setPriority(c.state.priority === 'low' ? 'normal' : 'low'))} aria-pressed={c.state.priority === 'low'}>
              {c.state.priority === 'low' ? '✓ ' : ''}{tr('Nízka dôležitosť')}
            </ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.toggleReceipt())} aria-pressed={c.state.receipt}>
              {c.state.receipt ? '✓ ' : ''}{tr('Potvrdenie o prečítaní')}
            </ToolbarButton>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<SnoozeIcon />}>{c.state.followUp ? tr('Pripomenúť o {0} d', c.state.followUp) : tr('Pripomenúť, ak neodpovie')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {[0, 1, 2, 3, 5, 7, 14].map((d) => (
                    <MenuItem key={d} onClick={() => c.run((h) => h.setFollowUp(d))}>
                      {(c.state.followUp ?? 0) === d ? '✓ ' : ''}{d ? d === 1 ? tr('ak neodpovie do 1 dňa') : tr('ak neodpovie do {0} dní', d) : tr('nepripomínať')}
                    </MenuItem>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarDivider />
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<LockIcon />}>
                  {c.state.security?.encrypt ? tr('Šifrované') : c.state.security?.sign ? tr('Podpísané') : tr('Zabezpečenie')}
                </ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {(() => {
                    const sec = c.state.security ?? {};
                    const set = (x: typeof sec) => c.run((h) => h.setSecurity(x));
                    return (
                      <>
                        <MenuItem onClick={() => set({})}>{!sec.sign && !sec.encrypt ? '✓ ' : ''}{tr('Bez zabezpečenia')}</MenuItem>
                        <MenuItem onClick={() => set({ sign: 'smime' })}>{sec.sign === 'smime' && !sec.encrypt ? '✓ ' : ''}{tr('Podpísať (S/MIME)')}</MenuItem>
                        <MenuItem onClick={() => set({ sign: 'smime', encrypt: 'smime' })}>{sec.encrypt === 'smime' ? '✓ ' : ''}{tr('Podpísať a šifrovať (S/MIME)')}</MenuItem>
                        <MenuItem onClick={() => set({ sign: 'pgp' })}>{sec.sign === 'pgp' && !sec.encrypt ? '✓ ' : ''}{tr('Podpísať (PGP)')}</MenuItem>
                        <MenuItem onClick={() => set({ sign: 'pgp', encrypt: 'pgp' })}>{sec.encrypt === 'pgp' ? '✓ ' : ''}{tr('Podpísať a šifrovať (PGP)')}</MenuItem>
                        <MenuItem onClick={c.onManageCrypto}>{tr('Kľúče a certifikáty…')}</MenuItem>
                      </>
                    );
                  })()}
                </MenuList>
              </MenuPopover>
            </Menu>
          </>
        ) : c && p.tab === 'insert' ? (
          <>
            <ToolbarButton icon={<AttachIcon />} onClick={() => c.run((h) => h.attach())}>{tr('Súbor')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.insertImage())}>{tr('Obrázok')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.insertTable())}>{tr('Tabuľka')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.insertHr())}>{tr('Vodorovná čiara')}</ToolbarButton>
            <ToolbarButton onClick={() => c.run((h) => h.insertDate())}>{tr('Dátum a čas')}</ToolbarButton>
          </>
        ) : p.tab === 'home' || (!c && (p.tab === 'message' || p.tab === 'insert')) ? (
          <>
            <ToolbarButton appearance="primary" icon={<ComposeIcon />} onClick={p.onCompose}>{tr('Nová správa')}</ToolbarButton>
            <ToolbarButton className="sr-btn" icon={<SendReceiveIcon />} onClick={p.onSendReceive} title={tr('Skontrolovať poštu na všetkých kontách a odoslať čakajúce správy (F9)')}>{tr('Odoslať a prijať')}</ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton icon={<ReplyIcon />} disabled={!p.hasMessage} onClick={p.onReply}>{tr('Odpovedať')}</ToolbarButton>
            <ToolbarButton icon={<ReplyAllIcon />} disabled={!p.hasMessage} onClick={p.onReplyAll}>{tr('Všetkým')}</ToolbarButton>
            <Menu positioning="below-start">
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<ForwardIcon />} disabled={!p.hasMessage}>{tr('Poslať ďalej ▾')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem icon={<ForwardIcon />} onClick={() => p.onForward('inline')}>{tr('Poslať ďalej')}</MenuItem>
                  <MenuItem onClick={() => p.onForward('attachment')}>{tr('Poslať ďalej ako prílohu…')}</MenuItem>
                  <MenuItem onClick={() => p.onForward('redirect')}>{tr('Poslať ďalej ako originál…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarDivider />
            <ToolbarButton icon={<DeleteIcon />} disabled={!p.hasMessage} onClick={p.onDelete}>{tr('Odstrániť')}</ToolbarButton>
            <ToolbarButton icon={<ArchiveIcon />} disabled={!p.hasMessage} onClick={p.onArchive}>{tr('Archív')}</ToolbarButton>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<MoveIcon />} disabled={!p.hasMessage || !p.canMove}>{tr('Presunúť')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {p.folders.map((f) => (
                    <MenuItem key={f.path} onClick={() => p.onMove(f.path)} style={{ paddingInlineStart: 12 + f.depth * 14 }}>
                      {f.name}
                    </MenuItem>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarDivider />
            <ToolbarButton icon={p.seen ? <MarkUnreadIcon /> : <MarkReadIcon />} disabled={!p.hasMessage} onClick={p.onToggleSeen}>
              {p.seen ? tr('Neprečítané') : tr('Prečítané')}
            </ToolbarButton>
            <ToolbarButton icon={<FlagIcon />} disabled={!p.hasMessage} onClick={p.onToggleFlag}>
              {p.flagged ? tr('Zrušiť vlajku') : 'Vlajka'}
            </ToolbarButton>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<TagIcon />} disabled={!p.hasMessage}>{tr('Kategorizovať')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {p.categories.map((c) => {
                    const on = p.keywords.includes(c.id);
                    return (
                      <MenuItem key={c.id} onClick={() => p.onCategory(c.id, !on)} icon={<span className="cat-dot" style={{ background: c.color }} />}>
                        {on ? '✓ ' : ''}{c.name}
                      </MenuItem>
                    );
                  })}
                  <MenuItem onClick={() => p.onOrganize('categories')}>{tr('Spravovať kategórie…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarButton icon={<PinIcon />} disabled={!p.hasMessage} onClick={p.onTogglePin}>
              {p.pinned ? tr('Odopnúť') : tr('Pripnúť')}
            </ToolbarButton>
            <SnoozeMenu disabled={!p.hasMessage} onSnooze={p.onSnooze} />
            <TaskMenu disabled={!p.hasMessage} onTask={p.onTask} />
            <ToolbarDivider />
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<QuickStepIcon />}>{tr('Rýchle kroky')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  {p.quickSteps.map((q) => (
                    <MenuItem key={q.id} disabled={!p.hasMessage} onClick={() => p.onQuickStep(q)}>{q.name}</MenuItem>
                  ))}
                  {!p.quickSteps.length && <MenuItem disabled>{tr('Zatiaľ žiadne')}</MenuItem>}
                  <MenuItem onClick={() => p.onOrganize('quick')}>{tr('Spravovať rýchle kroky…')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            <ToolbarButton icon={<RulesIcon />} onClick={() => p.onOrganize('rules')}>{tr('Pravidlá')}</ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton icon={<SyncIcon />} onClick={p.onRefresh}>{tr('Obnoviť')}</ToolbarButton>
            <ToolbarButton icon={<SignatureIcon />} onClick={p.onSignatures}>{tr('Podpisy')}</ToolbarButton>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <ToolbarButton icon={<FileIcon />}>{tr('Súbor')}</ToolbarButton>
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem disabled={!p.hasMessage} onClick={() => p.onIo('print')}>{kb(tr('Tlačiť správu (Ctrl+P)'))}</MenuItem>
                  <MenuItem disabled={!p.hasMessage} onClick={() => p.onIo('pdf')}>{tr('Uložiť správu ako PDF')}</MenuItem>
                  <MenuItem disabled={!p.hasMessage} onClick={() => p.onIo('eml')}>{tr('Uložiť správu ako .eml')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('mbox')}>{tr('Exportovať priečinok (.mbox)')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('import')}>{tr('Importovať .eml / .mbox…')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('thunderbird')}>{tr('Importovať z Thunderbirdu…')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('backup')}>{tr('Exportovať nastavenia…')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('restore')}>{tr('Importovať nastavenia…')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('shortcuts')}>{tr('Klávesové skratky')}</MenuItem>
                  <MenuItem onClick={() => p.onIo('update')}>{tr('Skontrolovať aktualizácie')}</MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
            {p.onEditAccount && (
              <ToolbarButton icon={<SettingsIcon />} onClick={p.onEditAccount}>{tr('Nastavenia konta')}</ToolbarButton>
            )}
          </>
        ) : (
          <>
            <label className="ribbon-label">{tr('Téma')}</label>
            <Select size="small" value={p.theme} onChange={(_, d) => p.onTheme(d.value as ThemeKey)}>
              {[...BUILTIN_THEMES, ...p.customThemes].map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
            <ToolbarButton onClick={p.onEditThemes}>{tr('Vlastné témy…')}</ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton icon={<PanelIcon />} onClick={p.onToggleRight}>
              {p.rightOpen ? tr('Skryť pravý panel') : tr('Zobraziť pravý panel')}
            </ToolbarButton>
            <ToolbarButton onClick={() => p.onCompact(!p.compact)}>{p.compact ? tr('Plný ribbon') : tr('Kompaktný ribbon')}</ToolbarButton>
            {p.onMyDay && (
              <>
                <ToolbarButton icon={<CalendarSmallIcon />} onClick={() => p.onMyDay!({ ...p.myDay!, calendar: !p.myDay!.calendar })} aria-pressed={p.myDay!.calendar} title={tr('Náhľad kalendára vedľa čítacieho panela')}>
                  {p.myDay!.calendar ? '✓ ' : ''}{tr('Kalendár pri pošte')}
                </ToolbarButton>
                <ToolbarButton icon={<TasksSmallIcon />} onClick={() => p.onMyDay!({ ...p.myDay!, tasks: !p.myDay!.tasks })} aria-pressed={p.myDay!.tasks} title={tr('Náhľad úloh vedľa čítacieho panela')}>
                  {p.myDay!.tasks ? '✓ ' : ''}{tr('Úlohy pri pošte')}
                </ToolbarButton>
              </>
            )}
            {p.onToggleSummary && (
              <ToolbarButton icon={<HomeIcon />} onClick={p.onToggleSummary} aria-pressed={!!p.summaryEnabled} title={tr('Úvodná stránka s prehľadom kont, stretnutí a úloh')}>
                {p.summaryEnabled ? '✓ ' : ''}{tr('Súhrn')}
              </ToolbarButton>
            )}
            {p.onToggleAllInboxes && (
              <ToolbarButton icon={<AllInboxIcon />} onClick={p.onToggleAllInboxes} aria-pressed={!!p.allInboxes} title={tr('Ikona „Všetky doručené“ v páse kont vľavo')}>
                {p.allInboxes ? '✓ ' : ''}{tr('Všetky doručené')}
              </ToolbarButton>
            )}
            <ToolbarButton icon={<ConversationIcon />} onClick={() => p.onConversations(!p.conversations)} aria-pressed={p.conversations}>
              {p.conversations ? '✓ ' : ''}{tr('Konverzácie')}
            </ToolbarButton>
            <ToolbarButton icon={<SearchSmallIcon />} onClick={() => p.onOrganize('searches')}>{tr('Uložené hľadania')}</ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton onClick={() => p.onDensity(p.density === 'compact' ? 'comfortable' : 'compact')}>
              {p.density === 'compact' ? tr('Pohodlný zoznam') : tr('Kompaktný zoznam')}
            </ToolbarButton>
            <ToolbarButton onClick={() => p.onPreviewLine(!p.previewLine)} aria-pressed={p.previewLine}>
              {p.previewLine ? '✓ ' : ''}{tr('Náhľad textu v zozname')}
            </ToolbarButton>
            <ToolbarButton onClick={() => p.onOpenMode(p.openMode === 'window' ? 'tab' : 'window')} title={tr('Dvojklik alebo Enter na správu; so Shiftom opačne')}>{tr('Dvojklik otvorí:')}{' '}{p.openMode === 'window' ? tr('nové okno') : 'kartu'}
            </ToolbarButton>
            <ToolbarButton onClick={() => p.onRunInBackground(!p.runInBackground)} aria-pressed={p.runInBackground}>
              {p.runInBackground ? '✓ ' : ''}{tr('Po zatvorení bežať pri hodinách')}
            </ToolbarButton>
            <ToolbarDivider />
            <ToolbarButton onClick={p.onToggleGpu}>{p.gpuOff ? tr('Zapnúť hardvérovú akceleráciu') : tr('Vypnúť hardvérovú akceleráciu')}</ToolbarButton>
            <ToolbarButton onClick={p.onOpenLog}>{tr('Záznam chýb')}</ToolbarButton>
          </>
        )}
      </Toolbar>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pás modulov: mení sa podľa typu konta.

export type ImapModule = 'mail' | 'calendar' | 'tasks' | 'contacts';
export type M365Module = 'mail' | 'calendar' | 'todo' | 'people' | 'copilot' | 'planner' | 'teams' | 'onedrive' | 'sharepoint' | 'word' | 'excel' | 'powerpoint' | 'onenote' | 'forms' | 'loop';

export interface ModuleDef<K extends string> {
  key: K;
  label: string;
  icon: ReactNode;
  sep?: boolean;
  /** nadpis sekcie nad ikonou (napr. Firemné aplikácie) */
  section?: string;
}

export const IMAP_MODULES: ModuleDef<ImapModule>[] = [
  { key: 'mail', label: tr('Pošta'), icon: <MailIcon /> },
  { key: 'calendar', label: tr('Kalendár'), icon: <CalendarIcon /> },
  { key: 'tasks', label: tr('Úlohy'), icon: <TasksIcon /> },
  { key: 'contacts', label: tr('Kontakty'), icon: <ContactsIcon /> },
];

/** Firemný Outlook (Microsoft 365 pre prácu): pošta + firemné aplikácie. */
export const M365_WORK_MODULES: ModuleDef<M365Module>[] = [
  { key: 'mail', label: tr('Pošta'), icon: <MailIcon />, section: 'Outlook' },
  { key: 'calendar', label: tr('Kalendár'), icon: <CalendarIcon /> },
  { key: 'todo', label: tr('To Do'), icon: <TasksIcon /> },
  { key: 'people', label: tr('Ľudia'), icon: <ContactsIcon /> },
  { key: 'copilot', label: 'Copilot', icon: <CopilotIcon />, sep: true, section: tr('Firemné') },
  { key: 'teams', label: tr('Teams (firemné)'), icon: <TeamsIcon /> },
  { key: 'planner', label: 'Planner', icon: <PlannerIcon /> },
  { key: 'onedrive', label: tr('OneDrive pre prácu'), icon: <CloudIcon /> },
  { key: 'sharepoint', label: 'SharePoint', icon: <SharePointIcon /> },
  { key: 'word', label: 'Word', icon: <WordIcon /> },
  { key: 'excel', label: 'Excel', icon: <ExcelIcon /> },
  { key: 'powerpoint', label: 'PowerPoint', icon: <PowerPointIcon /> },
  { key: 'onenote', label: 'OneNote', icon: <OneNoteIcon /> },
  { key: 'forms', label: 'Forms', icon: <FormsIcon /> },
  { key: 'loop', label: 'Loop', icon: <LoopIcon /> },
];

/** Osobný Outlook (Outlook.com, Hotmail, Live): pošta + osobné aplikácie. */
/** Vložený webmail (Zimbra, Roundcube, SOGo, Horde…): len samotná stránka. */
export const WEBMAIL_MODULES: ModuleDef<M365Module>[] = [{ key: 'mail', label: 'Webmail', icon: <MailIcon /> }];

export const M365_PERSONAL_MODULES: ModuleDef<M365Module>[] = [
  { key: 'mail', label: tr('Pošta'), icon: <MailIcon />, section: 'Outlook' },
  { key: 'calendar', label: tr('Kalendár'), icon: <CalendarIcon /> },
  { key: 'todo', label: tr('To Do'), icon: <TasksIcon /> },
  { key: 'people', label: tr('Ľudia'), icon: <ContactsIcon /> },
  { key: 'copilot', label: 'Copilot', icon: <CopilotIcon />, sep: true, section: tr('Osobné') },
  { key: 'teams', label: tr('Teams (osobné)'), icon: <TeamsIcon /> },
  { key: 'onedrive', label: 'OneDrive', icon: <CloudIcon /> },
  { key: 'word', label: 'Word', icon: <WordIcon /> },
  { key: 'excel', label: 'Excel', icon: <ExcelIcon /> },
  { key: 'powerpoint', label: 'PowerPoint', icon: <PowerPointIcon /> },
  { key: 'onenote', label: 'OneNote', icon: <OneNoteIcon /> },
  { key: 'forms', label: 'Forms', icon: <FormsIcon /> },
];

export function ModuleRail<K extends string>(props: { modules: ModuleDef<K>[]; active: K | null; color: string; onSelect: (k: K) => void; /** otvoriť v novej karte (vložený Outlook) */ onSelectNew?: (k: K) => void; footer?: React.ReactNode; /** téma Orbita: vodorovný prepínač dole pod priečinkami */ dock?: boolean }) {
  return (
    <nav className={`rail ${props.dock ? 'rail-dock' : ''}`} aria-label={tr('Moduly konta')}>
      {props.modules.map((m) => {
        const on = props.active === m.key;
        return (
          <div key={m.key}>
            {m.sep && <div className="rail-sep" />}
            {m.section && <div className="rail-section">{m.section}</div>}
            {(() => {
              const btn = (
                <button
                  className={`rail-btn ${on ? 'active' : ''}`}
                  style={on && !props.dock ? { color: props.color, boxShadow: `inset 3px 0 0 ${props.color}` } : undefined}
                  onClick={(e) => (props.onSelectNew && (e.ctrlKey || e.metaKey) ? props.onSelectNew(m.key) : props.onSelect(m.key))}
                  // prostredné tlačidlo myši = nová karta (ako v prehliadači)
                  onAuxClick={(e) => e.button === 1 && props.onSelectNew?.(m.key)}
                  aria-pressed={on}
                  title={props.onSelectNew ? tr('{0} – pravý klik alebo Ctrl+klik: otvoriť v novej karte', m.label) : undefined}
                >
                  {m.icon}
                  <span className="rail-label">{m.label}</span>
                </button>
              );
              if (!props.onSelectNew) return <Tooltip content={m.label} relationship="label" positioning={props.dock ? 'above' : 'after'}>{btn}</Tooltip>;
              return (
                <Menu openOnContext positioning="after-top">
                  <MenuTrigger disableButtonEnhancement>{btn}</MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem onClick={() => props.onSelect(m.key)}>{tr('Otvoriť')}</MenuItem>
                      <MenuItem onClick={() => props.onSelectNew!(m.key)} secondaryContent="Ctrl+klik">{tr('Otvoriť v novej karte')}</MenuItem>
                    </MenuList>
                  </MenuPopover>
                </Menu>
              );
            })()}
          </div>
        );
      })}
      {props.footer && <div className="rail-footer">{props.footer}</div>}
    </nav>
  );
}

/** Pás aplikácií konta Outlook podľa nastavenia: poradie, skryté, vlastné odkazy (napr. Bookings, interný web). */
export function customizeRail(base: ModuleDef<string>[], acc: { railOrder?: string[]; railHidden?: string[]; railCustom?: { key: string; label: string; url: string }[] }): ModuleDef<string>[] {
  const all: ModuleDef<string>[] = [...base, ...(acc.railCustom ?? []).map((c) => ({ key: c.key, label: c.label, icon: <GlobeIcon /> }))];
  const order = acc.railOrder;
  let list = all;
  if (order?.length) {
    const pos = (k: string) => {
      const i = order.indexOf(k);
      return i < 0 ? order.length + all.findIndex((m) => m.key === k) : i;
    };
    // pri vlastnom poradí sa nadpisy sekcií (Outlook / Firemné) nezobrazujú
    list = [...all].sort((a, b) => pos(a.key) - pos(b.key)).map((m) => ({ ...m, section: undefined, sep: undefined }));
  }
  const hidden = new Set(acc.railHidden ?? []);
  return list.filter((m) => m.key === 'mail' || !hidden.has(m.key));
}

/** Úprava pása aplikácií: zobraziť/skryť, poradie (ťahaním alebo šípkami), vlastné odkazy, vypnúť celý pás. */
export function RailEditor(props: {
  base: ModuleDef<string>[];
  acc: { railOrder?: string[]; railHidden?: string[]; railCustom?: { key: string; label: string; url: string }[]; railOff?: boolean };
  onSave: (v: { railOrder?: string[]; railHidden?: string[]; railCustom?: { key: string; label: string; url: string }[]; railOff?: boolean }) => void;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState(props.acc.railCustom ?? []);
  const [hidden, setHidden] = useState<string[]>(props.acc.railHidden ?? []);
  const [off, setOff] = useState(!!props.acc.railOff);
  const [order, setOrder] = useState<string[]>(() => customizeRail(props.base, { railOrder: props.acc.railOrder, railCustom: props.acc.railCustom }).map((m) => m.key));
  const [drag, setDrag] = useState<string | null>(null);
  const [form, setForm] = useState({ label: '', url: '' });
  const all = [...props.base, ...custom.map((c) => ({ key: c.key, label: c.label, icon: <GlobeIcon /> }))];
  const items = order.map((k) => all.find((m) => m.key === k)).filter(Boolean) as ModuleDef<string>[];
  const move = (k: string, to: number) => setOrder((o) => {
    const f = o.filter((x) => x !== k);
    f.splice(Math.max(0, Math.min(f.length, to)), 0, k);
    return f;
  });
  const addCustom = () => {
    let url = form.url.trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    if (!/^https:\/\/\S+\.\S+/i.test(url)) return;
    const key = `custom:${Math.random().toString(36).slice(2, 9)}`;
    const label = form.label.trim() || new URL(url).hostname.replace(/^www\./, '');
    setCustom((c) => [...c, { key, label, url }]);
    setOrder((o) => [...o, key]);
    setForm({ label: '', url: '' });
  };
  const defaultOrder = props.base.map((m) => m.key);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && props.onClose()}>
      <DialogSurface style={{ maxWidth: 520 }}>
        <DialogBody>
          <DialogTitle>{tr('Pás aplikácií vľavo')}</DialogTitle>
          <DialogContent className="dialog-content">
            <Checkbox label={tr('Zobraziť pás aplikácií (vypnutý = viac miesta pre Outlook; zapneš ho späť v nastaveniach konta)')} checked={!off} onChange={(_, d) => setOff(!d.checked)} />
            <div className="muted small">{tr('Poradie zmeníš ťahaním alebo šípkami. Odškrtnuté aplikácie sa v páse nezobrazia (Pošta ostáva vždy).')}</div>
            <div className="rail-edit">
              {items.map((m, i) => (
                <div
                  key={m.key}
                  className={`rail-edit-row ${drag === m.key ? 'dragging' : ''}`}
                  draggable
                  onDragStart={(e) => { setDrag(m.key); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', m.key); }}
                  onDragOver={(e) => { e.preventDefault(); if (drag && drag !== m.key) move(drag, i); }}
                  onDragEnd={() => setDrag(null)}
                >
                  <span className="rail-edit-grip" aria-hidden="true">⋮⋮</span>
                  <Checkbox checked={m.key === 'mail' || !hidden.includes(m.key)} disabled={m.key === 'mail'} onChange={(_, d) => setHidden((h) => (d.checked ? h.filter((x) => x !== m.key) : [...h, m.key]))} aria-label={tr('Zobraziť {0}', m.label)} />
                  <span className="rail-edit-ico">{m.icon}</span>
                  <span className="grow">{m.label}{m.key.startsWith('custom:') && <span className="muted small"> · {custom.find((c) => c.key === m.key)?.url.replace(/^https:\/\//, '')}</span>}</span>
                  <button className="ics-mini" disabled={!i} onClick={() => move(m.key, i - 1)} aria-label={tr('Vyššie')}>↑</button>
                  <button className="ics-mini" disabled={i === items.length - 1} onClick={() => move(m.key, i + 1)} aria-label={tr('Nižšie')}>↓</button>
                  {m.key.startsWith('custom:') && (
                    <button className="ics-mini" onClick={() => { setCustom((c) => c.filter((x) => x.key !== m.key)); setOrder((o) => o.filter((x) => x !== m.key)); }} aria-label={tr('Odstrániť {0}', m.label)}>×</button>
                  )}
                </div>
              ))}
            </div>
            <div className="ics-add">
              <b>{tr('Pridať vlastný odkaz')}</b>
              <div className="ics-edit-row">
                <Input size="small" className="grow" placeholder={tr('Názov (napr. Bookings)')} value={form.label} onChange={(_, d) => setForm({ ...form, label: d.value })} />
                <Input size="small" className="grow" placeholder="https://…" value={form.url} onChange={(_, d) => setForm({ ...form, url: d.value })} />
                <Button size="small" onClick={addCustom} disabled={!form.url.trim()}>{tr('Pridať')}</Button>
              </div>
              <span className="muted small">{tr('Otvorí sa ako karta s prihlásením tohto konta (napr. Bookings, Power BI, intranet na SharePointe).')}</span>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="subtle" onClick={() => { setOrder(defaultOrder.concat(custom.map((c) => c.key))); setHidden([]); }}>{tr('Pôvodné')}</Button>
            <Button onClick={props.onClose}>{tr('Zrušiť')}</Button>
            <Button
              appearance="primary"
              onClick={() => {
                const isDefault = order.slice(0, defaultOrder.length).every((k, i) => k === defaultOrder[i]);
                props.onSave({ railOrder: isDefault ? undefined : order, railHidden: hidden.length ? hidden : undefined, railCustom: custom.length ? custom : undefined, railOff: off || undefined });
              }}
            >{tr('Uložiť')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

/** Spodok pásu modulov IMAP konta: nastavenia Zimbry a nastavenia tohto konta (nie globálne v ozubenom kolieske). */
export function AccountRailFooter(props: { accountName: string; onZimbra?: (tab?: 'ooo' | 'filters' | 'shares' | 'spam' | 'sync' | 'password') => void; onAccount: () => void }) {
  return (
    <>
      {props.onZimbra && (
        <Menu positioning="after-bottom">
          <MenuTrigger disableButtonEnhancement>
            <Tooltip content={tr('Zimbra – {0}: neprítomnosť, filtre, zdieľania, heslo…', props.accountName)} relationship="label" positioning="after">
              <button className="rail-btn">
                <ServerIcon />
                <span className="rail-label">Zimbra</span>
              </button>
            </Tooltip>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuGroupHeader>{tr('Zimbra –')}{' '}{props.accountName}</MenuGroupHeader>
              <MenuItem onClick={() => props.onZimbra!('ooo')}>{tr('Neprítomnosť (automatická odpoveď)')}</MenuItem>
              <MenuItem onClick={() => props.onZimbra!('filters')}>{tr('Filtre na serveri')}</MenuItem>
              <MenuItem onClick={() => props.onZimbra!('shares')}>{tr('Zdieľané od kolegov')}</MenuItem>
              <MenuItem onClick={() => props.onZimbra!('spam')}>{tr('Spam: dôveryhodní a blokovaní')}</MenuItem>
              <MenuItem onClick={() => props.onZimbra!('sync')}>{tr('Podpisy, identity a značky')}</MenuItem>
              <MenuItem onClick={() => props.onZimbra!('password')}>{tr('Zmeniť heslo')}</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
      )}
      <Tooltip content={tr('Nastavenia konta {0}', props.accountName)} relationship="label" positioning="after">
        <button className="rail-btn" onClick={props.onAccount}>
          <SettingsIcon />
          <span className="rail-label">{tr('Konto')}</span>
        </button>
      </Tooltip>
    </>
  );
}
