import { h, icon, mount, isUrl } from '../util.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { emptyState } from '../components.js';
import { jobList } from './jobs-ui.js';
import { openDownloadDialog } from '../dialogs/download.js';
import { toast } from '../ui.js';
import { installEngine } from '../engines.js';

export async function downloadsView(root) {
  const view = h('div', { class: 'view' });
  mount(root, view);

  const input = h('input', { class: 'input', placeholder: t('dl.pasteHere'), spellcheck: 'false', style: { height: '48px', borderRadius: '999px', paddingInline: '20px' } });
  const go = () => {
    const v = input.value.trim();
    if (!v) return;
    if (!isUrl(v)) { toast({ title: t('dl.invalidUrl'), kind: 'warn' }); return; }
    openDownloadDialog(v); input.value = '';
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const pasteBtn = h('button', { class: 'btn lg', onclick: async () => { const x = (await api('app:readClipboard')).trim(); if (isUrl(x)) openDownloadDialog(x); else { input.value = x; input.focus(); } } }, icon('clipboard-paste', 'sm'), t('omni.paste'));
  const goBtn = h('button', { class: 'btn primary lg', onclick: go }, icon('download', 'sm'), t('dl.continue'));

  const banner = h('div');
  const renderBanner = () => {
    const eng = state.engines;
    if (!eng || eng.ytdlp.installed) { mount(banner); return; }
    const bar = h('div', { class: 'progress', hidden: true, style: { marginTop: '10px' } }, h('i', { style: { width: '0%' } }));
    const b = h('button', { class: 'btn primary', onclick: async () => {
      b.disabled = true; bar.hidden = false;
      try { await installEngine('ytdlp', (f) => { bar.firstChild.style.width = `${Math.round(f * 100)}%`; }); } catch (e) { b.disabled = false; bar.hidden = true; toast({ title: t('engines.installFailed'), text: e.message, kind: 'err' }); }
    } }, icon('download', 'sm'), t('engines.installYtdlp'));
    mount(banner, h('div', { class: 'panel', style: { borderColor: 'color-mix(in srgb, var(--warn) 45%, transparent)', marginBottom: '16px' } },
      h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '14px' } }, h('span', { style: { color: 'var(--warn)', marginTop: '2px' } }, icon('triangle-alert')), h('div', { class: 'grow' }, h('b', null, t('engines.ytdlpTitle')), h('div', { class: 'muted' }, t('engines.ytdlpText')), bar), b)));
  };
  renderBanner();

  const listEl = h('div', { class: 'col', style: { gap: '10px' } });
  const clearBtn = h('button', { class: 'btn sm ghost', onclick: () => api('jobs:clearFinished') }, icon('check-check', 'sm'), t('jobs.clearFinished'));
  const countEl = h('span', { class: 'chip' });
  const stop = jobList(listEl, (j) => j.type === 'download', {
    empty: emptyState({ ic: 'download', title: t('dl.emptyTitle'), text: t('dl.emptyText') }),
    onCount: (n) => { countEl.textContent = String(n); clearBtn.hidden = !n; },
  });

  mount(view,
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, t('nav.downloads')), h('div', { class: 'sub' }, t('dl.subtitle')))),
    banner,
    h('div', { class: 'row', style: { gap: '10px' } }, h('div', { class: 'grow' }, input), pasteBtn, goBtn),
    h('div', { class: 'section' }, h('div', { class: 'section-head' }, h('div', { class: 'row' }, h('h2', null, t('dl.queue')), countEl), clearBtn), listEl));

  const off = bus.on('engines:changed', renderBanner);
  return () => { stop(); off(); };
}
