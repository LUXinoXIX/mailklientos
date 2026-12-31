// Pomocník: otvorenie okna s návodom (F1, ozubené koliesko, ⋯, tlačidlo ? v nastaveniach).
import { Button, Tooltip } from '@fluentui/react-components';
import { tr } from '../core/i18n';

/** Kapitoly Pomocníka (kotvy v help/<jazyk>/index.html). */
export type HelpChapter = 'zaciname' | 'posta' | 'pisanie' | 'kalendar' | 'ulohy-kontakty' | 'suhrn' | 'zimbra' | 'bezpecnost' | 'skratky' | 'vzhlad';

/** Tmavý vzhľad podľa skutočnej farby pozadia programu (platí pre všetky témy, aj vlastné). */
function uiIsDark(): boolean {
  const el = document.querySelector('.fui-FluentProvider') ?? document.body;
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(getComputedStyle(el).backgroundColor);
  if (!m) return false;
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
}

export function openHelp(chapter?: HelpChapter) {
  void window.mailApi?.openHelp(chapter, uiIsDark());
}

/** Malé tlačidlo ? do nadpisu dialógu nastavení – otvorí príslušnú kapitolu. */
export function HelpButton(props: { chapter: HelpChapter }) {
  return (
    <Tooltip content={tr('Pomocník k tomuto nastaveniu (F1)')} relationship="label">
      <Button
        appearance="subtle"
        size="small"
        className="help-btn"
        aria-label={tr('Pomocník')}
        onClick={() => openHelp(props.chapter)}
      >
        ?
      </Button>
    </Tooltip>
  );
}
