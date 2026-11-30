// Preklady rozhrania. Kľúčom je pôvodný slovenský text (ako gettext): tr('Nová správa').
// Premenné v texte: tr('Uložené: {0} do {1}', n, priečinok). Chýbajúci preklad = slovenský text.
// Jazyk sa nastaví raz pri štarte (langinit v hlavnom procese aj v rozhraní) – zmena = reštart programu.
import en from '../i18n/en.json';
import de from '../i18n/de.json';
import cs from '../i18n/cs.json';
import hu from '../i18n/hu.json';
import pl from '../i18n/pl.json';
import uk from '../i18n/uk.json';
import he from '../i18n/he.json';
import ar from '../i18n/ar.json';

export type Lang = 'sk' | 'en' | 'de' | 'cs' | 'hu' | 'pl' | 'uk' | 'he' | 'ar';

export const LANGS: Array<{ id: Lang; name: string; locale: string; rtl?: boolean }> = [
  { id: 'sk', name: 'Slovenčina', locale: 'sk-SK' },
  { id: 'en', name: 'English', locale: 'en-GB' },
  { id: 'de', name: 'Deutsch', locale: 'de-DE' },
  { id: 'cs', name: 'Čeština', locale: 'cs-CZ' },
  { id: 'hu', name: 'Magyar', locale: 'hu-HU' },
  { id: 'pl', name: 'Polski', locale: 'pl-PL' },
  { id: 'uk', name: 'Українська', locale: 'uk-UA' },
  { id: 'he', name: 'עברית', locale: 'he-IL', rtl: true },
  { id: 'ar', name: 'العربية', locale: 'ar', rtl: true },
];

const DICTS: Partial<Record<Lang, Record<string, string>>> = { en, de, cs, hu, pl, uk, he, ar };

let cur: Lang = 'sk';
let dict: Record<string, string> = {};

export const isLang = (x: unknown): x is Lang => typeof x === 'string' && LANGS.some((l) => l.id === x);

export function setLang(l: unknown) {
  cur = isLang(l) ? l : 'sk';
  dict = DICTS[cur] ?? {};
}

/** aktuálny jazyk */
export const lang = () => cur;
/** jazyk sa píše sprava doľava (hebrejčina, arabčina) */
export const isRtl = () => !!LANGS.find((l) => l.id === cur)?.rtl;
/** locale pre dátumy a čísla (toLocaleString) */
export const locale = () => LANGS.find((l) => l.id === cur)?.locale ?? 'sk-SK';

/** preklad textu; {0}, {1}… nahradí argumentmi */
export function tr(s: string, ...args: unknown[]): string {
  const r = (cur === 'sk' ? s : dict[s] || s);
  return args.length ? r.replace(/\{(\d+)\}/g, (m, i: string) => (Number(i) < args.length ? String(args[Number(i)] ?? '') : m)) : r;
}
