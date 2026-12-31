'use strict';
// checks for paths that arrive over IPC
const path = require('node:path');
const settings = require('./settings');
const { isMedia, isSub } = require('./util');

const picked = new Set(); // folders chosen in a dialog since the app started
let jobFolders = () => [];

const trustFolder = (dir) => { if (dir) picked.add(path.resolve(dir)); };
const setJobFolders = (fn) => { jobFolders = fn; };

// non-empty absolute path without NUL bytes; returns it normalised
function cleanPath(p) {
  if (typeof p !== 'string' || !p || p.includes('\0') || !path.isAbsolute(p)) throw new Error('Invalid path');
  return path.resolve(p);
}

// ffmpeg also takes urls and "concat:" lists as input, so only real media files get through
function cleanMedia(p) {
  const full = cleanPath(p);
  if (!isMedia(full)) throw new Error('Not a media file');
  return full;
}

function cleanSubtitle(p) {
  const full = cleanPath(p);
  if (!isSub(full)) throw new Error('Not a subtitle file');
  return full;
}

const isRootLike = (p) => { const r = path.resolve(p); return path.parse(r).root === r; };
// Windows doesn't care about case in paths
const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

function isKnown(full) {
  const s = settings.get();
  const roots = [...s.libraryRoots, s.downloadDir, s.toolsDir, ...picked, ...jobFolders()].filter(Boolean);
  return roots.some((r) => {
    const root = path.resolve(r);
    const prefix = root.endsWith(path.sep) ? root : root + path.sep;
    return fold(full) === fold(root) || fold(full).startsWith(fold(prefix));
  });
}

// a folder in the library, or one the user picked for downloads
function cleanFolder(p) {
  const full = cleanPath(p);
  if (!isKnown(full)) throw new Error('This folder is not in your library');
  return full;
}

// only media files and library folders may be renamed or trashed, never a drive root
function cleanLibraryPath(p) {
  const full = cleanPath(p);
  if (isRootLike(full)) throw new Error('Refusing to touch a drive root');
  return isMedia(full) ? full : cleanFolder(full);
}

module.exports = { cleanPath, cleanMedia, cleanSubtitle, cleanFolder, cleanLibraryPath, isRootLike, isKnown, trustFolder, setJobFolders };
