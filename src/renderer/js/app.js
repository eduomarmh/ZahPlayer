import { $, h, icon, mount, isUrl } from './util.js';
import { api, on, zah } from './api.js';
import { state, bus } from './bus.js';
import { setLanguage, t } from './i18n.js';
import { shortcuts, GLOBAL_ACTIONS } from './shortcuts.js';
import { Player } from './player/player.js';
import { initUpdates } from './updates.js';
import { initPlayback, next, prev, hasNext, hasPrev, peekNext, openPaths } from './playback.js';
import { applyTheme, renderTopbar, renderSidebar, navigate } from './shell.js';
import { modalOpen, toast } from './ui.js';
import { refreshEngines } from './engines.js';
import { openDownloadDialog } from './dialogs/download.js';

import { homeView } from './views/home.js';
import { libraryView, playlistView, searchView } from './views/library.js';
import { watchView } from './views/watch.js';
import { downloadsView } from './views/downloads.js';
import { historyView } from './views/history.js';
import { toolsView } from './views/tools.js';
import { settingsView } from './views/settings.js';

const VIEWS = { home: homeView, library: libraryView, playlist: playlistView, search: searchView, watch: watchView, downloads: downloadsView, history: historyView, tools: toolsView, settings: settingsView };

let player;
let cleanup = null;
let lastRoute = '#/home';
let routeToken = 0;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [pathPart, query = ''] = raw.split('?');
  const [name = 'home', ...rest] = pathPart.split('/');
  return { name: VIEWS[name] ? name : 'home', arg: rest.join('/'), query: new URLSearchParams(query) };
}

async function route() {
  const token = ++routeToken;
  const r = parseHash();
  if (r.name === 'watch' && !player.item) { navigate('#/home'); return; }
  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  state.route = r;
  if (r.name !== 'watch') lastRoute = location.hash || '#/home';
  const main = $('#main');
  main.scrollTop = 0;
  mount(main);
  $('#app').dataset.side = r.name === 'watch' || state.settings.ui.sidebarCollapsed ? 'min' : 'full';
  renderSidebar(r);
  updateMini();
  const out = await VIEWS[r.name](main, r, { player });
  if (token === routeToken) cleanup = typeof out === 'function' ? out : null; else if (typeof out === 'function') out();
}

function updateMini() {
  const slot = $('#mini-slot');
  const onWatch = state.route.name === 'watch';
  if (onWatch) { slot.classList.remove('on'); player.setMini(false); return; }
  if (player.item && !player.cb.miniClosed) {
    player.mount(slot);
    player.setMini(true);
    slot.classList.add('on');
  } else slot.classList.remove('on');
}


let miniDragReady = false;
function initMiniDrag() {
  if (miniDragReady) return;
  miniDragReady = true;
  const slot = $('#mini-slot');
  const KEY = 'zah.miniPos';
  let pos = null;
  try { pos = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* ignore */ }
  const clampPos = (x, y) => {
    const r = slot.getBoundingClientRect();
    return { x: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - r.width)), y: Math.min(Math.max(48, y), Math.max(48, window.innerHeight - r.height)) };
  };
  const place = (x, y) => {
    const c = clampPos(x, y);
    slot.style.insetInlineEnd = 'auto'; slot.style.bottom = 'auto'; slot.style.right = 'auto';
    slot.style.left = `${c.x}px`; slot.style.top = `${c.y}px`;
    return c;
  };
  if (pos) { slot.style.left = `${pos.x}px`; slot.style.top = `${pos.y}px`; slot.style.insetInlineEnd = 'auto'; slot.style.right = 'auto'; slot.style.bottom = 'auto'; }
  // clamp the saved position to the window
  new MutationObserver(() => { if (slot.classList.contains('on') && slot.style.left) place(Number.parseFloat(slot.style.left), Number.parseFloat(slot.style.top)); }).observe(slot, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', () => { if (slot.style.left && slot.classList.contains('on')) place(Number.parseFloat(slot.style.left), Number.parseFloat(slot.style.top)); });

  let drag = null; let moved = false;
  slot.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = slot.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
    moved = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 5) return;
    if (!moved) { moved = true; slot.classList.add('dragging'); }
    pos = place(e.clientX - drag.dx, e.clientY - drag.dy);
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    slot.classList.remove('dragging');
    if (moved && pos) { try { localStorage.setItem(KEY, JSON.stringify(pos)); } catch { /* ignore */ } }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  // dragging shouldn't count as a click
  slot.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}

const isTyping = (el) => el && (el.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button'].includes(el.type) || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
const MINI_SAFE = new Set(['playPause', 'seekBackShort', 'seekForwardShort', 'seekBackLong', 'seekForwardLong', 'mute', 'nextItem', 'prevItem']);

function onKeyDown(e) {
  if (e.defaultPrevented || modalOpen()) return;
  if (state.capturingShortcut) return;
  if (isTyping(e.target)) return;
  if (e.key === 'Escape' && player.chapOpen) { player.toggleChapters(false); e.preventDefault(); return; }
  const action = shortcuts.match(e);
  if (!action) { if (e.key === 'Escape' && player.menu.isOpen) { player.menu.close(); e.preventDefault(); } return; }
  if (GLOBAL_ACTIONS.has(action)) {
    e.preventDefault();
    if (action === 'focusSearch') { $('#omni')?.focus(); $('#omni')?.select(); }
    if (action === 'toggleSidebar') toggleSidebar();
    return;
  }
  if (!player.item) return;
  const onWatch = state.route.name === 'watch';
  if (!onWatch && !(player.mini && MINI_SAFE.has(action))) return;
  if (!onWatch && e.target.closest?.('button, a, [role=button]') && action === 'playPause' && e.code === 'Space') return;
  e.preventDefault();
  e.stopPropagation();
  if (action === 'playPause' && e.code === 'Space') player.spaceDown(e);
  else if (!e.repeat || ['seekBackShort', 'seekForwardShort', 'seekBackLong', 'seekForwardLong', 'volumeUp', 'volumeDown', 'frameBack', 'frameForward', 'zoomIn', 'zoomOut'].includes(action)) player.perform(action);
}

function onKeyUp(e) { if (e.code === 'Space') player.spaceUp(); }

function toggleSidebar() {
  const v = !state.settings.ui.sidebarCollapsed;
  void api('settings:set', { ui: { sidebarCollapsed: v } });
  state.settings.ui.sidebarCollapsed = v;
  $('#app').dataset.side = state.route.name === 'watch' || v ? 'min' : 'full';
}

function setupDrop() {
  const overlay = $('#drop-overlay');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].some((x) => x === 'Files' || x === 'text/uri-list' || x === 'text/plain');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; depth++; mount(overlay, h('div', { class: 'box' }, icon('upload'), h('h2', null, t('drop.title')), h('div', { class: 'muted' }, t('drop.text')))); overlay.hidden = false; });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); depth = 0; overlay.hidden = true;
    const files = [...(e.dataTransfer?.files || [])].map((f) => zah.pathForFile(f)).filter(Boolean);
    if (files.length) { if (!(await openPaths(files))) toast({ title: t('drop.nothing'), kind: 'warn' }); return; }
    const text = (e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '').split(/\r?\n/)[0].trim();
    if (isUrl(text)) openDownloadDialog(text);
  });
  window.addEventListener('paste', async (e) => {
    if (isTyping(e.target) || modalOpen()) return;
    const text = (e.clipboardData?.getData('text') || '').trim();
    if (isUrl(text)) openDownloadDialog(text);
  });
}

async function refreshLibrary({ onlyIfChanged = false } = {}) {
  let next;
  try { next = await api('lib:scan'); } catch { return; /* keep previous */ }
  if (onlyIfChanged && JSON.stringify(next) === JSON.stringify(state.library)) return;
  state.library = next;
  renderSidebar(state.route);
  bus.emit('library:refreshed');
}

async function applySettings(s, { rerender = false } = {}) {
  const prev = state.settings;
  state.settings = s;
  shortcuts.load(s.shortcuts);
  applyTheme();
  if (!prev || prev.language !== s.language || rerender) {
    await setLanguage(s.language, state.locale);
    renderTopbar({ onToggleSidebar: toggleSidebar });
    rebuildPlayerChrome();
    void route();
  } else if (prev.libraryRoots.join('|') !== s.libraryRoots.join('|') || prev.downloadDir !== s.downloadDir) {
    void refreshLibrary();
  }
  bus.emit('settings:changed', s);
}

function rebuildPlayerChrome() {
  // player labels are built once, so recreate it when the language changes
  if (!player) return;
  const item = player.item; const at = player.video.currentTime; const wasPlaying = player.playing;
  const cb = player.cb; const speed = player.userSpeed; const { boost } = player;
  player.dispose();
  player = new Player(cb);
  player.userSpeed = speed;
  if (boost > 1) player.setBoost(boost);
  initPlayback(player, navigate);
  if (item) void player.open(item, { startAt: at, autoplay: wasPlaying });
}

// state of the buttons under the taskbar preview
let lastTransport = '';
function sendTransport(s) {
  const plain = (k) => t(k).split('(')[0].trim();
  const msg = { ...s, labels: { prev: plain('player.prev'), next: plain('player.next'), play: plain('player.play'), pause: plain('player.pause') } };
  const key = JSON.stringify(msg);
  if (key === lastTransport) return;
  lastTransport = key;
  api('app:transport', msg).catch(() => {});
}

async function boot() {
  const data = await api('settings:get');
  Object.assign(state, { settings: data.settings, defaults: data.defaults, platform: data.platform, version: data.version, locale: data.locale, paths: data.paths });
  await setLanguage(state.settings.language, state.locale);
  shortcuts.load(state.settings.shortcuts);
  applyTheme();

  player = new Player({
    onNext: () => next(), onPrev: () => prev(), hasNext, hasPrev, peekNext,
    onExpand: () => navigate('#/watch'),
    onClose: () => { player.cb.miniClosed = true; $('#mini-slot').classList.remove('on'); try { player.stop(); } catch (e) { console.error(e); } },
    onMiniToggle: () => (state.route.name === 'watch' ? navigate(lastRoute === '#/watch' ? '#/home' : lastRoute) : navigate('#/watch')),
    onModeChange: () => bus.emit('player:mode'),
    onInstallEngine: () => navigate('#/settings/engines'),
    onRepair: (item) => navigate(`#/tools/repair?file=${encodeURIComponent(item.path)}`),
    onEnded: () => bus.emit('queue:changed'),
    onTransport: sendTransport,
  });
  initPlayback(player, navigate);
  initMiniDrag();

  renderTopbar({ onToggleSidebar: toggleSidebar });
  const [, jobs] = await Promise.all([refreshLibrary(), api('jobs:list')]);
  for (const j of jobs) state.jobs.set(j.id, j);
  refreshEngines().then(() => renderSidebar(state.route)).catch(() => {});

  on('jobs:update', (j) => { state.jobs.set(j.id, j); bus.emit('jobs:update', j); if (j.status !== 'running') renderSidebar(state.route); });
  on('jobs:removed', (id) => { state.jobs.delete(id); bus.emit('jobs:removed', id); renderSidebar(state.route); });
  on('jobs:done', (j) => {
    if (j.type === 'download') { void refreshLibrary(); toast({ title: t('dl.done'), text: j.title, kind: 'ok', action: { label: t('common.open'), onClick: () => { location.hash = '#/downloads'; } } }); }
    else toast({ title: t('tools.done'), text: j.title, kind: 'ok', action: { label: t('common.open'), onClick: () => { location.hash = '#/tools'; } } });
  });
  on('settings:changed', (s) => applySettings(s));
  on('app:focus', () => { void refreshLibrary({ onlyIfChanged: true }); });
  on('app:open', (paths) => openPaths(paths).catch(console.error));
  on('app:transport', (a) => {
    if (!player.item) return;
    if (a === 'next') void next(); else if (a === 'prev') void prev(); else player.togglePlay();
  });
  bus.on('library:changed', () => refreshLibrary());

  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea, .zp')) e.preventDefault(); });
  setupDrop();
  window.addEventListener('hashchange', route);
  if (!location.hash) location.hash = '#/home';
  void route();
  initUpdates(data);
  // files that were double-clicked in Explorer while the app was starting
  const waiting = await api('app:ready');
  if (waiting.length) openPaths(waiting).catch(console.error);
}

boot().catch((err) => {
  console.error(err);
  document.body.prepend(h('pre', { style: { color: '#f88', padding: '24px', whiteSpace: 'pre-wrap', userSelect: 'text' } }, `Failed to start:\n${err.stack || err}`));
});
