let dict = {};
let fallback = {};
let current = 'en';

const load = async (l) => (await fetch(`zah://app/ui/locales/${l}.json`)).json();

export function resolveLang(pref, systemLocale = navigator.language) {
  if (pref === 'ar' || pref === 'en') return pref;
  return String(systemLocale).toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

export async function setLanguage(pref, systemLocale) {
  const l = resolveLang(pref, systemLocale);
  if (!Object.keys(fallback).length) fallback = await load('en');
  dict = l === 'en' ? fallback : await load(l);
  current = l;
  document.documentElement.lang = l;
  document.documentElement.dir = l === 'ar' ? 'rtl' : 'ltr';
  return l;
}

export const lang = () => current;
export const isRtl = () => current === 'ar';

export function t(key, vars) {
  if (vars && vars.n === 1) {
    const one = dict[key + '.one'] ?? fallback[key + '.one'];
    if (one !== undefined) key = key + '.one';
  }
  let s = dict[key] ?? fallback[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

// language name in the UI language
export function langName(code) {
  if (!code || /^(und|zxx|mis|mul)$/i.test(code)) return '';
  try { return new Intl.DisplayNames([current], { type: 'language' }).of(code) || code; } catch { return code; }
}

export function fmtNumber(n) { return new Intl.NumberFormat('en-US').format(n); }
export function fmtDate(ms) { return new Intl.DateTimeFormat(current === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { dateStyle: 'medium' }).format(ms); }
export function fmtDurationLong(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h) return current === 'ar' ? `${h} س ${m} د` : `${h}h ${m}m`;
  if (m) return current === 'ar' ? `${m} د` : `${m} min`;
  return current === 'ar' ? `${sec} ث` : `${sec}s`;
}
