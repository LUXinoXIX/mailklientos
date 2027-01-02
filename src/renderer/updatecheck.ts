// Ručná kontrola aktualizácií (ozubené koliesko / Súbor, okno O programe): vždy povie výsledok.
import { tr } from '../core/i18n';

/** Spustí kontrolu a priebežne hlási text; vráti funkciu na zrušenie sledovania. */
export function checkForUpdatesUi(say: (text: string) => void): () => void {
  const api = window.mailApi;
  if (!api) return () => undefined;
  let done = false;
  let off: () => void = () => undefined;
  const finish = (text: string) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    off();
    say(text);
  };
  let timer = setTimeout(() => finish(tr('Kontrola aktualizácií sa nepodarila. Skontrolujte pripojenie k internetu a skúste to znova.')), 90_000);
  off = api.onAppEvent((ev) => {
    if (ev.type !== 'update') return;
    if (ev.state === 'none') void api.appInfo().then((r) => finish(tr('Máte najnovšiu verziu programu Orbita ({0}).', r.ok ? r.data.version : '')));
    else if (ev.state === 'downloading') {
      // sťahovanie môže trvať dlhšie – hlásenie o zlyhaní až po 10 min
      clearTimeout(timer);
      timer = setTimeout(() => finish(tr('Sťahovanie novej verzie trvá dlho. Program ju ponúkne, keď bude stiahnutá.')), 600_000);
      say(tr('Našla sa nová verzia, sťahujem ju na pozadí…'));
    }
    else if (ev.state === 'ready') finish(tr('Nová verzia {0} je pripravená – kliknite na „Reštartovať a aktualizovať“.', ev.version ?? ''));
    else if (ev.state === 'manual') finish(tr('Je k dispozícii Orbita {0}. Nainštalujte ju ručne cez „Stiahnuť ručne“.', ev.version ?? ''));
    else if (ev.state === 'error') finish(tr('Kontrola aktualizácií sa nepodarila. Skontrolujte pripojenie k internetu a skúste to znova.'));
  });
  say(tr('Hľadám novú verziu…'));
  void api.updateCheck().then((r) => {
    if (!r.ok || !r.data) finish(tr('Aktualizácie fungujú len v nainštalovanej verzii programu.'));
  });
  return () => {
    done = true;
    clearTimeout(timer);
    off();
  };
}
