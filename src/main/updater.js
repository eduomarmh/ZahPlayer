'use strict';
// App updates from GitHub releases. The installed version downloads only the parts of the installer that changed;
// the portable one can't replace itself, so it just gets a link.
const fs = require('node:fs');
const path = require('node:path');
const { app, net } = require('electron');
const settings = require('./settings');
const changes = require('../shared/changes.json');

const REPO = 'eduomarmh/ZahPlayer';
const EVERY = 6 * 3600 * 1000;

let emit = () => {};
let engine = null;
let timer = null;
let state = { status: 'idle', version: '', percent: 0, notes: null, url: '', error: '' };

const set = (patch) => { state = { ...state, ...patch }; emit('app:update', state); return state; };

function isNewer(a, b) {
  const num = (v) => String(v || '').replace(/^v/i, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
  const [x, y] = [num(a), num(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

const canInstall = () => app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_DIR
  && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));

const getJson = async (url) => {
  const res = await net.fetch(url, { signal: AbortSignal.timeout(10000), cache: 'no-store' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  return res.json();
};

// the new version's own list, so its changes can be shown before it is installed
async function notesFor(version) {
  try { return (await getJson(`https://raw.githubusercontent.com/${REPO}/v${version}/src/shared/changes.json`))?.[version] || null; } catch { return null; }
}

function load() {
  if (engine) return engine;
  engine = require('electron-updater').autoUpdater;
  engine.autoDownload = false;
  engine.logger = null;
  engine.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  engine.on('update-downloaded', () => set({ status: 'ready', percent: 100 }));
  engine.on('error', () => {}); // the calls below reject as well
  return engine;
}

async function latestRelease() {
  const rel = await getJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  if (!rel) return null;
  const setup = (rel.assets || []).find((x) => /setup.*\.exe$/i.test(x.name));
  return { version: String(rel.tag_name || '').replace(/^v/i, ''), url: setup ? setup.browser_download_url : rel.html_url };
}

async function check() {
  if (['checking', 'downloading', 'ready'].includes(state.status)) return state;
  set({ status: 'checking', error: '' });
  try {
    const rel = await latestRelease();
    if (!rel || !isNewer(rel.version, app.getVersion())) return set({ status: 'none', version: '', notes: null });
    set({ status: 'available', version: rel.version, url: rel.url, notes: await notesFor(rel.version) });
    if (canInstall() && settings.get().updates.auto) void download();
  } catch (e) { set({ status: 'error', error: e.message }); }
  return state;
}

async function download() {
  if (!canInstall()) return state;
  if (['downloading', 'ready'].includes(state.status)) return state;
  set({ status: 'downloading', percent: 0 });
  try {
    const up = load();
    up.autoInstallOnAppQuit = true;
    const r = await up.checkForUpdates();
    if (!r?.updateInfo || !isNewer(r.updateInfo.version, app.getVersion())) return set({ status: 'none' });
    await up.downloadUpdate();
  } catch (e) { set({ status: 'available', error: e.message }); }
  return state;
}

function install() {
  if (state.status === 'ready') load().quitAndInstall(true, true);
}

function schedule() {
  clearInterval(timer);
  if (!settings.get().updates.auto) return;
  timer = setInterval(() => { void check(); }, EVERY);
}

function start(send) {
  emit = send;
  schedule();
  if (settings.get().updates.auto) setTimeout(() => { if (settings.get().updates.auto) void check(); }, 15000);
}

const info = () => ({ ...state, canInstall: canInstall(), current: app.getVersion() });

module.exports = { start, check, download, install, schedule, info, isNewer, changes };
