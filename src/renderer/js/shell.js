import { h, icon, mount, $, isUrl } from './util.js';
import { t } from './i18n.js';
import { api } from './api.js';
import { state, bus } from './bus.js';
import { menuFor, promptDialog } from './ui.js';
import { openDownloadDialog } from './dialogs/download.js';
import { labelParts } from './shortcuts.js';

export const THEMES = ['dark', 'light', 'black', 'slate', 'mocha', 'paper'];

export function navigate(hash) { if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = hash; }

/* ------------------------------ theme ------------------------------ */
function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function applyTheme() {
  const s = state.settings;
  const root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.platform = state.platform;
  root.style.setProperty('--accent', s.accent);
  root.style.setProperty('--accent-ink', luminance(s.accent) > 0.4 ? '#17120a' : '#ffffff');
  const cs = getComputedStyle(root);
  api('app:setTitleBar', { color: cs.getPropertyValue('--bg').trim(), symbol: cs.getPropertyValue('--text').trim(), light: ['light', 'paper'].includes(s.theme) }).catch(() => {});
}

/* ------------------------------ topbar ------------------------------ */
export function renderTopbar({ onToggleSidebar }) {
  const bar = $('#topbar');
  const input = h('input', { type: 'text', id: 'omni', placeholder: t('omni.placeholder'), spellcheck: 'false', autocomplete: 'off', 'aria-label': t('omni.placeholder') });
  const submit = () => {
    const v = input.value.trim();
    if (!v) return;
    if (isUrl(v)) { openDownloadDialog(v); input.value = ''; } else navigate(`#/search/${encodeURIComponent(v)}`);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') input.blur(); });
  const paste = h('button', { class: 'ibtn sm', title: t('omni.paste'), 'aria-label': t('omni.paste'), onclick: async () => {
    const text = (await api('app:readClipboard')).trim();
    if (isUrl(text)) openDownloadDialog(text); else { input.value = text; input.focus(); }
  } }, icon('clipboard-paste'));
  const go = h('button', { class: 'ibtn sm', title: t('omni.go'), 'aria-label': t('omni.go'), onclick: submit }, icon('arrow-right', 'flip'));

  const themeBtn = h('button', { class: 'ibtn', title: t('settings.theme'), 'aria-label': t('settings.theme'), onclick: () => menuFor(themeBtn, THEMES.map((th) => ({
    icon: state.settings.theme === th ? 'check' : 'palette', label: t(`theme.${th}`), onClick: () => api('settings:set', { theme: th }),
  }))) }, icon('palette'));
  const langBtn = h('button', { class: 'ibtn', title: t('settings.language'), 'aria-label': t('settings.language'), style: { fontWeight: 700, fontSize: '13px' }, onclick: () => {
    const cur = document.documentElement.lang;
    api('settings:set', { language: cur === 'ar' ? 'en' : 'ar' });
  } }, document.documentElement.lang === 'ar' ? 'EN' : 'ع');

  mount(bar,
    h('button', { class: 'ibtn', title: t('nav.toggleSidebar'), 'aria-label': t('nav.toggleSidebar'), onclick: onToggleSidebar }, icon('panel-left', 'flip')),
    h('a', { class: 'brand', href: '#/home', 'aria-label': 'ZahPlayer' }, h('img', { src: 'assets/logo-256.png', alt: '' }), h('b', null, 'Zah', h('span', null, 'Player'))),
    h('div', { class: 'spacer' }),
    h('div', { class: 'omni' }, h('span', { class: 'lead' }, icon('search')), input, h('div', { class: 'acts' }, paste, go)),
    h('div', { class: 'spacer' }),
    h('div', { class: 'top-actions' }, themeBtn, langBtn));
}

/* ------------------------------ sidebar ------------------------------ */
export function renderSidebar(route) {
  const side = $('#sidebar');
  const active = state.jobs ? [...state.jobs.values()].filter((j) => j.status === 'running' || j.status === 'queued').length : 0;
  const item = (name, ic, label, extra) => h('a', { class: `side-item ${route.name === name || (name === 'library' && route.name === 'playlist' && false) ? 'active' : ''}`, href: `#/${name}`, title: label },
    icon(ic), h('span', { class: 'label' }, label), extra || null);
  const pls = state.library.playlists;
  const eng = state.engines;
  const missing = eng && (!eng.ytdlp.installed || !eng.ffmpeg.installed);

  mount(side,
    item('home', 'house', t('nav.home')),
    item('library', 'library', t('nav.library')),
    item('history', 'history', t('nav.history')),
    item('downloads', 'download', t('nav.downloads'), active ? h('span', { class: 'badge' }, String(active)) : null),
    item('tools', 'wrench', t('nav.tools')),
    item('settings', 'settings', t('nav.settings')),
    h('div', { class: 'side-sep' }),
    h('div', { class: 'side-title' }, h('span', null, t('nav.playlists')),
      h('button', { class: 'ibtn sm', title: t('library.newPlaylist'), 'aria-label': t('library.newPlaylist'), onclick: async () => {
        const name = await promptDialog({ title: t('library.newPlaylist'), label: t('library.playlistName'), confirmLabel: t('common.create') });
        if (name) { const p = await api('lib:createPlaylist', name); bus.emit('library:changed'); navigate(`#/playlist/${encodeURIComponent(p)}`); }
      } }, icon('plus', 'sm'))),
    h('div', { class: 'side-pl col', style: { gap: '2px' } },
      ...pls.slice(0, 40).map((p) => h('a', { class: `side-item ${route.name === 'playlist' && decodeURIComponent(route.arg || '') === p.path ? 'active' : ''}`, href: `#/playlist/${encodeURIComponent(p.path)}`, title: p.name },
        icon('list-video'), h('span', { class: 'label', dir: 'auto' }, p.name), h('span', { class: 'count' }, String(p.count))))),
    h('div', { class: 'side-foot' },
      missing ? h('a', { class: 'chip warn', href: '#/settings/engines' }, icon('triangle-alert', 'sm'), t('engines.setupNeeded')) : null,
      h('div', { style: { marginTop: '8px' } }, `ZahPlayer ${state.version}`)));
}

export function shortcutLabel(action) {
  const b = state.settings.shortcuts[action]?.[0];
  return labelParts(b).join('+');
}
