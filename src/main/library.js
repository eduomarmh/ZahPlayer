'use strict';
/**
 * The library is just folders on disk: every folder that holds media files is a playlist.
 * Nothing is imported or copied, so the user stays in full control of their files.
 */
const fs = require('node:fs');
const path = require('node:path');
const { shell } = require('electron');
const { dirs } = require('./paths');
const { JsonStore } = require('./store');
const settings = require('./settings');
const ff = require('./ffmpeg');
const { isMedia, isVideo, extOf, naturalCompare, hash, safeName } = require('./util');

let progressStore;
let metaStore;

function init() {
  progressStore = new JsonStore(path.join(dirs.data, 'progress.json'), {});
  metaStore = new JsonStore(path.join(dirs.data, 'meta.json'), {});
}

function flush() { progressStore?.flush(); metaStore?.flush(); }

/* ------------------------------ scanning ----------------------------- */

const IGNORE_DIR = /^(\.|\$|node_modules$|System Volume Information$|@eaDir$)/i;

function listDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function mediaIn(dir) {
  const out = [];
  for (const e of listDir(dir)) {
    if (!e.isFile() || !isMedia(e.name) || e.name.startsWith('.')) continue;
    if (/\.(part|ytdl|temp)$/i.test(e.name)) continue;
    const full = path.join(dir, e.name);
    try {
      const st = fs.statSync(full);
      out.push({ path: full, name: path.basename(e.name, path.extname(e.name)), ext: extOf(e.name), size: st.size, mtime: st.mtimeMs, kind: isVideo(e.name) ? 'video' : 'audio' });
    } catch { /* vanished */ }
  }
  return out.sort((a, b) => naturalCompare(a.name, b.name));
}

function scan() {
  const roots = settings.get().libraryRoots;
  const playlists = [];
  const seen = new Set();

  const visit = (dir, rootDir, depth) => {
    if (seen.has(dir)) return;
    seen.add(dir);
    const files = mediaIn(dir);
    const isRoot = dir === rootDir;
    const subdirs = listDir(dir).filter((e) => e.isDirectory() && !IGNORE_DIR.test(e.name));
    const direct = depth === 1;
    if (files.length || (direct && !isRoot)) {
      const meta = files.reduce((acc, f) => ({ size: acc.size + f.size, mtime: Math.max(acc.mtime, f.mtime), duration: acc.duration + (metaFor(f)?.duration || 0) }), { size: 0, mtime: 0, duration: 0 });
      playlists.push({
        id: dir, path: dir, name: path.basename(dir) || dir, root: rootDir, isRoot, count: files.length,
        size: meta.size, mtime: meta.mtime || safeMtime(dir), duration: meta.duration,
        covers: files.slice(0, 4).map((f) => f.path),
      });
    }
    if (depth < 4) for (const d of subdirs) visit(path.join(dir, d.name), rootDir, depth + 1);
  };

  for (const r of roots) {
    try { fs.mkdirSync(r, { recursive: true }); } catch { /* read-only location */ }
    visit(r, r, 0);
  }
  // disambiguate duplicate names
  const names = new Map();
  for (const p of playlists) names.set(p.name, (names.get(p.name) || 0) + 1);
  for (const p of playlists) if (names.get(p.name) > 1) p.name = `${p.name} (${path.basename(path.dirname(p.path))})`;
  return { roots, playlists };
}

function safeMtime(p) { try { return fs.statSync(p).mtimeMs; } catch { return 0; } }

function metaKey(f) { return `${f.path}|${f.size}|${Math.round(f.mtime)}`; }
function metaFor(f) { return metaStore.get(metaKey(f)); }

function sortItems(items, sort) {
  const s = [...items];
  if (sort === 'date') s.sort((a, b) => b.mtime - a.mtime);
  else if (sort === 'size') s.sort((a, b) => b.size - a.size);
  else if (sort === 'duration') s.sort((a, b) => (metaFor(b)?.duration || 0) - (metaFor(a)?.duration || 0));
  return s;
}

function list(dir, sort = 'name') {
  const items = sortItems(mediaIn(dir), sort).map((f) => {
    const m = metaFor(f);
    const p = progressStore.get(f.path);
    return { ...f, duration: m?.duration || 0, width: m?.width || 0, height: m?.height || 0, progress: p ? { pos: p.pos, dur: p.dur, watched: p.dur > 0 && p.pos / p.dur > 0.92 } : null };
  });
  return { dir, name: path.basename(dir) || dir, items };
}

function search(q, limit = 200) {
  const needle = String(q || '').toLowerCase().trim();
  if (!needle) return [];
  const out = [];
  const { playlists } = scan();
  for (const p of playlists) {
    for (const f of mediaIn(p.path)) {
      if (f.name.toLowerCase().includes(needle) || p.name.toLowerCase().includes(needle)) {
        const m = metaFor(f);
        const pr = progressStore.get(f.path);
        out.push({ ...f, duration: m?.duration || 0, playlist: p.name, playlistPath: p.path, progress: pr ? { pos: pr.pos, dur: pr.dur, watched: pr.dur > 0 && pr.pos / pr.dur > 0.92 } : null });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** Everything in every library root, newest first (used by the Home view). */
function recent(limit = 60) {
  const all = [];
  const { playlists } = scan();
  for (const p of playlists) for (const f of mediaIn(p.path)) all.push({ ...f, playlist: p.name, playlistPath: p.path });
  all.sort((a, b) => b.mtime - a.mtime);
  return all.slice(0, limit).map((f) => {
    const m = metaFor(f);
    const pr = progressStore.get(f.path);
    return { ...f, duration: m?.duration || 0, progress: pr ? { pos: pr.pos, dur: pr.dur, watched: pr.dur > 0 && pr.pos / pr.dur > 0.92 } : null };
  });
}

function continueWatching(limit = 12) {
  const entries = Object.entries(progressStore.data)
    .filter(([, v]) => v && v.dur > 30 && v.pos > 10 && v.pos / v.dur < 0.92)
    .sort((a, b) => b[1].t - a[1].t)
    .slice(0, limit * 2);
  const out = [];
  for (const [p, v] of entries) {
    try {
      const st = fs.statSync(p);
      out.push({ path: p, name: path.basename(p, path.extname(p)), ext: extOf(p), size: st.size, mtime: st.mtimeMs, kind: isVideo(p) ? 'video' : 'audio', duration: v.dur, progress: { pos: v.pos, dur: v.dur, watched: false }, playlist: path.basename(path.dirname(p)), playlistPath: path.dirname(p) });
    } catch { /* file was removed */ }
    if (out.length >= limit) break;
  }
  return out;
}


/* ------------------------------ watch history ---------------------------- */

function history(limit = 600) {
  const out = [];
  const entries = Object.entries(progressStore.data).filter(([, v]) => v && v.dur > 0).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
  for (const [p, v] of entries) {
    const finished = v.pos / v.dur > 0.92;
    if (!finished && v.pos < 3 && !v.done) continue;
    let st;
    try { st = fs.statSync(p); } catch { continue; /* file was removed */ }
    out.push({
      path: p, name: path.basename(p, path.extname(p)), ext: extOf(p), size: st.size, mtime: st.mtimeMs, kind: isVideo(p) ? 'video' : 'audio',
      duration: v.dur, playlist: path.basename(path.dirname(p)), playlistPath: path.dirname(p),
      progress: { pos: v.pos, dur: v.dur, watched: finished },
      history: { t: v.t || 0, first: v.s || v.t || 0, done: v.done || (finished ? v.t : 0) || 0, times: v.n || (finished || v.done ? 1 : 0), status: finished || (v.pos < 3 && v.done) ? 'finished' : 'progress' },
    });
    if (out.length >= limit) break;
  }
  return out;
}
const removeHistory = (files) => { for (const f of [].concat(files)) progressStore.delete(f); };
const clearHistory = () => { for (const k of Object.keys(progressStore.data)) progressStore.delete(k); };

/* ------------------------------ card info ---------------------------- */

async function cardInfo(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const f = { path: file, size: st.size, mtime: st.mtimeMs };
  let m = metaFor(f);
  if (!m) {
    try {
      const info = await ff.probe(file);
      m = { duration: info.duration, width: info.video?.width || 0, height: info.video?.height || 0, codec: info.video?.codec || info.audio[0]?.codec || '' };
      metaStore.set(metaKey(f), m);
    } catch { m = { duration: 0, width: 0, height: 0, codec: '' }; }
  }
  const thumb = await ff.thumbnail(file);
  return { ...m, thumb };
}

/* ------------------------------ progress ---------------------------- */

function setProgress(file, pos, dur) {
  if (!file || !(dur > 0)) return;
  const prev = progressStore.get(file) || {};
  const now = Date.now();
  const finished = pos / dur > 0.97;
  const wasFinished = prev.dur > 0 && prev.pos / prev.dur > 0.97;
  const e = { ...prev, pos: finished ? dur : (pos < 3 ? 0 : pos), dur, t: now, s: prev.s || now };
  if (finished) { e.done = now; if (!wasFinished) e.n = (prev.n || 0) + 1; }
  progressStore.set(file, e);
}
const getProgress = (file) => progressStore.get(file) || null;
const clearProgress = (file) => progressStore.delete(file);

/* ------------------------------ operations -------------------------- */

function uniquePath(dir, base, ext = '') {
  let p = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

function createPlaylist(name, parent) {
  const base = parent || settings.get().libraryRoots[0] || dirs.defaultLibrary;
  const p = uniquePath(base, safeName(name, 'New playlist'));
  fs.mkdirSync(p, { recursive: true });
  return p;
}

function rename(target, newName) {
  const st = fs.statSync(target);
  const dir = path.dirname(target);
  if (st.isDirectory()) {
    const dest = path.join(dir, safeName(newName));
    if (dest !== target && fs.existsSync(dest)) throw new Error('EXISTS');
    fs.renameSync(target, dest);
    return dest;
  }
  const ext = path.extname(target);
  const oldBase = path.basename(target, ext);
  const newBase = safeName(newName);
  const dest = path.join(dir, newBase + ext);
  if (dest !== target && fs.existsSync(dest)) throw new Error('EXISTS');
  fs.renameSync(target, dest);
  // keep sidecar subtitles attached
  for (const e of listDir(dir)) {
    if (!e.isFile() || !e.name.startsWith(oldBase + '.') || isMedia(e.name)) continue;
    try { fs.renameSync(path.join(dir, e.name), path.join(dir, newBase + e.name.slice(oldBase.length))); } catch { /* ignore */ }
  }
  const pr = progressStore.get(target);
  if (pr) { progressStore.set(dest, pr); progressStore.delete(target); }
  return dest;
}

async function trash(paths) {
  for (const p of paths) {
    try { await shell.trashItem(p); progressStore.delete(p); } catch { /* may be in use */ }
  }
}

function addFiles(dest, files, move = false) {
  const added = [];
  fs.mkdirSync(dest, { recursive: true });
  for (const f of files) {
    if (!isMedia(f)) continue;
    const ext = path.extname(f);
    const target = uniquePath(dest, path.basename(f, ext), ext);
    if (move) { try { fs.renameSync(f, target); } catch { fs.copyFileSync(f, target); fs.rmSync(f, { force: true }); } } else fs.copyFileSync(f, target);
    added.push(target);
  }
  return added;
}

/** Turn dropped / opened paths into a play queue. */
function resolveOpen(paths) {
  const queue = [];
  let title = '';
  let start = 0;
  const clean = paths.filter((p) => p && !p.startsWith('--'));
  for (const p of clean) {
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      queue.push(...mediaIn(p).map((f) => f.path));
      title = title || path.basename(p);
    } else if (isMedia(p)) {
      queue.push(p);
    }
  }
  if (clean.length === 1 && queue.length === 1 && settings.get().player.openWithSiblings) {
    const sibs = mediaIn(path.dirname(queue[0])).map((f) => f.path);
    start = Math.max(0, sibs.indexOf(queue[0]));
    return { queue: sibs, start, title: path.basename(path.dirname(queue[0])) };
  }
  return { queue, start, title };
}

function describe(files) {
  return files.map((p) => {
    let st = null;
    try { st = fs.statSync(p); } catch { /* ignore */ }
    const m = st && metaFor({ path: p, size: st.size, mtime: st.mtimeMs });
    const pr = progressStore.get(p);
    return {
      path: p, name: path.basename(p, path.extname(p)), ext: extOf(p), size: st?.size || 0, mtime: st?.mtimeMs || 0,
      kind: isVideo(p) ? 'video' : 'audio', duration: m?.duration || 0,
      progress: pr ? { pos: pr.pos, dur: pr.dur, watched: pr.dur > 0 && pr.pos / pr.dur > 0.92 } : null,
    };
  });
}

module.exports = {
  history, removeHistory, clearHistory,
  init, flush, scan, list, search, recent, continueWatching, cardInfo, setProgress, getProgress, clearProgress,
  createPlaylist, rename, trash, addFiles, resolveOpen, describe, uniquePath, hash,
};
