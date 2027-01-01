import { state, bus } from './bus.js';
import { shuffle } from './util.js';
import { api } from './api.js';

// play queue on top of the single Player
export const host = { player: null, navigate: null };

export function initPlayback(player, navigate) { host.player = player; host.navigate = navigate; }

const q = () => state.queue;

function order() {
  const n = q().items.length;
  if (!q().shuffle) return [...Array(n).keys()];
  if (!q()._order || q()._order.length !== n) q()._order = shuffle([...Array(n).keys()]);
  return q()._order;
}

export function currentItem() { return q().items[q().index] || null; }

function position() { return order().indexOf(q().index); }

export function peekNext() {
  const o = order(); const p = position();
  if (p < 0) return null;
  if (p + 1 < o.length) return q().items[o[p + 1]];
  return q().loop === 'all' && o.length > 1 ? q().items[o[0]] : null;
}

export const hasNext = () => !!peekNext();
export function hasPrev() { return position() > 0 || (q().loop === 'all' && q().items.length > 1); }

export async function playQueue(items, index = 0, { title = '', source = '', navigate = true, startAt = null, autoplay } = {}) {
  if (!items.length) return;
  Object.assign(q(), { items, index, title, source, _order: null });
  if (q().shuffle) { q()._order = shuffle([...Array(items.length).keys()]); const p = q()._order.indexOf(index); [q()._order[0], q()._order[p]] = [q()._order[p], q()._order[0]]; }
  bus.emit('queue:changed');
  if (navigate) host.navigate('#/watch');
  await load(items[index], { startAt, autoplay });
}

async function load(item, opts = {}) {
  const p = host.player;
  p.cb.miniClosed = false;
  await p.open(item, { autoplay: opts.autoplay ?? state.settings.player.autoplayOnOpen, startAt: opts.startAt ?? null });
  bus.emit('queue:changed');
}

export async function playIndex(i, opts) {
  if (i < 0 || i >= q().items.length) return;
  q().index = i;
  bus.emit('queue:changed');
  await load(q().items[i], opts);
}

export function next() {
  const o = order(); const p = position();
  if (p < 0) return;
  if (p + 1 < o.length) return playIndex(o[p + 1]);
  if (q().loop === 'all' && o.length) return playIndex(o[0]);
}

export function prev() {
  const pl = host.player;
  if (pl.video.currentTime > 4) { pl.video.currentTime = 0; return; }
  const o = order(); const p = position();
  if (p > 0) return playIndex(o[p - 1]);
  if (q().loop === 'all' && o.length) return playIndex(o[o.length - 1]);
}

export function setShuffle(v) { q().shuffle = v; q()._order = null; if (v && q().items.length) { q()._order = shuffle([...Array(q().items.length).keys()]); const p = q()._order.indexOf(q().index); if (p > 0) [q()._order[0], q()._order[p]] = [q()._order[p], q()._order[0]]; } bus.emit('queue:changed'); }
export function setLoopAll(v) { q().loop = v ? 'all' : 'off'; bus.emit('queue:changed'); }

// open arbitrary paths (drop, "Open with", file dialog)
export async function openPaths(paths) {
  const r = await api('lib:resolveOpen', paths);
  if (!r.queue.length) return false;
  const items = await api('lib:describe', r.queue);
  await playQueue(items, r.start || 0, { title: r.title || '' });
  return true;
}

// stream a remote URL through yt-dlp
export async function playStream({ url, title, sourceUrl, thumbnail, about, quality = 'best', qualityOptions }) {
  const res = await api('dl:stream', sourceUrl || url, quality);
  const item = { url: res.url, sourceUrl: sourceUrl || url, name: title, kind: 'video', stream: true, thumbnail, about, quality, qualityOptions, qualityLabel: qualityOptions?.find((o) => o.value === quality)?.label };
  item.onQuality = async (qv) => {
    const at = host.player.video.currentTime;
    const r2 = await api('dl:stream', sourceUrl || url, qv);
    Object.assign(item, { url: r2.url, quality: qv, qualityLabel: qualityOptions?.find((o) => o.value === qv)?.label });
    await host.player.open(item, { startAt: at });
  };
  await playQueue([item], 0, { title });
  return res;
}

// play a file together with its folder, or alone when it doesn't belong to a playlist
export async function playInContext(file, dir, opts = {}) {
  const r = await api('lib:list', dir, state.settings.ui.librarySort || 'name');
  const idx = Math.max(0, r.items.findIndex((i) => i.path === file));
  if (r.loose) await playQueue(r.items.slice(idx, idx + 1), 0, opts);
  else await playQueue(r.items, idx, { title: r.name, source: dir, ...opts });
}
