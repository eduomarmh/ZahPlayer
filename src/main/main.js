'use strict';
const { app, BrowserWindow, Menu, protocol, session, shell, Notification, nativeTheme, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Readable } = require('node:stream');

const { ensureDirs, cleanTmp } = require('./paths');
const settings = require('./settings');
const library = require('./library');
const jobs = require('./jobs');
const ff = require('./ffmpeg');
const ytdlp = require('./ytdlp');
const { registerIpc } = require('./ipc');
const updater = require('./updater');
const { mimeOf, isMedia, isSub, extOf, IMAGE_EXT } = require('./util');
const { dirs } = require('./paths');

const isDev = !app.isPackaged;
const UI_DIR = path.join(__dirname, '..', 'renderer');
let win = null;
let pendingOpen = [];
let rendererReady = false;

protocol.registerSchemesAsPrivileged([
  { scheme: 'zah', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    sendOpen(argsToPaths(argv.slice(1)));
  });
}

const send = (ch, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };

const argsToPaths = (argv) => argv.filter((a) => a && !a.startsWith('-') && fs.existsSync(a));

function sendOpen(paths) {
  if (!paths.length) return;
  if (win && rendererReady) send('app:open', paths);
  else pendingOpen.push(...paths);
}

function allowedMediaPath(p) {
  if (!p || !path.isAbsolute(p)) return false;
  const e = extOf(p);
  return isMedia(p) || isSub(p) || IMAGE_EXT.has(e) || e === 'vtt';
}

async function serveMedia(req, file) {
  if (!allowedMediaPath(file)) return new Response('Forbidden', { status: 403 });
  let st;
  try { st = await fs.promises.stat(file); } catch { return new Response('Not found', { status: 404 }); }
  if (!st.isFile()) return new Response('Not found', { status: 404 });
  const headers = {
    'Content-Type': mimeOf(file),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  };
  const range = req.headers.get('range');
  let start = 0;
  let end = st.size - 1;
  let status = 200;
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (m) {
      if (m[1] === '' && m[2] !== '') { start = Math.max(0, st.size - Number(m[2])); }
      else { start = Number(m[1] || 0); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
      if (start > end || start >= st.size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
    }
  }
  headers['Content-Length'] = String(end - start + 1);
  if (req.method === 'HEAD') return new Response(null, { status, headers });
  const stream = fs.createReadStream(file, { start, end });
  req.signal?.addEventListener('abort', () => stream.destroy());
  return new Response(Readable.toWeb(stream), { status, headers });
}

// Sound from another site can't go through the volume booster, so a boosted stream is fetched here instead.
// Only addresses yt-dlp gave us are let through.
const streams = new Set();
const allowStream = (url) => { if (streams.size > 50) streams.clear(); streams.add(url); };

async function serveStream(req, url) {
  if (!streams.has(url)) return new Response('Forbidden', { status: 403 });
  const range = req.headers.get('range');
  const res = await net.fetch(url, { headers: range ? { Range: range } : {}, signal: req.signal });
  const headers = { 'Cache-Control': 'no-store' };
  for (const k of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (res.headers.get(k)) headers[k] = res.headers.get(k);
  return new Response(res.body, { status: res.status, headers });
}

async function serveUi(pathname) {
  const rel = decodeURIComponent(pathname.replace(/^\/ui\//, '')) || 'index.html';
  const full = path.normalize(path.join(UI_DIR, rel));
  if (!full.startsWith(UI_DIR + path.sep) && full !== UI_DIR) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(full);
    return new Response(data, { headers: { 'Content-Type': mimeOf(full), 'Cache-Control': isDev ? 'no-store' : 'max-age=3600' } });
  } catch { return new Response('Not found', { status: 404 }); }
}

function registerProtocol() {
  protocol.handle('zah', async (req) => {
    const u = new URL(req.url);
    if (u.pathname === '/media') return serveMedia(req, u.searchParams.get('p'));
    if (u.pathname === '/stream') return serveStream(req, u.searchParams.get('u'));
    if (u.pathname.startsWith('/ui/')) return serveUi(u.pathname);
    return new Response('Not found', { status: 404 });
  });
}

function createWindow() {
  const s = settings.get();
  const bg = { dark: '#0f1014', light: '#ffffff', black: '#000000', slate: '#141a24', mocha: '#17130f', paper: '#f4efe6' }[s.theme] || '#0f1014';
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 920, minHeight: 600,
    show: false, backgroundColor: bg, title: 'ZahPlayer',
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 14 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: bg, symbolColor: '#e8e8ec', height: 48 } }),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.once('ready-to-show', () => win.show());
  win.loadURL('zah://app/ui/index.html');
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('zah://app/')) e.preventDefault(); });
  win.webContents.on('did-start-loading', () => { rendererReady = false; });
  win.on('focus', () => send('app:focus'));
  win.on('enter-full-screen', () => send('app:fullscreen', true));
  win.on('leave-full-screen', () => send('app:fullscreen', false));
  win.on('closed', () => { win = null; rendererReady = false; });
  if (isDev && process.env.ZAH_DEVTOOLS) win.webContents.openDevTools({ mode: 'detach' });
  return win;
}

function wireJobs() {
  jobs.on('update', (j) => {
    send('jobs:update', j);
    const running = jobs.list().filter((x) => x.status === 'running');
    if (win && !win.isDestroyed()) win.setProgressBar(running.length ? running.reduce((a, x) => a + (x.progress || 0), 0) / running.length : -1);
  });
  jobs.on('removed', (id) => send('jobs:removed', id));
  jobs.on('done', (j) => {
    send('jobs:done', j);
    if (win && !win.isFocused() && Notification.isSupported()) {
      const ar = (settings.get().language === 'ar') || (settings.get().language === 'auto' && app.getLocale().startsWith('ar'));
      new Notification({ title: j.title || 'ZahPlayer', body: ar ? 'اكتملت العملية' : 'Finished', silent: false }).on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } }).show();
    }
  });
}

if (process.platform === 'win32') app.setAppUserModelId('app.zahplayer.desktop');

if (app.requestSingleInstanceLock()) {
  app.whenReady().then(() => {
    ensureDirs();
    cleanTmp();
    settings.init();
    library.init();
    jobs.init();
    registerProtocol();
    registerIpc({
      getWindow: () => win,
      allowStream,
      // the UI asks for these once it is able to open files
      takePending: () => { rendererReady = true; const p = pendingOpen; pendingOpen = []; return p; },
    });
    // deny everything except fullscreen for our own pages
    const ours = (u) => String(u || '').startsWith('zah://app/');
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, details) => cb(perm === 'fullscreen' && ours(details?.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_wc, perm, origin, details) => perm === 'fullscreen' && (ours(origin) || ours(details?.requestingUrl)));
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    nativeTheme.themeSource = 'dark';
    pendingOpen = argsToPaths(process.argv.slice(isDev ? 2 : 1));
    createWindow();
    wireJobs();
    updater.start(send);
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });

  let quitting = false;
  app.on('before-quit', (e) => {
    settings.flush();
    library.flush();
    if (quitting) return;
    quitting = true;
    const busy = jobs.shutdown();
    ff.killAll();
    ytdlp.killAll();
    if (!busy) return;
    // give the killed processes a moment to let go of their files so half-written output can be removed
    e.preventDefault();
    void Promise.race([jobs.settled(), new Promise((r) => setTimeout(r, 2500))]).then(() => { jobs.flush(); app.quit(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

module.exports = { dirs };
