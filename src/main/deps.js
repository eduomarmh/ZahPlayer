'use strict';
/**
 * Locates (and, when asked, installs) the external engines ZahPlayer relies on:
 *   - yt-dlp   downloads from ~1800 sites
 *   - ffmpeg   conversion / repair / compression / thumbnails
 *   - ffprobe  media inspection
 * yt-dlp is fetched from the official GitHub release and verified against the
 * published SHA2-256SUMS file. Nothing here runs at import time.
 */
const { app, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const { dirs } = require('./paths');

const isWin = process.platform === 'win32';
const exe = (n) => (isWin ? `${n}.exe` : n);

const YTDLP_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
function ytdlpAsset() {
  if (isWin) return process.arch === 'ia32' ? 'yt-dlp_x86.exe' : 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  return process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
}

function ffmpegGzUrl() {
  let tag = 'b6.1.1';
  try { tag = require('ffmpeg-static/package.json')['ffmpeg-static']['binary-release-tag'] || tag; } catch { /* dev dep absent */ }
  return `https://github.com/eugeneware/ffmpeg-static/releases/download/${tag}/ffmpeg-${process.platform}-${process.arch}.gz`;
}

const unpacked = (p) => (p ? p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep) : p);
const exists = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };

function resourcesBin(name) {
  return process.resourcesPath ? path.join(process.resourcesPath, 'bin', exe(name)) : null;
}

const cache = {};

function resolve(name) {
  if (cache[name] && exists(cache[name])) return cache[name];
  const candidates = [path.join(dirs.bin, exe(name)), resourcesBin(name)];
  try {
    if (name === 'ffmpeg') candidates.push(unpacked(require('ffmpeg-static')));
    if (name === 'ffprobe') candidates.push(unpacked(require('ffprobe-static').path));
  } catch { /* optional dev dependency */ }
  for (const c of candidates) if (exists(c)) { cache[name] = c; return c; }
  // last resort: whatever is on PATH
  const onPath = (process.env.PATH || '').split(path.delimiter).map((d) => path.join(d, exe(name))).find(exists);
  if (onPath) { cache[name] = onPath; return onPath; }
  return null;
}

const ffmpegPath = () => resolve('ffmpeg');
const ffprobePath = () => resolve('ffprobe');
const ytdlpPath = () => (exists(path.join(dirs.bin, exe('yt-dlp'))) ? path.join(dirs.bin, exe('yt-dlp')) : null);

function version(bin, args = ['--version']) {
  return new Promise((resolveV) => {
    if (!bin) return resolveV(null);
    execFile(bin, args, { timeout: 15000, windowsHide: true }, (err, stdout) => {
      if (err) return resolveV(null);
      resolveV(String(stdout).split(/\r?\n/)[0].trim());
    });
  });
}

async function status() {
  const [yt, ff, fp] = await Promise.all([
    version(ytdlpPath()),
    version(ffmpegPath(), ['-version']),
    version(ffprobePath(), ['-version']),
  ]);
  return {
    ytdlp: { installed: !!yt, version: yt, path: ytdlpPath() },
    ffmpeg: { installed: !!ff, version: ff ? ff.replace(/^ffmpeg version\s+/, '').split(' ')[0] : null, path: ffmpegPath() },
    ffprobe: { installed: !!fp, path: ffprobePath() },
  };
}

async function download(url, dest, onProgress) {
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} while downloading ${new URL(url).pathname.split('/').pop()}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  const src = Readable.fromWeb(res.body);
  src.on('data', (c) => { done += c.length; if (onProgress) onProgress(total ? done / total : 0, done, total); });
  const tmp = dest + '.download';
  await pipeline(src, fs.createWriteStream(tmp));
  return tmp;
}

async function sha256(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function installYtdlp(onProgress) {
  fs.mkdirSync(dirs.bin, { recursive: true });
  const asset = ytdlpAsset();
  const dest = path.join(dirs.bin, exe('yt-dlp'));
  const tmp = await download(`${YTDLP_BASE}/${asset}`, dest, onProgress);
  try {
    // Verify against the official checksum list.
    const sumsRes = await net.fetch(`${YTDLP_BASE}/SHA2-256SUMS`);
    if (sumsRes.ok) {
      const sums = await sumsRes.text();
      const line = sums.split(/\r?\n/).find((l) => l.trim().endsWith(' ' + asset) || l.trim().endsWith('*' + asset));
      const expected = line && line.trim().split(/\s+/)[0].toLowerCase();
      if (expected && expected !== (await sha256(tmp))) throw new Error('Checksum mismatch for yt-dlp download');
    }
    if (!isWin) fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  return status();
}

async function latestYtdlpVersion() {
  try {
    const res = await net.fetch('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest', {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ZahPlayer' },
    });
    if (!res.ok) return null;
    return (await res.json()).tag_name || null;
  } catch { return null; }
}

async function installFfmpeg(onProgress) {
  fs.mkdirSync(dirs.bin, { recursive: true });
  const dest = path.join(dirs.bin, exe('ffmpeg'));
  const tmp = await download(ffmpegGzUrl(), dest, onProgress);
  try {
    await pipeline(fs.createReadStream(tmp), zlib.createGunzip(), fs.createWriteStream(dest + '.part'));
    if (!isWin) fs.chmodSync(dest + '.part', 0o755);
    fs.renameSync(dest + '.part', dest);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(dest + '.part', { force: true });
  }
  delete cache.ffmpeg;
  return status();
}

module.exports = {
  ffmpegPath, ffprobePath, ytdlpPath, status, installYtdlp, installFfmpeg, latestYtdlpVersion, isWin, exe,
};
