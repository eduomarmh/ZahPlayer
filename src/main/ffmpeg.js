'use strict';
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { dirs } = require('./paths');
const deps = require('./deps');
const { hash, extOf, isAudio } = require('./util');

/* ------------------------------------------------------------------ */
/* Process helpers                                                     */
/* ------------------------------------------------------------------ */

function need(bin, name) {
  if (!bin) {
    const e = new Error(`${name} is not available`);
    e.code = 'ENGINE_MISSING';
    throw e;
  }
  return bin;
}

/**
 * Run ffmpeg with machine-readable progress.
 * @returns {{promise: Promise<{code:number, stderr:string}>, kill: Function}}
 */
function run(args, { duration = 0, onProgress, onStderrLine, cwd } = {}) {
  const bin = need(deps.ffmpegPath(), 'ffmpeg');
  const full = ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:1', '-nostats', ...args];
  const child = spawn(bin, full, { windowsHide: true, cwd });
  let stderr = '';
  let buf = '';
  let killed = false;
  let errBuf = '';
  child.stderr.on('data', (d) => {
    const t = d.toString();
    stderr = (stderr + t).slice(-24000);
    if (onStderrLine) {
      errBuf += t;
      let j;
      while ((j = errBuf.indexOf('\n')) >= 0) { onStderrLine(errBuf.slice(0, j).trim()); errBuf = errBuf.slice(j + 1); }
    }
  });
  child.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    const state = {};
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const k = line.slice(0, eq);
      const v = line.slice(eq + 1);
      state[k] = v;
      if (k === 'progress' && onProgress) {
        const us = Number(state.out_time_us ?? state.out_time_ms);
        const sec = Number.isFinite(us) ? us / 1e6 : 0;
        const speed = parseFloat(state.speed) || 0;
        onProgress({
          seconds: Math.max(0, sec),
          fraction: duration > 0 ? Math.min(1, Math.max(0, sec / duration)) : 0,
          speed,
          fps: Number(state.fps) || 0,
          size: Number(state.total_size) || 0,
          eta: duration > 0 && speed > 0 ? Math.max(0, (duration - sec) / speed) : null,
          done: v === 'end',
        });
      }
    }
  });
  const promise = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: killed ? -1 : code, stderr, killed }));
  });
  return {
    promise,
    kill() { killed = true; try { child.kill('SIGKILL'); } catch { /* already gone */ } },
  };
}

function runCapture(bin, args, { timeout = 60000, maxBuffer = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(Object.assign(err, { stderr }));
      resolve({ stdout, stderr, code: err ? err.code : 0 });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Probe                                                               */
/* ------------------------------------------------------------------ */

const probeCache = new Map();

function frac(s) {
  if (!s || typeof s !== 'string') return 0;
  const [a, b] = s.split('/').map(Number);
  return b ? a / b : Number(a) || 0;
}

async function probe(file) {
  const st = fs.statSync(file);
  const key = `${file}|${st.size}|${st.mtimeMs}`;
  if (probeCache.has(key)) return probeCache.get(key);
  const bin = need(deps.ffprobePath(), 'ffprobe');
  const { stdout } = await runCapture(bin, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', file,
  ]);
  const j = JSON.parse(stdout || '{}');
  const streams = j.streams || [];
  const fmt = j.format || {};
  const vAll = streams.filter((s) => s.codec_type === 'video');
  const v = vAll.find((s) => !(s.disposition && s.disposition.attached_pic)) || null;
  const cover = vAll.find((s) => s.disposition && s.disposition.attached_pic) || null;
  const audios = streams.filter((s) => s.codec_type === 'audio');
  const subs = streams.filter((s) => s.codec_type === 'subtitle');
  const rotation = v ? Number((v.side_data_list || []).find((d) => d.rotation !== undefined)?.rotation || v.tags?.rotate || 0) : 0;
  const info = {
    path: file,
    size: st.size,
    container: fmt.format_name || '',
    containerLong: friendlyContainer(fmt.format_name || '', file) || fmt.format_long_name || '',
    duration: Number(fmt.duration) || Math.max(0, ...streams.map((s) => Number(s.duration) || 0)),
    bitrate: Number(fmt.bit_rate) || 0,
    title: fmt.tags?.title || fmt.tags?.TITLE || '',
    artist: fmt.tags?.artist || fmt.tags?.ARTIST || '',
    hasVideo: !!v,
    hasAudio: audios.length > 0,
    hasCover: !!cover,
    video: v && {
      index: v.index, codec: v.codec_name, profile: v.profile || '', width: v.width, height: v.height,
      fps: frac(v.avg_frame_rate) || frac(v.r_frame_rate), pixFmt: v.pix_fmt, bitrate: Number(v.bit_rate) || 0,
      rotation, interlaced: v.field_order && v.field_order !== 'progressive' && v.field_order !== 'unknown',
      colorTransfer: v.color_transfer || '',
    },
    audio: audios.map((a, i) => ({
      index: a.index, n: i, codec: a.codec_name, channels: a.channels, sampleRate: Number(a.sample_rate) || 0,
      bitrate: Number(a.bit_rate) || 0, lang: a.tags?.language || '', title: a.tags?.title || '',
    })),
    subtitles: subs.map((s, i) => ({
      index: s.index, n: i, codec: s.codec_name, lang: s.tags?.language || '', title: s.tags?.title || '',
    })),
    chapters: (j.chapters || []).map((c) => ({
      start: Number(c.start_time) || 0, end: Number(c.end_time) || 0, title: c.tags?.title || '',
    })),
  };
  probeCache.set(key, info);
  if (probeCache.size > 400) probeCache.delete(probeCache.keys().next().value);
  return info;
}

/* ------------------------------------------------------------------ */
/* Thumbnails (queued, cached on disk)                                 */
/* ------------------------------------------------------------------ */

const NATIVE_EXT = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv', 'ogg', 'oga', 'opus', 'mp3', 'wav', 'flac', 'aac', 'm4a', 'mka']);
const BAD_THUMB = new Set();
let thumbActive = 0;
const thumbQueue = [];

function pumpThumbs() {
  while (thumbActive < 2 && thumbQueue.length) {
    const job = thumbQueue.shift();
    thumbActive++;
    job().finally(() => { thumbActive--; pumpThumbs(); });
  }
}

function thumbnail(file) {
  return new Promise((resolve) => {
    let st;
    try { st = fs.statSync(file); } catch { return resolve(null); }
    const key = hash(`${file}|${st.size}|${st.mtimeMs}`);
    const out = path.join(dirs.thumbs, `${key}.jpg`);
    if (fs.existsSync(out)) return resolve(out);
    if (BAD_THUMB.has(key)) return resolve(null);
    thumbQueue.push(async () => {
      try {
        let dur = 0;
        try { dur = (await probe(file)).duration; } catch { /* use default seek */ }
        const at = dur > 20 ? Math.min(dur * 0.12, 90) : dur > 2 ? dur / 3 : 0;
        const r = run(['-ss', at.toFixed(2), '-i', file, '-map', '0:v:0', '-frames:v', '1',
          '-vf', 'scale=480:-2:flags=lanczos', '-q:v', '4', out]);
        const timer = setTimeout(() => r.kill(), 25000);
        const res = await r.promise;
        clearTimeout(timer);
        if (res.code !== 0 || !fs.existsSync(out)) { BAD_THUMB.add(key); fs.rmSync(out, { force: true }); resolve(null); } else resolve(out);
      } catch { BAD_THUMB.add(key); resolve(null); }
    });
    pumpThumbs();
  });
}

/* ------------------------------------------------------------------ */
/* Playback preparation (native / remux / transcode)                   */
/* ------------------------------------------------------------------ */

const V_OK = new Set(['h264', 'vp8', 'vp9', 'av1', 'theora']);
if (process.platform === 'win32' || process.platform === 'darwin') V_OK.add('hevc');
const A_OK = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le', 'pcm_f32le', 'pcm_u8', 'mp2']);

function friendlyContainer(names, file) {
  const ext = String(extOf(file) || '').toLowerCase();
  const list = names.split(',');
  const MAP = { mp4: 'MP4', m4v: 'MP4', m4a: 'MP4 (audio)', mov: 'QuickTime MOV', '3gp': '3GP', webm: 'WebM', avi: 'AVI', flv: 'Flash Video (FLV)', ts: 'MPEG-TS', mts: 'MPEG-TS', m2ts: 'MPEG-TS', wmv: 'Windows Media (WMV)', asf: 'Windows Media (ASF)', ogv: 'Ogg', ogg: 'Ogg', mpg: 'MPEG-PS', mpeg: 'MPEG-PS', vob: 'MPEG-PS (VOB)' };
  if (list.includes('matroska')) return ext === 'webm' ? 'WebM' : 'Matroska (MKV)';
  return MAP[ext] || '';
}

/** 0 = play the file as it is, 1 = remux / transcode audio only, 2 = full transcode */
function decideLevel(info, file) {
  const ext = extOf(file);
  const containerOk = NATIVE_EXT.has(ext);
  const videoOk = !info.hasVideo || V_OK.has(info.video.codec);
  const audioOk = info.audio.every((a) => A_OK.has(a.codec));
  if (info.hasVideo && info.video.interlaced && info.video.codec === 'mpeg2video') return 2;
  if (!videoOk) return 2;
  if (!containerOk || !audioOk) return 1;
  if (!info.hasVideo && !info.hasAudio) return 2;
  return 0;
}

const prepareJobs = new Map(); // key -> {kill}

async function prepare(file, { minLevel = 0, onProgress, audioTrack = 0 } = {}) {
  const info = await probe(file);
  let level = Math.max(decideLevel(info, file), minLevel, audioTrack > 0 ? 1 : 0);
  if (level === 1 && info.hasVideo && !V_OK.has(info.video.codec)) level = 2;
  if (level === 0) return { level: 0, file, info };

  const st = fs.statSync(file);
  const audioOnly = !info.hasVideo;
  const key = hash(`${file}|${st.size}|${st.mtimeMs}|${level}|a${audioTrack}`);
  const out = path.join(dirs.prepared, `${key}.${audioOnly ? 'm4a' : 'mp4'}`);
  if (fs.existsSync(out) && fs.statSync(out).size > 1024) return { level, file: out, info, cached: true };

  const tmp = out + '.part.' + (audioOnly ? 'm4a' : 'mp4');
  const args = ['-fflags', '+genpts', '-i', file];
  if (audioOnly) {
    args.push('-vn', '-map', `0:a:${audioTrack}`, '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-map', '0:v:0', '-map', `0:a:${audioTrack}?`, '-sn', '-dn');
    if (level === 1) {
      args.push('-c:v', 'copy');
      if (info.video.codec === 'hevc') args.push('-tag:v', 'hvc1');
    } else {
      const vf = [];
      if (info.video.interlaced) vf.push('yadif');
      vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
      args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-vf', vf.join(','));
    }
    const copyAudio = level === 1 && info.audio.every((a) => a.codec === 'aac' || a.codec === 'mp3');
    if (copyAudio) args.push('-c:a', 'copy');
    else args.push('-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    args.push('-movflags', '+faststart');
  }
  args.push('-f', audioOnly ? 'ipod' : 'mp4', tmp);

  const r = run(args, { duration: info.duration, onProgress });
  prepareJobs.set(file, r);
  let res;
  try { res = await r.promise; } finally { prepareJobs.delete(file); }
  if (res.killed) { fs.rmSync(tmp, { force: true }); const e = new Error('cancelled'); e.code = 'CANCELLED'; throw e; }
  if (res.code !== 0 || !fs.existsSync(tmp)) {
    fs.rmSync(tmp, { force: true });
    const e = new Error('Could not convert this file for playback');
    e.detail = res.stderr.split('\n').slice(-6).join('\n');
    throw e;
  }
  fs.renameSync(tmp, out);
  trimPreparedCache();
  return { level, file: out, info };
}

function cancelPrepare(file) { prepareJobs.get(file)?.kill(); }

/** Keep the converted-file cache below ~6 GB, deleting the oldest first. */
function trimPreparedCache(limit = 6 * 1024 ** 3) {
  try {
    const files = fs.readdirSync(dirs.prepared).map((n) => {
      const p = path.join(dirs.prepared, n);
      const s = fs.statSync(p);
      return { p, size: s.size, t: s.atimeMs || s.mtimeMs };
    });
    let total = files.reduce((a, f) => a + f.size, 0);
    files.sort((a, b) => a.t - b.t);
    for (const f of files) {
      if (total <= limit) break;
      fs.rmSync(f.p, { force: true });
      total -= f.size;
    }
  } catch { /* cache trimming is best effort */ }
}

/* ------------------------------------------------------------------ */
/* Subtitles                                                           */
/* ------------------------------------------------------------------ */

const TEXT_SUB = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text', 'microdvd', 'subviewer', 'sami']);
const LANG3 = { ara: 'ar', eng: 'en', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', spa: 'es', ita: 'it', por: 'pt', rus: 'ru',
  tur: 'tr', jpn: 'ja', kor: 'ko', zho: 'zh', chi: 'zh', hin: 'hi', fas: 'fa', per: 'fa', urd: 'ur', ind: 'id', nld: 'nl', dut: 'nl' };
const NAME_LANG = { arabic: 'ar', english: 'en', french: 'fr', german: 'de', spanish: 'es', turkish: 'tr', russian: 'ru' };

function normLang(s) {
  if (!s) return '';
  const l = s.toLowerCase();
  if (NAME_LANG[l]) return NAME_LANG[l];
  if (LANG3[l]) return LANG3[l];
  if (/^[a-z]{2}(-[a-z]{2,4})?$/.test(l)) return l;
  return '';
}

function srtToVtt(text) {
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return 'WEBVTT\n\n' + body;
}

function decodeSubtitle(buf, langHint) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { /* fall through */ }
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  const enc = langHint === 'ar' || langHint === 'fa' || langHint === 'ur' ? 'windows-1256'
    : langHint === 'ru' ? 'windows-1251' : langHint === 'tr' ? 'windows-1254' : 'windows-1252';
  return new TextDecoder(enc).decode(buf);
}

async function convertSubtitleFile(full) {
  const ext = extOf(full);
  const st = fs.statSync(full);
  const base = path.basename(full, path.extname(full));
  const lang = normLang(base.split(/[._\s-]/).pop());
  const cacheFile = path.join(dirs.subs, hash(`${full}|${st.size}|${st.mtimeMs}`) + '.vtt');
  if (!fs.existsSync(cacheFile)) {
    if (ext === 'ass' || ext === 'ssa' || ext === 'sub') {
      const res = await run(['-i', full, '-f', 'webvtt', cacheFile]).promise;
      if (res.code !== 0) { fs.rmSync(cacheFile, { force: true }); throw new Error('Unsupported subtitle file'); }
    } else {
      const text = decodeSubtitle(fs.readFileSync(full), lang);
      fs.writeFileSync(cacheFile, ext === 'vtt' ? text.replace(/^\uFEFF/, '') : srtToVtt(text));
    }
  }
  return { id: 'ext:' + path.basename(full), lang, label: base, file: cacheFile, external: true };
}

async function subtitlesFor(file) {
  const out = [];
  const dir = path.dirname(file);
  const base = path.basename(file, path.extname(file));
  let names = [];
  try { names = fs.readdirSync(dir); } catch { /* unreadable folder */ }
  for (const n of names) {
    const ext = extOf(n);
    if (!['srt', 'vtt', 'ass', 'ssa'].includes(ext)) continue;
    const nb = path.basename(n, path.extname(n));
    if (!(nb === base || nb.startsWith(base + '.') || nb.startsWith(base + '_') || nb.startsWith(base + ' '))) continue;
    const full = path.join(dir, n);
    const suffix = nb.slice(base.length).replace(/^[._\s-]+/, '');
    const lang = normLang(suffix.split(/[._\s-]/).pop());
    try {
      const st = fs.statSync(full);
      const cacheFile = path.join(dirs.subs, hash(`${full}|${st.size}|${st.mtimeMs}`) + '.vtt');
      if (!fs.existsSync(cacheFile)) {
        if (ext === 'ass' || ext === 'ssa') {
          const r = run(['-i', full, '-f', 'webvtt', cacheFile]);
          const res = await r.promise;
          if (res.code !== 0) continue;
        } else {
          const text = decodeSubtitle(fs.readFileSync(full), lang);
          fs.writeFileSync(cacheFile, ext === 'vtt' ? text.replace(/^\uFEFF/, '') : srtToVtt(text));
        }
      }
      out.push({ id: 'ext:' + n, lang, label: suffix || '', file: cacheFile, external: true });
    } catch { /* skip unreadable subtitle */ }
  }
  return out;
}

async function embeddedSubtitles(file, info) {
  const out = [];
  const st = fs.statSync(file);
  for (const s of info.subtitles) {
    if (!TEXT_SUB.has(s.codec)) continue;
    const cacheFile = path.join(dirs.subs, hash(`${file}|${st.size}|${st.mtimeMs}|s${s.n}`) + '.vtt');
    if (!fs.existsSync(cacheFile)) {
      const r = run(['-i', file, '-map', `0:s:${s.n}`, '-f', 'webvtt', cacheFile]);
      const res = await r.promise;
      if (res.code !== 0) { fs.rmSync(cacheFile, { force: true }); continue; }
    }
    out.push({ id: 'emb:' + s.n, lang: normLang(s.lang), label: s.title || '', file: cacheFile, external: false });
  }
  return out;
}

module.exports = {
  run, runCapture, probe, thumbnail, prepare, cancelPrepare, subtitlesFor, convertSubtitleFile, embeddedSubtitles, decideLevel, srtToVtt,
  normLang, isAudio,
};
