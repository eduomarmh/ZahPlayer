'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const deps = require('./deps');
const settings = require('./settings');
const { dirs } = require('./paths');
const { hash } = require('./util');
const about = require('./about');
const { cleanLink, checkInfo, notAllowed, FILTERS } = require('./links');

const state = { noJs: false };
const running = new Set();
const track = (child) => { running.add(child); child.on('close', () => running.delete(child)); return child; };
const killAll = () => { for (const c of running) killTree(c); };

function engineError() {
  const e = new Error('yt-dlp is not installed');
  e.code = 'YTDLP_MISSING';
  return e;
}

function commonArgs() {
  const s = settings.get();
  const a = ['--no-colors', '--ignore-config', '--encoding', 'utf-8', '--no-warnings'];
  const ff = deps.ffmpegPath();
  if (ff) a.push('--ffmpeg-location', path.dirname(ff));
  // YouTube needs a JS runtime for signatures; Electron can act as Node
  if (!state.noJs) a.push('--js-runtimes', `node:${process.execPath}`);
  if (s.download.cookiesBrowser) a.push('--cookies-from-browser', s.download.cookiesBrowser);
  if (s.download.proxy) a.push('--proxy', s.download.proxy);
  a.push('--socket-timeout', '30');
  return a;
}

function env() {
  return { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };
}

// kill a process and its children (yt-dlp starts ffmpeg)
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    // full path, so a taskkill.exe lying in some other folder is never picked up
    const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    execFile(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try { child.kill('SIGTERM'); } catch { /* already exited */ }
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already exited */ } }, 3000);
  }
}

function classify(text) {
  const t = String(text || '');
  const rules = [
    [/not a bot|sign in to confirm|login required|log in|cookies/i, 'AUTH_REQUIRED'],
    [/private video|this video is private|members-only|join this channel/i, 'PRIVATE'],
    [/video unavailable|has been removed|no longer available|not available in your country|geo/i, 'UNAVAILABLE'],
    [/unsupported url/i, 'UNSUPPORTED_URL'],
    [/http error 429|too many requests/i, 'RATE_LIMITED'],
    [/http error 403/i, 'FORBIDDEN'],
    [/requested format is not available/i, 'NO_FORMAT'],
    [/getaddrinfo|unable to download|timed out|connection (reset|refused)|network is unreachable|ssl/i, 'NETWORK'],
    [/ffmpeg|ffprobe/i, 'FFMPEG'],
    [/js runtime|javascript runtime|no supported javascript/i, 'JS_RUNTIME'],
    [/live event will begin|premieres in|is live/i, 'LIVE'],
  ];
  for (const [re, code] of rules) if (re.test(t)) return code;
  return 'UNKNOWN';
}

function lastError(lines) {
  const errs = lines.filter((l) => /^ERROR:/i.test(l));
  return (errs.length ? errs[errs.length - 1] : lines[lines.length - 1] || '').replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/i, '');
}

function pickThumb(o) {
  if (o.thumbnail) return o.thumbnail;
  const list = (o.thumbnails || []).filter((x) => x && x.url);
  if (!list.length) return '';
  list.sort((x, y) => (y.width || 0) - (x.width || 0) || (y.preference || 0) - (x.preference || 0));
  return (list.find((x) => (x.width || 0) <= 800) || list[0]).url;
}

async function info(url, { noPlaylist = false } = {}) {
  const link = cleanLink(url);
  const bin = deps.ytdlpPath();
  if (!bin) throw engineError();
  const args = [...commonArgs(), '-J', '--flat-playlist', '--skip-download'];
  args.push(noPlaylist ? '--no-playlist' : '--yes-playlist');
  args.push('--', link);
  const json = await new Promise((resolve, reject) => {
    const child = track(spawn(bin, args, { windowsHide: true, env: env() }));
    let out = '';
    const errLines = [];
    const timer = setTimeout(() => { killTree(child); }, 120000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { errLines.push(...String(d).split(/\r?\n/).filter(Boolean)); });
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !out.trim()) {
        const msg = lastError(errLines) || 'Could not read this link';
        const e = new Error(msg);
        e.code = classify(errLines.join('\n'));
        return reject(e);
      }
      try { resolve(JSON.parse(out)); } catch { reject(Object.assign(new Error('Unreadable response from yt-dlp'), { code: 'UNKNOWN' })); }
    });
  });

  checkInfo(json);

  const base = {
    url: json.webpage_url || json.original_url || url,
    extractor: json.extractor_key || json.extractor || '',
  };
  if (json._type === 'playlist' || Array.isArray(json.entries)) {
    const entries = (json.entries || []).filter(Boolean).map((e, i) => ({
      index: i + 1,
      id: e.id,
      title: e.title || e.id || `Item ${i + 1}`,
      duration: e.duration || 0,
      thumbnail: pickThumb(e),
      url: e.url || e.webpage_url || '',
      uploader: e.uploader || e.channel || '',
    }));
    return {
      ...base, kind: 'playlist', title: json.title || json.id || 'Playlist',
      uploader: json.uploader || json.channel || '', thumbnail: pickThumb(json) || entries[0]?.thumbnail || '',
      count: entries.length, entries,
    };
  }
  const formats = json.formats || [];
  const heights = [...new Set(formats.filter((f) => f.vcodec && f.vcodec !== 'none' && f.height).map((f) => Math.min(f.height, f.width || f.height)))].sort((a, b) => b - a);
  const subLangs = Object.keys(json.subtitles || {});
  const autoLangs = Object.keys(json.automatic_captions || {}).filter((l) => !l.includes('-') && ['ar', 'en', 'fr', 'es', 'de', 'tr', 'ru', 'hi', 'ur', 'id', 'pt', 'it', 'ja', 'ko', 'zh'].includes(l));
  return {
    ...base, kind: 'video', id: json.id, title: json.title || json.id, uploader: json.uploader || json.channel || '',
    duration: json.duration || 0, thumbnail: pickThumb(json), heights, isLive: !!json.is_live,
    hasVideo: heights.length > 0 || !formats.length, subtitles: subLangs, autoSubtitles: autoLangs,
    about: about.shape(json),
    chapters: (json.chapters || []).length, viewCount: json.view_count || 0, uploadDate: json.upload_date || '',
  };
}

function buildDownloadArgs(spec, printFile) {
  const s = settings.get();
  const a = commonArgs();
  const isAudio = spec.mode === 'audio';
  const H = spec.quality && spec.quality !== 'best' ? Number(spec.quality) : 0;

  if (isAudio) {
    a.push('-f', 'ba/b', '-x');
    if (spec.audioFormat && spec.audioFormat !== 'best') {
      a.push('--audio-format', spec.audioFormat);
      if (!['flac', 'wav'].includes(spec.audioFormat)) a.push('--audio-quality', `${spec.audioBitrate || 192}K`);
    }
  } else {
    // the limit goes through -S res: because it looks at the shorter side, height<= picks a blurry file for vertical videos
    a.push('-f', 'bv*+ba/b');
    const container = spec.container || 'mp4';
    const sort = [H ? `res:${H}` : 'res'];
    if (container === 'mp4') sort.push('vcodec:h264', 'acodec:aac');
    if (container === 'webm') sort.push('vcodec:vp9', 'acodec:opus');
    a.push('-S', sort.join(','), '--merge-output-format', container);
  }

  if (spec.embedMetadata) a.push('--embed-metadata');
  if (spec.embedThumbnail) a.push('--embed-thumbnail', '--convert-thumbnails', 'jpg');
  if (!isAudio) a.push('--embed-chapters');

  if (!isAudio && spec.subtitles && spec.subtitles !== 'none') {
    a.push('--sleep-subtitles', '2', '--write-subs', '--write-auto-subs', '--sub-langs', spec.subtitleLangs || 'ar,en', '--sub-format', 'vtt/srt/best');
    if (spec.subtitles === 'embed') a.push('--embed-subs'); else a.push('--convert-subs', 'srt');
  }

  const dir = spec.outputDir;
  fs.mkdirSync(dir, { recursive: true });
  const prefix = spec.kind === 'playlist' && spec.indexPrefix ? '%(playlist_index)02d - ' : '';
  a.push('-P', `home:${dir}`, '-o', `${prefix}%(title).150B.%(ext)s`, '--windows-filenames', '--no-mtime');
  a.push('-P', `temp:${dirs.tmp}`);
  a.push('--retries', '10', '--fragment-retries', '10', '-N', '4');
  if (s.download.rateLimit) a.push('-r', s.download.rateLimit);

  if (spec.kind === 'playlist') {
    a.push('--yes-playlist');
    if (spec.items && spec.items.length) a.push('--playlist-items', spec.items.join(','));
  } else {
    a.push('--no-playlist');
  }

  a.push(...FILTERS, '--newline', '--progress',
    '--progress-template', 'download:ZAHP|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.playlist_index)s|%(info.n_entries)s|%(info.title)s',
    '--progress-template', 'postprocess:ZAHPP|%(progress.status)s|%(progress.postprocessor)s',
    '--print-to-file', 'after_move:filepath', printFile,
    '--print-to-file', `after_move:${about.TEMPLATE}`, `${printFile}.about`);
  a.push('--', cleanLink(spec.url));
  return a;
}

const num = (v) => { const n = Number(v); return Number.isFinite(n) && v !== 'NA' && v !== 'None' ? n : 0; };

// one entry per playlist video so the UI can show each one
function seedItems(spec) {
  if (spec.kind !== 'playlist') return null;
  const info = new Map((spec.itemInfo || []).map((e) => [Number(e.index), e]));
  const idxs = spec.items?.length ? spec.items.map(Number) : (spec.count ? Array.from({ length: spec.count }, (_, i) => i + 1) : [...info.keys()]);
  return idxs.sort((a, b) => a - b).map((i) => ({ index: i, title: info.get(i)?.title || '', duration: info.get(i)?.duration || 0, quality: spec.itemQualities?.[i] || spec.quality || '', status: 'queued', pct: 0, size: 0, speed: '', error: '' }));
}

function downloadOnce(spec, ctx) {
  try { cleanLink(spec.url); } catch (e) { return Promise.reject(e); }
  const bin = deps.ytdlpPath();
  if (!bin) return Promise.reject(engineError());
  const printFile = path.join(dirs.tmp, `${hash(spec.url + Date.now())}.paths`);
  fs.rmSync(printFile, { force: true });
  const args = buildDownloadArgs(spec, printFile);

  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, env: env() });
    let stopped = null;
    ctx.setKill((why) => { stopped = why || 'cancel'; killTree(child); });
    const errLines = [];
    let filtered = false;
    let stream = 0;
    let streams = 1;
    let lastDown = 0;
    let doneItems = 0;
    let curItem = 0;
    let total = spec.kind === 'playlist' ? (spec.items?.length || spec.count || 0) : 1;
    const tracked = ctx.items || null;
    const byIdx = new Map((tracked || []).map((it) => [it.index, it]));
    const passIdx = (spec.items?.length ? spec.items.map(Number) : (spec.count ? Array.from({ length: spec.count }, (_, i) => i + 1) : [...byIdx.keys()])).sort((a, b) => a - b);
    let started = 0; // playlist index of the video being handled right now
    const finishPrev = (next) => { const p = byIdx.get(started); if (p && started !== next && (p.status === 'downloading' || p.status === 'processing' || p.status === 'preparing')) { p.status = 'done'; p.pct = 1; p.speed = ''; } };
    const begin = (idx) => { if (!idx) return; finishPrev(idx); started = idx; const it = byIdx.get(idx); if (it && it.status !== 'downloading' && it.status !== 'processing') { it.status = 'preparing'; it.error = ''; } };

    const weights = () => (streams === 2 ? [0.92, 0.08] : Array(streams).fill(1 / streams));
    const handle = (line) => {
      if (!line) return;
      if (line.startsWith('ZAHP|')) {
        const p = line.split('|');
        const status = p[1];
        const down = num(p[2]);
        const tot = num(p[3]) || num(p[4]);
        const speed = num(p[5]);
        const eta = p[6] === 'NA' || p[6] === 'None' ? null : num(p[6]);
        const idx = num(p[7]);
        const n = num(p[8]);
        const title = p.slice(9).join('|');
        if (n) total = Math.max(total, n);
        if (down < lastDown * 0.5 && status === 'downloading') stream = Math.min(streams - 1, stream + 1);
        lastDown = down;
        const frac = tot ? Math.min(1, down / tot) : 0;
        const w = weights();
        const streamBase = w.slice(0, stream).reduce((x, y) => x + y, 0);
        const itemFrac = status === 'finished' && stream >= streams - 1 ? 1 : streamBase + frac * (w[stream] || 1);
        if (idx && idx !== curItem) { curItem = idx; stream = 0; lastDown = 0; }
        if (idx) {
          begin(idx);
          const it = byIdx.get(idx);
          if (it) {
            it.status = status === 'finished' && stream >= streams - 1 ? 'processing' : 'downloading';
            it.pct = Math.min(1, itemFrac); it.size = tot || it.size;
            it.speed = status === 'downloading' && speed ? `${(speed / 1048576).toFixed(speed > 10485760 ? 0 : 1)} MB/s` : '';
            if (!it.title && title) it.title = title;
          }
        }
        const items = spec.kind === 'playlist' ? Math.max(1, total) : 1;
        const doneBefore = spec.kind === 'playlist' ? doneItems : 0;
        ctx.update({
          progress: Math.min(0.995, (doneBefore + Math.min(itemFrac, 0.999)) / items),
          speed: speed ? `${(speed / 1048576).toFixed(speed > 10485760 ? 0 : 1)} MB/s` : '',
          eta,
          bytes: down,
          detail: title && spec.kind === 'playlist' ? title : '',
          item: spec.kind === 'playlist' ? { index: doneItems + 1, of: items } : null,
          phase: 'downloading',
          items: tracked,
        });
      } else if (line.startsWith('ZAHPP|')) {
        const p = line.split('|');
        const it = byIdx.get(started); if (it && it.status !== 'failed') { it.status = 'processing'; it.speed = ''; }
        ctx.update({ phase: 'processing', detail: p[2] || '', speed: '', eta: null, items: tracked });
      } else {
        if (/does not pass filter/i.test(line)) filtered = true;
        const m = line.match(/Downloading (\d+) format\(s\)/);
        if (m) { streams = Math.max(1, Number(m[1])); stream = 0; lastDown = 0; }
        if (/^\[download\] Finished downloading playlist|^\[download\] Downloading item/.test(line)) {
          const mi = line.match(/item (\d+) of (\d+)/);
          if (mi) { doneItems = Number(mi[1]) - 1; total = Number(mi[2]); stream = 0; lastDown = 0; begin(passIdx[Number(mi[1]) - 1]); ctx.update({ items: tracked }); }
        }
        if (/^ERROR:/i.test(line) || /^WARNING:/i.test(line)) errLines.push(line);
        if (/^ERROR:/i.test(line)) { const it = byIdx.get(started); if (it) { it.status = 'failed'; it.speed = ''; it.error = line.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?/i, '').slice(0, 300); ctx.update({ items: tracked }); } }
        if (/\[(Merger|ExtractAudio|EmbedSubtitle|EmbedThumbnail|Metadata|MoveFiles|FFmpegVideoConvertor|VideoConvertor)\]/.test(line)) {
          ctx.update({ phase: 'processing', speed: '', eta: null });
        }
      }
    };

    let buf = '';
    const feed = (chunk, isErr) => {
      buf += chunk;
      let i;
      while ((i = buf.search(/\r?\n|\r/)) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(buf[i] === '\r' && buf[i + 1] === '\n' ? i + 2 : i + 1);
        if (isErr) { if (line) errLines.push(line); } else handle(line);
      }
    };
    child.stdout.on('data', (d) => feed(d.toString(), false));
    child.stderr.on('data', (d) => {
      for (const l of d.toString().split(/\r?\n/)) { if (l.trim()) { errLines.push(l.trim()); handle(l.trim()); } }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      let outputs = [];
      try { outputs = fs.readFileSync(printFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean); } catch { /* none */ }
      fs.rmSync(printFile, { force: true });
      about.saveLines(`${printFile}.about`);
      fs.rmSync(`${printFile}.about`, { force: true });
      if (tracked) {
        const got = new Set(outputs.map((f) => { const m = path.basename(f).match(/^(\d+)\s-\s/); return m ? Number(m[1]) : 0; }));
        for (const i of passIdx) {
          const it = byIdx.get(i); if (!it) continue;
          if (got.has(i) || (!stopped && spec.indexPrefix === false && code === 0 && it.status !== 'failed')) { it.status = 'done'; it.pct = 1; it.speed = ''; it.error = ''; }
          else if (!stopped && it.status !== 'queued' && it.status !== 'failed' && spec.indexPrefix !== false) { it.status = 'failed'; it.speed = ''; }
          else if (!stopped && it.status === 'queued') { it.status = 'failed'; it.error = it.error || ''; }
          else if (stopped && (it.status === 'downloading' || it.status === 'processing' || it.status === 'preparing')) { it.status = 'queued'; it.speed = ''; }
        }
        ctx.update({ items: tracked });
      }
      if (stopped) { const e = new Error(stopped); e.code = stopped === 'pause' ? 'PAUSED' : 'CANCELLED'; return reject(e); }
      if (filtered && !outputs.length) return reject(notAllowed());
      if (code !== 0 && !outputs.length) {
        const msg = lastError(errLines) || `yt-dlp exited with code ${code}`;
        const e = new Error(msg);
        e.code = classify(errLines.join('\n'));
        e.detail = errLines.slice(-6).join('\n');
        e.badSubs = [...new Set(errLines.flatMap((l) => l.match(/unable to download video subtitles for '([^']+)'/i)?.[1] || []))];
        // old yt-dlp builds don't know --js-runtimes, retry without it
        if (/no such option: --js-runtimes/i.test(errLines.join('\n'))) { state.noJs = true; e.code = 'RETRY_NO_JS'; }
        return reject(e);
      }
      resolve({ output: outputs[outputs.length - 1] || '', outputs, folder: spec.outputDir, partial: code !== 0, errors: errLines.filter((l) => /^ERROR:/i.test(l)) });
    });
  });
}


// YouTube often answers 429 for one subtitle language and yt-dlp then gives up on the whole video.
// Drop the language that failed and go on, the video matters more.
async function downloadLessSubs(spec, ctx) {
  const skipped = [];
  let cur = spec;
  for (let i = 0; ; i++) {
    try {
      const res = await downloadOnce(cur, ctx);
      return skipped.length ? { ...res, report: { skippedSubs: skipped } } : res;
    } catch (err) {
      if (!err.badSubs?.length || cur.subtitles === 'none' || i > 4) throw err;
      skipped.push(...err.badSubs.filter((l) => !skipped.includes(l)));
      const all = String(cur.subtitleLangs || 'ar,en').split(',').map((l) => l.trim()).filter(Boolean);
      const left = all.filter((l) => !err.badSubs.includes(l));
      cur = left.length && left.length < all.length ? { ...cur, subtitleLangs: left.join(',') } : { ...cur, subtitles: 'none' };
      ctx.update({ phase: 'downloading', detail: '', progress: 0, speed: '', eta: null });
    }
  }
}

const indexOfFile = (f) => { const m = path.basename(f).match(/^(\d+)\s-\s/); return m ? Number(m[1]) : 0; };

// Runs the download. If some playlist items fail (often subtitle or cover embedding, or a YouTube hiccup)
// they get one more try without those extras; whatever still fails is reported for "Download missing".
// ctx = { update(patch), setKill(fn) }
async function download(spec, ctx) {
  const expected = spec.kind === 'playlist' && spec.indexPrefix !== false
    ? (spec.items?.length ? spec.items.map(Number) : (spec.count ? Array.from({ length: spec.count }, (_, i) => i + 1) : []))
    : [];
  const hasExtras = (spec.mode !== 'audio' && spec.subtitles && spec.subtitles !== 'none') || spec.embedThumbnail;
  ctx.items = seedItems(spec);
  if (ctx.items) ctx.update({ items: ctx.items });
  if (!expected.length) return downloadLessSubs(spec, ctx);

  let first;
  let firstErr = null;
  try { first = await downloadOnce(spec, ctx); } catch (err) {
    if (['PAUSED', 'CANCELLED', 'RETRY_NO_JS', 'NOT_ALLOWED'].includes(err.code) || !hasExtras) throw err;
    firstErr = err;
    first = { output: '', outputs: [], folder: spec.outputDir, partial: true, errors: [`ERROR: ${err.message}`] };
  }
  let outputs = first.outputs;
  let errors = first.errors || [];
  let missing = expected.filter((i) => !new Set(outputs.map(indexOfFile)).has(i));
  if (missing.length) {
    for (const it of ctx.items || []) if (missing.includes(it.index)) { it.status = 'retrying'; it.pct = 0; it.speed = ''; }
    ctx.update({ phase: 'downloading', detail: '', progress: 0, items: ctx.items });
    try {
      const second = await downloadOnce({ ...spec, items: missing, count: missing.length, subtitles: 'none', embedThumbnail: false }, ctx);
      outputs = outputs.concat(second.outputs);
      errors = errors.concat(second.errors || []);
    } catch (err) {
      if (['PAUSED', 'CANCELLED'].includes(err.code)) throw err;
      if (!outputs.length) throw firstErr || err;
      errors.push(`ERROR: ${err.message}`);
    }
    const got = new Set(outputs.map(indexOfFile));
    missing = expected.filter((i) => !got.has(i));
  }
  return {
    output: outputs[outputs.length - 1] || '', outputs, folder: spec.outputDir, partial: missing.length > 0,
    report: missing.length ? { partial: true, missing, errors: errors.slice(-8) } : null,
  };
}

// direct stream URL for "watch now"
async function streamUrl(url, quality) {
  const link = cleanLink(url);
  const bin = deps.ytdlpPath();
  if (!bin) throw engineError();
  const H = quality && quality !== 'best' ? Number(quality) : 0;
  const args = [...commonArgs(), '--no-playlist', '-f', 'b[protocol^=http]/b', ...(H ? ['-S', `res:${H}`] : []), ...FILTERS, '-g', '--', link];
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { windowsHide: true, env: env(), timeout: 90000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      const urls = String(stdout).split(/\r?\n/).filter((l) => /^https?:/.test(l));
      if (err || !urls.length) {
        const e = new Error(lastError(String(stderr).split(/\r?\n/)) || 'Could not stream this link');
        e.code = classify(stderr);
        return reject(e);
      }
      resolve({ url: urls[0], separateAudio: urls.length > 1 });
    });
    track(child);
  });
}

module.exports = { info, download, streamUrl, classify, buildDownloadArgs, killTree, killAll, state };
