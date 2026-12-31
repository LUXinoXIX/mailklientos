// Panel kont, zoznam správ, čítací panel a 4. stĺpec (variant D).
import { useAttachmentGuard } from './AttachmentGuard';
import { GmailLabels } from './GmailLabels';
import { Button, Menu, MenuItem, MenuDivider, MenuGroup, MenuGroupHeader, MenuItemRadio, MenuList, MenuPopover, MenuTrigger, Spinner, Tab, TabList, Tooltip } from '@fluentui/react-components';
import DOMPurify from 'dompurify';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findMeeting, MEETING_LABEL } from '../../core/meeting';
import type { ImapAccountPublic } from '../../core/account';
import type { FolderInfo, MessageFull, MessageSummary, OutboxItem, ReplyInfo } from '../../core/api';
import { PIN_KEYWORD, type Category, type SavedSearch } from '../../core/settings';
import { PreviewSmallIcon, SaveSmallIcon, AttachTinyIcon, AttachBadgeIcon, ReplyTinyIcon, ForwardTinyIcon, ArchiveIcon, DeleteIcon, FlagIcon, MarkReadIcon, MarkUnreadIcon, MoreIcon, PdfIcon, EmlIcon, PinIcon, PrintIcon, DeleteSmallIcon, FlagSmallIcon, PinOutlineSmallIcon, ReadSmallIcon, SortIcon, UnreadSmallIcon, NewWindowSmallIcon, LockSmallIcon, VerifiedIcon, WarnIcon, PinSmallIcon, SearchSmallIcon, AttachIcon, FlagFilledIcon, FolderIcon, ForwardIcon, InboxIcon, ReplyAllIcon, ReplyIcon, SentIcon, TrashIcon, ComposeIcon, SettingsIcon } from '../icons';
import { accountColor } from '../theme';

import { tr, locale } from '../../core/i18n';
export type Selection = { accountId: string | 'all'; folder: string };

const initials = (name: string) =>
  name
    .split(/[\s.@]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';

export function Avatar({ name, color, size = 32 }: { name: string; color: string; size?: number }) {
  return (
    <span className="avatar" style={{ background: color, width: size, height: size, fontSize: size * 0.4 }}>
      {initials(name)}
    </span>
  );
}

const folderIcon = (f: FolderInfo) =>
  f.specialUse === '\\Inbox' ? <InboxIcon /> : f.specialUse === '\\Sent' ? <SentIcon /> : f.specialUse === '\\Trash' ? <TrashIcon /> : <FolderIcon />;

/** Priečinky vybraného konta; v režime „Všetky“ zoznam doručených pôšt všetkých IMAP kont. */
export function FolderPane(props: {
  account: ImapAccountPublic | null;
  accounts: ImapAccountPublic[];
  folders: Record<string, FolderInfo[] | 'loading' | { error: string }>;
  unread: Record<string, number>;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onDropMessages?: (destFolder: string, d: DragMessages) => void;
  savedSearches?: SavedSearch[];
  activeSearch?: string;
  onSavedSearch?: (s: SavedSearch) => void;
  onRemoveSearch?: (s: SavedSearch) => void;
  scheduled?: OutboxItem[];
  onScheduled?: (it: OutboxItem, edit: boolean) => void;
  quota?: { used: number; limit: number } | null;
  onFolderContext?: (accountId: string, f: FolderInfo, x: number, y: number) => void;
  /** téma Orbita: tlačidlo Nová správa navrchu, typ konta, nastavenia konta, doplnky (Zimbra) */
  orbita?: { onCompose: () => void; kind?: string; onAccount?: () => void; extra?: React.ReactNode };
}) {
  const a = props.account;
  const ob = props.orbita;
  const composeBtn = ob && (
    <div className="ob-compose-wrap">
      <Button appearance="primary" size="large" icon={<ComposeIcon />} className="ob-compose" onClick={ob.onCompose}>
        {tr('Nová správa')}
      </Button>
    </div>
  );
  const [over, setOver] = useState<string | null>(null);
  const searches = (props.savedSearches ?? []).filter((x) => !x.accountId || !a || x.accountId === a.id);
  const sched = props.scheduled ?? [];
  const searchList = (searches.length > 0 || sched.length > 0) && (
    <>
      {sched.length > 0 && (
        <>
          <div className="folder-section">{tr('Naplánované na odoslanie')}</div>
          {sched.map((x) => (
            <div key={x.id} className="saved-search">
              <button className="folder" onClick={() => props.onScheduled?.(x, true)} title={x.waiting ? tr('Upraviť – odošle sa po pripojení') : tr('Upraviť – odošle sa {0}', new Date(x.sendAt).toLocaleString(locale()))}>
                <span className="grow">{x.subject || tr('(bez predmetu)')}</span>
                <span className="muted small">{x.waiting ? tr('po pripojení') : new Date(x.sendAt).toLocaleString(locale(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
              </button>
              <button className="saved-search-x" aria-label={tr('Zrušiť odoslanie')} title={tr('Zrušiť odoslanie')} onClick={() => props.onScheduled?.(x, false)}>×</button>
            </div>
          ))}
        </>
      )}
      {searches.length > 0 && <div className="folder-section">{tr('Uložené hľadania')}</div>}
      {searches.map((x) => (
        <div key={x.id} className="saved-search">
          <button className={`folder ${props.activeSearch === x.query ? 'active' : ''}`} onClick={() => props.onSavedSearch?.(x)} title={x.query}>
            <SearchSmallIcon /> <span className="grow">{x.name}</span>
          </button>
          <button className="saved-search-x" aria-label={tr('Odstrániť hľadanie {0}', x.name)} title={tr('Odstrániť')} onClick={() => props.onRemoveSearch?.(x)}>×</button>
        </div>
      ))}
    </>
  );
  const dropProps = (accountId: string, path: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('application/x-mailklient')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setOver(`${accountId}|${path}`);
    },
    onDragLeave: () => setOver((o) => (o === `${accountId}|${path}` ? null : o)),
    onDrop: (e: React.DragEvent) => {
      setOver(null);
      try {
        const d = JSON.parse(e.dataTransfer.getData('application/x-mailklient')) as DragMessages;
        e.preventDefault();
        const items = d.items?.length ? d.items : d.uids.map((uid) => ({ accountId: d.accountId, folder: d.folder, uid }));
        const groups = new Map<string, number[]>();
        for (const it of items) if (it.accountId === accountId && it.folder !== path) groups.set(it.folder, [...(groups.get(it.folder) ?? []), it.uid]);
        for (const [folder, uids] of groups) props.onDropMessages?.(path, { accountId, folder, uids });
      } catch {
        /* nič */
      }
    },
  });
  if (!a)
    return (
      <aside className="accounts">
        <div className="pane-head">
          <span className="dot" style={{ background: 'var(--colorBrandBackground)' }} />
          <span className="pane-head-text"><b>{tr('Všetky kontá')}</b><span className="muted small">{props.accounts.length}{' '}{tr('IMAP kontá')}</span></span>
        </div>
        {composeBtn}
        <button className={`folder ${props.selection.accountId === 'all' ? 'active' : ''}`} onClick={() => props.onSelect({ accountId: 'all', folder: 'INBOX' })}>
          <InboxIcon /> <span className="grow">{tr('Všetky doručené')}</span>
        </button>
        {props.accounts.map((x) => (
          <button key={x.id} className={`folder ${props.selection.accountId === x.id ? 'active' : ''}`} onClick={() => props.onSelect({ accountId: x.id, folder: 'INBOX' })}>
            <span className="dot" style={{ background: accountColor(x.color) }} /> <span className="grow">{x.name}</span>
            {(props.unread[x.id] ?? 0) > 0 && <span className="count">{props.unread[x.id]}</span>}
          </button>
        ))}
        {searchList}
      </aside>
    );
  const f = props.folders[a.id];
  return (
    <aside className="accounts">
      <div className="pane-head">
        {!ob && <span className="dot" style={{ background: accountColor(a.color) }} />}
        <span className="pane-head-text">
          {ob ? (
            <span className="ob-acc-name">
              {a.name}
              {ob.kind && <span className="ob-kind">{ob.kind}</span>}
            </span>
          ) : (
            <b>{a.name}</b>
          )}
          <span className={ob ? 'ob-acc-mail' : 'muted small'}>{a.email}</span>
        </span>
        {ob?.onAccount && (
          <Tooltip content={tr('Nastavenia konta')} relationship="label">
            <Button appearance="subtle" size="small" icon={<SettingsIcon />} onClick={ob.onAccount} aria-label={tr('Nastavenia konta')} className="ob-acc-set" />
          </Tooltip>
        )}
      </div>
      {composeBtn}
      {f === 'loading' || f === undefined ? (
        <Spinner size="extra-tiny" className="pad" />
      ) : 'error' in f ? (
        <div className="pane-error" title={f.error}>⚠ {f.error}</div>
      ) : (
        f.map((fo) => (
          <button
            key={fo.path}
            className={`folder ${props.selection.accountId === a.id && props.selection.folder === fo.path ? 'active' : ''} ${over === `${a.id}|${fo.path}` ? 'drop-over' : ''}`}
            style={{ paddingInlineStart: 14 + fo.depth * 14 }}
            {...dropProps(a.id, fo.path)}
            onClick={() => props.onSelect({ accountId: a.id, folder: fo.path })}
            onContextMenu={(e) => {
              if (!props.onFolderContext) return;
              e.preventDefault();
              props.onFolderContext(a.id, fo, e.clientX, e.clientY);
            }}
          >
            {folderIcon(fo)} <span className="grow">{fo.name}</span>
            {fo.specialUse === '\\Inbox' && (props.unread[a.id] ?? 0) > 0 && <span className="count">{props.unread[a.id]}</span>}
          </button>
        ))
      )}
      {searchList}
      {ob?.extra}
      {props.quota && props.quota.limit > 0 && (() => {
        const p = props.quota.used / props.quota.limit;
        const gb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toLocaleString(locale(), { maximumFractionDigits: 1 })} GB` : `${Math.round(b / 1e6)} MB`);
        if (ob)
          return (
            <div className={`quota ob-quota ${p > 0.9 ? 'warn' : ''}`} title={tr('Obsadenosť schránky na serveri: {0} %', Math.round(p * 100))}>
              <div className="ob-quota-row">
                <span>{tr('Schránka')}</span>
                <span>{gb(props.quota.used)} / {gb(props.quota.limit)}</span>
              </div>
              <div className="quota-bar"><span style={{ width: `${Math.min(100, p * 100)}%` }} /></div>
              {p > 0.9 && <div className="small">{tr('Takmer plná – odstráňte staré správy alebo prílohy.')}</div>}
            </div>
          );
        return (
          <div className={`quota ${p > 0.9 ? 'warn' : ''}`} title={tr('Obsadenosť schránky na serveri')}>{tr('Schránka: {0} z {1}', gb(props.quota.used), gb(props.quota.limit))} ({Math.round(p * 100)} %){p > 0.9 ? tr(' – takmer plná, odstráňte staré správy alebo prílohy') : ''}
            <div className="quota-bar"><span style={{ width: `${Math.min(100, p * 100)}%` }} /></div>
          </div>
        );
      })()}
    </aside>
  );
}

function fmtDate(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : '2-digit' });
}

const normSubject = (s: string) => s.replace(/^((re|fw|fwd|pd|odp|aw|wg)\s*(\[\d+\])?\s*:\s*)+/i, '').trim().toLowerCase();

/** Zoskupenie do konverzácií: Message-ID / In-Reply-To, inak rovnaký predmet bez RE:/PD: v rámci konta. */
export function groupThreads(list: MessageSummary[]): MessageSummary[][] {
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const key = (m: MessageSummary) => `${m.accountId}|${m.folder}|${m.uid}`;
  for (const m of list) {
    const k = key(m);
    if (!parent.has(k)) parent.set(k, k);
    // Gmail: vlákno určuje server (X-GM-THRID), rovnako ako na webe Gmailu
    if (m.threadId) {
      union(k, `gt:${m.accountId}:${m.threadId}`);
      continue;
    }
    if (m.messageId) union(k, `id:${m.accountId}:${m.messageId}`);
    if (m.inReplyTo) union(k, `id:${m.accountId}:${m.inReplyTo}`);
    const ns = normSubject(m.subject);
    if (ns.length > 3) union(k, `subj:${m.accountId}:${ns}`);
  }
  const groups = new Map<string, MessageSummary[]>();
  for (const m of list) {
    const r = find(key(m));
    groups.set(r, [...(groups.get(r) ?? []), m]);
  }
  return [...groups.values()];
}

export interface DragMessages {
  accountId: string;
  folder: string;
  uids: number[];
  /** pri ťahaní viacerých vybraných správ (môžu byť z rôznych priečinkov v zobrazení Všetky) */
  items?: { accountId: string; folder: string; uid: number; subject?: string }[];
}

/** Dnes / Včera / Staršie podľa miestneho dátumu */
type DayBucket = 'today' | 'yesterday' | 'older';
function dayBucket(iso: string | null): DayBucket {
  if (!iso) return 'older';
  const d = new Date(iso);
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  if (d >= t) return 'today';
  t.setDate(t.getDate() - 1);
  return d >= t ? 'yesterday' : 'older';
}
const DAY_LABEL: Record<DayBucket, string> = { today: tr('Dnes'), yesterday: tr('Včera'), older: tr('Staršie') };

export type SortBy = 'date' | 'from' | 'subject' | 'flag' | 'unread' | 'category';
const SORTS: Array<{ id: SortBy; label: string }> = [
  { id: 'date', label: tr('Dátum') },
  { id: 'from', label: tr('Od') },
  { id: 'subject', label: tr('Predmet') },
  { id: 'category', label: tr('Kategória') },
  { id: 'flag', label: tr('Vlajka (dôležité)') },
  { id: 'unread', label: tr('Neprečítané') },
];

export function MessageList(props: {
  title: string;
  messages: MessageSummary[];
  loading: boolean;
  error?: string;
  selected?: MessageSummary;
  colorOf: (accountId: string) => string;
  /** priečinky, kde sa namiesto odosielateľa ukazuje príjemca (Odoslané, Koncepty) */
  showsRecipient?: (m: MessageSummary) => boolean;
  onOpen: (m: MessageSummary) => void;
  onDeleteKey?: () => void;
  /** pravý klik: označené správy (alebo tá pod kurzorom) */
  onContext?: (msgs: MessageSummary[], x: number, y: number) => void;
  /** Delete pri viacerých označených */
  onDeleteMany?: (msgs: MessageSummary[]) => void;
  /** zmena výberu viacerých správ (počet) */
  onMulti?: (msgs: MessageSummary[]) => void;
  /** karta Označené: správy s vlajkou zo servera (aj staršie ako načítaný zoznam) */
  onFlaggedServer?: () => Promise<MessageSummary[]>;
  /** identifikácia zobrazeného priečinka (na obnovenie výsledku zo servera) */
  listKey?: string;
  /** konto/priečinok – pri zmene sa karta vráti na „Všetky“ */
  folderKey?: string;
  /** rýchle akcie priamo v riadku (pri prejdení myšou) */
  onQuick?: (m: MessageSummary, a: 'flag' | 'pin' | 'delete' | 'seen') => void;
  sort?: { by: SortBy; dir: 'desc' | 'asc' };
  onSort?: (s: { by: SortBy; dir: 'desc' | 'asc' }) => void;
  headerExtra?: React.ReactNode;
  categories?: Category[];
  conversations?: boolean;
  density?: 'comfortable' | 'compact';
  previewLine?: boolean;
  /** dvojklik (shift = opačný spôsob než v nastavení) */
  onOpenFull?: (m: MessageSummary, alt: boolean) => void;
  /** v priečinku sú staršie správy, ktoré ešte nie sú načítané */
  onLoadMore?: () => void;
  loadingMore?: boolean;
  /** téma Orbita: pri zoradení podľa dátumu oddeliť Dnes / Včera / Staršie */
  dayGroups?: boolean;
}) {
  const [tab, setTab] = useState<'all' | 'unread' | 'flagged'>('all');
  // prechod do iného priečinka alebo konta → karta Všetky
  useEffect(() => {
    setTab('all');
  }, [props.folderKey]);
  // karta Označené: okrem načítaných správ aj staršie s vlajkou zo servera
  const [srvFlagged, setSrvFlagged] = useState<{ key: string; list: MessageSummary[]; loading: boolean } | null>(null);
  const listKey = props.listKey ?? '';
  useEffect(() => {
    if (tab !== 'flagged' || !props.onFlaggedServer) return;
    if (srvFlagged?.key === listKey) return;
    let alive = true;
    setSrvFlagged({ key: listKey, list: [], loading: true });
    void props.onFlaggedServer().then((list) => alive && setSrvFlagged({ key: listKey, list, loading: false }));
    return () => {
      alive = false;
    };
  }, [tab, listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<string | null>(null);
  /** kto sa ukáže v riadku: v Odoslaných/Konceptoch príjemca („Komu: …“), inak odosielateľ */
  const who = (m: MessageSummary): { label: string; avatar: string } => {
    if (props.showsRecipient?.(m)) {
      const names = m.toNames ?? [];
      if (names.length) return { label: names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', '), avatar: names[0]! };
      if (m.toNames === undefined) return { label: m.fromName || m.fromAddress, avatar: m.fromName || m.fromAddress };
      return { label: tr('(bez príjemcu)'), avatar: '?' };
    }
    return { label: m.fromName || m.fromAddress, avatar: m.fromName || m.fromAddress };
  };
  const base = useMemo(() => {
    if (tab === 'unread') return props.messages.filter((m) => !m.seen);
    if (tab !== 'flagged') return props.messages;
    const loaded = props.messages.filter((m) => m.flagged);
    const k = (m: MessageSummary) => `${m.accountId}/${m.folder}/${m.uid}`;
    const have = new Set(props.messages.map(k));
    // zo servera len tie, ktoré v načítanom zozname nie sú (a nemajú medzitým zrušenú vlajku)
    const extra = srvFlagged?.key === listKey ? srvFlagged.list.filter((m) => m.flagged && !have.has(k(m))) : [];
    return [...loaded, ...extra];
  }, [tab, props.messages, srvFlagged, listKey]);
  const isPinned = (m: MessageSummary) => !!m.keywords?.includes(PIN_KEYWORD);
  // pripnuté hore, potom podľa dátumu
  const groups = useMemo(() => {
    const g = props.conversations ? groupThreads(base) : base.map((m) => [m]);
    for (const x of g) x.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
    const by = props.sort?.by ?? 'date';
    const dir = props.sort?.dir === 'asc' ? -1 : 1;
    const cats = props.categories ?? [];
    const catName = (m: MessageSummary) => cats.find((c) => m.keywords?.includes(c.id))?.name ?? '\uffff';
    const cmp = (a: MessageSummary, b: MessageSummary): number => {
      const byDate = (b.date ?? '').localeCompare(a.date ?? '');
      switch (by) {
        case 'from': return who(a).label.localeCompare(who(b).label, locale()) * dir || byDate;
        case 'subject': return a.subject.replace(/^((re|fw|fwd|pd|odp):\s*)+/i, '').localeCompare(b.subject.replace(/^((re|fw|fwd|pd|odp):\s*)+/i, ''), locale()) * dir || byDate;
        case 'flag': return (Number(b.flagged) - Number(a.flagged)) * dir || byDate;
        case 'unread': return (Number(!b.seen) - Number(!a.seen)) * dir || byDate;
        case 'category': return catName(a).localeCompare(catName(b), locale()) * dir || byDate;
        default: return byDate * dir;
      }
    };
    return g.sort((a, b) => Number(b.some(isPinned)) - Number(a.some(isPinned)) || cmp(a[0]!, b[0]!));
  }, [base, props.conversations, props.sort, props.categories]); // eslint-disable-line react-hooks/exhaustive-deps
  const cats = props.categories ?? [];
  // výber viacerých správ: Ctrl+klik pridá/odoberie, Shift+klik vyberie rozsah
  const keyOf = (m: MessageSummary) => `${m.accountId}/${m.folder}/${m.uid}`;
  const [multi, setMulti] = useState<string[]>([]);
  const anchor = useRef<string | null>(null);
  const order = useMemo(() => groups.flatMap((g) => g), [groups]);
  const multiMsgs = useMemo(() => order.filter((m) => multi.includes(keyOf(m))), [order, multi]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => props.onMulti?.(multiMsgs), [multiMsgs]); // eslint-disable-line react-hooks/exhaustive-deps
  // klávesnica: ↑/↓ = predchádzajúca/ďalšia správa, Shift+↑/↓ = rozšíriť výber (ako v Outlooku), Home/End
  const cursor = useRef<string | null>(null);
  const keyNav = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.altKey) return false;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('.msg[data-k]')];
    if (!rows.length) return false;
    const keys = rows.map((r) => r.dataset.k!);
    const curKey = (e.shiftKey && cursor.current) || (props.selected ? keyOf(props.selected) : null);
    const i = curKey ? keys.indexOf(curKey) : -1;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? keys.length - 1 : Math.max(0, Math.min(keys.length - 1, i < 0 ? 0 : i + (e.key === 'ArrowDown' ? 1 : -1)));
    e.preventDefault();
    const target = order.find((x) => keyOf(x) === keys[j]);
    if (!target) return true;
    rows[j]!.focus({ preventScroll: true });
    rows[j]!.scrollIntoView({ block: 'nearest' });
    if (e.shiftKey) {
      const from = anchor.current && keys.includes(anchor.current) ? anchor.current : curKey ?? keys[j]!;
      if (!anchor.current || !keys.includes(anchor.current)) anchor.current = from;
      const a = keys.indexOf(from);
      setMulti(keys.slice(Math.min(a, j), Math.max(a, j) + 1));
      cursor.current = keys[j]!;
    } else {
      setMulti([]);
      anchor.current = keys[j]!;
      cursor.current = null;
      props.onOpen(target);
    }
    return true;
  };
  const clickRow = (m: MessageSummary, e: React.MouseEvent) => {
    const k = keyOf(m);
    if (e.ctrlKey || e.metaKey) {
      const base = multi.length ? multi : props.selected ? [keyOf(props.selected)] : [];
      setMulti(base.includes(k) ? base.filter((x) => x !== k) : [...base, k]);
      anchor.current = k;
      return true;
    }
    if (e.shiftKey) {
      const from = anchor.current ?? (props.selected ? keyOf(props.selected) : k);
      const i = order.findIndex((x) => keyOf(x) === from);
      const j = order.findIndex((x) => keyOf(x) === k);
      if (i >= 0 && j >= 0) {
        setMulti(order.slice(Math.min(i, j), Math.max(i, j) + 1).map(keyOf));
        cursor.current = k;
        return true;
      }
    }
    setMulti([]);
    anchor.current = k;
    cursor.current = null;
    return false;
  };
  const row = (m: MessageSummary, opts: { count?: number; unreadInThread?: boolean; child?: boolean; gk?: string } = {}) => {
    const sel = multi.length > 1 ? multi.includes(keyOf(m)) : props.selected && props.selected.uid === m.uid && props.selected.accountId === m.accountId && props.selected.folder === m.folder;
    const mc = cats.filter((c) => m.keywords?.includes(c.id));
    const unread = opts.unreadInThread ?? !m.seen;
    return (
      <button
        key={`${m.accountId}/${m.folder}/${m.uid}`}
        data-k={keyOf(m)}
        className={`msg ${sel ? 'selected' : ''} ${sel && multi.length > 1 ? 'multi-sel' : ''} ${unread ? 'unread' : ''} ${m.flagged ? 'important' : ''} ${opts.child ? 'msg-child' : ''}`}
        draggable
        onDragStart={(e) => {
          // ťahá sa celý výber, ak je správa jeho súčasťou
          const many = multi.length > 1 && multi.includes(keyOf(m)) ? multiMsgs : [m];
          const d: DragMessages = { accountId: m.accountId, folder: m.folder, uids: [m.uid], items: many.map((x) => ({ accountId: x.accountId, folder: x.folder, uid: x.uid, subject: x.subject })) };
          e.dataTransfer.setData('application/x-mailklient', JSON.stringify(d));
          // presun do priečinka aj kópia (priloženie do písanej správy)
          e.dataTransfer.effectAllowed = 'copyMove';
        }}
        onClick={(e) => {
          if (clickRow(m, e)) return;
          if (opts.count && opts.count > 1 && opts.gk) setOpen((o) => (o === opts.gk ? o : opts.gk!));
          props.onOpen(m);
        }}
        onContextMenu={(e) => {
          if (!props.onContext) return;
          e.preventDefault();
          const k = keyOf(m);
          if (multi.length > 1 && multi.includes(k)) return props.onContext(multiMsgs, e.clientX, e.clientY);
          setMulti([]);
          props.onContext([m], e.clientX, e.clientY);
        }}
        onDoubleClick={(e) => props.onOpenFull?.(m, e.shiftKey)}
        onAuxClick={(e) => e.button === 1 && props.onOpenFull?.(m, true)}
      >
        {!opts.child && <Avatar name={who(m).avatar} color={props.colorOf(m.accountId)} />}
        <div className="msg-main">
          <div className="msg-row">
            <span className="msg-from">
              {opts.count && opts.count > 1 && (
                <span
                  className="thread-toggle"
                  role="button"
                  aria-label={open === opts.gk ? tr('Zbaliť konverzáciu') : tr('Rozbaliť konverzáciu')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen((o) => (o === opts.gk ? null : opts.gk!));
                  }}
                >
                  {open === opts.gk ? '▾' : '▸'}
                </span>
              )}
              {who(m).label}
              {opts.count && opts.count > 1 ? <span className="thread-count">{opts.count}</span> : null}
            </span>
            <span className="msg-date">{fmtDate(m.date)}</span>
          </div>
          <div className="msg-row">
            <span className="msg-subject">{m.subject}</span>
            <span className="msg-icons">
              {props.onQuick && !opts.child ? (
                <>
                  <span role="button" tabIndex={-1} className="qa hover" title={m.seen ? tr('Označiť ako neprečítané') : tr('Označiť ako prečítané')} aria-label={m.seen ? tr('Označiť ako neprečítané') : tr('Označiť ako prečítané')} onClick={(e) => (e.stopPropagation(), props.onQuick!(m, 'seen'))}>
                    {m.seen ? <UnreadSmallIcon /> : <ReadSmallIcon />}
                  </span>
                  <span role="button" tabIndex={-1} className="qa hover" title={tr('Odstrániť')} aria-label={tr('Odstrániť')} onClick={(e) => (e.stopPropagation(), props.onQuick!(m, 'delete'))}>
                    <DeleteSmallIcon />
                  </span>
                  <span role="button" tabIndex={-1} className={`qa ${isPinned(m) ? 'on pin' : 'hover'}`} title={isPinned(m) ? tr('Odopnúť') : tr('Pripnúť navrch')} aria-label={isPinned(m) ? tr('Odopnúť') : tr('Pripnúť navrch')} aria-pressed={isPinned(m)} onClick={(e) => (e.stopPropagation(), props.onQuick!(m, 'pin'))}>
                    {isPinned(m) ? <PinSmallIcon /> : <PinOutlineSmallIcon />}
                  </span>
                  <span role="button" tabIndex={-1} className={`qa ${m.flagged ? 'on flag' : 'hover'}`} title={m.flagged ? tr('Zrušiť vlajku') : tr('Označiť vlajkou')} aria-label={m.flagged ? tr('Zrušiť vlajku') : tr('Označiť vlajkou')} aria-pressed={m.flagged} onClick={(e) => (e.stopPropagation(), props.onQuick!(m, 'flag'))}>
                    {m.flagged ? <FlagFilledIcon /> : <FlagSmallIcon />}
                  </span>
                </>
              ) : (
                <>
                  {isPinned(m) && <PinSmallIcon className="pin" aria-label={tr('Pripnuté')} />}
                  {m.flagged && <FlagFilledIcon className="flag" />}
                </>
              )}
            </span>
          </div>
          {props.previewLine && m.preview && !opts.child && <div className="msg-preview">{m.preview}</div>}
          {mc.length > 0 && (
            <div className="msg-cats">
              {mc.map((c) => (
                <span key={c.id} className="cat-chip" style={{ background: `${c.color}22`, color: c.color, borderColor: `${c.color}55` }}>
                  {c.name}
                </span>
              ))}
            </div>
          )}
        </div>
        {/* príloha: vlastný stĺpec vpravo, zvislo v strede (stĺpec je vždy, aby dátumy ostali pod sebou) */}
        <span className="msg-attcol">
          {/* odpovedané / preposlané nad značkou prílohy */}
          {(m.answered || m.keywords?.includes('$Forwarded')) && (
            <span className="msg-replied" role="img" aria-label={[m.answered && tr('Odpovedané'), m.keywords?.includes('$Forwarded') && tr('Preposlané')].filter(Boolean).join(', ')}>
              {m.answered && <ReplyTinyIcon className="rep" title={tr('Odpovedané')} />}
              {m.keywords?.includes('$Forwarded') && <ForwardTinyIcon className="fwd" title={tr('Preposlané')} />}
            </span>
          )}
          {m.hasAttachments && (
            <span className="msg-att-badge" role="img" aria-label={tr('Má prílohu')} title={tr('Správa má prílohu')}>
              <AttachBadgeIcon />
            </span>
          )}
        </span>
      </button>
    );
  };
  return (
    <section className={`list ${props.density === 'compact' ? 'compact' : ''}`}>
      <div className="list-head">
        <div className="list-title">{props.title}</div>
        {props.headerExtra}
        <div className="list-tabsrow">
        <TabList size="small" selectedValue={tab} onTabSelect={(_, d) => setTab(d.value as 'all' | 'unread' | 'flagged')}>
          <Tab value="all">{tr('Všetky')}</Tab>
          <Tab value="unread">{tr('Neprečítané')}</Tab>
          <Tab value="flagged" title={tr('Správy s vlajkou')}>{tr('Označené')}</Tab>
        </TabList>
        {props.onSort && (
          <Menu
            checkedValues={{ by: [props.sort?.by ?? 'date'], dir: [props.sort?.dir ?? 'desc'] }}
            onCheckedValueChange={(_, d) => {
              const cur = props.sort ?? { by: 'date' as SortBy, dir: 'desc' as const };
              if (d.name === 'by' && d.checkedItems[0]) props.onSort!({ ...cur, by: d.checkedItems[0] as SortBy });
              if (d.name === 'dir' && d.checkedItems[0]) props.onSort!({ ...cur, dir: d.checkedItems[0] as 'desc' | 'asc' });
            }}
          >
            <MenuTrigger disableButtonEnhancement>
              <button className="sort-btn" title={tr('Zoradiť')}>
                <SortIcon />{' '}{tr('Podľa:')}{' '}{SORTS.find((x) => x.id === (props.sort?.by ?? 'date'))?.label} {props.sort?.dir === 'asc' ? '↑' : '↓'}
              </button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuGroup>
                  <MenuGroupHeader>{tr('Zoradiť podľa')}</MenuGroupHeader>
                  {SORTS.map((x) => (
                    <MenuItemRadio key={x.id} name="by" value={x.id}>{x.label}</MenuItemRadio>
                  ))}
                </MenuGroup>
                <MenuDivider />
                <MenuGroup>
                  <MenuGroupHeader>{tr('Spôsob zoradenia')}</MenuGroupHeader>
                  <MenuItemRadio name="dir" value="asc">{(props.sort?.by ?? 'date') === 'date' ? tr('Najstaršie na začiatku') : tr('Vzostupne (A → Z)')}</MenuItemRadio>
                  <MenuItemRadio name="dir" value="desc">{(props.sort?.by ?? 'date') === 'date' ? tr('Najnovšie na začiatku') : tr('Zostupne (Z → A)')}</MenuItemRadio>
                </MenuGroup>
              </MenuList>
            </MenuPopover>
          </Menu>
        )}
        </div>
      </div>
      <div
        className="list-body"
        tabIndex={-1}
        onKeyDown={(e) => {
          if (keyNav(e)) return;
          if (e.key === 'Delete') {
            // Delete: vybrané správy (aj viac naraz) do Odstránených a hneď vybrať ďalšiu, ako v Outlooku
            e.preventDefault();
            e.stopPropagation(); // nespúšťať aj globálnu skratku (inak by sa mazalo dvakrát)
            const del = multiMsgs.length > 1 ? multiMsgs : props.selected ? [props.selected] : [];
            if (!del.length) return;
            const list = e.currentTarget;
            const keys = [...list.querySelectorAll<HTMLElement>('.msg[data-k]')].map((r) => r.dataset.k!);
            const dk = new Set(del.map(keyOf));
            const idx = keys.flatMap((k, i) => (dk.has(k) ? [i] : []));
            const nextKey = idx.length ? keys.slice(Math.min(...idx) + 1).find((k) => !dk.has(k)) ?? keys.slice(0, Math.min(...idx)).reverse().find((k) => !dk.has(k)) : undefined;
            const next = nextKey ? order.find((x) => keyOf(x) === nextKey) : undefined;
            if (del.length > 1) props.onDeleteMany?.(del);
            else props.onDeleteKey?.();
            setMulti([]);
            cursor.current = null;
            if (next && nextKey) {
              anchor.current = nextKey;
              props.onOpen(next);
              window.setTimeout(() => list.querySelector<HTMLElement>(`.msg[data-k="${CSS.escape(nextKey)}"]`)?.focus({ preventScroll: true }), 50);
            }
          }
          if (e.key === 'Escape') setMulti([]);
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
            e.preventDefault();
            setMulti(order.map(keyOf));
          }
        }}
        onScroll={(e) => {
          // na konci zoznamu automaticky načítať staršie správy
          const el = e.currentTarget;
          if (props.onLoadMore && !props.loadingMore && el.scrollHeight - el.scrollTop - el.clientHeight < 120) props.onLoadMore();
        }}
      >
        {props.loading && <div className="progress" role="progressbar" aria-label={tr('Načítavam')} />}
        {props.error && <div className="pane-error pad">⚠ {props.error}</div>}
        {props.loading && base.length === 0 && <div className="empty">{tr('Načítavam…')}</div>}
        {tab === 'flagged' && srvFlagged?.loading && <div className="muted small pad">{tr('Hľadám ďalšie správy s vlajkou na serveri…')}</div>}
        {!props.loading && !props.error && base.length === 0 && !(tab === 'flagged' && srvFlagged?.loading) && <div className="empty">{tab === 'flagged' ? tr('Žiadne správy s vlajkou') : tab === 'unread' ? tr('Žiadne neprečítané správy') : tr('Žiadne správy')}</div>}
        {groups.map((g, i) => {
          const head = g[0]!;
          const gk = `${head.accountId}/${head.folder}/${head.uid}`;
          const pinned = g.some(isPinned);
          const prev = i > 0 ? groups[i - 1]! : null;
          // téma Orbita: sekcie podľa dňa (len pri zoradení podľa dátumu)
          const days = props.dayGroups && (props.sort?.by ?? 'date') === 'date';
          const bucket = days && !pinned ? dayBucket(head.date) : null;
          const prevBucket = days && prev && !prev.some(isPinned) ? dayBucket(prev[0]!.date) : null;
          // nadpisy sekcií: Pripnuté hore, potom ostatné
          const section =
            pinned && i === 0 ? <div key="sec-pin" className="list-section">{tr('📌 Pripnuté')}</div>
            : bucket && bucket !== prevBucket ? <div key={`sec-${bucket}`} className="list-section">{DAY_LABEL[bucket]}</div>
            : !pinned && prev?.some(isPinned) ? <div key="sec-rest" className="list-section">{tr('Ostatné')}</div>
            : null;
          const body =
            g.length === 1 ? row(head) : (
              <div key={`g-${gk}`} className="thread">
                {row(head, { count: g.length, unreadInThread: g.some((m) => !m.seen), gk })}
                {open === gk && g.slice(1).map((m) => row(m, { child: true }))}
              </div>
            );
          return section ? [section, body] : body;
        })}
        {props.onLoadMore && base.length > 0 && (
          <div className="load-more">
            <Button size="small" appearance="subtle" disabled={props.loadingMore} onClick={props.onLoadMore}>
              {props.loadingMore ? tr('Načítavam staršie správy…') : tr('Načítať staršie správy')}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function InviteCard(props: { invite: NonNullable<MessageFull['invite']>; keywords?: string[]; onRespond?: (p: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') => Promise<{ ok: boolean; text: string } | void> | void }) {
  const { method, event: e } = props.invite;
  const [busy, setBusy] = useState<null | 'ACCEPTED' | 'TENTATIVE' | 'DECLINED'>(null);
  // výsledok odpovede priamo v karte (predtým len v stavovom riadku dole – nebolo ho vidieť)
  const [result, setResult] = useState<{ ok: boolean; text: string; p: string } | null>(null);
  useEffect(() => setResult(null), [e.uid]);
  // uložená odpoveď (kľúčové slovo pri správe) – platí aj po zatvorení a znovuotvorení správy
  const kw = props.keywords ?? [];
  const saved: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED' | null = kw.includes('$InviteAccepted') ? 'ACCEPTED' : kw.includes('$InviteTentative') ? 'TENTATIVE' : kw.includes('$InviteDeclined') ? 'DECLINED' : null;
  const chosen = result?.ok ? (result.p as 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') : saved;
  const when = e.allDay
    ? new Date(e.start).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : `${new Date(e.start).toLocaleString(locale(), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} – ${new Date(e.end).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`;
  const head =
    method === 'CANCEL' ? tr('Udalosť bola zrušená') : method === 'REPLY' ? tr('Odpoveď na pozvánku') : method === 'REQUEST' ? tr('Pozvánka na udalosť') : tr('Udalosť');
  const reply = method === 'REPLY' ? e.attendees?.[0] : undefined;
  const meet = findMeeting(e);
  return (
    <div className={`invite ${method === 'CANCEL' ? 'cancel' : ''}`}>
      <div className="invite-head">{head}</div>
      <div className="invite-title">{e.summary}</div>
      <div className="muted">{when}{e.rrule ? ' · opakuje sa' : ''}</div>
      {e.location && <div className="muted">{e.location}</div>}
      {meet && method !== 'CANCEL' && (
        <div style={{ margin: '6px 0' }}>
          <Button size="small" appearance="primary" onClick={() => (meet.kind === 'jitsi' ? void window.mailApi?.meetJitsi(meet.url) : void window.mailApi?.openExternal(meet.url))} title={meet.url}>{tr('Pripojiť sa –')}{' '}{MEETING_LABEL[meet.kind]}
          </Button>
        </div>
      )}
      {e.organizer && <div className="muted small">{tr('Organizátor:')}{' '}{e.organizer.name || e.organizer.email}</div>}
      {reply && (
        <div className="small">
          {reply.name || reply.email}:{' '}
          <b>{reply.partstat === 'ACCEPTED' ? tr('prijal(a)') : reply.partstat === 'DECLINED' ? tr('odmietol(a)') : reply.partstat === 'TENTATIVE' ? tr('predbežne prijal(a)') : reply.partstat}</b>
        </div>
      )}
      {method === 'REQUEST' && props.onRespond && (
        <div className="row gap" style={{ marginTop: 8 }}>
          {(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const).map((p) => (
            <Button
              key={p}
              size="small"
              appearance={chosen ? (chosen === p ? 'primary' : 'secondary') : p === 'ACCEPTED' ? 'primary' : 'secondary'}
              disabled={!!busy}
              onClick={async () => {
                setBusy(p);
                setResult(null);
                const r = await props.onRespond!(p);
                setBusy(null);
                if (r) setResult({ ...r, p });
              }}
            >
              {busy === p ? 'Odosielam…' : p === 'ACCEPTED' ? tr('Prijať') : p === 'TENTATIVE' ? tr('Predbežne') : tr('Odmietnuť')}
            </Button>
          ))}
        </div>
      )}
      {!result && saved && (
        <div className={`invite-result ${saved === 'DECLINED' ? 'warn' : 'ok'}`} role="status">
          {saved === 'ACCEPTED' ? tr('✓ Túto pozvánku ste prijali.') : saved === 'TENTATIVE' ? tr('✓ Túto pozvánku ste predbežne prijali.') : tr('Túto pozvánku ste odmietli.')}{' '}{tr('Odpoveď môžete zmeniť tlačidlami vyššie.')}
        </div>
      )}
      {result && (
        <div className={`invite-result ${result.ok ? (/nepodarilo/i.test(result.text) ? 'warn' : 'ok') : 'err'}`} role="status">
          {result.ok ? '✓ ' : '⚠ '}
          {result.text}
        </div>
      )}
    </div>
  );
}

/** HTML e-mailu: sanitizované (DOMPurify) a v izolovanom iframe bez skriptov. Vzdialené obrázky blokované. */
function HtmlBody({ html, showImages }: { html: string; showImages: boolean }) {
  // tmavá Orbita: jednoduché správy (bez vlastného pozadia) aj v tmavom; newslettery ostávajú na bielom „papieri“
  const ref = useRef<HTMLIFrameElement>(null);
  const [darkUi, setDarkUi] = useState(false);
  useLayoutEffect(() => {
    setDarkUi(!!ref.current?.closest('.skin-orbita.dark'));
  });
  const ownBg = /bgcolor\s*=|background(-color|-image)?\s*:|<table[^>]+background=/i.test(html);
  const darkMail = darkUi && !ownBg;
  const doc = useMemo(() => {
    // WHOLE_DOCUMENT zachová <style> v hlavičke (rozloženie newsletterov)
    const clean = DOMPurify.sanitize(html, { WHOLE_DOCUMENT: true });
    const csp = showImages
      ? "default-src 'none'; img-src data: cid: https: http:; style-src 'unsafe-inline'; font-src data: https:"
      : "default-src 'none'; img-src data: cid:; style-src 'unsafe-inline'";
    const darkCss = darkMail
      ? 'html,body{background:#161D30;color:#E6EAF2}a{color:#8AC7B3}' +
        '[style*="color:black" i],[style*="color: black" i],[style*="#000000"],[style*="#000;"],[style*="rgb(0, 0, 0)"],[style*="windowtext" i],[style*="#1f1f1f" i],[style*="#242424"],[style*="#222222"],[style*="#333333"],font[color="#000000"],font[color="black" i]{color:#E6EAF2!important}' +
        'blockquote{border-color:#3A4560!important;color:#B7BFD0}hr{border-color:#3A4560}'
      : '';
    const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font-family:Segoe UI,system-ui,sans-serif;font-size:14px;color:#242424;margin:0;padding:0 4px;word-wrap:break-word}img{max-width:100%!important;object-fit:contain}img:not([height]):not([style*=height]),img[width],img[style*=width]{height:auto!important}${darkCss}</style>`;
    return /<head[^>]*>/i.test(clean)
      ? `<!doctype html>${clean.replace(/<head[^>]*>/i, (m) => m + head)}`
      : `<!doctype html><html><head>${head}</head><body>${clean}</body></html>`;
  }, [html, showImages, darkMail]);
  return <iframe ref={ref} className={`mail-frame ${darkUi && ownBg ? 'paper' : ''}`} style={darkMail ? { background: '#161D30' } : undefined} sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} title={tr('Obsah správy')} />;
}

function QuickReply(props: { name: string; onGo: (text: string, all: boolean) => void }) {
  const [text, setText] = useState('');
  const go = (all: boolean) => props.onGo(text, all);
  return (
    <div className="ob-quick">
      <textarea
        value={text}
        rows={text.includes('\n') ? 3 : 1}
        placeholder={tr('Rýchla odpoveď pre {0}…', props.name)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            go(false);
          }
        }}
        aria-label={tr('Rýchla odpoveď')}
      />
      <Tooltip content={tr('Otvorí odpoveď s týmto textom, podpisom a citáciou – skontroluješ a odošleš (Ctrl+Enter)')} relationship="description">
        <Button appearance="primary" icon={<ReplyIcon />} onClick={() => go(false)}>{tr('Odpovedať')}</Button>
      </Tooltip>
      <Button appearance="subtle" icon={<ReplyAllIcon />} onClick={() => go(true)} aria-label={tr('Odpovedať všetkým')} title={tr('Odpovedať všetkým')} />
    </div>
  );
}

export function ReadingPane(props: {
  message?: MessageFull;
  loading: boolean;
  error?: string;
  color: string;
  onReply: () => void;
  onReplyAll: () => void;
  onForward: (mode?: 'inline' | 'attachment' | 'redirect') => void;
  /** téma Orbita: pole rýchlej odpovede pod správou → otvorí odpoveď s týmto textom */
  onQuickReply?: (text: string, all: boolean) => void;
  thread?: MessageSummary[];
  onOpenThread?: (m: MessageSummary) => void;
  categories?: Category[];
  onRemoveCategory?: (id: string) => void;
  onRespond?: (partstat: 'ACCEPTED' | 'TENTATIVE' | 'DECLINED') => Promise<{ ok: boolean; text: string } | void> | void;
  onBlockSender?: () => void;
  onPrint?: (pdf: boolean) => void;
  /** uložiť správu ako .eml (celá s prílohami) */
  onSaveEml?: () => void;
  onUnsubscribe?: () => void;
  onPopOut?: () => void;
  onAttachmentContext?: (index: number, x: number, y: number) => void;
  onDelete?: () => void;
  onArchive?: () => void;
  onToggleSeen?: () => void;
  onToggleFlag?: () => void;
  onTogglePin?: () => void;
  /** ďalšie akcie (⋯) – menu na súradniciach */
  onMore?: (x: number, y: number) => void;
  /** Gmail: štítky správy (priečinky konta pre „+ Štítok“) */
  gmail?: { folders: FolderInfo[]; onChanged: (removedCurrent: boolean) => void };
}) {
  const [preview, setPreview] = useState<{ src: string; name: string } | null>(null);
  const [showImages, setShowImages] = useState(false);
  const [showInline, setShowInline] = useState(false);
  const [attErr, setAttErr] = useState<string | null>(null);
  const [savedAll, setSavedAll] = useState<{ dir: string; count: number } | null>(null);
  useEffect(() => setSavedAll(null), [props.message?.uid, props.message?.folder]);
  const { guard, dialog: attGuard } = useAttachmentGuard();
  const m = props.message;
  const api = window.mailApi;
  // Pri načítaní ostáva viditeľná predchádzajúca správa (žiadne biele bliknutie), hore len pásik priebehu.
  if (props.loading && !props.message) return <section className="reading"><div className="progress" role="progressbar" aria-label={tr('Otváram správu')} /><div className="empty">{tr('Otváram správu…')}</div></section>;
  if (props.error) return <section className="reading"><div className="pane-error pad">⚠ {props.error}</div></section>;
  if (!m) return <section className="reading"><div className="empty">{tr('Vyber správu na čítanie')}</div></section>;
  const demo = m.accountId === 'demo';
  return (
    <section className="reading">
      {props.loading && <div className="progress" role="progressbar" aria-label={tr('Otváram správu')} />}
      <div className="read-actions" role="toolbar" aria-label={tr('Akcie so správou')}>
        <Button size="small" icon={<ReplyIcon />} onClick={props.onReply}>{tr('Odpovedať')}</Button>
        <Button size="small" icon={<ReplyAllIcon />} onClick={props.onReplyAll} aria-label={tr('Odpovedať všetkým')} title={tr('Odpovedať všetkým')} />
        <Menu positioning="below-start">
          <MenuTrigger disableButtonEnhancement>
            <Button size="small" icon={<ForwardIcon />} aria-label={tr('Poslať ďalej')} title={tr('Poslať ďalej (možnosti)')}>▾</Button>
          </MenuTrigger>
          <MenuPopover>
            <MenuList>
              <MenuItem icon={<ForwardIcon />} onClick={() => props.onForward('inline')}>{tr('Poslať ďalej')}</MenuItem>
              <MenuItem onClick={() => props.onForward('attachment')}>{tr('Poslať ďalej ako prílohu…')}</MenuItem>
              <MenuItem onClick={() => props.onForward('redirect')}>{tr('Poslať ďalej ako originál…')}</MenuItem>
            </MenuList>
          </MenuPopover>
        </Menu>
        <span className="ra-sep" />
        {props.onDelete && <Button size="small" appearance="subtle" icon={<DeleteIcon />} onClick={props.onDelete} title={tr('Odstrániť (Delete)')} aria-label={tr('Odstrániť')} />}
        {props.onArchive && <Button size="small" appearance="subtle" icon={<ArchiveIcon />} onClick={props.onArchive} title={tr('Archivovať')} aria-label={tr('Archivovať')} />}
        {props.onToggleSeen && (
          <Button size="small" appearance="subtle" icon={m.seen ? <MarkUnreadIcon /> : <MarkReadIcon />} onClick={props.onToggleSeen} title={m.seen ? tr('Označiť ako neprečítané (Ctrl+U)') : tr('Označiť ako prečítané (Ctrl+Q)')} aria-label={m.seen ? tr('Označiť ako neprečítané') : tr('Označiť ako prečítané')} />
        )}
        {props.onToggleFlag && (
          <Button size="small" appearance="subtle" className={m.flagged ? 'ra-on flag' : ''} icon={m.flagged ? <FlagFilledIcon /> : <FlagIcon />} onClick={props.onToggleFlag} title={m.flagged ? tr('Zrušiť vlajku') : tr('Označiť vlajkou (Insert)')} aria-label={m.flagged ? tr('Zrušiť vlajku') : tr('Označiť vlajkou')} aria-pressed={m.flagged} />
        )}
        {props.onTogglePin && (
          <Button size="small" appearance="subtle" className={!!m.keywords?.includes(PIN_KEYWORD) ? 'ra-on pin' : ''} icon={<PinIcon />} onClick={props.onTogglePin} title={!!m.keywords?.includes(PIN_KEYWORD) ? tr('Odopnúť') : tr('Pripnúť navrch')} aria-label={!!m.keywords?.includes(PIN_KEYWORD) ? tr('Odopnúť') : tr('Pripnúť navrch')} aria-pressed={!!m.keywords?.includes(PIN_KEYWORD)} />
        )}
        <span className="ra-sep" />
        {props.onPrint && <Button size="small" appearance="subtle" icon={<PrintIcon />} onClick={() => props.onPrint!(false)} title={tr('Tlačiť (Ctrl+P)')} aria-label={tr('Tlačiť')} />}
        {props.onPrint && <Button size="small" appearance="subtle" icon={<PdfIcon />} onClick={() => props.onPrint!(true)} title={tr('Uložiť ako PDF')} aria-label={tr('Uložiť ako PDF')} />}
        {props.onSaveEml && <Button size="small" appearance="subtle" icon={<EmlIcon />} onClick={props.onSaveEml} title={tr('Uložiť ako .eml (celá správa s prílohami)')} aria-label={tr('Uložiť správu ako .eml')} />}
        {props.onPopOut && <Button size="small" appearance="subtle" icon={<NewWindowSmallIcon />} onClick={props.onPopOut} title={tr('Otvoriť v samostatnom okne')} aria-label={tr('Otvoriť v samostatnom okne')} />}
        {props.onMore && <Button size="small" appearance="subtle" icon={<MoreIcon />} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); props.onMore!(r.left, r.bottom); }} title={tr('Ďalšie akcie')} aria-label={tr('Ďalšie akcie')} />}
        {!props.onMore && props.onBlockSender && <Button size="small" appearance="subtle" onClick={props.onBlockSender} title={tr('Pridať odosielateľa medzi blokovaných v Zimbre')}>{tr('Blokovať')}</Button>}
      </div>
      <h2 className="read-subject">{m.subject}</h2>
      <div className="read-head">
        <Avatar name={m.fromName || m.fromAddress} color={props.color} size={40} />
        <div className="read-meta">
          <div>
            <b>{m.fromName}</b> <span className="muted">&lt;{m.fromAddress}&gt;</span>
            {m.auth?.verified && !m.auth.warnings.length && (
              <span className="verified" title={tr('Server overil odosielateľa (SPF: {0}, DKIM: {1}, DMARC: {2})', m.auth.spf ?? '–', m.auth.dkim ?? '–', m.auth.dmarc ?? '–')}>
                <VerifiedIcon />{' '}{tr('overený')}
              </span>
            )}
          </div>
          <Recipients label={tr('Komu')} value={m.to} />
          {m.cc && <Recipients label={tr('Kópia')} value={m.cc} />}
          {(m.answered || m.keywords?.includes('$Forwarded')) && <RepliedBar m={m} />}
          <div className="muted read-date">{m.date ? new Date(m.date).toLocaleString(locale()) : ''}</div>
        </div>
      </div>
      {(() => {
        const mc = (props.categories ?? []).filter((c) => m.keywords?.includes(c.id));
        return mc.length ? (
          <div className="read-cats">
            {mc.map((c) => (
              <span key={c.id} className="cat-chip" style={{ background: `${c.color}22`, color: c.color, borderColor: `${c.color}55` }}>
                {c.name}
                {props.onRemoveCategory && (
                  <button className="cat-x" aria-label={tr('Odobrať kategóriu {0}', c.name)} onClick={() => props.onRemoveCategory!(c.id)}>×</button>
                )}
              </span>
            ))}
          </div>
        ) : null;
      })()}
      {props.gmail && !demo && <GmailLabels message={m} folders={props.gmail.folders} onChanged={props.gmail.onChanged} />}
      {props.onUnsubscribe && (
        <div className="unsub">{tr('Hromadná správa (newsletter).')}
          <Button size="small" appearance="transparent" onClick={props.onUnsubscribe}>{tr('Odhlásiť odber')}</Button>
        </div>
      )}
      {m.security && (
        <div className={`secbar ${m.security.decryptError || m.security.signatureValid === false ? 'bad' : 'good'}`}>
          {m.security.encrypted && (
            <span><LockSmallIcon /> {m.security.decryptError ? m.security.decryptError : tr('Zašifrovaná správa ({0})', m.security.encrypted === 'pgp' ? 'PGP' : 'S/MIME')}</span>
          )}
          {m.security.signed && (
            <span>
              {m.security.signatureValid
                ? tr('✓ Podpísal(a) {0}{1}', m.security.signer ?? tr('odosielateľ'), m.security.trusted === false ? tr(' – certifikát nie je od dôveryhodnej autority') : '')
                : tr('⚠ Podpis neplatný{0}', m.security.signatureNote ? `: ${m.security.signatureNote}` : '')}
            </span>
          )}
          {m.security.signatureValid && m.security.signatureNote && <span className="muted">{m.security.signatureNote}</span>}
        </div>
      )}
      {m.auth && m.auth.warnings.length > 0 && (
        <div className="phish">
          <div className="phish-head"><WarnIcon />{' '}{tr('Pozor, správa môže byť podvodná')}</div>
          <ul>{m.auth.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          <div className="small">{tr('Neklikajte na odkazy a neposielajte heslá ani platobné údaje, kým si odosielateľa neoveríte inou cestou.')}</div>
        </div>
      )}
      {m.invite && <InviteCard invite={m.invite} keywords={m.keywords} onRespond={props.onRespond} />}
      {props.thread && props.thread.length > 1 && (
        <details className="thread-box">
          <summary>{tr('Konverzácia:')}{' '}{props.thread.length}{' '}{tr('správ')}</summary>
          {props.thread.map((t) => {
            const cur = t.uid === m.uid && t.folder === m.folder;
            return (
              <button key={`${t.folder}/${t.uid}`} className={`thread-item ${cur ? 'current' : ''}`} disabled={cur} onClick={() => props.onOpenThread?.(t)}>
                <span className="grow">{t.fromName || t.fromAddress}</span>
                <span className="muted small">{t.folder === 'INBOX' ? tr('Doručená pošta') : t.folder}</span>
                <span className="muted small">{fmtDate(t.date)}</span>
              </button>
            );
          })}
        </details>
      )}
      {(() => {
        const list = m.attachments.map((a, pos) => ({ a, pos, i: a.index ?? pos }));
        const real = list.filter((x) => !x.a.inline);
        const inl = list.filter((x) => x.a.inline);
        const chip = ({ a, pos, i }: (typeof list)[number]) => (
            <span
              key={pos}
              className={`attachment ${a.inline ? 'inline-img' : ''}`}
              title={a.inline ? tr('Obrázok z textu správy (napr. logo v podpise)') : undefined}
              onContextMenu={(e) => {
                if (!props.onAttachmentContext || demo) return;
                e.preventDefault();
                props.onAttachmentContext(i, e.clientX, e.clientY);
              }}
            >
              <span className="attachment-name" title={tr('{0} – otvorí sa tlačidlom Náhľad', a.filename)}>
                <AttachIcon /> <span className="attachment-fn">{a.filename}</span> <span className="muted">({Math.ceil(a.size / 1024)}{' '}{tr('kB)')}</span>
              </span>
              <Button
                size="small"
                appearance="transparent"
                icon={<PreviewSmallIcon />}
                disabled={demo}
                title={tr('Náhľad: obrázky priamo tu, PDF v okne náhľadu, Office v nainštalovanom programe')}
                onClick={() =>
                  guard(
                    a.filename,
                    async () => {
                      const r = await api?.previewAttachment(m.accountId, m.folder, m.uid, i);
                      if (r?.ok && r.data.kind === 'image' && r.data.src) setPreview({ src: r.data.src, name: r.data.filename });
                      else if (r && !r.ok) setAttErr(r.error);
                    },
                    () => void api?.saveAttachment(m.accountId, m.folder, m.uid, i),
                  )
                }
              >{tr('Náhľad')}
              </Button>
              <Button size="small" appearance="transparent" icon={<SaveSmallIcon />} disabled={demo} title={tr('Uložiť na disk (nič sa nespustí)')} onClick={() => void api?.saveAttachment(m.accountId, m.folder, m.uid, i)}>{tr('Uložiť')}
              </Button>
            </span>
        );
        return (
          <>
            {real.length > 1 && (
              <div className="att-all">
                <Button
                  size="small"
                  appearance="subtle"
                  icon={<SaveSmallIcon />}
                  disabled={demo}
                  onClick={async () => {
                    setSavedAll(null);
                    const r = await api?.saveAllAttachments(m.accountId, m.folder, m.uid, real.map((x) => x.i));
                    if (r?.ok && r.data) setSavedAll(r.data);
                    else if (r && !r.ok) setAttErr(r.error);
                  }}
                >{tr('Uložiť všetky (')}{real.length})
                </Button>
                {savedAll && (
                  <span className="muted small">{tr('Uložené:')}{' '}{savedAll.count}{' '}{tr('do')}{' '}{savedAll.dir}{' '}
                    <button className="link" onClick={() => void api?.openFolder(savedAll.dir)}>{tr('Otvoriť priečinok')}
                    </button>
                  </span>
                )}
              </div>
            )}
            {real.length > 0 && <div className={`attachments ${real.length > 4 ? 'many' : ''}`} aria-label={tr('Prílohy')}>{real.map(chip)}</div>}
            {inl.length > 0 && (
              <div className={`inline-imgs ${showInline ? 'open' : ''}`}>
                <button className="link inline-toggle" onClick={() => setShowInline(!showInline)} aria-expanded={showInline}>
                  {showInline ? '▾' : '▸'} {tr('Obrázky z textu správy: {0} (logo v podpise a pod.) – nie sú to prílohy', inl.length)}
                </button>
                {showInline && <div className="inline-list">{inl.map(chip)}</div>}
              </div>
            )}
          </>
        );
      })()}
      {m.html && !showImages && (
        <div className="images-bar">{tr('Vzdialené obrázky sú zablokované kvôli súkromiu.')}{' '}<Button size="small" appearance="transparent" onClick={() => setShowImages(true)}>{tr('Zobraziť obrázky')}</Button>
        </div>
      )}
      {attGuard}
      {attErr && (
        <div className="att-err" role="alert">
          ⛔ {attErr} <Button size="small" appearance="transparent" onClick={() => setAttErr(null)}>{tr('Zavrieť')}</Button>
        </div>
      )}
      {preview && (
        <div className="att-preview" onClick={() => setPreview(null)} role="dialog" aria-label={tr('Náhľad {0}', preview.name)}>
          <div className="att-preview-bar">{preview.name} <span className="muted">{tr('– kliknutím zavrieť')}</span></div>
          <img src={preview.src} alt={preview.name} />
        </div>
      )}
      <div className="read-body">{m.html ? <HtmlBody html={m.html} showImages={showImages} /> : <pre className="plain">{m.text}</pre>}</div>
      {props.onQuickReply && <QuickReply key={`${m.accountId}/${m.folder}/${m.uid}`} name={m.fromName || m.fromAddress} onGo={props.onQuickReply} />}
    </section>
  );
}

/** „Meno" <adresa>, adresa, … → zoznam (čiarky v úvodzovkách sa nedelia) */
export function splitAddresses(s: string): { name: string; email: string }[] {
  const out: { name: string; email: string }[] = [];
  let cur = '';
  let q = false;
  let angle = false;
  for (const ch of s + ',') {
    if (ch === '"') q = !q;
    else if (ch === '<' && !q) angle = true;
    else if (ch === '>' && !q) angle = false;
    if ((ch === ',' || ch === ';') && !q && !angle) {
      const t = cur.trim();
      cur = '';
      if (!t) continue;
      const m = /^(.*?)\s*<([^>]+)>$/.exec(t);
      const name = (m ? m[1]! : '').replace(/^"|"$/g, '').trim();
      const email = (m ? m[2]! : t).trim();
      out.push({ name: name && name !== email ? name : '', email });
    } else cur += ch;
  }
  return out;
}

/** Príjemcovia v hlavičke otvorenej správy: pri veľa adresátoch (hromadné pozvánky na Teams a pod.)
    len prví traja menom + „a ďalších N“, po rozbalení všetci v obmedzenej výške s posuvníkom. */
function Recipients(props: { label: string; value: string }) {
  const [open, setOpen] = useState(false);
  const list = useMemo(() => splitAddresses(props.value), [props.value]);
  const LIMIT = 3;
  if (!list.length) return null;
  const many = list.length > LIMIT + 2; // pri 4–5 adresátoch sa ukážu všetci
  const shown = open || !many ? list : list.slice(0, LIMIT);
  const rest = list.length - LIMIT;
  return (
    <div className={`muted read-rcpt ${open && many ? 'open' : ''}`}>
      <span className="read-rcpt-label">{props.label}:</span>{' '}
      {open && many && (
        <button className="link read-rcpt-more" onClick={() => setOpen(false)}>{tr('skryť (')}{list.length})
        </button>
      )}
      <span className="read-rcpt-list">
        {shown.map((a, i) => (
          <span key={i} className="read-rcpt-item" title={a.name ? `${a.name} <${a.email}>` : a.email}>
            {/* adresa sa ukáže vždy, okrem zbaleného dlhého zoznamu (tam len mená, adresa v tooltipe) */}
            {a.name && a.name !== a.email && (open || !many) ? (
              <>
                {a.name} <span className="read-rcpt-addr">&lt;{a.email}&gt;</span>
              </>
            ) : (
              a.name || a.email
            )}
            {i < shown.length - 1 ? '; ' : ''}
          </span>
        ))}
        {many && !open && (
          <button className="link read-rcpt-more" onClick={() => setOpen(true)} title={tr('Zobraziť všetkých adresátov')}>
            {tr(' a ďalší ({0})', rest)}
          </button>
        )}
      </span>
    </div>
  );
}


/** Pruh „Odpovedali ste … / Preposlané …“ v otvorenej správe – dátum a odkaz podľa správy v Odoslaných. */
function RepliedBar(props: { m: MessageFull }) {
  const { m } = props;
  const [info, setInfo] = useState<ReplyInfo[] | null>(null);
  useEffect(() => {
    setInfo(null);
    // hľadá sa len pri správach so značkou odpovedané / preposlané – inak by sa pri každom otvorení prehľadávali Odoslané
    const marked = m.answered || (m.keywords ?? []).some((k) => k.toLowerCase() === '$forwarded');
    if (!m.messageId || !marked) return setInfo([]);
    let alive = true;
    void window.mailApi?.replyInfo(m.accountId, m.messageId).then((r) => alive && setInfo(r.ok ? r.data : []));
    return () => {
      alive = false;
    };
  }, [m.accountId, m.messageId, m.answered, (m.keywords ?? []).join(" ")]);
  const when = (iso: string | null) =>
    iso ? tr('{0} o {1}', new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' }), new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })) : '';
  const open = (r: ReplyInfo) => void window.mailApi?.messageWindow(m.accountId, r.folder, r.uid);
  const replies = info?.filter((r) => r.kind === 'reply') ?? [];
  const fwds = info?.filter((r) => r.kind === 'forward') ?? [];
  const lastReply = replies[replies.length - 1];
  const lastFwd = fwds[fwds.length - 1];
  const fwdFlag = m.keywords?.includes('$Forwarded');
  return (
    <div className="replied-bars">
      {(m.answered || replies.length > 0) && (
        <div className="replied-bar rep">
          <ReplyTinyIcon />
          <span className="grow">
            {lastReply ? tr('Odpovedali ste {0}', when(lastReply.date)) : tr('Na túto správu ste odpovedali')}
            {replies.length > 1 ? tr(' (odpovedí: {0})', replies.length) : ''}
          </span>
          {lastReply && (
            <button type="button" className="linklike" onClick={() => open(lastReply)}>{tr('Zobraziť odpoveď')}
            </button>
          )}
        </div>
      )}
      {(fwdFlag || fwds.length > 0) && (
        <div className="replied-bar fwd">
          <ForwardTinyIcon />
          <span className="grow">
            {lastFwd ? tr('Preposlané {0}{1}', when(lastFwd.date), lastFwd.to ? ` · ${lastFwd.to}` : '') : tr('Táto správa bola preposlaná')}
            {fwds.length > 1 ? ` (${fwds.length}×)` : ''}
          </span>
          {lastFwd && (
            <button type="button" className="linklike" onClick={() => open(lastFwd)}>{tr('Zobraziť')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
