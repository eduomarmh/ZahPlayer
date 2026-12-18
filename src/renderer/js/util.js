import { ICONS } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny hyperscript helper: h('div', {class:'x', onclick}, child, ...) */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}
export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const mount = (el, ...children) => append(clear(el), children);

const iconCache = new Map();
export function icon(name, cls = '') {
  let tpl = iconCache.get(name);
  if (!tpl) {
    tpl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tpl.setAttribute('viewBox', '0 0 24 24');
    tpl.innerHTML = ICONS[name] || '';
    iconCache.set(name, tpl);
  }
  const s = tpl.cloneNode(true);
  s.setAttribute('class', `i ${cls}`.trim());
  s.setAttribute('aria-hidden', 'true');
  return s;
}

export function fmtTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
/** Keeps technical values (sizes, bitrates) left-to-right inside Arabic sentences. */
export const iso = (s) => `\u2066${s}\u2069`;
export function fmtBytes(n) {
  if (!n) return iso('0 B');
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  return iso(`${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`);
}
export const fmtBitrate = (bps) => (bps ? iso(bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : `${Math.round(bps / 1e3)} kbps`) : '—');

/** "1:02:30" / "90" / "1:30" → seconds */
export function parseTime(str) {
  if (typeof str === 'number') return str;
  const s = String(str || '').trim();
  if (!s) return 0;
  const parts = s.split(':').map(Number);
  if (parts.some((p) => !Number.isFinite(p))) return NaN;
  return parts.reduce((a, p) => a * 60 + p, 0);
}

export const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const throttleRaf = (fn) => { let q = false; let last; return (...a) => { last = a; if (q) return; q = true; requestAnimationFrame(() => { q = false; fn(...last); }); }; };
export const basename = (p) => String(p || '').split(/[\\/]/).pop();
export const dirname = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');
export const stripExt = (n) => n.replace(/\.[^.]+$/, '');
export const isUrl = (s) => /^(https?:\/\/)[^\s]+$/i.test(String(s || '').trim());
export const mediaSrc = (p) => `zah://app/media?p=${encodeURIComponent(p)}`;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function fmtEta(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  return fmtTime(sec);
}
export function relDate(ms, locale) {
  try { return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.round((Date.now() - ms) / 86400000), 'day'); } catch { return ''; }
}
export function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
