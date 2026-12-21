// Téma Orbita – doplnky pre konto Zimbra: dlaždice (Neprítomnosť, Filtre, Aktovka, Heslo) a pás s automatickou odpoveďou.
import { useEffect, useState } from 'react';
import { Briefcase20Regular, Filter20Regular, LockClosed20Regular, WeatherSunny20Regular } from '@fluentui/react-icons';
import type { ServerOoo } from '../../core/api';
import { tr, locale } from '../../core/i18n';

export interface ZimbraInfo {
  ooo: ServerOoo | null;
  filters: number | null;
  docs: number | null;
}

/** Stav neprítomnosti, počet filtrov a súborov v Aktovke (načíta sa pri zmene konta a pri tick). */
export function useZimbraInfo(accountId: string | null, tick: number): [ZimbraInfo, (o: ServerOoo) => void] {
  const [info, setInfo] = useState<ZimbraInfo>({ ooo: null, filters: null, docs: null });
  useEffect(() => {
    const api = window.mailApi;
    setInfo({ ooo: null, filters: null, docs: null });
    if (!api || !accountId) return;
    let alive = true;
    void api.zimbraGetOoo(accountId).then((r) => alive && r.ok && setInfo((i) => ({ ...i, ooo: r.data })));
    void api.zimbraGetFilters(accountId).then((r) => alive && r.ok && setInfo((i) => ({ ...i, filters: r.data.length })));
    void api.zimbraBriefcase(accountId, '').then((r) => alive && r.ok && setInfo((i) => ({ ...i, docs: r.data.length })));
    return () => {
      alive = false;
    };
  }, [accountId, tick]);
  return [info, (o) => setInfo((i) => ({ ...i, ooo: o }))];
}

const dateOf = (iso?: string) => (iso ? new Date(iso).toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: 'numeric' }) : '');

export function ZimbraTiles(props: {
  info: ZimbraInfo;
  onOpen: (tab: 'ooo' | 'filters' | 'password') => void;
  onBriefcase: () => void;
}) {
  const { ooo, filters, docs } = props.info;
  const on = oooActive(ooo);
  const expired = !!ooo?.enabled && !on;
  return (
    <>
      <div className="folder-section">Zimbra</div>
      <div className="ob-ztiles">
        <button className={`ob-ztile ${on ? 'warm' : ''}`} onClick={() => props.onOpen('ooo')}>
          <WeatherSunny20Regular />
          <b>{tr('Neprítomnosť')}</b>
          <span>{ooo ? (on ? tr('zapnutá') : expired ? tr('skončila') : tr('vypnutá')) : '…'}</span>
        </button>
        <button className="ob-ztile" onClick={() => props.onOpen('filters')}>
          <Filter20Regular />
          <b>{tr('Filtre')}</b>
          <span>{filters === null ? '…' : tr('pravidlá: {0}', filters)}</span>
        </button>
        <button className="ob-ztile" onClick={props.onBriefcase}>
          <Briefcase20Regular />
          <b>{tr('Aktovka')}</b>
          <span>{docs === null ? '…' : tr('súbory: {0}', docs)}</span>
        </button>
        <button className="ob-ztile" onClick={() => props.onOpen('password')}>
          <LockClosed20Regular />
          <b>{tr('Heslo')}</b>
          <span>{tr('zmeniť')}</span>
        </button>
      </div>
    </>
  );
}

/** Pás v hornom riadku, keď je na serveri zapnutá automatická odpoveď. */
/** automatická odpoveď naozaj beží: zapnutá a dátum „do“ ešte neuplynul (Zimbra po ňom neodpovedá) */
export function oooActive(o: ServerOoo | null | undefined) {
  if (!o?.enabled) return false;
  if (!o.until) return true;
  const end = new Date(`${o.until.slice(0, 10)}T23:59:59`);
  return !(end.getTime() < Date.now());
}

export function OooPill(props: { accountId: string; ooo: ServerOoo | null; onChange: (o: ServerOoo) => void; onOpen: () => void; onStatus: (s: string) => void }) {
  const o = props.ooo;
  if (!o || !oooActive(o)) return null;
  return (
    <div className="ob-ooo">
      <WeatherSunny20Regular />
      <button className="ob-ooo-txt" onClick={props.onOpen} title={tr('Upraviť neprítomnosť')}>
        {o.until ? tr('Automatická odpoveď do {0}', dateOf(o.until)) : tr('Automatická odpoveď je zapnutá')}
      </button>
      <button
        className="ob-ooo-off"
        onClick={async () => {
          const next = { ...o, enabled: false };
          const r = await window.mailApi!.zimbraSetOoo(props.accountId, next);
          if (r.ok) {
            props.onChange(next);
            props.onStatus(tr('Automatická odpoveď je vypnutá.'));
          } else props.onStatus(r.error);
        }}
      >
        {tr('Vypnúť')}
      </button>
    </div>
  );
}
