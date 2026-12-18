'use strict';
/** Remembers where a downloaded playlist came from, and finds which of its videos are still missing. */
const fs = require('node:fs');
const path = require('node:path');
const ytdlp = require('./ytdlp');
const { isMedia } = require('./util');

const META = '.zahplayer.json';
const OPTION_KEYS = ['mode', 'quality', 'container', 'audioFormat', 'audioBitrate', 'subtitles', 'subtitleLangs', 'embedThumbnail', 'embedMetadata', 'indexPrefix'];

function readMeta(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, META), 'utf8')); } catch { return null; }
}

function saveMeta(dir, patch) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const cur = readMeta(dir) || {};
    const next = { ...cur, ...patch, options: { ...(cur.options || {}), ...(patch.options || {}) }, updatedAt: Date.now() };
    fs.writeFileSync(path.join(dir, META), JSON.stringify(next, null, 2));
    return next;
  } catch { return null; }
}

const pickOptions = (spec) => Object.fromEntries(OPTION_KEYS.filter((k) => spec[k] !== undefined).map((k) => [k, spec[k]]));
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

async function missing(dir, url) {
  const info = await ytdlp.info(url, {});
  if (info.kind !== 'playlist') { const e = new Error('Not a playlist link'); e.code = 'NOT_PLAYLIST'; throw e; }
  const files = [];
  try { for (const f of fs.readdirSync(dir)) if (!f.startsWith('.') && isMedia(f)) files.push(f); } catch { /* folder missing */ }
  const have = new Set();
  const names = [];
  for (const f of files) {
    const m = f.match(/^(\d+)\s-\s/);
    if (m) have.add(Number(m[1]));
    names.push(norm(path.basename(f, path.extname(f))));
  }
  const lost = info.entries.filter((e) => {
    const key = norm(e.title).slice(0, 40);
    const byTitle = key.length >= 6 && names.some((n) => n.includes(key));
    return !(byTitle || have.has(e.index));
  });
  return { url: info.url || url, title: info.title, uploader: info.uploader, thumbnail: info.thumbnail, total: info.entries.length, missing: lost.map((e) => ({ index: e.index, title: e.title, duration: e.duration })) };
}

module.exports = { readMeta, saveMeta, pickOptions, missing };
