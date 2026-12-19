import { h, icon, fmtTime, fmtBytes, basename, dirname } from './util.js';
import { t, fmtDurationLong, fmtDate } from './i18n.js';
import { api } from './api.js';
import { state, bus } from './bus.js';
import { contextMenu, confirmDialog, promptDialog, toast, menuFor } from './ui.js';

/* ---------------------------- lazy thumbnails ---------------------------- */
const pending = new WeakMap();
const io = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    io.unobserve(e.target);
    pending.get(e.target)?.();
    pending.delete(e.target);
  }
}, { rootMargin: '240px' });

const cardCache = new Map();
function cardInfo(path) {
  if (!cardCache.has(path)) cardCache.set(path, api('lib:card', path).catch(() => null));
  return cardCache.get(path);
}
export const invalidateCard = (path) => cardCache.delete(path);

export function thumb(item, { badge = true, play = true } = {}) {
  const img = h('img', { alt: '', draggable: 'false' });
  const ph = h('div', { class: 'ph' }, icon(item.kind === 'audio' ? 'music' : 'film'));
  const dur = h('span', { class: 'dur', hidden: !(badge && item.duration > 0) }, item.duration > 0 ? fmtTime(item.duration) : '');
  const pr = item.progress;
  const prog = pr && pr.dur > 0 && pr.pos > 3 ? h('div', { class: 'prog' }, h('i', { style: { width: `${Math.min(100, Math.max(2, (pr.pos / pr.dur) * 100))}%` } })) : null;
  const el = h('div', { class: 'thumb' }, ph, img, badge ? dur : null, prog, play ? h('div', { class: 'play-hover' }, icon('play', 'fill')) : null);
  const load = async () => {
    const info = await cardInfo(item.path);
    if (!info) return;
    if (info.duration > 0 && badge) { dur.textContent = fmtTime(info.duration); dur.hidden = false; item.duration = info.duration; }
    if (info.thumb) { img.onload = () => img.classList.add('ready'); img.src = info.thumb; }
  };
  if (item.thumb) { img.onload = () => img.classList.add('ready'); img.src = item.thumb; if (item.duration) dur.hidden = false; } else { pending.set(el, load); io.observe(el); }
  return el;
}

/* ---------------------------- item context menu ---------------------------- */
export function itemMenuItems(item, { onChanged, playlistPath } = {}) {
  const go = (tab) => { location.hash = `#/tools/${tab}?file=${encodeURIComponent(item.path)}`; };
  return [
    { icon: 'folder-open', label: t('common.showInFolder'), onClick: () => api('app:showInFolder', item.path) },
    { icon: 'copy', label: t('player.copyPath'), onClick: () => { api('app:writeClipboard', item.path); toast({ title: t('common.copied'), kind: 'ok', timeout: 1600 }); } },
    'sep',
    { icon: 'wand-sparkles', label: t('tools.repair'), onClick: () => go('repair') },
    { icon: 'shrink', label: t('tools.compress'), onClick: () => go('compress') },
    { icon: 'refresh-cw', label: t('tools.convert'), onClick: () => go('convert') },
    { icon: 'scissors', label: t('tools.trim'), onClick: () => go('trim') },
    { icon: 'info', label: t('tools.info'), onClick: () => go('info') },
    'sep',
    item.progress ? { icon: 'rotate-ccw', label: t('library.markUnwatched'), onClick: async () => { await api('progress:clear', item.path); onChanged?.(); } } : null,
    { icon: 'pencil', label: t('common.rename'), onClick: async () => {
      const name = await promptDialog({ title: t('common.rename'), value: item.name, confirmLabel: t('common.rename') });
      if (!name || name === item.name) return;
      try { await api('lib:rename', item.path, name); onChanged?.(); } catch (e) { toast({ title: e.message === 'EXISTS' ? t('library.nameExists') : t('common.error'), kind: 'err' }); }
    } },
    { icon: 'trash-2', label: t('common.moveToTrash'), danger: true, onClick: async () => {
      if (!await confirmDialog({ title: t('common.moveToTrash'), text: t('library.trashConfirm', { name: item.name }), confirmLabel: t('common.moveToTrash'), danger: true })) return;
      await api('lib:trash', [item.path]); onChanged?.();
    } },
  ];
}

/* ---------------------------- cards ---------------------------- */
const sizeMeta = (it) => [it.duration ? null : null, fmtBytes(it.size)].filter(Boolean).join(' · ');

export function videoCard(item, { onPlay, onChanged, showPlaylist = false } = {}) {
  const more = h('button', { class: 'ibtn sm more', 'aria-label': t('common.more'), onclick: (e) => { e.stopPropagation(); menuFor(more, itemMenuItems(item, { onChanged })); } }, icon('ellipsis-vertical'));
  const sub = showPlaylist && item.playlist ? `${item.playlist} · ${fmtBytes(item.size)}` : `${fmtBytes(item.size)} · ${fmtDate(item.mtime)}`;
  const el = h('div', { class: 'card', tabindex: '0', role: 'button', onclick: () => onPlay?.(item), onkeydown: (e) => { if (e.key === 'Enter') onPlay?.(item); },
    oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, itemMenuItems(item, { onChanged })); } },
  thumb(item),
  h('div', { class: 'meta' }, h('div', { class: 'grow' }, h('div', { class: 't clamp2', dir: 'auto' }, item.name), h('div', { class: 's' }, sub)), more));
  return el;
}

export function playlistCard(pl, { onOpen, onPlay }) {
  const cover = pl.covers?.[0];
  const th = cover ? thumb({ path: cover, kind: 'video', progress: null }, { badge: false, play: false }) : h('div', { class: 'thumb' }, h('div', { class: 'ph' }, icon('folder')));
  const stack = h('div', { class: 'stack' }, th);
  const count = h('div', { class: 'badge-count' }, icon('list-video'), h('span', null, String(pl.count)));
  const el = h('div', { class: 'card pl-card', tabindex: '0', role: 'button', onclick: () => onOpen(pl), onkeydown: (e) => { if (e.key === 'Enter') onOpen(pl); },
    oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, playlistMenu(pl)); } },
  h('div', { class: 'thumb' }, h('div', { class: 'stack-back b2' }), h('div', { class: 'stack-back' }), stack, count),
  h('div', { class: 'meta' }, h('div', { class: 'grow' },
    h('div', { class: 't clamp2', dir: 'auto' }, pl.name),
    h('div', { class: 's' }, [t('library.videosCount', { n: pl.count }), pl.duration ? fmtDurationLong(pl.duration) : null, fmtBytes(pl.size)].filter(Boolean).join(' · ')))));
  void onPlay;
  return el;
}

export function playlistMenu(pl, { onChanged } = {}) {
  return [
    { icon: 'folder-open', label: t('common.showInFolder'), onClick: () => api('app:showInFolder', pl.path) },
    { icon: 'pencil', label: t('common.rename'), onClick: async () => {
      const name = await promptDialog({ title: t('common.rename'), value: pl.name, confirmLabel: t('common.rename') });
      if (!name || name === pl.name) return;
      try { await api('lib:rename', pl.path, name); bus.emit('library:changed'); onChanged?.(); } catch (e) { toast({ title: e.message === 'EXISTS' ? t('library.nameExists') : t('common.error'), kind: 'err' }); }
    } },
    { icon: 'trash-2', label: t('common.moveToTrash'), danger: true, onClick: async () => {
      if (!await confirmDialog({ title: t('library.deletePlaylist'), text: t('library.deletePlaylistText', { name: pl.name, n: pl.count }), confirmLabel: t('common.moveToTrash'), danger: true })) return;
      await api('lib:trash', [pl.path]); bus.emit('library:changed'); onChanged?.();
    } },
  ];
}

function watchStatus(item) {
  const pr = item.progress;
  if (!pr || !(pr.dur > 0)) return null;
  if (pr.watched) return h('div', { class: 'ws done' }, icon('circle-check', 'sm'), t('history.finished'));
  if (pr.pos >= 3) return h('div', { class: 'ws' }, icon('play', 'sm fill'), t('history.stoppedAt', { time: fmtTime(pr.pos) }), h('span', { class: 'faint' }, ` / ${fmtTime(pr.dur)}`));
  return null;
}

export function videoRow(item, index, { current = false, onPlay, onChanged, showMore = true } = {}) {
  const more = showMore ? h('button', { class: 'ibtn sm', 'aria-label': t('common.more'), onclick: (e) => { e.stopPropagation(); menuFor(more, itemMenuItems(item, { onChanged })); } }, icon('ellipsis-vertical')) : null;
  return h('div', { class: `vrow ${current ? 'current' : ''}`, tabindex: '0', onclick: () => onPlay?.(item, index), onkeydown: (e) => { if (e.key === 'Enter') onPlay?.(item, index); },
    oncontextmenu: (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, itemMenuItems(item, { onChanged })); } },
  h('div', { class: 'idx' }, current ? icon('play', 'fill sm') : String(index + 1)),
  thumb(item, { play: false }),
  h('div', { style: { minWidth: 0 } }, h('div', { class: 't clamp2', dir: 'auto' }, item.name), h('div', { class: 's' }, `${fmtBytes(item.size)} · ${item.ext?.toUpperCase() || ''}`), watchStatus(item)),
  more);
}

export function emptyState({ ic = 'film', title, text, actions = [] }) {
  return h('div', { class: 'empty' }, h('div', { class: 'art' }, icon(ic)), h('h2', null, title), text ? h('p', null, text) : null, actions.length ? h('div', { class: 'row', style: { marginTop: '10px', flexWrap: 'wrap', justifyContent: 'center' } }, actions) : null);
}

void basename; void dirname; void state; void sizeMeta;
