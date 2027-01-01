'use strict';
// What the site said about a video: description, channel, date and views, saved when it was downloaded.
// about.json only maps a file to its entry, the texts are separate files so the map stays small.
const fs = require('node:fs');
const path = require('node:path');
const { dirs } = require('./paths');
const { JsonStore } = require('./store');
const ff = require('./ffmpeg');
const { hash } = require('./util');

const FIELDS = ['filepath', 'description', 'webpage_url', 'channel', 'uploader', 'channel_url', 'uploader_url', 'upload_date', 'view_count', 'extractor_key'];
const TEMPLATE = `%(.{${FIELDS.join(',')}})j`;
const MAX = 12000;

let map = null;
const folder = () => path.join(dirs.data, 'about');
const textFile = (id) => path.join(folder(), `${id}.json`);
const init = () => { map = new JsonStore(path.join(dirs.data, 'about.json'), {}); };
const store = () => map;
const flush = () => map?.flush();

const webLink = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '');

function shape(j) {
  const date = /^\d{8}$/.test(j.upload_date || '') ? j.upload_date : '';
  return {
    text: String(j.description || '').replace(/\r\n?/g, '\n').trim().slice(0, MAX),
    url: webLink(j.webpage_url),
    channel: String(j.channel || j.uploader || ''),
    channelUrl: webLink(j.channel_url) || webLink(j.uploader_url),
    date,
    views: Number(j.view_count) || 0,
    site: String(j.extractor_key || ''),
  };
}

const empty = (a) => !a.text && !a.channel && !a.date;

// lines written by yt-dlp, one JSON object per finished file
function saveLines(file) {
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean); } catch { return; }
  for (const line of lines) {
    try {
      const j = JSON.parse(line);
      const about = shape(j);
      if (!map || !j.filepath || empty(about)) continue;
      const full = path.resolve(j.filepath);
      const id = hash(full + about.url);
      fs.mkdirSync(folder(), { recursive: true });
      fs.writeFileSync(textFile(id), JSON.stringify(about));
      map.set(full, id);
    } catch { /* the video itself is fine, it just won't have a description */ }
  }
}

// files without a saved entry may still carry the description in their own tags
async function get(file) {
  const id = map?.get(file);
  if (id) { try { return JSON.parse(fs.readFileSync(textFile(id), 'utf8')); } catch { /* fall back to the tags */ } }
  try {
    const { tags } = await ff.probe(file);
    const about = shape({ description: tags.description || tags.synopsis, webpage_url: webLink(tags.purl) || tags.comment, channel: tags.artist, upload_date: tags.date });
    return about.text ? about : null;
  } catch { return null; }
}

function forget(file) {
  const id = map?.get(file);
  if (!id) return;
  map.delete(file);
  fs.rmSync(textFile(id), { force: true });
}

// a folder went to the trash
function forgetFolder(dir) {
  for (const k of Object.keys(map?.data || {})) if (k.startsWith(dir + path.sep)) forget(k);
}

module.exports = { init, store, flush, get, saveLines, shape, forget, forgetFolder, TEMPLATE };
