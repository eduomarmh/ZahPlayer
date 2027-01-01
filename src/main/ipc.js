'use strict';
const { ipcMain, dialog, shell, clipboard, nativeTheme, app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const settings = require('./settings');
const library = require('./library');
const jobs = require('./jobs');
const ff = require('./ffmpeg');
const ytdlp = require('./ytdlp');
const deps = require('./deps');
const playlist = require('./playlist');
const about = require('./about');
const { checkLink } = require('./links');
const { cleanPath, cleanMedia, cleanSubtitle, cleanFolder, cleanLibraryPath, isKnown, trustFolder, setJobFolders } = require('./guard');
const { dirs } = require('./paths');
const { setThumbar } = require('./thumbar');
const updater = require('./updater');
const { safeName, isMedia } = require('./util');

const mediaUrl = (p) => `zah://app/media?p=${encodeURIComponent(p)}`;

function registerIpc({ getWindow, takePending, allowStream }) {
  const win = () => getWindow();
  const emit = (ch, ...a) => { const w = win(); if (w && !w.isDestroyed()) w.webContents.send(ch, ...a); };

  // handlers reply with { ok, data | error } so error codes survive IPC
  const handle = (channel, fn) => {
    ipcMain.handle(channel, async (_e, ...args) => {
      try { return { ok: true, data: await fn(...args) }; } catch (err) {
        return { ok: false, error: { code: err.code || 'ERROR', message: err.message || String(err), detail: err.detail || '' } };
      }
    });
  };

  setJobFolders(() => jobs.folders());

  handle('settings:get', () => ({
    settings: settings.get(), defaults: settings.defaults, platform: process.platform, version: app.getVersion(), firstRun: settings.isFresh(),
    locale: app.getLocale(), paths: { videos: dirs.videos, userData: dirs.data },
  }));
  handle('settings:set', (patch) => { const s = settings.set(patch); if (patch.updates) updater.schedule(); emit('settings:changed', s); return s; });

  handle('app:openExternal', (url) => {
    if (!/^https?:\/\//i.test(url)) return;
    checkLink(url);
    return shell.openExternal(url);
  });
  handle('app:showInFolder', (raw) => {
    const p = cleanPath(raw);
    if (isKnown(p) && library.isFolder(p)) return shell.openPath(p);
    shell.showItemInFolder(p);
  });
  handle('app:pickFiles', async (opts = {}) => {
    const r = await dialog.showOpenDialog(win(), {
      properties: ['openFile', ...(opts.multiple === false ? [] : ['multiSelections'])],
      filters: opts.filters || [{ name: 'Media', extensions: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'flv', 'wmv', 'mpg', 'mpeg', 'ts', 'm2ts', '3gp', 'ogv', 'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac', 'wma'] }, { name: 'All files', extensions: ['*'] }],
    });
    return r.canceled ? [] : r.filePaths;
  });
  handle('app:pickFolder', async (opts = {}) => {
    const r = await dialog.showOpenDialog(win(), { properties: ['openDirectory', 'createDirectory'], defaultPath: opts.defaultPath });
    if (r.canceled) return null;
    trustFolder(r.filePaths[0]);
    return r.filePaths[0];
  });
  handle('app:readClipboard', () => clipboard.readText());
  handle('app:writeClipboard', (t) => clipboard.writeText(String(t)));
  handle('app:setTitleBar', ({ color, symbol, light }) => {
    nativeTheme.themeSource = light ? 'light' : 'dark';
    const w = win();
    if (!w) return;
    try { if (process.platform !== 'darwin') w.setTitleBarOverlay({ color, symbolColor: symbol, height: 48 }); } catch { /* unsupported */ }
    w.setBackgroundColor(color);
  });
  handle('app:saveImage', (dataUrl, name) => {
    const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl || '');
    if (!m) throw new Error('Bad image');
    const dir = path.join(dirs.pictures, 'ZahPlayer');
    fs.mkdirSync(dir, { recursive: true });
    const file = library.uniquePath(dir, safeName(name || 'Screenshot'), m[1] === 'png' ? '.png' : '.jpg');
    fs.writeFileSync(file, Buffer.from(m[2], 'base64'));
    return file;
  });
  handle('app:version', () => app.getVersion());
  handle('app:ready', () => takePending());

  let transport = null;
  const paintThumbar = () => { const w = win(); if (w && !w.isDestroyed()) setThumbar(w, transport, (a) => emit('app:transport', a)); };
  handle('app:transport', (s) => { transport = s; paintThumbar(); });
  nativeTheme.on('updated', () => { if (transport?.active) paintThumbar(); });
  handle('app:checkUpdate', async () => { await updater.check(); return updater.info(); });
  handle('app:updateInfo', () => updater.info());
  handle('app:updateDownload', async () => { await updater.download(); return updater.info(); });
  handle('app:updateInstall', () => updater.install());
  handle('app:changes', () => updater.changes);

  handle('lib:scan', () => library.scan());
  handle('lib:list', (dir, sort) => library.list(cleanPath(dir), sort));
  handle('lib:recent', () => library.recent());
  handle('lib:search', (q) => library.search(q));
  handle('lib:continue', () => library.continueWatching());
  handle('lib:history', () => library.history());
  handle('lib:historyRemove', (files) => library.removeHistory(files));
  handle('lib:historyClear', () => library.clearHistory());
  handle('lib:card', async (file) => {
    const c = await library.cardInfo(cleanMedia(file));
    return c && { ...c, thumb: c.thumb ? mediaUrl(c.thumb) : null };
  });
  handle('lib:createPlaylist', (name) => library.createPlaylist(name));
  handle('lib:rename', (target, name) => {
    const before = settings.get();
    const dest = library.rename(cleanLibraryPath(target), name);
    if (settings.get() !== before) emit('settings:changed', settings.get());
    return dest;
  });
  handle('lib:trash', (paths) => library.trash([].concat(paths).map(cleanLibraryPath)));
  handle('lib:addFiles', (dest, files, move) => library.addFiles(cleanFolder(dest), [].concat(files).map(cleanPath), move));
  handle('lib:resolveOpen', (paths) => library.resolveOpen(paths));
  handle('lib:describe', (paths) => library.describe(paths));
  handle('lib:isMedia', (p) => isMedia(p));

  handle('lib:about', (file) => about.get(cleanMedia(file)));
  handle('lib:notes', (key) => library.getNotes(key));
  handle('lib:setNotes', (key, list) => library.setNotes(key, list));
  handle('lib:exportNotes', async (items, name) => {
    const text = library.notesText(items);
    if (!text) return null;
    const r = await dialog.showSaveDialog(win(), { defaultPath: path.join(app.getPath('documents'), `${safeName(name, 'Notes')}.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, text, 'utf8');
    return r.filePath;
  });

  handle('progress:set', (file, pos, dur) => library.setProgress(file, pos, dur));
  handle('progress:get', (file) => library.getProgress(file));
  handle('progress:clear', (file) => library.clearProgress(file));

  handle('play:prepare', async (raw, minLevel = 0, audioTrack = 0) => {
    const file = cleanMedia(raw);
    const onProgress = (p) => emit('prepare:progress', { file: raw, fraction: p.fraction, speed: p.speed, eta: p.eta });
    const r = await ff.prepare(file, { minLevel, onProgress, audioTrack });
    const subs = [];
    try {
      for (const s of await ff.subtitlesFor(file)) subs.push({ id: s.id, lang: s.lang, label: s.label, url: mediaUrl(s.file), external: true });
      for (const s of await ff.embeddedSubtitles(file, r.info)) subs.push({ id: s.id, lang: s.lang, label: s.label, url: mediaUrl(s.file), external: false });
    } catch { /* subtitles are optional */ }
    return { level: r.level, url: mediaUrl(r.file), info: r.info, subtitles: subs, cached: !!r.cached };
  });
  handle('play:subtitleFile', async (file) => {
    const s = await ff.convertSubtitleFile(cleanSubtitle(file));
    return { id: s.id, lang: s.lang, label: s.label, url: mediaUrl(s.file), external: true };
  });
  handle('play:cancel', (file) => ff.cancelPrepare(cleanPath(file)));
  handle('play:silences', (file) => ff.silences(cleanMedia(file)));
  handle('play:probe', (file) => ff.probe(cleanPath(file)));
  handle('play:mediaUrl', (file) => mediaUrl(file));

  handle('dl:info', (url, opts) => ytdlp.info(String(url).trim(), opts || {}));
  handle('dl:start', (spec) => {
    const s = settings.get();
    const base = cleanFolder(spec.baseDir || s.downloadDir);
    const sub = spec.kind === 'playlist' ? path.join(base, safeName(spec.playlistTitle || spec.title, 'Playlist')) : base;
    const outputDir = cleanFolder(spec.outputDirExact || sub);
    if (spec.kind === 'playlist') playlist.saveMeta(outputDir, { url: spec.url, title: spec.playlistTitle || spec.title, options: playlist.pickOptions(spec) });
    const add = (sp, title) => jobs.add({ type: 'download', title, subtitle: spec.uploader || spec.extractor || '', thumbnail: spec.thumbnail || '', spec: { ...s.download, ...sp, outputDir } });
    // one job per distinct quality, all into the same folder
    if (spec.kind === 'playlist' && spec.itemQualities && Object.keys(spec.itemQualities).length && spec.items?.length) {
      const groups = new Map();
      for (const i of spec.items) { const q = spec.itemQualities[i] || spec.quality; (groups.get(q) || groups.set(q, []).get(q)).push(i); }
      let last;
      for (const [q, items] of groups) {
        const label = q === 'best' ? 'Best' : `${q}p`;
        last = add({ ...spec, quality: q, items, count: items.length, itemQualities: null }, groups.size > 1 ? `${spec.title || spec.url} · ${label}` : (spec.title || spec.url));
      }
      return last;
    }
    return add(spec, spec.title || spec.url);
  });
  handle('pl:meta', (dir) => playlist.readMeta(cleanFolder(dir)));
  handle('pl:setUrl', (dir, url) => playlist.saveMeta(cleanFolder(dir), { url: String(url) }));
  handle('pl:missing', (dir, url) => playlist.missing(cleanFolder(dir), String(url).trim()));
  handle('dl:stream', async (url, quality) => {
    const r = await ytdlp.streamUrl(url, quality);
    allowStream(r.url);
    return r;
  });

  handle('jobs:list', () => jobs.list());
  handle('jobs:cancel', (id) => jobs.cancel(id));
  handle('jobs:pause', (id) => jobs.pause(id));
  handle('jobs:resume', (id, opts) => jobs.resume(id, opts));
  handle('jobs:remove', (id) => jobs.remove(id));
  handle('jobs:clearFinished', () => jobs.clearFinished());

  handle('tools:start', (type, spec) => {
    if (!spec?.input || !fs.existsSync(spec.input)) { const e = new Error('Input file not found'); e.code = 'NO_INPUT'; throw e; }
    const title = path.basename(spec.input);
    return jobs.add({ type, title, subtitle: type, spec });
  });

  handle('deps:status', () => deps.status());
  handle('deps:installYtdlp', async () => {
    const r = await deps.installYtdlp((f) => emit('deps:progress', { name: 'ytdlp', fraction: f }));
    emit('deps:progress', { name: 'ytdlp', fraction: 1, done: true });
    return r;
  });
  handle('deps:installFfmpeg', async () => {
    const r = await deps.installFfmpeg((f) => emit('deps:progress', { name: 'ffmpeg', fraction: f }));
    emit('deps:progress', { name: 'ffmpeg', fraction: 1, done: true });
    return r;
  });
  handle('deps:latestYtdlp', () => deps.latestYtdlpVersion());
  handle('deps:resetJs', () => { ytdlp.state.noJs = false; });
}

module.exports = { registerIpc };
