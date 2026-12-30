'use strict';
const path = require('node:path');
const { JsonStore } = require('./store');
const { dirs } = require('./paths');
const { deepMerge } = require('./util');
const defaults = require('../shared/defaults.json');

let store;
let current;
let fresh = false;

function init() {
  store = new JsonStore(path.join(dirs.data, 'settings.json'), {});
  fresh = !Object.keys(store.data).length;
  current = deepMerge(JSON.parse(JSON.stringify(defaults)), store.data);
  // keep saved bindings for known actions, defaults for the rest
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
  // arrays are replaced, not merged
  if (patch.libraryRoots) next.libraryRoots = patch.libraryRoots;
  if (patch.shortcuts) next.shortcuts = { ...current.shortcuts, ...patch.shortcuts };
  current = next;
  store.data = current;
  store.save();
  return current;
}

function flush() { store?.flush(); }

const isFresh = () => fresh;

module.exports = { isFresh, init, get, set, flush, defaults };
