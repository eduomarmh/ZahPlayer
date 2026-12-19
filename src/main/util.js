'use strict';
const crypto = require('node:crypto');
const path = require('node:path');

const VIDEO_EXT = new Set([
  'mp4', 'm4v', 'mkv', 'webm', 'avi', 'mov', 'wmv', 'flv', 'f4v', 'mpg', 'mpeg', 'm2ts', 'mts', 'ts', '3gp', '3g2',
  'ogv', 'vob', 'asf', 'rm', 'rmvb', 'divx', 'mxf', 'mpe', 'm2v', 'qt', 'dv', 'gif',
]);
const AUDIO_EXT = new Set([
  'mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'oga', 'opus', 'wma', 'aiff', 'aif', 'ape', 'mka', 'amr', 'wv', 'ac3',
]);
const SUB_EXT = new Set(['srt', 'vtt', 'ass', 'ssa', 'sub']);
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']);

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime',
  ogv: 'video/ogg', avi: 'video/x-msvideo', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', vtt: 'text/vtt', srt: 'text/plain',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8', woff2: 'font/woff2',
  ico: 'image/x-icon', txt: 'text/plain; charset=utf-8',
};

const extOf = (p) => path.extname(p).slice(1).toLowerCase();
const isVideo = (p) => VIDEO_EXT.has(extOf(p));
const isAudio = (p) => AUDIO_EXT.has(extOf(p));
const isMedia = (p) => isVideo(p) || isAudio(p);
const isSub = (p) => SUB_EXT.has(extOf(p));
const mimeOf = (p) => MIME[extOf(p)] || 'application/octet-stream';

const hash = (s, len = 20) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, len);

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const naturalCompare = (a, b) => collator.compare(a, b);

/** Make a string safe to use as a file or folder name on every OS. */
function safeName(name, fallback = 'Untitled') {
  let cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ');
  // trim leading/trailing dots and spaces (a loop instead of a backtracking regex)
  let a = 0;
  let b = cleaned.length;
  while (a < b && (cleaned[a] === '.' || cleaned[a] === ' ')) a++;
  while (b > a && (cleaned[b - 1] === '.' || cleaned[b - 1] === ' ')) b--;
  cleaned = cleaned.slice(a, b).slice(0, 120);
  return cleaned || fallback;
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function deepMerge(base, patch) {
  if (patch === undefined || patch === null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return patch;
  const out = { ...base };
  for (const k of Object.keys(patch)) {
    out[k] = k in base && typeof base[k] === 'object' && !Array.isArray(base[k]) && base[k] !== null
      ? deepMerge(base[k], patch[k])
      : patch[k];
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = {
  VIDEO_EXT, AUDIO_EXT, SUB_EXT, IMAGE_EXT, MIME, extOf, isVideo, isAudio, isMedia, isSub, mimeOf,
  hash, naturalCompare, safeName, clamp, deepMerge, sleep,
};
