'use strict';
// Decides whether a link can be used for downloading or streaming.
// links.json holds hashes only, the plain names are not kept in the project.
const { createHash } = require('node:crypto');
const data = require('./links.json');

const labels = new Set(data.labels);
const domains = new Set(data.domains);
const words = new Set(data.words);
const key = (s) => createHash('sha256').update(`zah:${s}`).digest('hex').slice(0, 12);

const seen = new Map(); // long playlists repeat the same host

function hostBlocked(host) {
  if (!seen.has(host)) seen.set(host, lookup(host));
  return seen.get(host);
}

function lookup(host) {
  const parts = host.toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length > 1 && labels.has(key(parts.at(-1)))) return true;
  for (let i = 0; i < parts.length - 1; i++) if (domains.has(key(parts.slice(i).join('.')))) return true;
  return wordBlocked(parts.join('.'));
}

function wordBlocked(text) {
  const s = String(text || '').toLowerCase();
  for (const n of data.lengths) for (let i = 0; i + n <= s.length; i++) if (words.has(key(s.slice(i, i + n)))) return true;
  return false;
}

// every host in the link counts, so a redirect link with the real address in its query is caught too
function hostsIn(link) {
  let s = String(link || '').trim();
  for (let i = 0; i < 3; i++) { try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; } }
  const found = [];
  for (const m of s.matchAll(/(?:https?:)?\/\/([^/?#\s]+)/gi)) found.push(m[1]);
  if (!found.length) found.push(s.split(/[/?#\s]/)[0]);
  return found.map((h) => { try { return new URL(`http://${h}`).hostname; } catch { return ''; } }).filter(Boolean);
}

function notAllowed() {
  const e = new Error('This link is not supported');
  e.code = 'NOT_ALLOWED';
  return e;
}

function checkLink(link) {
  if (hostsIn(link).some(hostBlocked)) throw notAllowed();
}

// YouTube marks plenty of ordinary videos too, so its flag is ignored
const FILTERS = ['--match-filters', 'age_limit<?18', '--match-filters', 'extractor_key^=Youtube'];

// the form that goes to yt-dlp: a real http(s) address, so it can never be read as an option
function cleanLink(link) {
  let u = null;
  try { u = new URL(String(link || '').trim()); } catch { /* handled below */ }
  if (!u || !/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Not a web link'), { code: 'UNSUPPORTED_URL' });
  checkLink(u.href);
  return u.href;
}

function checkInfo(json) {
  const from = String(json.extractor_key || json.extractor || '');
  checkLink(json.webpage_url || json.original_url);
  if (wordBlocked(from) || (Number(json.age_limit) >= 18 && !/^youtube/i.test(from))) throw notAllowed();
  for (const e of json.entries || []) if (e) { checkLink(e.webpage_url || e.url); if (Number(e.age_limit) >= 18 && !/^youtube/i.test(from)) throw notAllowed(); }
}

module.exports = { checkLink, cleanLink, checkInfo, notAllowed, FILTERS };
