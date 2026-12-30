import { h, icon, mount, fmtBytes, fmtTime, dirname, basename, iso } from '../util.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { playInContext, openPaths } from '../playback.js';
import { navigate } from '../shell.js';
import { downloadMissing } from '../dialogs/missing.js';
import { playlistDetail } from './pl-detail.js';

const TYPE_ICON = { download: 'download', repair: 'wand-sparkles', compress: 'shrink', convert: 'refresh-cw', trim: 'scissors', analyze: 'activity' };

function errorMessage(job) {
  const e = job.error;
  if (!e) return '';
  if (job.type === 'download') { const k = `dl.err.${e.code}`; const m = t(k); if (m !== k) return m; }
  if (e.code === 'YTDLP_MISSING') return t('engines.ytdlpText');
  if (e.code === 'NO_INDEX') return t('repair.noIndex');
  if (e.code === 'UNREADABLE') return t('repair.unreadable');
  if (e.code === 'ENGINE_MISSING') return t('player.needFfmpegText');
  return e.message || t('common.error');
}

function statusText(job) {
  switch (job.status) {
    case 'queued': return t('jobs.queued');
    case 'paused': return t('jobs.paused');
    case 'canceled': return t('jobs.canceled');
    case 'error': return t('jobs.failed');
    case 'done': return t('jobs.done');
    default:
      if (job.phase === 'processing') return t('jobs.processing');
      return t('jobs.running');
  }
}

// job row that updates in place so the buttons keep working
export function jobCard(job, { renderReport } = {}) {
  const thumbEl = h('div', { class: 'jc-thumb' });
  const title = h('div', { class: 'jc-title clamp1', dir: 'auto' });
  const sub = h('div', { class: 'jc-sub' });
  const bar = h('i');
  const progress = h('div', { class: 'progress' }, bar);
  const stat = h('div', { class: 'jc-stat' });
  const body = h('div', { class: 'jc-extra' });
  const actions = h('div', { class: 'jc-actions' });
  const detail = playlistDetail();
  const el = h('div', { class: 'jc' }, thumbEl, h('div', { class: 'grow col', style: { gap: '6px', minWidth: 0 } }, title, sub, progress, stat, detail.el, body), actions);

  let shownThumb = null;
  let shownActions = '';

  const btn = (ic, label, fn, cls = '') => h('button', { class: `ibtn ${cls}`, title: label, 'aria-label': label, onclick: fn }, icon(ic));

  function update(j) {
    el.dataset.status = j.status;
    title.textContent = j.title;
    if (shownThumb !== (j.thumbnail || '')) {
      shownThumb = j.thumbnail || '';
      mount(thumbEl, shownThumb ? h('img', { src: shownThumb, alt: '', referrerpolicy: 'no-referrer' }) : icon(TYPE_ICON[j.type] || 'film'));
    }
    const running = j.status === 'running';
    const processing = running && j.phase === 'processing';
    progress.hidden = !(running || j.status === 'paused' || j.status === 'queued');
    progress.classList.toggle('ind', processing || (running && j.progress === 0 && j.type !== 'download') || j.status === 'queued');
    bar.style.width = `${Math.round((j.progress || 0) * 100)}%`;

    const parts = [];
    if (j.type !== 'download') parts.push(t(`tools.${j.type}`));
    else if (j.subtitle) parts.push(j.subtitle);
    if (j.spec?.mode === 'audio') parts.push(t('dl.audio'));
    else if (j.type === 'download' && j.spec?.quality) parts.push(j.spec.quality === 'best' ? t('dl.best') : `${j.spec.quality}p`);
    sub.textContent = parts.filter(Boolean).join(' · ');

    const s = [h('span', { class: `chip ${j.status === 'done' ? 'ok' : j.status === 'error' ? 'err' : running ? 'accent' : ''}` }, statusText(j))];
    if (running && !processing) {
      s.push(h('span', { class: 'muted' }, `${Math.round((j.progress || 0) * 100)}%`));
      if (j.speed) s.push(h('span', { class: 'muted' }, j.speed));
      if (j.eta !== null && j.eta !== undefined) s.push(h('span', { class: 'muted' }, `${t('jobs.eta')} ${fmtTime(j.eta)}`));
      if (j.item) s.push(h('span', { class: 'muted' }, `${j.item.index} / ${j.item.of}`));
      if (j.detail && j.type === 'download') s.push(h('span', { class: 'faint clamp1', dir: 'auto', style: { flex: 1, minWidth: 0 } }, j.detail));
    }
    if (j.status === 'done' && j.output) {
      try { s.push(h('span', { class: 'faint mono clamp1', style: { direction: 'ltr', flex: 1, minWidth: 0 } }, basename(j.output))); } catch { /* ignore */ }
    }
    if (j.status === 'error') s.push(h('span', { style: { color: 'var(--danger)', flex: 1, minWidth: 0 }, class: 'clamp2' }, errorMessage(j)));
    mount(stat, ...s);

    detail.render(j.type === 'download' && j.spec?.kind === 'playlist' ? j : null);
    // buttons are only rebuilt when they change, otherwise a click between two progress ticks gets lost
    const sig = [j.status, j.output, j.folder].join('|');
    if (sig === shownActions) return;
    shownActions = sig;
    mount(body);
    if (j.status === 'done' && renderReport) { const r = renderReport(j); if (r) body.append(r); }
    if (j.status === 'done' && j.type === 'download' && j.report?.partial) {
      const miss = j.report.missing || [];
      body.append(h('div', { class: 'row', style: { gap: '10px', flexWrap: 'wrap' } },
        h('span', { class: 'chip err' }, t('jobs.partial', { n: miss.length })),
        j.folder ? h('button', { class: 'btn sm', onclick: () => downloadMissing(j.folder) }, icon('download', 'sm'), t('missing.button')) : null));
      if (j.report.errors?.length) body.append(h('details', null, h('summary', { class: 'faint', style: { cursor: 'pointer' } }, t('common.details')), h('pre', { class: 'mono faint', style: { whiteSpace: 'pre-wrap', userSelect: 'text', margin: '6px 0 0' } }, j.report.errors.join('\n'))));
    }
    if (j.status === 'done' && j.report?.skippedSubs?.length) body.append(h('div', { class: 'muted' }, t('jobs.noSubs', { langs: iso(j.report.skippedSubs.join(', ')) })));
    if (j.status === 'error' && j.type === 'download' && j.spec?.mode !== 'audio' && j.spec?.subtitles && j.spec.subtitles !== 'none') {
      body.append(h('button', { class: 'btn sm', style: { alignSelf: 'flex-start' }, onclick: () => api('jobs:resume', j.id, { noSubtitles: true }) }, icon('rotate-cw', 'sm'), t('jobs.retryNoSubs')));
    }
    if (j.status === 'error' && j.error?.detail) body.append(h('details', null, h('summary', { class: 'faint', style: { cursor: 'pointer' } }, t('common.details')), h('pre', { class: 'mono faint', style: { whiteSpace: 'pre-wrap', userSelect: 'text', margin: '6px 0 0' } }, j.error.detail)));

    const a = [];
    if (j.status === 'done') {
      if (j.type === 'download' && (j.output || j.folder)) {
        const play = () => (j.spec?.kind === 'playlist' ? navigate(`#/playlist/${encodeURIComponent(j.folder)}`) : playInContext(j.output, dirname(j.output)));
        a.push(btn('play', t('common.play'), play, 'on'));
      } else if (j.output) a.push(btn('play', t('common.play'), () => openPaths([j.output]), 'on'));
      a.push(btn('folder-open', t('common.showInFolder'), () => api('app:showInFolder', j.output || j.folder)));
    }
    if (running && j.type === 'download') a.push(btn('circle-pause', t('jobs.pause'), () => api('jobs:pause', j.id)));
    if (j.status === 'paused') a.push(btn('circle-play', t('jobs.resume'), () => api('jobs:resume', j.id), 'on'));
    if (j.status === 'error' || j.status === 'canceled') a.push(btn('rotate-cw', t('jobs.retry'), () => api('jobs:resume', j.id)));
    if (running || j.status === 'queued' || j.status === 'paused') a.push(btn('square', t('common.cancel'), () => api('jobs:cancel', j.id)));
    else a.push(btn('x', t('jobs.remove'), () => api('jobs:remove', j.id)));
    mount(actions, ...a);
  }
  update(job);
  return { el, update, id: job.id };
}

// keep a container in sync with state.jobs
export function jobList(container, filter, opts = {}) {
  const cards = new Map();
  const statusSig = new Map();
  const empty = opts.empty;

  const rebuild = () => {
    const jobs = [...state.jobs.values()].filter((j) => filter(j));
    const rank = { running: 0, queued: 1, paused: 2, error: 3, canceled: 4, done: 5 };
    jobs.sort((a, b) => (rank[a.status] - rank[b.status]) || (b.createdAt - a.createdAt));
    const keep = new Set(jobs.map((j) => j.id));
    for (const id of cards.keys()) if (!keep.has(id)) { cards.delete(id); statusSig.delete(id); }
    const nodes = jobs.map((j) => {
      let c = cards.get(j.id);
      if (c) c.update(j); else { c = jobCard(j, opts); cards.set(j.id, c); }
      statusSig.set(j.id, j.status);
      return c.el;
    });
    mount(container, ...(nodes.length ? nodes : [empty]));
    opts.onCount?.(jobs.length, jobs);
  };
  const onUpdate = (j) => {
    if (!filter(j)) return;
    const c = cards.get(j.id);
    if (!c || statusSig.get(j.id) !== j.status) { statusSig.set(j.id, j.status); rebuild(); } else c.update(j);
  };
  const offs = [bus.on('jobs:update', onUpdate), bus.on('jobs:removed', rebuild)];
  rebuild();
  return () => offs.forEach((f) => f());
}
