import { h, icon, mount, fmtTime } from '../util.js';
import { t, lang, fmtDurationLong } from '../i18n.js';
import { api } from '../api.js';
import { bus } from '../bus.js';
import { thumb, emptyState } from '../components.js';
import { playInContext } from '../playback.js';
import { segmented, confirmDialog, toast } from '../ui.js';

const loc = () => (lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB');
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

function dayLabel(ms) {
  const now = Date.now();
  if (dayKey(ms) === dayKey(now)) return t('history.today');
  if (dayKey(ms) === dayKey(now - 86400000)) return t('history.yesterday');
  return new Intl.DateTimeFormat(loc(), { weekday: 'long', day: 'numeric', month: 'long', year: new Date(ms).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }).format(ms);
}
const timeLabel = (ms) => new Intl.DateTimeFormat(loc(), { hour: 'numeric', minute: '2-digit' }).format(ms);

export async function historyView(root) {
  const view = h('div', { class: 'view' });
  mount(root, view);
  let alive = true;
  let filter = 'all';
  let query = '';
  let all = [];

  const clearBtn = h('button', { class: 'btn sm ghost', onclick: async () => {
    if (!await confirmDialog({ title: t('history.clear'), text: t('history.clearText'), confirmLabel: t('history.clear'), danger: true })) return;
    await api('lib:historyClear'); await load();
  } }, icon('trash-2', 'sm'), t('history.clear'));
  const search = h('input', { class: 'input', placeholder: t('history.search'), spellcheck: 'false', style: { width: '280px', maxWidth: '100%' } });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); render(); });
  const seg = segmented([{ value: 'all', label: t('history.all') }, { value: 'progress', label: t('history.inProgress') }, { value: 'finished', label: t('history.finished') }], filter, (v) => { filter = v; render(); });
  const stats = h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } });
  const listEl = h('div', { class: 'col', style: { gap: '4px' } });

  const removeOne = async (it) => { try { await api('lib:historyRemove', it.path); } catch (e) { toast({ title: t('common.error'), text: e.message, kind: 'err' }); return; } all = all.filter((x) => x.path !== it.path); render(); toast({ title: t('history.removed'), kind: 'ok', timeout: 1600 }); };
  const play = (it, restart) => { playInContext(it.path, it.playlistPath, restart ? { startAt: 0 } : {}).catch((e) => toast({ title: t('common.error'), text: e.message, kind: 'err' })); };

  function row(it) {
    const hs = it.history;
    const done = hs.status === 'finished';
    const pct = Math.min(100, Math.round((it.progress.pos / it.progress.dur) * 100));
    const status = done
      ? h('span', { class: 'chip ok' }, icon('circle-check', 'sm'), hs.times > 1 ? t('history.finishedN', { n: hs.times }) : t('history.finished'))
      : h('span', { class: 'chip accent' }, icon('play', 'sm fill'), t('history.stoppedAt', { time: fmtTime(it.progress.pos) }));
    const detail = done
      ? `${fmtTime(it.duration)} · ${t('history.finishedOn', { date: new Intl.DateTimeFormat(loc(), { dateStyle: 'medium' }).format(hs.done || hs.t) })}`
      : `${fmtTime(it.progress.pos)} / ${fmtTime(it.progress.dur)} · ${pct}% · ${t('history.left', { time: fmtDurationLong(Math.max(0, it.progress.dur - it.progress.pos)) })}`;
    const el = h('div', { class: 'hrow', tabindex: '0', onclick: () => play(it, done), onkeydown: (e) => { if (e.key === 'Enter') play(it, done); } },
      h('div', { class: 'h-time' }, timeLabel(hs.t)),
      thumb(it, { play: false }),
      h('div', { style: { minWidth: 0 } },
        h('div', { class: 't clamp2', dir: 'auto' }, it.name),
        it.playlist ? h('div', { class: 's clamp1', dir: 'auto' }, it.playlist) : null,
        h('div', { class: 'row', style: { gap: '8px', marginTop: '6px', flexWrap: 'wrap' } }, status, h('span', { class: 'faint' }, detail))),
      h('div', { class: 'row', style: { gap: '4px' } },
        h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); play(it, done); } }, icon(done ? 'rotate-ccw' : 'play', done ? 'sm' : 'sm fill'), done ? t('history.replay') : t('history.resume')),
        h('button', { class: 'ibtn sm', title: t('history.remove'), 'aria-label': t('history.remove'), onclick: (e) => { e.stopPropagation(); void removeOne(it); } }, icon('x'))));
    return el;
  }

  function render() {
    const fin = all.filter((i) => i.history.status === 'finished').length;
    const prog = all.length - fin;
    mount(stats, h('span', { class: 'chip ok' }, icon('circle-check', 'sm'), t('history.nFinished', { n: fin })), h('span', { class: 'chip accent' }, icon('play', 'sm fill'), t('history.nInProgress', { n: prog })));
    clearBtn.hidden = !all.length;
    const shown = all.filter((i) => (filter === 'all' || i.history.status === filter) && (!query || i.name.toLowerCase().includes(query) || i.playlist.toLowerCase().includes(query)));
    if (!all.length) { mount(listEl, emptyState({ ic: 'history', title: t('history.emptyTitle'), text: t('history.emptyText') })); return; }
    if (!shown.length) { mount(listEl, h('div', { class: 'faint', style: { padding: '24px', textAlign: 'center' } }, t('history.noMatch'))); return; }
    const nodes = [];
    let cur = '';
    for (const it of shown) {
      const k = dayKey(it.history.t);
      if (k !== cur) { cur = k; nodes.push(h('h3', { class: 'day-head' }, dayLabel(it.history.t))); }
      nodes.push(row(it));
    }
    mount(listEl, ...nodes);
  }

  async function load() { all = await api('lib:history'); if (alive) render(); }

  mount(view,
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, t('nav.history')), h('div', { class: 'sub' }, t('history.subtitle'))), clearBtn),
    h('div', { class: 'row', style: { gap: '12px', flexWrap: 'wrap', justifyContent: 'space-between' } }, h('div', { class: 'row', style: { gap: '12px', flexWrap: 'wrap' } }, seg, search), stats),
    listEl);
  await load();
  const off = bus.on('library:refreshed', load);
  return () => { alive = false; off(); };
}
