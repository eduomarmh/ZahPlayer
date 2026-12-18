'use strict';
const path = require('node:path');
const { JsonStore } = require('./store');
const { dirs } = require('./paths');
const { deepMerge } = require('./util');
const defaults = require('../shared/defaults.json');

let store;
let current;

function init() {
  store = new JsonStore(path.join(dirs.data, 'settings.json'), {});
  current = deepMerge(JSON.parse(JSON.stringify(defaults)), store.data);
  // shortcuts: keep user's bindings for known actions only, fill gaps with defaults
  const sc = {};
  for (const k of Object.keys(defaults.shortcuts)) {
    sc[k] = Array.isArray(current.shortcuts?.[k]) ? current.shortcuts[k] : defaults.shortcuts[k];
  }
  current.shortcuts = sc;
  if (!current.downloadDir) current.downloadDir = dirs.defaultLibrary;
  if (!current.toolsDir) current.toolsDir = path.join(dirs.videos, 'ZahPlayer Tools');
  if (!current.libraryRoots.length) current.libraryRoots = [dirs.defaultLibrary];
  return current;
}

const get = () => current;

function set(patch) {
  const next = deepMerge(current, patch);
  // arrays (libraryRoots, shortcut bindings) are replaced, not merged
  if (patch.libraryRoots) next.libraryRoots = patch.libraryRoots;
  if (patch.shortcuts) next.shortcuts = { ...current.shortcuts, ...patch.shortcuts };
  current = next;
  store.data = current;
  store.save();
  return current;
}

function flush() { store?.flush(); }

module.exports = { init, get, set, flush, defaults };
