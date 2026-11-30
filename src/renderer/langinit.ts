// Jazyk rozhrania pre okno: posiela ho hlavný proces (preload → mailApi.uiLang). Musí byť prvý import v renderer.tsx.
import { isRtl, lang, setLang } from '../core/i18n';

setLang(window.mailApi?.uiLang || (() => { try { return localStorage.getItem('uiLang'); } catch { return null; } })() || 'sk');
document.documentElement.lang = lang();
document.documentElement.dir = isRtl() ? 'rtl' : 'ltr';
