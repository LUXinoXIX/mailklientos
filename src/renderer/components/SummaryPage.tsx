// Úvodná stránka „Súhrn“ (ako úvodná stránka Thunderbirdu): kontá s neprečítanými, dnešné stretnutia,
// úlohy, správy s vlajkou/pripnuté a upozornenia. Vlastné pozadie (vstavané tapety alebo obrázok),
// bloky s nastaviteľnou priehľadnosťou a rozmazaním, aby boli čitateľné na farebnom pozadí.
import { Button, Checkbox, Radio, RadioGroup, Slider } from '@fluentui/react-components';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AccountPublic } from '../../core/account';
import type { MessageSummary, OutboxItem, WeatherData, WeatherPlace } from '../../core/api';
import type { CalEvent } from '../../core/ical';
import { findMeeting, MEETING_LABEL } from '../../core/meeting';
import type { SummarySettings, SummaryTile, Task } from '../../core/settings';
import { loadFeed, type Feed } from '../rss';

import { tr, locale } from '../../core/i18n';
export const SUMMARY = '__summary__';

const TILE_LABEL: Record<SummaryTile, string> = {
  accounts: tr('Kontá'),
  today: tr('Dnes a zajtra'),
  tasks: tr('Úlohy'),
  flagged: tr('S vlajkou a pripnuté'),
  notice: tr('Treba si všimnúť'),
  feeds: tr('Kalendár z odkazu'),
  news: tr('Správy'),
  weather: tr('Počasie'),
};
const DEFAULT_TILES: { id: SummaryTile; on: boolean; title?: string }[] = (['weather', 'accounts', 'today', 'tasks', 'flagged', 'notice', 'feeds', 'news'] as SummaryTile[]).map((id) => ({ id, on: id !== 'feeds' && id !== 'news' && id !== 'weather' }));

// Vstavané tapety – vlastné jednoduché kresby (vlny), žiadne cudzie obrázky.
const WALLS: Record<string, { name: string; dark: boolean; bg: [string, string, string]; waves: [string, string, string] }> = {
  sonoma: { name: 'Sonoma', dark: false, bg: ['#3b5bdb', '#7b5bd6', '#e8590c'], waves: ['#ffd43b', '#f76707', '#4dabf7'] },
  sunset: { name: tr('Západ slnka'), dark: false, bg: ['#ff922b', '#e64980', '#5f3dc4'], waves: ['#ffe066', '#f03e3e', '#ff8787'] },
  sage: { name: tr('Šalvia'), dark: false, bg: ['#d8e6df', '#8fb5a6', '#2f6f5e'], waves: ['#f1f5f2', '#6f9b8d', '#c3d9cf'] },
  ocean: { name: tr('Oceán'), dark: false, bg: ['#a5d8ff', '#339af0', '#1864ab'], waves: ['#e7f5ff', '#74c0fc', '#1c7ed6'] },
  night: { name: tr('Noc'), dark: true, bg: ['#0b1026', '#1e2a6b', '#3b2c7a'], waves: ['#4263eb', '#7048e8', '#1c7ed6'] },
  plain: { name: tr('Bez obrázka'), dark: false, bg: ['#eef1f4', '#eef1f4', '#e3e6ea'], waves: ['#e3e6ea', '#dde1e6', '#e9ecef'] },
};

function Wallpaper({ id }: { id: string }) {
  const w = WALLS[id] ?? WALLS.sonoma!;
  return (
    <svg className="sum-wall" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id={`sw-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={w.bg[0]} />
          <stop offset=".5" stopColor={w.bg[1]} />
          <stop offset="1" stopColor={w.bg[2]} />
        </linearGradient>
      </defs>
      <rect width="1600" height="1000" fill={`url(#sw-${id})`} />
      <path d="M0 640 C320 470 600 810 940 640 S1440 450 1600 560 L1600 1000 L0 1000Z" fill={w.waves[0]} opacity=".55" />
      <path d="M0 770 C380 640 660 940 1040 770 S1460 690 1600 750 L1600 1000 L0 1000Z" fill={w.waves[1]} opacity=".6" />
      <path d="M0 300 C400 130 720 450 1120 260 S1520 170 1600 230 L1600 0 L0 0Z" fill={w.waves[2]} opacity=".45" />
    </svg>
  );
}

function greeting(d: Date) {
  const h = d.getHours();
  return h < 5 ? tr('Dobrú noc') : h < 9 ? tr('Dobré ráno') : h < 12 ? tr('Dobré dopoludnie') : h < 18 ? tr('Dobré popoludnie') : h < 22 ? tr('Dobrý večer') : tr('Dobrú noc');
}
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Zmenší obrázok na max. 2560 px (JPEG) a zistí, či je tmavý (podľa priemerného jasu). */
async function prepareImage(file: File): Promise<{ url: string; dark: boolean }> {
  const src = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error(tr('Obrázok sa nepodarilo načítať.')));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error(tr('Súbor nie je obrázok.')));
    i.src = src;
  });
  const k = Math.min(1, 2560 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  const x = c.getContext('2d')!;
  x.drawImage(img, 0, 0, c.width, c.height);
  const s = document.createElement('canvas');
  s.width = s.height = 32;
  const sx = s.getContext('2d')!;
  sx.drawImage(c, 0, 0, 32, 32);
  const px = sx.getImageData(0, 0, 32, 32).data;
  let lum = 0;
  for (let i = 0; i < px.length; i += 4) lum += 0.2126 * px[i]! + 0.7152 * px[i + 1]! + 0.0722 * px[i + 2]!;
  return { url: c.toDataURL('image/jpeg', 0.85), dark: lum / (px.length / 4) < 120 };
}

export function SummaryPage(props: {
  accounts: AccountPublic[];
  unread: Record<string, number>;
  colorOf: (id: string) => string;
  /** IMAP kontá s kalendárom */
  calendarAccounts: { id: string; name: string }[];
  tasks: Task[];
  quota: Record<string, { used: number; limit: number } | null>;
  settings: SummarySettings;
  onSettings: (s: SummarySettings) => void;
  onOpenAccount: (id: string) => void;
  onOpenMessage: (m: MessageSummary) => void;
  onOpenTasks: () => void;
  onToggleTask: (t: Task) => void;
  onOpenCalendar: (accountId: string) => void;
  /** úplne vypnúť Súhrn (zapína sa späť v ozubenom kolieske) */
  onDisable: () => void;
  /** téma Orbita: bez tapety, farby z témy, veľké čísla hore */
  orbita?: { dark: boolean };
}) {
  const api = window.mailApi;
  const s = props.settings;
  const [edit, setEdit] = useState(false);
  const [dragOver, setDragOver] = useState<SummaryTile | null>(null);
  const [appVer, setAppVer] = useState('');
  useEffect(() => {
    void window.mailApi?.appInfo().then((r) => r.ok && setAppVer(r.data.version));
  }, []);
  const [now, setNow] = useState(() => new Date());
  const [events, setEvents] = useState<(CalEvent & { accountId: string })[] | null>(null);
  const [flagged, setFlagged] = useState<MessageSummary[] | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [imgErr, setImgErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const [feedData, setFeedData] = useState<Record<string, { list?: CalEvent[]; error?: string }>>({});
  const [feedForm, setFeedForm] = useState({ url: '', name: '', count: 5 });
  // správy z RSS
  const news = s.news ?? [];
  const [newsData, setNewsData] = useState<Record<string, { feed?: Feed; error?: string }>>({});
  const [newsForm, setNewsForm] = useState({ url: '', name: '', count: 5 });
  // počasie (Open-Meteo)
  const [wx, setWx] = useState<{ data?: WeatherData; error?: string } | null>(null);
  const [wxQ, setWxQ] = useState('');
  const [wxRes, setWxRes] = useState<WeatherPlace[] | null>(null);
  const place = props.settings.weather;
  const wxOn = (props.settings.tiles ?? []).some((t) => t.id === 'weather' && t.on);
  useEffect(() => {
    if (!place || !wxOn || !window.mailApi) return;
    const load = () => void window.mailApi!.weatherForecast(place.lat, place.lon).then((r) => setWx(r.ok ? { data: r.data } : { error: r.error }));
    load();
    const t = window.setInterval(load, 30 * 60_000);
    return () => window.clearInterval(t);
  }, [place?.lat, place?.lon, wxOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const newsKey = news.map((n) => n.url).join(',');
  useEffect(() => {
    if (!news.length) return;
    let alive = true;
    const load = () => {
      for (const n of news) void loadFeed(n.url).then((feed) => alive && setNewsData((d) => ({ ...d, [n.id]: { feed } }))).catch((e) => alive && setNewsData((d) => ({ ...d, [n.id]: { error: (e as Error).message } })));
    };
    load();
    const t = window.setInterval(load, 20 * 60_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [newsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const feeds = s.feeds ?? [];
  // kalendáre z odkazu na celú šírku: každý vo vlastnom stĺpci, vždy pod ostatnými dlaždicami
  const wideFeeds = !!s.feedsWide && feeds.length > 0 && (s.tiles ?? []).find((t) => t.id === 'feeds')?.on !== false;
  const feedKey = feeds.map((f) => `${f.url}|${f.count}`).join(',');
  useEffect(() => {
    if (!api || !feeds.length) return;
    let alive = true;
    for (const f of feeds)
      void api.icsUpcoming(f.url, f.count).then((r) => alive && setFeedData((d) => ({ ...d, [f.id]: r.ok ? { list: r.data } : { error: r.error } })));
    return () => {
      alive = false;
    };
  }, [api, feedKey, dayKey(now)]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const today = dayKey(now);
  const calKey = props.calendarAccounts.map((a) => a.id).join(',');
  useEffect(() => {
    if (!api) return;
    let alive = true;
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const to = new Date(from.getTime() + 2 * 86400000);
    void Promise.all(props.calendarAccounts.map((a) => api.calEvents(a.id, [], from.toISOString(), to.toISOString()).then((r) => (r.ok ? r.data.map((e) => ({ ...e, accountId: a.id })) : [])))).then(
      (rs) => {
        if (!alive) return;
        // ten istý kalendár zdieľaný vo viacerých kontách → udalosť len raz
        const seen = new Set<string>();
        setEvents(rs.flat().filter((e) => {
          const k = `${e.uid}|${e.start}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        }).sort((a, b) => a.start.localeCompare(b.start)));
      },
    );
    void api.flaggedAll(8).then((r) => alive && setFlagged(r.ok ? r.data : []));
    void api.outboxList().then((r) => alive && r.ok && setOutbox(r.data));
    return () => {
      alive = false;
    };
  }, [api, calKey, today]); // eslint-disable-line react-hooks/exhaustive-deps

  const tiles = useMemo(() => {
    const t = s.tiles ?? DEFAULT_TILES;
    return [...t, ...DEFAULT_TILES.filter((d) => !t.some((x) => x.id === d.id))];
  }, [s.tiles]);
  const ob = props.orbita;
  // Orbita: pozadie len ak si ho používateľ zvolí (vlastné nastavenie, aby sa nezapla stará tapeta)
  const obWall = ob ? s.orbitaWall ?? 'none' : null;
  const wallOn = !ob || obWall !== 'none';
  const wallId = ob ? obWall! : s.wallpaper ?? 'sonoma';
  const custom = wallId === 'custom' && s.customImage;
  const wallDark = custom ? !!s.customDark : (WALLS[wallId] ?? WALLS.sonoma!).dark;
  const dark = ob ? ob.dark : s.dark ?? wallDark;
  const opacity = s.opacity ?? (ob ? 0.85 : 0.7);
  const pickWall = (id: string) => props.onSettings(ob ? { ...s, orbitaWall: id } : { ...s, wallpaper: id });
  const cardStyle: React.CSSProperties | undefined = ob ? undefined : {
    background: dark ? `rgba(22, 24, 32, ${opacity})` : `rgba(255, 255, 255, ${opacity})`,
    backdropFilter: s.blur === false ? undefined : 'blur(14px) saturate(1.4)',
    WebkitBackdropFilter: s.blur === false ? undefined : 'blur(14px) saturate(1.4)',
  };

  const todayEv = (events ?? []).filter((e) => !e.allDay ? dayKey(new Date(e.start)) === today : e.start.slice(0, 10) <= today && e.end.slice(0, 10) > today || dayKey(new Date(e.start)) === today);
  const tomorrow = (events ?? []).filter((e) => !todayEv.includes(e));
  const openTasks = props.tasks.filter((t) => !t.done).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999')).slice(0, 6);
  const failed = outbox.filter((o) => o.retry && !o.waiting);
  const waiting = outbox.filter((o) => o.waiting);
  const later = outbox.filter((o) => o.kind === 'later' && !o.retry);
  const fullBoxes = props.accounts.filter((a) => {
    const q = props.quota[a.id];
    return q && q.limit > 0 && q.used / q.limit > 0.9;
  });
  const totalUnread = props.accounts.reduce((n, a) => n + (props.unread[a.id] ?? 0), 0);
  const accName = (id: string) => props.accounts.find((a) => a.id === id)?.name ?? '';

  const tile = (id: SummaryTile) => {
    switch (id) {
      case 'accounts':
        return (
          <>
            {props.accounts.map((a) => (
              <button key={a.id} className="sum-row sum-click" onClick={() => props.onOpenAccount(a.id)}>
                <span className="sum-sw" style={{ background: props.colorOf(a.id) }} />
                <span className="grow sum-ell">{a.name || a.email}</span>
                <b className={props.unread[a.id] ? '' : 'sum-dim'}>{props.unread[a.id] ?? 0}</b>
              </button>
            ))}
            {!props.accounts.length && <div className="sum-dim">{tr('Zatiaľ žiadne kontá.')}</div>}
          </>
        );
      case 'today':
        if (ob) {
          const hm = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
          const row = (e: CalEvent & { accountId: string }, i: number, day: 'today' | 'tomorrow') => {
            const m = findMeeting(e);
            const past = day === 'today' && !e.allDay && Date.parse(e.end) < now.getTime();
            const live = day === 'today' && !e.allDay && Date.parse(e.start) - 10 * 60_000 <= now.getTime() && !past;
            const join = () => m && (m.kind === 'jitsi' ? void api?.meetJitsi(m.url) : void api?.openExternal(m.url));
            return (
              <div key={`${day}${i}`} className={`ob-ev ${past ? 'sum-past' : ''} ${live ? 'live' : ''}`}>
                <span className="ob-ev-time">
                  <b>{e.allDay ? tr('celý deň') : hm(e.start)}</b>
                  {!e.allDay && <span>{hm(e.end)}</span>}
                </span>
                <span className="ob-ev-bar" style={{ background: props.colorOf(e.accountId) }} />
                <button className="ob-ev-main sum-link" onClick={() => props.onOpenCalendar(e.accountId)} title={`${e.summary} · ${accName(e.accountId)}`}>
                  <b className="sum-ell">{e.summary}</b>
                  <span className="sum-ell">{[m ? MEETING_LABEL[m.kind] : e.location, accName(e.accountId)].filter(Boolean).join(' · ')}</span>
                </button>
                {m && !past && (live ? (
                  <Button appearance="primary" size="small" onClick={join}>{tr('Pripojiť sa')}</Button>
                ) : (
                  <Button appearance="subtle" size="small" onClick={join} title={m.url}>{tr('Pripojiť sa')}</Button>
                ))}
              </div>
            );
          };
          return (
            <>
              {events === null && <div className="sum-dim">{tr('Načítavam kalendáre…')}</div>}
              {events && !todayEv.length && <div className="sum-dim">{tr('Dnes nemáš žiadne stretnutia.')}</div>}
              {todayEv.map((e, i) => row(e, i, 'today'))}
              {events && tomorrow.length > 0 && <div className="ob-sub">{tr('Zajtra')}</div>}
              {tomorrow.slice(0, 4).map((e, i) => row(e, i, 'tomorrow'))}
            </>
          );
        }
        return (
          <>
            {events === null && <div className="sum-dim">{tr('Načítavam kalendáre…')}</div>}
            {events && !todayEv.length && <div className="sum-dim">{tr('Dnes nemáš žiadne stretnutia.')}</div>}
            {todayEv.map((e, i) => {
              const m = findMeeting(e);
              const past = !e.allDay && Date.parse(e.end) < now.getTime();
              return (
                <div key={i} className={`sum-row ${past ? 'sum-past' : ''}`}>
                  <b className="sum-time">{e.allDay ? tr('celý deň') : new Date(e.start).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</b>
                  <button className="grow sum-ell sum-link" onClick={() => props.onOpenCalendar(e.accountId)} title={`${e.summary} · ${accName(e.accountId)}`}>{e.summary}</button>
                  {m && !past && (
                    <button className="sum-pill sum-click" title={m.url} onClick={() => (m.kind === 'jitsi' ? void api?.meetJitsi(m.url) : void api?.openExternal(m.url))}>
                      {MEETING_LABEL[m.kind].replace('Microsoft ', '')} ▸
                    </button>
                  )}
                </div>
              );
            })}
            {events && tomorrow.length > 0 && (
              <div className="sum-foot">
                {tr('Zajtra:')}{' '}{tomorrow.slice(0, 3).map((e) => `${e.allDay ? '' : new Date(e.start).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) + ' '}${e.summary}`).join(' · ')}
                {tomorrow.length > 3 ? ` (+${tomorrow.length - 3})` : ''}
              </div>
            )}
          </>
        );
      case 'tasks':
        return (
          <>
            {!openTasks.length && <div className="sum-dim">{tr('Žiadne otvorené úlohy.')}</div>}
            {openTasks.map((t) => {
              const late = t.due && t.due < today;
              return (
                <div key={t.id} className="sum-row">
                  <input type="checkbox" checked={t.done} onChange={() => props.onToggleTask(t)} aria-label={tr('Hotovo: {0}', t.title)} />
                  <button className="grow sum-ell sum-link" onClick={props.onOpenTasks}>{t.title}</button>
                  {t.due && <span className={`sum-pill ${late ? 'sum-late' : ''}`}>{late ? tr('po termíne') : t.due === today ? tr('dnes') : new Date(`${t.due}T12:00`).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric' })}</span>}
                </div>
              );
            })}
          </>
        );
      case 'flagged':
        return (
          <>
            {flagged === null && <div className="sum-dim">{tr('Načítavam…')}</div>}
            {flagged && !flagged.length && <div className="sum-dim">{tr('Žiadne správy s vlajkou.')}</div>}
            {(flagged ?? []).map((m) => (
              <button key={`${m.accountId}/${m.folder}/${m.uid}`} className="sum-row sum-click" onClick={() => props.onOpenMessage(m)} title={`${m.fromName || m.fromAddress} – ${m.subject}`}>
                <span className="sum-sw" style={{ background: props.colorOf(m.accountId) }} />
                <span className="grow sum-ell"><b>{m.fromName || m.fromAddress}</b> – {m.subject}</span>
              </button>
            ))}
          </>
        );
      case 'feeds':
        return (
          <>
            {!feeds.length && <div className="sum-dim">{tr('Pridaj kalendár z odkazu v „Upraviť súhrn“ (napr. sviatky, rozvrh, zdieľaný kalendár).')}</div>}
            {feeds.map((f) => {
              const d = feedData[f.id];
              return (
                <div key={f.id} className="sum-feed">
                  {(feeds.length > 1 || wideFeeds) && <div className="sum-feed-name">{f.name}</div>}
                  {!d && <div className="sum-dim">{tr('Načítavam…')}</div>}
                  {d?.error && <div className="sum-dim">⚠ {d.error}</div>}
                  {d?.list && !d.list.length && <div className="sum-dim">{tr('Žiadne nadchádzajúce udalosti.')}</div>}
                  {d?.list?.map((e, i) => {
                    const st = new Date(e.start);
                    const isToday = dayKey(st) === today;
                    return (
                      <div key={i} className="sum-row">
                        <b className="sum-time sum-time-wide">
                          {isToday ? tr('dnes') : st.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'numeric' })}
                          {!e.allDay && ` ${st.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}`}
                        </b>
                        <span className="grow sum-ell" title={[e.summary, e.location].filter(Boolean).join(' · ')}>{e.summary}</span>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </>
        );
      case 'weather': {
        if (!place) return <div className="sum-dim">{tr('Nastav miesto v „Upraviť súhrn“ → Počasie.')}</div>;
        if (!wx) return <div className="sum-dim">{tr('Načítavam…')}</div>;
        if (wx.error || !wx.data) return <div className="sum-dim">⚠ {wx.error}</div>;
        const c = wx.data.current;
        return (
          <div className="sum-wx">
            <div className="sum-wx-now">
              <span className="sum-wx-ico" aria-hidden="true">{wxIcon(c.code, c.day)}</span>
              <span className="sum-wx-temp">{Math.round(c.temp)}°</span>
              <span className="sum-wx-desc">
                <b>{place.name}</b>
                <span>{wxText(c.code)}</span>
                <span className="sum-dim small">{tr('pocitovo')}{' '}{Math.round(c.feels)}{tr('° · vietor')}{' '}{Math.round(c.wind)}{' '}{tr('km/h · vlhkosť')}{' '}{Math.round(c.humidity)} %</span>
              </span>
            </div>
            <div className="sum-wx-days">
              {wx.data.days.map((d, i) => (
                <div key={d.date} className="sum-wx-day" title={wxText(d.code)}>
                  <span className="sum-dim small">{i === 0 ? tr('dnes') : new Date(d.date + 'T12:00').toLocaleDateString(locale(), { weekday: 'short' })}</span>
                  <span className="sum-wx-dico" aria-hidden="true">{wxIcon(d.code, true)}</span>
                  <span><b>{Math.round(d.max)}°</b> <span className="sum-dim">{Math.round(d.min)}°</span></span>
                  {d.rain !== null && d.rain >= 20 && <span className="sum-dim small">☂ {d.rain} %</span>}
                </div>
              ))}
            </div>
            <div className="sum-dim small sum-wx-src">Open-Meteo.com</div>
          </div>
        );
      }
      case 'news':
        return (
          <>
            {!news.length && <div className="sum-dim">{tr('Pridaj RSS kanál v „Upraviť súhrn“ – napr. dennikn.sk/feed alebo adresu webu, kanál sa nájde sám.')}</div>}
            {news.map((n) => {
              const d = newsData[n.id];
              return (
                <div key={n.id} className="sum-feed">
                  {news.length > 1 && <div className="sum-feed-name">{n.name}</div>}
                  {!d && <div className="sum-dim">{tr('Načítavam…')}</div>}
                  {d?.error && <div className="sum-dim">⚠ {d.error}</div>}
                  {d?.feed?.items.slice(0, n.count).map((it, i) => (
                    <button key={i} className="sum-row sum-click sum-news" onClick={() => void api?.openExternal(it.link)} title={it.title}>
                      {it.image && <img src={it.image} alt="" className="sum-news-img" loading="lazy" referrerPolicy="no-referrer" />}
                      <span className="grow sum-news-t">{it.title}</span>
                      {it.date && !Number.isNaN(Date.parse(it.date)) && (
                        <span className="sum-pill">
                          {dayKey(new Date(it.date)) === today ? new Date(it.date).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : new Date(it.date).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' })}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              );
            })}
          </>
        );
      case 'notice': {
        const items: string[] = [];
        if (failed.length) items.push(tr('Neodoslané správy: {0} – skúsi sa znova (Odoslať a prijať)', failed.length));
        if (waiting.length) items.push(tr('Po pripojení sa odošlú správy: {0}', waiting.length));
        if (later.length) items.push(tr('{0} naplánované na neskoršie odoslanie', later.length));
        for (const a of fullBoxes) items.push(tr('Schránka {0} je plná na {1} %', a.name, Math.round((props.quota[a.id]!.used / props.quota[a.id]!.limit) * 100)));
        if (totalUnread) items.push(tr('Spolu {0} neprečítaných správ', totalUnread));
        return items.length ? <>{items.map((t, i) => <div key={i} className="sum-row">{t}</div>)}</> : <div className="sum-dim">{tr('Všetko v poriadku.')}</div>;
      }
    }
  };

  // rozloženie: pevný počet stĺpcov (Orbita predvolene 3) a šírka dlaždíc
  const cols = s.columns ?? (ob ? 3 : 0);
  const sizeOf = (t: { id: SummaryTile; size?: number }) => t.size ?? (ob && t.id === 'today' ? 2 : 1);
  const setSize = (id: SummaryTile, size: number) => props.onSettings({ ...s, tiles: tiles.map((x) => (x.id === id ? { ...x, size } : x)) });
  const maxSize = cols || 2;
  const statsOn = ob && s.stats !== false;
  const tileName = (id: SummaryTile) => tiles.find((t) => t.id === id)?.title?.trim() || TILE_LABEL[id];
  const renameTile = (id: SummaryTile, title: string, keepEmpty = false) => props.onSettings({ ...s, tiles: tiles.map((x) => (x.id === id ? { ...x, title: title === '' && !keepEmpty ? undefined : title } : x)) });
  /** presun dlaždice ťahaním: from → pred/za dlaždicu to */
  const dropTile = (from: SummaryTile, to: SummaryTile) => {
    if (from === to) return;
    const t = tiles.filter((x) => x.id !== from);
    const src = tiles.find((x) => x.id === from)!;
    const fi = tiles.findIndex((x) => x.id === from);
    const ti = tiles.findIndex((x) => x.id === to);
    const at = t.findIndex((x) => x.id === to) + (fi < ti ? 1 : 0);
    t.splice(at, 0, src);
    props.onSettings({ ...s, tiles: t });
  };
  const moveTile = (i: number, d: number) => {
    const t = [...tiles];
    const j = i + d;
    if (j < 0 || j >= t.length) return;
    [t[i], t[j]] = [t[j]!, t[i]!];
    props.onSettings({ ...s, tiles: t });
  };

  return (
    <section
      className={`summary ${dark ? 'dark' : ''} ${ob ? 'ob-summary' : ''} ${ob && wallOn ? `ob-has-wall ${wallDark ? 'ob-wall-dark' : 'ob-wall-light'}` : ''}`}
      style={ob && wallOn ? ({ '--sumOp': `${Math.round(opacity * 100)}%`, '--sumBlur': s.blur === false ? '0px' : '14px' } as React.CSSProperties) : undefined}
      aria-label={tr('Súhrn')}
    >
      {!wallOn ? null : custom ? <div className="sum-wall sum-img" style={{ backgroundImage: `url(${s.customImage})` }} /> : <Wallpaper id={WALLS[wallId] ? wallId : 'sonoma'} />}
      <div className="sum-content">
        <div className="sum-head">
          {ob && <span className="ob-sum-date">{now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })}</span>}
          <span className="sum-hello">{greeting(now)}</span>
          <span className="sum-date">
            {now.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}{' '}
            <b className="sum-clock">{now.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</b>
          </span>
          <span className="grow" />
          <Button size="small" className="sum-edit-btn" style={cardStyle} onClick={() => setEdit((x) => !x)}>{edit ? 'Hotovo' : tr('Upraviť súhrn')}</Button>
        </div>

        {edit && (
          <div className="sum-card sum-settings" style={cardStyle}>
            <div className="sum-set-grid">
              <section>
                <div className="sum-h">{tr('Po spustení otvoriť')}</div>
                <RadioGroup value={s.startup ?? 'summary'} onChange={(_, d) => props.onSettings({ ...s, startup: d.value as SummarySettings['startup'] })}>
                  <Radio value="summary" label={tr('Súhrn')} />
                  <Radio value="all" label={tr('Všetky doručené')} />
                  <Radio value="last" label={tr('Naposledy otvorené konto')} />
                </RadioGroup>
                <Button size="small" appearance="subtle" onClick={props.onDisable} title={tr('Súhrn zmizne z pásu kont; zapneš ho späť v ozubenom kolieske dole vľavo')}>{tr('Vypnúť Súhrn úplne')}
                </Button>
              </section>
              <section>
                <div className="sum-h">{tr('Rozloženie')}</div>
                <div className="sum-dim small">{tr('Stĺpce dlaždíc')}</div>
                <RadioGroup layout="horizontal" value={String(s.columns ?? (ob ? 3 : 0))} onChange={(_, d) => props.onSettings({ ...s, columns: Number(d.value) || undefined })}>
                  {!ob && <Radio value="0" label={tr('Podľa okna')} />}
                  <Radio value="2" label="2" />
                  <Radio value="3" label="3" />
                  <Radio value="4" label="4" />
                </RadioGroup>
                {ob && <Checkbox label={tr('Veľké čísla hore (neprečítané, stretnutia, úlohy, vlajky)')} checked={s.stats !== false} onChange={(_, d) => props.onSettings({ ...s, stats: !!d.checked })} />}
                <div className="sum-dim small">{tr('Poradie zmeníš potiahnutím dlaždice za ⠿ alebo šípkami v zozname. Šírku dlaždice nastavíš ikonkami v jej hlavičke.')}</div>
              </section>
              <section>
                <div className="sum-h">{tr('Dlaždice')}</div>
                {tiles.map((t, i) => (ob && t.id === 'accounts') ? null : (
                  <div key={t.id} className="sum-tile-set">
                    <Checkbox checked={t.on} onChange={(_, d) => props.onSettings({ ...s, tiles: tiles.map((x) => (x.id === t.id ? { ...x, on: !!d.checked } : x)) })} aria-label={tr('Zobraziť {0}', tileName(t.id))} />
                    <input className="sum-input grow" value={t.title ?? ''} placeholder={TILE_LABEL[t.id]} onChange={(ev) => renameTile(t.id, ev.target.value)} aria-label={tr('Názov dlaždice {0}', TILE_LABEL[t.id])} title={tr('Vlastný názov – prázdne = pôvodný')} />
                    <Button size="small" appearance="subtle" disabled={!i} onClick={() => moveTile(i, -1)} aria-label={tr('Vyššie')}>↑</Button>
                    <Button size="small" appearance="subtle" disabled={i === tiles.length - 1} onClick={() => moveTile(i, 1)} aria-label={tr('Nižšie')}>↓</Button>
                  </div>
                ))}
              </section>
              <section>
                <div className="sum-h">{tr('Pozadie')}</div>
                <div className="sum-walls">
                  {ob && (
                    <button className={`sum-wall-pick ${!wallOn ? 'on' : ''}`} onClick={() => pickWall('none')} title={tr('Farba témy Orbita')}>
                      <span style={{ background: 'var(--appBg)' }} />
                      {tr('Orbita')}
                    </button>
                  )}
                  {Object.entries(WALLS).filter(([id]) => !(ob && id === 'plain')).map(([id, w]) => (
                    <button key={id} className={`sum-wall-pick ${wallOn && wallId === id ? 'on' : ''}`} onClick={() => pickWall(id)} title={w.name}>
                      <span style={{ background: `linear-gradient(135deg, ${w.bg[0]}, ${w.bg[1]}, ${w.bg[2]})` }} />
                      {w.name}
                    </button>
                  ))}
                  <button className={`sum-wall-pick ${wallOn && wallId === 'custom' ? 'on' : ''}`} onClick={() => (s.customImage ? pickWall('custom') : fileRef.current?.click())} title={tr('Vlastný obrázok')}>
                    <span style={s.customImage ? { backgroundImage: `url(${s.customImage})`, backgroundSize: 'cover' } : undefined}>{s.customImage ? '' : '+'}</span>{tr('Vlastný')}
                  </button>
                </div>
                <Button size="small" onClick={() => fileRef.current?.click()}>{tr('Vybrať obrázok…')}</Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={async (ev) => {
                    const f = ev.target.files?.[0];
                    ev.target.value = '';
                    if (!f) return;
                    try {
                      setImgErr('');
                      const r = await prepareImage(f);
                      props.onSettings(ob ? { ...s, orbitaWall: 'custom', customImage: r.url, customDark: r.dark } : { ...s, wallpaper: 'custom', customImage: r.url, customDark: r.dark, dark: undefined });
                    } catch (e) {
                      setImgErr((e as Error).message);
                    }
                  }}
                />
                {imgErr && <div className="pane-error">{imgErr}</div>}
              </section>
              <section>
                <div className="sum-h">{tr('Kalendár z odkazu (iCal)')}</div>
                <Checkbox label={tr('Na celú šírku – každý kalendár vo vlastnom stĺpci, pod ostatnými dlaždicami')} checked={!!s.feedsWide} onChange={(_, d) => props.onSettings({ ...s, feedsWide: !!d.checked })} />
                {feeds.map((f) => (
                  <div key={f.id} className="sum-tile-set">
                    <span className="grow sum-ell" title={f.url}>{f.name}</span>
                    <select className="sum-count" value={f.count} onChange={(ev) => props.onSettings({ ...s, feeds: feeds.map((x) => (x.id === f.id ? { ...x, count: Number(ev.target.value) } : x)) })} aria-label={tr('Počet udalostí')}>
                      {[3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <Button size="small" appearance="subtle" onClick={() => props.onSettings({ ...s, feeds: feeds.filter((x) => x.id !== f.id) })} aria-label={tr('Odstrániť {0}', f.name)}>×</Button>
                  </div>
                ))}
                <input className="sum-input" placeholder={tr('https://… alebo webcal://…')} value={feedForm.url} onChange={(ev) => setFeedForm({ ...feedForm, url: ev.target.value })} />
                <div className="sum-tile-set">
                  <input className="sum-input grow" placeholder={tr('Názov (napr. Sviatky)')} value={feedForm.name} onChange={(ev) => setFeedForm({ ...feedForm, name: ev.target.value })} />
                  <select className="sum-count" value={feedForm.count} onChange={(ev) => setFeedForm({ ...feedForm, count: Number(ev.target.value) })} aria-label={tr('Počet udalostí')}>
                    {[3, 5, 8, 10, 15].map((n) => <option key={n} value={n}>{n}{' '}{tr('udal.')}</option>)}
                  </select>
                  <Button
                    size="small"
                    disabled={!/^(https?|webcals?):\/\/\S+$/i.test(feedForm.url.trim())}
                    onClick={() => {
                      const url = feedForm.url.trim();
                      let name = feedForm.name.trim();
                      try {
                        name ||= new URL(url.replace(/^webcals?:/i, 'https:')).hostname;
                      } catch {
                        name ||= tr('Kalendár');
                      }
                      const tilesNow = tiles.map((t) => (t.id === 'feeds' ? { ...t, on: true } : t));
                      props.onSettings({ ...s, tiles: tilesNow, feeds: [...feeds, { id: Math.random().toString(36).slice(2, 10), name, url, count: feedForm.count }] });
                      setFeedForm({ url: '', name: '', count: 5 });
                    }}
                  >{tr('Pridať')}
                  </Button>
                </div>
              </section>
              <section>
                <div className="sum-h">{tr('Správy (RSS)')}</div>
                {news.map((n) => (
                  <div key={n.id} className="sum-tile-set">
                    <span className="grow sum-ell" title={n.url}>{newsData[n.id]?.feed?.title && n.name === n.url ? newsData[n.id]!.feed!.title : n.name}</span>
                    <select className="sum-count" value={n.count} onChange={(ev) => props.onSettings({ ...s, news: news.map((x) => (x.id === n.id ? { ...x, count: Number(ev.target.value) } : x)) })} aria-label={tr('Počet správ')}>
                      {[3, 5, 8, 10, 15].map((k) => <option key={k} value={k}>{k}</option>)}
                    </select>
                    <Button size="small" appearance="subtle" onClick={() => props.onSettings({ ...s, news: news.filter((x) => x.id !== n.id) })} aria-label={tr('Odstrániť {0}', n.name)}>×</Button>
                  </div>
                ))}
                <input className="sum-input" placeholder={tr('dennikn.sk/feed alebo adresa webu')} value={newsForm.url} onChange={(ev) => setNewsForm({ ...newsForm, url: ev.target.value })} />
                <div className="sum-tile-set">
                  <input className="sum-input grow" placeholder={tr('Názov (nepovinné)')} value={newsForm.name} onChange={(ev) => setNewsForm({ ...newsForm, name: ev.target.value })} />
                  <select className="sum-count" value={newsForm.count} onChange={(ev) => setNewsForm({ ...newsForm, count: Number(ev.target.value) })} aria-label={tr('Počet správ')}>
                    {[3, 5, 8, 10, 15].map((k) => <option key={k} value={k}>{k}{' '}{tr('správ')}</option>)}
                  </select>
                  <Button
                    size="small"
                    disabled={!newsForm.url.trim()}
                    onClick={async () => {
                      let url = newsForm.url.trim();
                      if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
                      let name = newsForm.name.trim();
                      if (!name) {
                        try {
                          name = (await loadFeed(url)).title || new URL(url).hostname.replace(/^www\./, '');
                        } catch {
                          name = new URL(url).hostname.replace(/^www\./, '');
                        }
                      }
                      const tilesNow = tiles.map((t) => (t.id === 'news' ? { ...t, on: true } : t));
                      props.onSettings({ ...s, tiles: tilesNow, news: [...news, { id: Math.random().toString(36).slice(2, 10), name, url, count: newsForm.count }] });
                      setNewsForm({ url: '', name: '', count: 5 });
                    }}
                  >{tr('Pridať')}
                  </Button>
                </div>
              </section>
              <section>
                <div className="sum-h">{tr('Počasie')}</div>
                <div className="sum-dim small">{place ? `Miesto: ${place.name}${place.detail ? ` (${place.detail})` : ''}` : tr('Zadaj mesto alebo obec.')}</div>
                <div className="row gap">
                  <input
                    className="sum-input grow"
                    placeholder={tr('napr. Bratislava')}
                    value={wxQ}
                    onChange={(ev) => setWxQ(ev.target.value)}
                    onKeyDown={(ev) => ev.key === 'Enter' && void window.mailApi?.weatherSearch(wxQ).then((r) => setWxRes(r.ok ? r.data : []))}
                    aria-label={tr('Miesto pre počasie')}
                  />
                  <Button size="small" disabled={wxQ.trim().length < 2} onClick={() => void window.mailApi?.weatherSearch(wxQ).then((r) => setWxRes(r.ok ? r.data : []))}>{tr('Hľadať')}
                  </Button>
                </div>
                {wxRes && !wxRes.length && <div className="sum-dim small">{tr('Nič sa nenašlo.')}</div>}
                {wxRes?.map((p) => (
                  <button
                    key={`${p.lat},${p.lon}`}
                    className="sum-row sum-click"
                    onClick={() => {
                      setWx(null);
                      setWxRes(null);
                      setWxQ('');
                      props.onSettings({ ...s, weather: p, tiles: tiles.map((t) => (t.id === 'weather' ? { ...t, on: true } : t)) });
                    }}
                  >
                    <span className="grow">
                      {p.name} <span className="sum-dim small">{p.detail}</span>
                    </span>
                  </button>
                ))}
              </section>
              {(!ob || wallOn) && <section>
                <div className="sum-h">{tr('Čitateľnosť blokov')}</div>
                <div className="sum-dim small">{tr('Nepriehľadnosť:')}{' '}{Math.round(opacity * 100)} %</div>
                <Slider min={30} max={100} step={5} value={Math.round(opacity * 100)} onChange={(_, d) => props.onSettings({ ...s, opacity: d.value / 100 })} aria-label={tr('Nepriehľadnosť blokov')} />
                <Checkbox label={tr('Rozmazať pozadie (matné sklo)')} checked={s.blur !== false} onChange={(_, d) => props.onSettings({ ...s, blur: !!d.checked })} />
                {!ob && <RadioGroup layout="horizontal" value={s.dark === undefined ? 'auto' : s.dark ? 'dark' : 'light'} onChange={(_, d) => props.onSettings({ ...s, dark: d.value === 'auto' ? undefined : d.value === 'dark' })}>
                  <Radio value="auto" label={tr('Podľa pozadia')} />
                  <Radio value="light" label={tr('Svetlé')} />
                  <Radio value="dark" label={tr('Tmavé')} />
                </RadioGroup>}
              </section>}
            </div>
          </div>
        )}

        {statsOn && !edit && (() => {
          const meet = todayEv.filter((e) => !e.allDay);
          const next = meet.find((e) => Date.parse(e.end) > now.getTime());
          const late = props.tasks.filter((t) => !t.done && t.due && t.due < today).length;
          const open = props.tasks.filter((t) => !t.done).length;
          const byAcc = props.accounts.filter((a) => props.unread[a.id]).sort((a, b) => (props.unread[b.id] ?? 0) - (props.unread[a.id] ?? 0));
          const topAcc = byAcc[0];
          return (
            <div className="ob-stats">
              <button className="ob-stat" onClick={() => topAcc && props.onOpenAccount(topAcc.id)}>
                <span className="ob-stat-l">{tr('Neprečítané')}</span>
                <span className="ob-stat-n">{totalUnread}</span>
                <span className="ob-stat-s">
                  {byAcc.slice(0, 3).map((a) => (
                    <span key={a.id}>
                      <i style={{ background: props.colorOf(a.id) }} />
                      {a.name || a.email} {props.unread[a.id]}
                    </span>
                  ))}
                  {!byAcc.length && tr('všetko prečítané')}
                </span>
              </button>
              <button className="ob-stat" onClick={() => props.calendarAccounts[0] && props.onOpenCalendar(next?.accountId ?? props.calendarAccounts[0].id)}>
                <span className="ob-stat-l">{tr('Stretnutia dnes')}</span>
                <span className="ob-stat-n">{meet.length}</span>
                <span className="ob-stat-s">{next ? tr('ďalšie o {0}', new Date(next.start).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })) : tr('na dnes už nič')}</span>
              </button>
              <button className="ob-stat" onClick={props.onOpenTasks}>
                <span className="ob-stat-l">{tr('Úlohy')}</span>
                <span className="ob-stat-n">{open}</span>
                <span className={`ob-stat-s ${late ? 'late' : ''}`}>{late ? tr('{0} po termíne', late) : tr('všetko načas')}</span>
              </button>
              <div className="ob-stat">
                <span className="ob-stat-l">{tr('S vlajkou')}</span>
                <span className="ob-stat-n">{flagged?.length ?? '–'}</span>
                <span className="ob-stat-s">{tr('správy na vybavenie')}</span>
              </div>
            </div>
          );
        })()}

        <div className={`sum-grid ${cols ? 'sum-cols' : ''}`} style={cols ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` } : undefined}>
          {tiles.filter((t) => t.on && !(t.id === 'feeds' && wideFeeds) && !(ob && t.id === 'accounts')).map((t) => (
            <div
              key={t.id}
              className={`sum-card sum-${t.id} ${edit ? 'sum-drag' : ''} ${dragOver === t.id ? 'sum-drop' : ''}`}
              style={{ ...cardStyle, gridColumn: sizeOf(t) > 1 ? `span ${Math.min(sizeOf(t), maxSize)}` : undefined }}
              draggable={edit}
              onDragStart={(ev) => {
                ev.dataTransfer.setData('text/x-sum-tile', t.id);
                ev.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(ev) => {
                if (!edit || !ev.dataTransfer.types.includes('text/x-sum-tile')) return;
                ev.preventDefault();
                setDragOver(t.id);
              }}
              onDragLeave={() => setDragOver((x) => (x === t.id ? null : x))}
              onDrop={(ev) => {
                ev.preventDefault();
                setDragOver(null);
                const from = ev.dataTransfer.getData('text/x-sum-tile') as SummaryTile;
                if (from) dropTile(from, t.id);
              }}
              onDragEnd={() => setDragOver(null)}
            >
              <div className="sum-h">
                {edit && <span className="sum-grip" title={tr('Potiahni a presuň')}>⠿</span>}
                {edit ? (
                  <input className="sum-title-edit" value={t.title ?? TILE_LABEL[t.id]} onChange={(ev) => renameTile(t.id, ev.target.value, true)} onBlur={(ev) => !ev.target.value.trim() && renameTile(t.id, '')} draggable={false} onDragStart={(ev) => ev.preventDefault()} aria-label={tr('Názov dlaždice')} />
                ) : (
                  tileName(t.id)
                )}
                {edit && (
                  <span className="sum-size" role="group" aria-label={tr('Šírka dlaždice')}>
                    {Array.from({ length: maxSize }, (_, k) => k + 1).map((n) => (
                      <button key={n} className={sizeOf(t) === n ? 'on' : ''} onClick={() => setSize(t.id, n)} title={n === maxSize ? tr('Cez celú šírku') : tr('Šírka: {0} z {1} stĺpcov', n, maxSize)} aria-pressed={sizeOf(t) === n}>
                        {Array.from({ length: n }, (_, j) => <i key={j} />)}
                      </button>
                    ))}
                  </span>
                )}
                {t.id === 'feeds' && feeds.length > 1 && (
                  <button className="sum-wide-btn" title={tr('Na celú šírku – každý kalendár vo vlastnom stĺpci, pod ostatnými dlaždicami')} onClick={() => props.onSettings({ ...s, feedsWide: true })}>⇔</button>
                )}
              </div>
              {tile(t.id)}
            </div>
          ))}
        </div>
        {wideFeeds && (
          <div className="sum-card sum-feeds-wide" style={cardStyle}>
            <div className="sum-h">
              {tileName('feeds')}
              <button className="sum-wide-btn" title={tr('Späť medzi ostatné dlaždice')} onClick={() => props.onSettings({ ...s, feedsWide: false })}>⇤⇥</button>
            </div>
            <div className="sum-feed-cols" style={{ gridTemplateColumns: `repeat(${Math.max(1, feeds.length)}, minmax(0, 1fr))` }}>{tile('feeds')}</div>
          </div>
        )}
      </div>
      {appVer && <div className="sum-appver">{tr('Orbita')}{' '}{appVer}</div>}
    </section>
  );
}


/** WMO kód počasia → symbol a text (Open-Meteo) */
function wxIcon(code: number, day: boolean): string {
  if (code === 0) return day ? '☀️' : '🌙';
  if (code <= 2) return day ? '🌤️' : '☁️';
  if (code === 3) return '☁️';
  if (code === 45 || code === 48) return '🌫️';
  if (code >= 51 && code <= 67) return '🌧️';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '🌨️';
  if (code >= 80 && code <= 82) return '🌦️';
  if (code >= 95) return '⛈️';
  return '🌡️';
}
function wxText(code: number): string {
  const t: Record<number, string> = {
    0: 'Jasno', 1: tr('Prevažne jasno'), 2: 'Polojasno', 3: tr('Zamračené'), 45: 'Hmla', 48: tr('Hmla s námrazou'),
    51: tr('Slabé mrholenie'), 53: 'Mrholenie', 55: tr('Silné mrholenie'), 56: tr('Mrznúce mrholenie'), 57: tr('Mrznúce mrholenie'),
    61: tr('Slabý dážď'), 63: tr('Dážď'), 65: tr('Silný dážď'), 66: tr('Mrznúci dážď'), 67: tr('Mrznúci dážď'),
    71: tr('Slabé sneženie'), 73: tr('Sneženie'), 75: tr('Silné sneženie'), 77: tr('Snehové zrná'),
    80: tr('Prehánky'), 81: tr('Prehánky'), 82: tr('Silné prehánky'), 85: tr('Snehové prehánky'), 86: tr('Silné snehové prehánky'),
    95: tr('Búrka'), 96: tr('Búrka s krúpami'), 99: tr('Silná búrka s krúpami'),
  };
  return t[code] ?? tr('Počasie');
}
