// Konto Microsoft 365: vložený Outlook na webe ako celé okno, s kartami.
// Office aplikácie otvorené z Outlooku (prepínač aplikácií) alebo z pása modulov idú do kariet, nie do nových okien.
import { Button, Tooltip } from '@fluentui/react-components';
import { accountPartition, type M365Account } from '../../core/account';
import { BackIcon, CloseSmallIcon, LockIcon, OpenOutsideIcon, PanelIcon, ReloadIcon, SettingsIcon } from '../icons';
import type { M365Module } from './Shell';
import { useEffect, useRef, useState } from 'react';
import { WebSlot, type WebSlotHandle } from './WebSlot';

import { tr } from '../../core/i18n';
export interface WebTab {
  key: string;
  title: string;
  url: string;
  module?: M365Module;
}

export interface TabsState {
  tabs: WebTab[];
  active: string;
  /** poradie kariet v lište (kľúče); webové stránky ostávajú v DOM v pôvodnom poradí – presun <webview> v DOM by stránku znova načítal */
  order?: string[];
}

export const baseKey = (accountId: string) => `acc-${accountId}`;

/** Adresy webových aplikácií pre firemné (office) a osobné (live) kontá. */
export function moduleUrl(m: M365Module, host: 'office' | 'live' | 'web' = 'office', webUrl?: string): string {
  if (host === 'web') return webUrl || 'about:blank';
  const o = host === 'office';
  switch (m) {
    case 'mail': return o ? 'https://outlook.office.com/mail/' : 'https://outlook.live.com/mail/';
    case 'calendar': return o ? 'https://outlook.office.com/calendar/' : 'https://outlook.live.com/calendar/';
    case 'people': return o ? 'https://outlook.office.com/people/' : 'https://outlook.live.com/people/';
    case 'todo': return o ? 'https://to-do.office.com/tasks/' : 'https://to-do.live.com/tasks/';
    case 'teams': return o ? 'https://teams.microsoft.com/' : 'https://teams.live.com/';
    case 'onedrive': return o ? 'https://www.office.com/launch/onedrive?auth=2' : 'https://onedrive.live.com/';
    // auth=2 = pracovné/školské konto, auth=1 = osobné konto Microsoft
    case 'word': return `https://www.office.com/launch/word?auth=${o ? 2 : 1}`;
    case 'excel': return `https://www.office.com/launch/excel?auth=${o ? 2 : 1}`;
    case 'powerpoint': return `https://www.office.com/launch/powerpoint?auth=${o ? 2 : 1}`;
    case 'copilot': return o ? 'https://m365.cloud.microsoft/chat' : 'https://copilot.microsoft.com/';
    case 'planner': return 'https://tasks.office.com/'; // klasický Planner, len firemné kontá
    case 'sharepoint': return 'https://www.office.com/launch/sharepoint?auth=2';
    case 'onenote': return o ? 'https://www.office.com/launch/onenote?auth=2' : 'https://www.onenote.com/notebooks';
    case 'forms': return 'https://forms.office.com/';
    case 'loop': return 'https://loop.cloud.microsoft/';
  }
}

export const MODULE_TITLES: Record<M365Module, string> = {
  loop: 'Loop',
  mail: 'Outlook', calendar: tr('Kalendár'), people: tr('Ľudia'), todo: 'To Do', teams: 'Teams', onedrive: 'OneDrive',
  word: 'Word', excel: 'Excel', powerpoint: 'PowerPoint', copilot: 'Copilot', planner: 'Planner', sharepoint: 'SharePoint',
  onenote: 'OneNote', forms: 'Forms',
};

export function initialTabs(acc: M365Account): TabsState {
  const key = baseKey(acc.id);
  return { tabs: [{ key, title: acc.host === 'web' ? 'Webmail' : 'Outlook', url: moduleUrl('mail', acc.host, acc.webUrl), module: 'mail' }], active: key };
}

/** Pekný názov karty z titulku stránky („Pošta – Ján Novák – Outlook“ → „Pošta“). */
export function tabTitle(raw: string, fallback: string) {
  const t = raw.split(/\s[-–|]\s/)[0]?.trim();
  if (!t || /^(about:|https?:)/.test(t)) return fallback;
  return t.length > 26 ? `${t.slice(0, 25)}…` : t;
}

export function M365View(props: {
  account: M365Account;
  state: TabsState;
  color: string;
  /** konto je práve vybraté (inak ostáva načítané, len skryté) */
  visible: boolean;
  onActivate: (key: string) => void;
  onReorder?: (order: string[]) => void;
  onClose: (key: string) => void;
  onTitle: (key: string, title: string) => void;
  onEditAccount: () => void;
  /** počet neprečítaných v Doručenej pošte vloženého Outlooku */
  onUnread?: (n: number) => void;
  /** téma Orbita: jeden riadok – konto, karty, Späť/Obnoviť, adresa s certifikátom, Otvoriť v Edge, pravý panel */
  orbita?: { header: React.ReactNode; rightOpen: boolean; onToggleRight: () => void };
}) {
  const api = window.mailApi;
  const { account, state } = props;
  const partition = accountPartition(account.id);
  const active = state.tabs.find((t) => t.key === state.active) ?? state.tabs[0]!;
  const slots = useRef(new Map<string, WebSlotHandle>());
  const cur = () => slots.current.get(active.key);
  const [curUrl, setCurUrl] = useState(active.url);
  useEffect(() => {
    const t = window.setInterval(() => setCurUrl(cur()?.url() ?? active.url), 3000);
    return () => window.clearInterval(t);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const isDoc = /sharepoint\.com|onedrive|:[wxp]:\/|Doc\.aspx|\.(docx?|xlsx?|pptx?)(\?|$)/i.test(curUrl) && !/outlook\./i.test(curUrl);

  // počet neprečítaných z Outlooku na webe (priečinok Doručená pošta v strome priečinkov)
  const onUnread = useRef(props.onUnread);
  onUnread.current = props.onUnread;
  useEffect(() => {
    const first = state.tabs[0];
    if (!first) return;
    const js = `(() => {
      const items = [...document.querySelectorAll('[role="treeitem"]')];
      const inbox = items.find((e) => /^(Doručená pošta|Doručené|Inbox|Posteingang|Doručená)/i.test((e.getAttribute('aria-label') || e.textContent || '').trim()));
      if (!inbox) { const m = /\((\d+)\)/.exec(document.title); return m ? Number(m[1]) : -1; }
      const label = inbox.getAttribute('aria-label') || '';
      const m = /(\d+)\s*(neprečítan|unread|ungelesen)/i.exec(label) || /(\d+)/.exec(inbox.textContent || '');
      return m ? Number(m[1]) : 0;
    })()`;
    const run = async () => {
      const n = await slots.current.get(first.key)?.exec<number>(js);
      if (typeof n === 'number' && n >= 0) onUnread.current?.(n);
    };
    const t = window.setInterval(() => void run(), 30_000);
    const t0 = window.setTimeout(() => void run(), 8000);
    return () => {
      window.clearInterval(t);
      window.clearTimeout(t0);
    };
  }, [state.tabs[0]?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // karty v poradí lišty; prvá (hlavná) je vždy prvá
  const ordered = (() => {
    const [home, ...rest] = state.tabs;
    if (!home) return state.tabs;
    const idx = new Map((state.order ?? []).map((k, i) => [k, i]));
    const sorted = [...rest].sort((a, b) => (idx.get(a.key) ?? 1e9) - (idx.get(b.key) ?? 1e9));
    return [home, ...sorted];
  })();
  const moveTab = (key: string, toKey: string | null, d = 0) => {
    const keys = ordered.slice(1).map((t) => t.key);
    const from = keys.indexOf(key);
    if (from < 0) return;
    keys.splice(from, 1);
    let to = toKey === null ? from + d : keys.indexOf(toKey) + (d > 0 ? 1 : 0);
    if (toKey === null) to = Math.max(0, Math.min(keys.length, to));
    else if (to < 0) to = 0;
    keys.splice(to, 0, key);
    props.onReorder?.(keys);
  };
  const [dragTab, setDragTab] = useState<string | null>(null);
  const [menuFor, setMenuFor] = useState<{ key: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', close);
    };
  }, [menuFor]);
  const toEdge = (key: string, end: boolean) => {
    const keys = ordered.slice(1).map((t) => t.key).filter((k) => k !== key);
    props.onReorder?.(end ? [...keys, key] : [key, ...keys]);
  };
  const [dropAt, setDropAt] = useState<{ key: string; after: boolean } | null>(null);

  return (
    <section className={`m365 ${props.visible ? '' : 'm365-hidden'}`} aria-hidden={!props.visible}>
      <div className={`m365-bar ${props.orbita ? 'ob-m365-bar' : ''}`}>
        {props.orbita && <div className="ob-m365-head">{props.orbita.header}</div>}
        <div className="m365-tabs" role="tablist" aria-label={tr('Karty konta')}>
          {ordered.map((t, i) => {
            const on = t.key === active.key;
            const movable = i > 0 && !!props.onReorder;
            const mark = dropAt?.key === t.key ? (dropAt.after ? 'drop-after' : 'drop-before') : '';
            return (
              <div
                key={t.key}
                className={`m365-tab ${on ? 'on' : ''} ${dragTab === t.key ? 'dragging' : ''} ${mark}`}
                style={on ? { boxShadow: `inset 0 -2px 0 ${props.color}` } : undefined}
                draggable={movable}
                onDragStart={(e) => {
                  if (!movable) return;
                  e.dataTransfer.setData('text/x-m365-tab', t.key);
                  e.dataTransfer.effectAllowed = 'move';
                  setDragTab(t.key);
                }}
                onDragOver={(e) => {
                  if (!dragTab || i === 0) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  setDropAt({ key: t.key, after: e.clientX > r.left + r.width / 2 });
                }}
                onDragLeave={() => setDropAt((x) => (x?.key === t.key ? null : x))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragTab && dropAt && dragTab !== t.key) moveTab(dragTab, t.key, dropAt.after ? 1 : -1);
                  setDragTab(null);
                  setDropAt(null);
                }}
                onDragEnd={() => {
                  setDragTab(null);
                  setDropAt(null);
                }}
              >
                <button
                  role="tab"
                  aria-selected={on}
                  className="m365-tab-btn"
                  onClick={() => props.onActivate(t.key)}
                  title={movable ? tr('{0}\nPresunúť: potiahni myšou alebo Ctrl+Shift+← / →', t.url) : t.url}
                  onKeyDown={(e) => {
                    if (movable && e.ctrlKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                      e.preventDefault();
                      moveTab(t.key, null, e.key === 'ArrowLeft' ? -1 : 1);
                    }
                  }}
                  onContextMenu={(e) => {
                    if (!movable) return;
                    e.preventDefault();
                    setMenuFor({ key: t.key, x: e.clientX, y: e.clientY });
                  }}
                >
                  {t.title}
                </button>
                {i > 0 && (
                  <button className="m365-tab-x" aria-label={tr('Zavrieť kartu {0}', t.title)} onClick={() => props.onClose(t.key)}>
                    <CloseSmallIcon />
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {menuFor && (
          <div className="m365-tabmenu" role="menu" style={{ left: menuFor.x, top: menuFor.y }} onMouseDown={(e) => e.stopPropagation()}>
            {(
              [
                [tr('Presunúť vľavo'), () => moveTab(menuFor.key, null, -1)],
                [tr('Presunúť vpravo'), () => moveTab(menuFor.key, null, 1)],
                [tr('Presunúť na začiatok'), () => toEdge(menuFor.key, false)],
                [tr('Presunúť na koniec'), () => toEdge(menuFor.key, true)],
                [tr('Zavrieť kartu'), () => props.onClose(menuFor.key)],
              ] as [string, () => void][]
            ).map(([label, fn]) => (
              <button
                key={label}
                role="menuitem"
                onClick={() => {
                  fn();
                  setMenuFor(null);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="m365-tools">
          <Tooltip content={tr('Späť')} relationship="label">
            <Button size="small" appearance="subtle" icon={<BackIcon />} onClick={() => cur()?.back()} aria-label={tr('Späť')} />
          </Tooltip>
          <Tooltip content={tr('Obnoviť stránku')} relationship="label">
            <Button size="small" appearance="subtle" icon={<ReloadIcon />} onClick={() => cur()?.reload()} aria-label={tr('Obnoviť')} />
          </Tooltip>
          {props.orbita && (() => {
            let host = '';
            let https = false;
            try {
              const u = new URL(curUrl);
              host = u.host;
              https = u.protocol === 'https:';
            } catch {
              /* adresa sa ešte nenačítala */
            }
            const own = account.host === 'web' && !!account.webIgnoreCert;
            return (
              <div className={`ob-addr ${own ? 'own' : https ? 'ok' : 'warn'}`} title={curUrl}>
                <LockIcon />
                <span className="ob-addr-host">{host}</span>
                <span className="ob-addr-cert">{own ? tr('vlastný certifikát – dôverovaný') : https ? tr('zabezpečené') : tr('nezabezpečené')}</span>
              </div>
            );
          })()}
          {props.orbita && account.host === 'web' && account.webUser && account.webAutoLogin && <span className="ob-autologin">{tr('Prihlasuje sa automaticky')}</span>}
          <Tooltip content={tr('Otvoriť túto stránku v Edge')} relationship="label">
            <Button size="small" appearance={props.orbita ? 'outline' : 'subtle'} icon={<OpenOutsideIcon />} onClick={() => api?.webOpenOutside(cur()?.url() ?? active.url)}>
              {props.orbita ? tr('Otvoriť v Edge') : 'Edge'}
            </Button>
          </Tooltip>
          {isDoc && (
            <Tooltip content={tr('Otvoriť tento dokument v nainštalovanom Office (Word, Excel, PowerPoint)')} relationship="label">
              <Button size="small" appearance="subtle" onClick={() => void api?.openInOffice(curUrl)}>{tr('Otvoriť v Office')}</Button>
            </Tooltip>
          )}
          <Tooltip content={tr('Nastavenia konta')} relationship="label">
            <Button size="small" appearance="subtle" icon={<SettingsIcon />} onClick={props.onEditAccount} aria-label={tr('Nastavenia konta')} />
          </Tooltip>
          {props.orbita && (
            <Tooltip content={props.orbita.rightOpen ? tr('Skryť pravý panel') : tr('Pravý panel: weby a programy')} relationship="label">
              <Button size="small" appearance={props.orbita.rightOpen ? 'secondary' : 'subtle'} icon={<PanelIcon />} onClick={props.orbita.onToggleRight} aria-pressed={props.orbita.rightOpen} aria-label={tr('Pravý panel')} />
            </Tooltip>
          )}
        </div>
      </div>
      <div className="m365-webs">
        {state.tabs.map((t) => (
          <WebSlot
            key={t.key}
            ref={(h) => {
              if (h) slots.current.set(t.key, h);
              else slots.current.delete(t.key);
            }}
            url={t.url}
            partition={partition}
            visible={t.key === active.key}
            onTitle={(title) => props.onTitle(t.key, title)}
            className="m365-web"
          />
        ))}
      </div>
    </section>
  );
}
