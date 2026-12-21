'use strict';
// checks for paths that arrive over IPC
const fs = require('node:fs');
const path = require('node:path');
const { isMedia } = require('./util');

// non-empty absolute path without NUL bytes; returns it normalised
function cleanPath(p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !path.isAbsolute(p)) throw new Error('Invalid path');
  return path.normalize(p);
}

const isRootLike = (p) => { const r = path.resolve(p); return path.parse(r).root === r; };

// only media files and folders may be renamed or trashed, never a drive root
function cleanLibraryPath(p) {
  const c = cleanPath(p);
  if (isRootLike(c)) throw new Error('Refusing to touch a drive root');
  let st = null;
  try { st = fs.statSync(c); } catch { /* may not exist (anymore) */ }
  if (st && !st.isDirectory() && !isMedia(c)) throw new Error('Not a media file');
  return c;
}

module.exports = { cleanPath, cleanLibraryPath, isRootLike };
