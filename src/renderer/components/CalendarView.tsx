// Kalendár IMAP konta (CalDAV): deň, pracovný týždeň, týždeň, mesiac; viac kalendárov s farbami; nová udalosť kliknutím do mriežky.
import { Button, Checkbox, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Select, Spinner, Tab, TabList } from '@fluentui/react-components';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ImapAccountPublic } from '../../core/account';
import type { DavCollection } from '../../core/api';
import type { CalEvent } from '../../core/ical';
import { accountColor } from '../theme';
import { EventDialog } from './EventDialog';

import { tr, locale, isRtl } from '../../core/i18n';
type View = 'day' | 'workweek' | 'week' | 'month';
/** časová mierka ako v Outlooku: jedno políčko mriežky = SCALE minút */
const SCALES = [60, 30, 15, 10, 5] as const;
const SLOT_PX = 22; // výška jedného políčka pri priblížení 100 %
const DAY_MS = 86400000;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

export function CalendarView(props: { account: ImapAccountPublic; zimbra?: boolean; onStatus: (s: string) => void; onSettings: () => void; meet?: React.ComponentProps<typeof EventDialog>['meet']; /** zmena čísla = nová udalosť (ponuka ikony na paneli úloh) */ autoNew?: number }) {
  const api = window.mailApi;
  const [view, setView] = useState<View>(() => (localStorage.getItem('calView') as View) || 'workweek');
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [cals, setCals] = useState<DavCollection[] | null>(null);
  // správa kalendárov: lokálny kalendár, odber z adresy, import .ics, premenovanie
  const [calTick, setCalTick] = useState(0);
  const [form, setForm] = useState<{ kind: 'new' | 'sub' | 'rename' | 'import'; calId?: string; name: string; url: string; target: string; busy?: boolean; err?: string } | null>(null);
  const isLocal = (id: string) => id.startsWith('local:') || id.startsWith('sub:');
  const [hidden, setHidden] = useState<string[]>(() => JSON.parse(localStorage.getItem(`calHidden:${props.account.id}`) ?? '[]') as string[]);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<CalEvent | null>(null);
  const [tick, setTick] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(() => Number(localStorage.getItem('calScale')) || 30);
  const [zoom, setZoom] = useState<number>(() => Number(localStorage.getItem('calZoom')) || 100);
  useEffect(() => localStorage.setItem('calScale', String(scale)), [scale]);
  useEffect(() => localStorage.setItem('calZoom', String(zoom)), [zoom]);
  const slot = Math.round((SLOT_PX * zoom) / 100);
  const HOUR = (slot * 60) / scale; // výška hodiny v px
  // ťahanie udalosti (presun / zmena dĺžky); náhľad počas ťahania
  const [drag, setDrag] = useState<{ key: string; start: number; end: number } | null>(null);
  const dragRef = useRef<{ ev: CalEvent; mode: 'move' | 'resize'; x0: number; y0: number; s0: number; e0: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  const dragNow = useRef<{ key: string; start: number; end: number } | null>(null);
  const [pending, setPending] = useState<{ ev: CalEvent; busy?: boolean; err?: string } | null>(null);

  useEffect(() => localStorage.setItem('calView', view), [view]);
  useEffect(() => localStorage.setItem(`calHidden:${props.account.id}`, JSON.stringify(hidden)), [hidden, props.account.id]);

  // rozsah zobrazenia
  const range = useMemo(() => {
    if (view === 'day') return { from: anchor, days: 1 };
    if (view === 'workweek') return { from: mondayOf(anchor), days: 5 };
    if (view === 'week') return { from: mondayOf(anchor), days: 7 };
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    return { from: mondayOf(first), days: 42 };
  }, [view, anchor]);
  const days = useMemo(() => Array.from({ length: range.days }, (_, i) => addDays(range.from, i)), [range]);

  useEffect(() => {
    if (!api) return;
    setCals(null);
    setError(null);
    void api.davCollections(props.account.id).then((r) => {
      if (r.ok) setCals(r.data.filter((c) => c.kind === 'calendar' && c.events !== false));
      else {
        setCals([]);
        setError(`${r.error}${r.hint ? ` ${r.hint}` : ''}`);
      }
    });
  }, [api, props.account.id, calTick]);

  useEffect(() => {
    if (!api || !cals?.length) return;
    let alive = true;
    setLoading(true);
    const ids = cals.filter((c) => !hidden.includes(c.id)).map((c) => c.id);
    const to = addDays(range.from, range.days);
    void api.calEvents(props.account.id, ids, range.from.toISOString(), to.toISOString()).then((r) => {
      if (!alive) return;
      setLoading(false);
      if (r.ok) {
        setEvents(r.data);
        setError(null);
      } else setError(r.error);
    });
    return () => {
      alive = false;
    };
  }, [api, cals, hidden, range, props.account.id, tick]);

  // ráno na začiatok pracovného dňa
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 7 * HOUR;
  }, [view, cals]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl + koliesko = priblíženie (ako v Outlooku), hodina pod kurzorom ostáva na mieste
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setZoom((z) => {
        const nz = Math.min(200, Math.max(60, z + (e.deltaY < 0 ? 10 : -10)));
        const y = e.clientY - el.getBoundingClientRect().top;
        const ratio = Math.round((SLOT_PX * nz) / 100) / Math.round((SLOT_PX * z) / 100);
        requestAnimationFrame(() => (el.scrollTop = (el.scrollTop + y) * ratio - y));
        return nz;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view, cals]);
  // zmena mierky: ostať na tej istej hodine
  const setScaleKeep = (n: number) => {
    const el = scroller.current;
    const hourAtTop = el ? el.scrollTop / HOUR : 7;
    setScale(n);
    requestAnimationFrame(() => el && (el.scrollTop = hourAtTop * ((slot * 60) / n)));
  };

  const isReadOnly = (e: CalEvent) => !!e.calendarId?.startsWith('sub:') || !!cals?.find((c) => c.id === e.calendarId)?.readOnly;
  const canDrag = (e: CalEvent) => !e.rrule && !e.recurrenceId && !isReadOnly(e);
  const evKey = (e: CalEvent) => `${e.uid}-${e.start}`;
  function startDrag(ev: CalEvent, mode: 'move' | 'resize', pe: React.PointerEvent) {
    if (pe.button !== 0) return;
    pe.stopPropagation();
    if (!canDrag(ev)) return;
    dragRef.current = { ev, mode, x0: pe.clientX, y0: pe.clientY, s0: Date.parse(ev.start), e0: Date.parse(ev.end), moved: false };
    const onMove = (m: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.moved && Math.abs(m.clientY - d.y0) < 4 && Math.abs(m.clientX - d.x0) < 4) return;
      d.moved = true;
      const step = scale * 60_000;
      const dMin = Math.round(((m.clientY - d.y0) / HOUR) * 60 / scale) * step;
      let dDay = 0;
      const g = gridRef.current;
      if (d.mode === 'move' && g) {
        const r = g.getBoundingClientRect();
        const colW = (r.width - 56) / days.length;
        // v zrkadlovom rozložení (hebrejčina, arabčina) sú stĺpce sprava doľava
        const colAt = (x: number) => (isRtl() ? Math.floor((r.right - 56 - x) / colW) : Math.floor((x - r.left - 56) / colW));
        const c0 = colAt(d.x0);
        const c1 = Math.min(days.length - 1, Math.max(0, colAt(m.clientX)));
        dDay = c1 - c0;
      }
      const shift = (t: number) => { const x = new Date(t); x.setDate(x.getDate() + dDay); return x.getTime() + dMin; };
      dragNow.current = d.mode === 'move'
        ? { key: evKey(d.ev), start: shift(d.s0), end: shift(d.e0) }
        : { key: evKey(d.ev), start: d.s0, end: Math.max(d.s0 + step, d.e0 + dMin) };
      setDrag(dragNow.current);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const d = dragRef.current;
      dragRef.current = null;
      if (!d?.moved) {
        dragNow.current = null;
        return setDrag(null);
      }
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      const cur = dragNow.current;
      dragNow.current = null;
      setDrag(null);
      if (cur && (cur.start !== d.s0 || cur.end !== d.e0)) {
        const moved: CalEvent = { ...d.ev, start: new Date(cur.start).toISOString(), end: new Date(cur.end).toISOString() };
        setEvents((list) => list.map((x) => (evKey(x) === evKey(d.ev) ? moved : x)));
        if (moved.attendees?.length) setPending({ ev: moved });
        else void commitMove(moved, false);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }
  async function commitMove(e: CalEvent, notify: boolean) {
    const r = await api!.calSave(props.account.id, e.calendarId ?? cals?.[0]?.id ?? '', e, notify);
    if (!r.ok) {
      props.onStatus(tr('Udalosť sa nepodarilo presunúť: {0}', r.error));
      setTick((t) => t + 1);
      return false;
    }
    props.onStatus(notify ? tr('Udalosť presunutá, účastníkom odoslaná aktualizácia.') : tr('Udalosť presunutá.'));
    setTick((t) => t + 1);
    return true;
  }

  const colorOf = (e: CalEvent) => e.color ?? cals?.find((c) => c.id === e.calendarId)?.color ?? accountColor(props.account.color);
  const move = (dir: number) => {
    if (view === 'month') setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
    else setAnchor(addDays(anchor, dir * (view === 'day' ? 1 : 7)));
  };
  const title =
    view === 'month'
      ? anchor.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
      : view === 'day'
        ? anchor.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : `${days[0]!.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric' })} – ${days[days.length - 1]!.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' })}`;

  const newAt = (d: Date, allDay = false, minutes = 60) => {
    const start = allDay ? startOfDay(d) : d;
    setEdit({ uid: '', summary: '', start: start.toISOString(), end: new Date(start.getTime() + (allDay ? DAY_MS : minutes * 60_000)).toISOString(), allDay });
  };

  const autoDone = useRef(0);
  useEffect(() => {
    if (!props.autoNew || autoDone.current === props.autoNew || !cals?.length) return;
    autoDone.current = props.autoNew;
    newAt(new Date(Math.ceil(Date.now() / 1800000) * 1800000));
  }, [props.autoNew, cals]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveEvent(e: CalEvent, calendarId: string, invite: boolean) {
    const r = await api!.calSave(props.account.id, calendarId, e, invite);
    if (!r.ok) return `${r.error}${r.hint ? ` ${r.hint}` : ''}`;
    setEdit(null);
    setTick((t) => t + 1);
    props.onStatus(invite && e.attendees?.length ? tr('Udalosť uložená, pozvánky odoslané.') : tr('Udalosť uložená.'));
    return null;
  }
  async function deleteEvent(e: CalEvent, notify: boolean) {
    const r = await api!.calDelete(props.account.id, e, notify);
    if (!r.ok) return r.error;
    setEdit(null);
    setTick((t) => t + 1);
    props.onStatus(tr('Udalosť odstránená.'));
    return null;
  }

  const dayEvents = (d: Date) => {
    const s = d.getTime();
    const e = s + DAY_MS;
    return events.filter((x) => Date.parse(x.start) < e && Date.parse(x.end) > s);
  };

  /** Rozloženie prekrývajúcich sa udalostí do stĺpcov – počet stĺpcov sa počíta len v skupine udalostí, ktoré sa
      naozaj prekrývajú (predtým pre celý deň, takže aj samostatná udalosť bola úzka a zvyšok bol prázdny). */
  const layout = (list: CalEvent[]) => {
    const sorted = [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || Date.parse(b.end) - Date.parse(a.end));
    const out: { ev: CalEvent; col: number; cols: number }[] = [];
    let group: { ev: CalEvent; col: number; cols: number }[] = [];
    let cols: number[] = [];
    let groupEnd = -Infinity;
    const flush = () => {
      for (const g of group) g.cols = Math.max(1, cols.length);
      out.push(...group);
      group = [];
      cols = [];
    };
    for (const ev of sorted) {
      const s = Date.parse(ev.start);
      const e = Math.max(Date.parse(ev.end), s + 15 * 60_000); // krátka udalosť zaberá aspoň 15 min (aj vizuálne)
      if (s >= groupEnd) flush();
      let c = cols.findIndex((end) => end <= s);
      if (c < 0) c = cols.length;
      cols[c] = e;
      groupEnd = Math.max(groupEnd === -Infinity ? e : groupEnd, e);
      group.push({ ev, col: c, cols: 1 });
    }
    flush();
    return out;
  };

  const now = new Date();
  return (
    <section className="cal">
      <aside className="cal-side">
        <MiniMonth value={anchor} onPick={(d) => setAnchor(d)} />
        <div className="folder-section">{tr('Kalendáre')}</div>
        {cals === null ? (
          <Spinner size="extra-tiny" className="pad" />
        ) : (
          cals.map((c) => (
            <div key={c.id} className="cal-check">
              <Checkbox
                checked={!hidden.includes(c.id)}
                onChange={(_, d) => setHidden((h) => (d.checked ? h.filter((x) => x !== c.id) : [...h, c.id]))}
                label={
                  <span className="row gap0">
                    <span className="dot" style={{ background: c.color ?? accountColor(props.account.color) }} /> {c.name}
                  </span>
                }
              />
              {isLocal(c.id) && (
                <Menu>
                  <MenuTrigger disableButtonEnhancement>
                    <button className="cal-more" aria-label={tr('Možnosti kalendára {0}', c.name)}>⋯</button>
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      <MenuItem onClick={() => setForm({ kind: 'rename', calId: c.id, name: c.name.replace(/ \(odber\)$/, ''), url: '', target: '' })}>{tr('Premenovať…')}</MenuItem>
                      {!c.readOnly && <MenuItem onClick={() => setForm({ kind: 'import', name: '', url: '', target: c.id })}>{tr('Importovať .ics sem…')}</MenuItem>}
                      {c.readOnly && (
                        <MenuItem onClick={() => void api?.calSubInfo(c.id).then((r) => r.ok && r.data && props.onStatus(tr('Odber {0} · obnovené {1}{2}', r.data.url, r.data.refreshedAt ? new Date(r.data.refreshedAt).toLocaleString(locale()) : tr('ešte nie'), r.data.error ? ` · chyba: ${r.data.error}` : '')))}>{tr('Adresa a stav odberu')}
                        </MenuItem>
                      )}
                      <MenuItem onClick={() => void api?.calRemove(c.id).then(() => { setCalTick((t) => t + 1); props.onStatus(tr('Kalendár {0} odstránený.', c.name)); })}>
                        {c.readOnly ? tr('Zrušiť odber') : tr('Odstrániť kalendár aj udalosti')}
                      </MenuItem>
                    </MenuList>
                  </MenuPopover>
                </Menu>
              )}
            </div>
          ))
        )}
        <div className="cal-manage">
          <button className="link" onClick={() => setForm({ kind: 'new', name: '', url: '', target: '' })}>{tr('+ Nový kalendár (v programe)')}</button>
          <button className="link" onClick={() => setForm({ kind: 'sub', name: '', url: '', target: '' })}>{tr('+ Odber z adresy (iCal, webcal)…')}</button>
          <button className="link" onClick={() => setForm({ kind: 'import', name: '', url: '', target: cals?.find((c) => !c.readOnly)?.id ?? '' })} disabled={!cals?.some((c) => !c.readOnly)}>{tr('Importovať súbor .ics…')}
          </button>
        </div>
        {form && (
          <div className="cal-form">
            <b>{form.kind === 'new' ? tr('Nový kalendár') : form.kind === 'sub' ? tr('Odber kalendára') : form.kind === 'rename' ? tr('Premenovať kalendár') : 'Import .ics'}</b>
            {form.kind === 'sub' && (
              <>
                <Input size="small" placeholder={tr('https://… alebo webcal://…')} value={form.url} onChange={(_, d) => setForm({ ...form, url: d.value })} />
                <span className="muted small">{tr('Napr. sviatky, rozvrh, zdieľaný kalendár z Google/iCloud/Outlooku („verejná adresa vo formáte iCal“). Len na čítanie, obnovuje sa každú hodinu.')}</span>
              </>
            )}
            {form.kind !== 'import' && <Input size="small" placeholder={form.kind === 'sub' ? tr('Názov (nepovinné)') : tr('Názov kalendára')} value={form.name} onChange={(_, d) => setForm({ ...form, name: d.value })} />}
            {form.kind === 'import' && (
              <Select size="small" value={form.target} onChange={(_, d) => setForm({ ...form, target: d.value })} aria-label={tr('Cieľový kalendár')}>
                {(cals ?? []).filter((c) => !c.readOnly).map((c) => <option key={c.id} value={c.id}>{c.name}{isLocal(c.id) ? tr(' (v programe)') : tr(' (na serveri)')}</option>)}
              </Select>
            )}
            {form.err && <span className="pane-error">{form.err}</span>}
            <div className="row gap">
              <Button
                size="small"
                appearance="primary"
                disabled={form.busy}
                onClick={async () => {
                  if (!api) return;
                  setForm({ ...form, busy: true, err: undefined });
                  const r =
                    form.kind === 'new' ? await api.calAddLocal(props.account.id, form.name)
                    : form.kind === 'sub' ? await api.calSubscribe(props.account.id, form.url, form.name)
                    : form.kind === 'rename' ? await api.calRename(form.calId!, form.name)
                    : await api.calImport(props.account.id, form.target);
                  if (!r.ok) return setForm({ ...form, busy: false, err: r.error });
                  if (form.kind === 'import') {
                    const d = r.data as { ok: number; failed: number } | null;
                    if (!d) return setForm({ ...form, busy: false });
                    props.onStatus(tr('Importovaných udalostí: {0}{1}.', d.ok, d.failed ? `, nepodarilo sa: ${d.failed}` : ''));
                    setTick((t) => t + 1);
                  }
                  setForm(null);
                  setCalTick((t) => t + 1);
                }}
              >
                {form.busy ? '…' : form.kind === 'import' ? tr('Vybrať súbor…') : form.kind === 'sub' ? tr('Odoberať') : tr('Uložiť')}
              </Button>
              <Button size="small" onClick={() => setForm(null)}>{tr('Zrušiť')}</Button>
            </div>
          </div>
        )}
      </aside>
      <div className="cal-main">
        <div className="cal-toolbar">
          <Button appearance="primary" onClick={() => newAt(new Date(Math.ceil(Date.now() / 1800000) * 1800000))} disabled={!cals?.length}>{tr('Nová udalosť')}
          </Button>
          <Button onClick={() => setAnchor(startOfDay(new Date()))}>{tr('Dnes')}</Button>
          <Button appearance="subtle" aria-label={tr('Predchádzajúce')} onClick={() => move(-1)}>‹</Button>
          <Button appearance="subtle" aria-label={tr('Nasledujúce')} onClick={() => move(1)}>›</Button>
          <span className="cal-title">{title}</span>
          {loading && <Spinner size="extra-tiny" />}
          <span className="grow" />
          {view !== 'month' && (
            <span className="cal-scale">
              <label className="muted small" htmlFor="cal-scale">{tr('Mierka')}</label>
              <Select id="cal-scale" size="small" value={String(scale)} onChange={(_, d) => setScaleKeep(Number(d.value))}>
                {SCALES.map((m) => <option key={m} value={m}>{m}{' '}{tr('min')}</option>)}
              </Select>
              <Button size="small" appearance="subtle" aria-label={tr('Oddialiť')} title={tr('Oddialiť (Ctrl + koliesko)')} onClick={() => setZoom((z) => Math.max(60, z - 10))}>−</Button>
              <button className="link small cal-zoom" title={tr('Pôvodná veľkosť')} onClick={() => setZoom(100)}>{zoom} %</button>
              <Button size="small" appearance="subtle" aria-label={tr('Priblížiť')} title={tr('Priblížiť (Ctrl + koliesko)')} onClick={() => setZoom((z) => Math.min(200, z + 10))}>+</Button>
            </span>
          )}
          <TabList size="small" selectedValue={view} onTabSelect={(_, d) => setView(d.value as View)}>
            <Tab value="day">{tr('Deň')}</Tab>
            <Tab value="workweek">{tr('Pracovný týždeň')}</Tab>
            <Tab value="week">{tr('Týždeň')}</Tab>
            <Tab value="month">{tr('Mesiac')}</Tab>
          </TabList>
        </div>
        {error && (
          <div className="pane-error pad">
            ⚠ {error} <button className="link" onClick={props.onSettings}>{tr('Nastavenia konta')}</button>
          </div>
        )}
        {pending && (
          <div className="cal-pending">
            <span>{tr('Udalosť „')}{pending.ev.summary || tr('(bez názvu)')}{tr('“ má účastníkov. Poslať im aktualizáciu s novým časom?')}</span>
            {pending.err && <span className="pane-error">{pending.err}</span>}
            <Button size="small" appearance="primary" disabled={pending.busy} onClick={async () => { setPending({ ...pending, busy: true }); if (await commitMove(pending.ev, true)) setPending(null); else setPending(null); }}>{tr('Poslať')}</Button>
            <Button size="small" disabled={pending.busy} onClick={async () => { setPending({ ...pending, busy: true }); await commitMove(pending.ev, false); setPending(null); }}>{tr('Uložiť bez poslania')}</Button>
            <Button size="small" appearance="subtle" disabled={pending.busy} onClick={() => { setPending(null); setTick((t) => t + 1); }}>{tr('Zrušiť')}</Button>
          </div>
        )}
        {view === 'month' ? (
          <div className="cal-month">
            {[tr('Po'), tr('Ut'), tr('St'), tr('Št'), tr('Pi'), tr('So'), tr('Ne')].map((d) => <div key={d} className="cal-month-head">{d}</div>)}
            {days.map((d) => {
              const list = dayEvents(d).sort((a, b) => Number(b.allDay) - Number(a.allDay) || Date.parse(a.start) - Date.parse(b.start));
              return (
                <div
                  key={d.toISOString()}
                  className={`cal-month-day ${d.getMonth() !== anchor.getMonth() ? 'other' : ''} ${sameDay(d, now) ? 'today' : ''}`}
                  onDoubleClick={() => newAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9))}
                >
                  <button className="cal-daynum" onClick={() => { setAnchor(d); setView('day'); }}>{d.getDate()}</button>
                  {list.slice(0, 4).map((e) => (
                    <button key={`${e.uid}-${e.start}`} className="cal-chip" style={{ borderInlineStartColor: colorOf(e) }} onClick={() => setEdit(e)}>
                      {!e.allDay && <span className="muted">{fmtTime(e.start)} </span>}
                      {e.summary}
                    </button>
                  ))}
                  {list.length > 4 && <span className="muted small">+{list.length - 4}{' '}{tr('ďalšie')}</span>}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="cal-week" style={{ ['--days' as string]: days.length }}>
            <div className="cal-head">
              <div className="cal-gutter" />
              {days.map((d) => (
                <div key={d.toISOString()} className={`cal-dayhead ${sameDay(d, now) ? 'today' : ''}`}>
                  <span className="cal-wd">{d.toLocaleDateString(locale(), { weekday: 'short' })}</span>
                  <span className="cal-dn">{d.getDate()}</span>
                </div>
              ))}
            </div>
            <div className="cal-allday">
              <div className="cal-gutter muted small">{tr('celý deň')}</div>
              {days.map((d) => (
                <div key={d.toISOString()} className="cal-allday-cell" onDoubleClick={() => newAt(d, true)}>
                  {dayEvents(d).filter((e) => e.allDay || Date.parse(e.end) - Date.parse(e.start) >= DAY_MS).map((e) => (
                    <button key={`${e.uid}-${e.start}`} className="cal-chip" style={{ borderInlineStartColor: colorOf(e) }} onClick={() => setEdit(e)}>{e.summary}</button>
                  ))}
                </div>
              ))}
            </div>
            <div className="cal-scroll" ref={scroller}>
              <div className="cal-grid" ref={gridRef} style={{ height: 24 * HOUR, ['--hour' as string]: `${HOUR}px`, ['--slot' as string]: `${slot}px` }}>
                <div className="cal-gutter">
                  {Array.from({ length: 24 }, (_, h) => <div key={h} className="cal-hour-label" style={{ top: h * HOUR }}>{h}:00</div>)}
                </div>
                {days.map((d) => {
                  const list = dayEvents(d).filter((e) => !e.allDay && Date.parse(e.end) - Date.parse(e.start) < DAY_MS);
                  return (
                    <div
                      key={d.toISOString()}
                      className={`cal-col ${sameDay(d, now) ? 'today' : ''}`}
                      onClick={(ev) => {
                        if (ev.target !== ev.currentTarget) return;
                        const y = ev.nativeEvent.offsetY;
                        const mins = Math.floor((y / HOUR) * (60 / scale)) * scale;
                        newAt(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, mins), false, Math.max(scale, 30));
                      }}
                    >
                      {layout(list).map(({ ev, col, cols }) => {
                        const dr = drag?.key === evKey(ev) ? drag : null;
                        const s = Math.max(Date.parse(ev.start), d.getTime());
                        const e = Math.min(Date.parse(ev.end), d.getTime() + DAY_MS);
                        if (dr) return null;
                        const top = ((s - d.getTime()) / 3600000) * HOUR;
                        const h = Math.max(((e - s) / 3600000) * HOUR, 20);
                        return (
                          <button
                            key={`${ev.uid}-${ev.start}`}
                            className={`cal-event ${h < 38 ? 'short' : ''} ${canDrag(ev) ? 'draggable' : ''}`}
                            style={{ top, height: h - 2, insetInlineStart: `${(col / cols) * 100}%`, width: `calc(${100 / cols}% - 2px)`, borderInlineStartColor: colorOf(ev), background: `${colorOf(ev)}1f` }}
                            onPointerDown={(pe) => startDrag(ev, 'move', pe)}
                            onClick={() => !justDragged.current && setEdit(ev)}
                            title={`${ev.summary}${ev.location ? ` · ${ev.location}` : ''}${canDrag(ev) ? tr('\nPresuň ťahaním, dĺžku zmeň ťahaním za spodný okraj') : ev.rrule || ev.recurrenceId ? tr('\nOpakovanú udalosť zmeň v detaile') : ''}`}
                          >
                            <b>{ev.summary}</b>
                            <span className="muted"><bdi dir="ltr">{fmtTime(ev.start)}–{fmtTime(ev.end)}</bdi>{ev.location ? ` · ${ev.location}` : ''}</span>
                            {canDrag(ev) && <span className="cal-resize" onPointerDown={(pe) => startDrag(ev, 'resize', pe)} />}
                          </button>
                        );
                      })}
                      {(() => {
                        // náhľad ťahanej udalosti v tomto dni
                        if (!drag) return null;
                        const ev = events.find((x) => evKey(x) === drag.key);
                        if (!ev || drag.start >= d.getTime() + DAY_MS || drag.end <= d.getTime()) return null;
                        const s = Math.max(drag.start, d.getTime());
                        const e = Math.min(drag.end, d.getTime() + DAY_MS);
                        const top = ((s - d.getTime()) / 3600000) * HOUR;
                        const h = Math.max(((e - s) / 3600000) * HOUR, 20);
                        const t = (x: number) => new Date(x).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
                        return (
                          <div className={`cal-event dragging ${h < 38 ? 'short' : ''}`} style={{ top, height: h - 2, insetInlineStart: 0, width: 'calc(100% - 2px)', borderInlineStartColor: colorOf(ev), background: `${colorOf(ev)}40` }}>
                            <b>{ev.summary || tr('(bez názvu)')}</b>
                            <span className="muted"><bdi dir="ltr">{t(drag.start)}–{t(drag.end)}</bdi></span>
                          </div>
                        );
                      })()}
                      {sameDay(d, now) && <div className="cal-now" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR }} />}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
      {edit && cals && (
        <EventDialog event={edit} calendars={cals} account={props.account} zimbra={props.zimbra} meet={props.meet} onClose={() => setEdit(null)} onSave={saveEvent} onDelete={deleteEvent} />
      )}
    </section>
  );
}

/** Malý mesačný kalendár na výber dňa. */
function MiniMonth(props: { value: Date; onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(() => new Date(props.value.getFullYear(), props.value.getMonth(), 1));
  useEffect(() => setMonth(new Date(props.value.getFullYear(), props.value.getMonth(), 1)), [props.value]);
  const start = mondayOf(month);
  const today = new Date();
  return (
    <div className="mini-month">
      <div className="mini-head">
        <button className="linkbtn" aria-label={tr('Predchádzajúci mesiac')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>‹</button>
        <span>{month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</span>
        <button className="linkbtn" aria-label={tr('Nasledujúci mesiac')} onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>›</button>
      </div>
      <div className="mini-grid">
        {[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i} className="mini-wd">{new Date(2024, 0, 1 + i).toLocaleDateString(locale(), { weekday: 'narrow' })}</span>)}
        {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((d) => (
          <button
            key={d.toISOString()}
            className={`mini-day ${d.getMonth() !== month.getMonth() ? 'other' : ''} ${sameDay(d, today) ? 'today' : ''} ${sameDay(d, props.value) ? 'sel' : ''}`}
            onClick={() => props.onPick(d)}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}
