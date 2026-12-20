// Štartovací banner „Orbita“ (svetlý štýl: modré O ako obežná dráha, obálka, obiehajúca planéta), kým sa nenačíta hlavné okno.
import { app, BrowserWindow } from 'electron';

import { tr } from '../core/i18n';
import { INTER_WOFF, JAKARTA_WOFF } from './splash-fonts';

// autori a verzia vpravo dole (text schválený používateľom)
const CREDIT = 'VIA.IMAGIA.COM & Claude AI (Anthropic)';

const html = (version: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Inter';src:url(data:font/woff;base64,${INTER_WOFF}) format('woff');font-weight:400}
@font-face{font-family:'Plus Jakarta Sans';src:url(data:font/woff;base64,${JAKARTA_WOFF}) format('woff');font-weight:700}
html,body{margin:0;height:100%;background:#FAFBFD;overflow:hidden;-webkit-user-select:none;cursor:default}
svg{display:block;width:100%;height:100%}
text{font-family:'Inter','Segoe UI Variable Text','Segoe UI',-apple-system,BlinkMacSystemFont,'Ubuntu',Arial,sans-serif}
.brand{font-family:'Plus Jakarta Sans','Segoe UI Variable Display','Segoe UI',-apple-system,BlinkMacSystemFont,'Ubuntu',Arial,sans-serif}
@keyframes load{0%{transform:translateX(-56px)}100%{transform:translateX(150px)}}
@keyframes rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.bar{animation:load 1.6s ease-in-out infinite}
.in{animation:rise .6s ease-out both}.in2{animation-delay:.15s}
</style></head><body>
<svg viewBox="0 0 720 405">
<defs><clipPath id="track"><rect x="290" y="344" width="140" height="3" rx="1.5"/></clipPath></defs>
<g fill="none" stroke-width="1.5">
<circle cx="360" cy="150" r="235" stroke="#F2F5FA"/><circle cx="360" cy="150" r="175" stroke="#EEF2F8"/><circle cx="360" cy="150" r="120" stroke="#E6EDF5"/>
</g>
<g transform="translate(280.6 66.3) scale(.62)">
  <g transform="rotate(-16 128 138)">
    <path id="orb" d="M30 138 a98 40 0 1 0 196 0 a98 40 0 1 0 -196 0" fill="none" stroke="#CFD5F6" stroke-width="5"/>
  </g>
  <circle cx="120" cy="140" r="66" fill="none" stroke="#7EAEEA" stroke-width="24"/>
  <g transform="rotate(-12 182 74)">
    <rect x="150" y="52" width="64" height="46" rx="10" fill="#FFFFFF" stroke="#4E9E86" stroke-width="5"/>
    <path d="M157 60 L182 78 L207 60" fill="none" stroke="#4E9E86" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <g transform="rotate(-16 128 138)">
    <circle r="10" fill="#F4C29C"><animateMotion dur="8s" repeatCount="indefinite" path="M30 138 a98 40 0 1 0 196 0 a98 40 0 1 0 -196 0"/></circle>
  </g>
</g>
<text class="brand in" x="360" y="276" text-anchor="middle" font-size="40" font-weight="700" fill="#22304A" letter-spacing="-0.5">Orbita</text>
<text class="in in2" x="360" y="300" text-anchor="middle" font-size="13" fill="#5B6884">${tr('pošta, kalendár a úlohy na jednej dráhe')}</text>
<rect x="290" y="344" width="140" height="3" rx="1.5" fill="#E9EEF5"/>
<g clip-path="url(#track)"><rect class="bar" x="290" y="344" width="56" height="3" rx="1.5" fill="#7EAEEA"/></g>
<text x="360" y="366" text-anchor="middle" font-size="11.5" fill="#6B7790">${tr('Pripájam kontá…')}</text>
<text x="704" y="394" text-anchor="end" font-size="11" fill="#6B7790">${CREDIT} · ${tr('verzia {0}', version)}</text>
</svg></body></html>`;

/** Zobrazí banner; vráti funkciu, ktorá ho zavrie (najskôr po minDuration ms). */
export function showSplash(minDuration = 1400): (after: () => void) => void {
  const started = Date.now();
  const w = new BrowserWindow({
    width: 560,
    height: 315,
    frame: false,
    resizable: false,
    movable: true,
    skipTaskbar: true,
    // na Macu nie navrchu – inak by zakryl otázku Kľúčenky na prístup k uloženým heslám a program by vyzeral zaseknutý
    alwaysOnTop: process.platform !== 'darwin',
    show: false,
    center: true,
    backgroundColor: '#FAFBFD',
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  w.once('ready-to-show', () => w.show());
  void w.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html(app.getVersion()))}`);
  let closed = false;
  // poistka: ak hlavné okno dlho nie je pripravené (napr. čaká na Kľúčenku), banner po 12 s zmizne sám
  const guard = setTimeout(() => {
    if (!closed && !w.isDestroyed()) w.close();
  }, 12_000);
  return (after) => {
    clearTimeout(guard);
    if (closed) return after();
    closed = true;
    setTimeout(() => {
      after();
      if (!w.isDestroyed()) w.close();
    }, Math.max(0, minDuration - (Date.now() - started)));
  };
}
