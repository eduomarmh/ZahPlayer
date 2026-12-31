import { h, icon, mount, clamp, iso } from '../util.js';
import { showUpdate, showChanges } from '../updates.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { segmented, selectEl, switchEl, toast, confirmDialog } from '../ui.js';
import { ACTION_GROUPS, bindingFromEvent, labelParts } from '../shortcuts.js';
import { installEngine, refreshEngines } from '../engines.js';
import { THEMES } from '../shell.js';

const SECTIONS = [['general', 'sliders-horizontal'], ['player', 'monitor-play'], ['shortcuts', 'keyboard'], ['downloads', 'download'], ['engines', 'package'], ['about', 'info']];
const ACCENTS = ['#F5A524', '#FF6B4A', '#2BC48A', '#3AA0FF', '#8B7CF6', '#F0508C', '#14B8C4', '#C0CA33'];

const WA_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2zm0 18.15h-.01a8.2 8.2 0 0 1-4.18-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.24-8.23 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.82c0 4.54-3.7 8.23-8.23 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.16.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.23-.16-.48-.29z"/></svg>';
const WA_NUMBER = '201559040904'; // +20 15 59040904

const set = (patch) => api('settings:set', patch);

function row(label, desc, control) {
  return h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', { class: 'sl' }, label), desc ? h('div', { class: 'sd' }, desc) : null), h('div', { class: 'sc' }, control));
}
const num = (value, min, max, step, onChange, unit) => {
  const i = h('input', { class: 'input num', type: 'number', min: String(min), max: String(max), step: String(step), value: String(value) });
  i.addEventListener('change', () => { const v = clamp(Number(i.value) || min, min, max); i.value = String(v); onChange(v); });
  return h('div', { class: 'row', style: { gap: '8px' } }, i, unit ? h('span', { class: 'muted' }, unit) : null);
};
const sw = (checked, onChange) => switchEl({ checked, onChange });

export async function settingsView(root, route) {
  const section = SECTIONS.some(([id]) => id === route.arg) ? route.arg : 'general';
  const view = h('div', { class: 'view' });
  const content = h('div', { class: 'settings-body' });
  const nav = h('nav', { class: 'settings-nav' }, SECTIONS.map(([id, ic]) => h('a', { class: id === section ? 'on' : '', href: `#/settings/${id}` }, icon(ic, 'sm'), t(`settings.${id}`))));
  mount(root, view);
  mount(view, h('div', { class: 'view-head' }, h('h1', null, t('nav.settings'))), h('div', { class: 'settings-layout' }, nav, content));
  const offs = [];
  const render = { general, player, shortcuts, downloads, engines, about }[section];
  const out = render(content, offs);
  if (out instanceof Promise) await out;
  return () => offs.forEach((f) => f());
}

function general(el, offs = []) {
  const s = state.settings;
  const themeGrid = h('div', { class: 'theme-grid' }, THEMES.map((th) => h('button', { class: `theme-tile ${s.theme === th ? 'on' : ''}`, dataset: { theme: th }, onclick: () => set({ theme: th }) },
    h('span', { class: 'tt-prev' }, h('i'), h('i'), h('i')), h('span', { class: 'tt-name' }, t(`theme.${th}`)))));
  const accents = h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, ACCENTS.map((c) => h('button', { class: `swatch ${s.accent.toLowerCase() === c.toLowerCase() ? 'on' : ''}`, dataset: { color: c }, style: { background: c }, 'aria-label': c, onclick: () => set({ accent: c }) })),
    (() => { const i = h('input', { type: 'color', value: s.accent, class: 'swatch-input', 'aria-label': t('settings.customAccent') }); i.addEventListener('change', () => set({ accent: i.value })); return i; })());

  // refresh the selected theme/colour marks when settings change
  const syncMarks = () => {
    const cur = state.settings;
    themeGrid.querySelectorAll('.theme-tile').forEach((b) => b.classList.toggle('on', b.dataset.theme === cur.theme));
    accents.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('on', (b.dataset.color || '').toLowerCase() === String(cur.accent).toLowerCase()));
    const ci = accents.querySelector('.swatch-input'); if (ci && ci.value.toLowerCase() !== String(cur.accent).toLowerCase()) ci.value = cur.accent;
  };
  offs.push(bus.on('settings:changed', syncMarks));

  const roots = h('div', { class: 'col', style: { gap: '8px', alignItems: 'stretch', minWidth: '320px' } });
  const drawRoots = () => mount(roots, ...state.settings.libraryRoots.map((r) => h('div', { class: 'row path-chip' }, icon('folder', 'sm'), h('span', { class: 'mono grow', style: { direction: 'ltr', textAlign: 'start', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r),
    h('button', { class: 'ibtn sm', 'aria-label': t('common.remove'), onclick: async () => { if (state.settings.libraryRoots.length <= 1) { toast({ title: t('settings.needOneRoot'), kind: 'warn' }); return; } await set({ libraryRoots: state.settings.libraryRoots.filter((x) => x !== r) }); drawRoots(); } }, icon('x', 'sm')))),
  h('button', { class: 'btn sm ghost', style: { alignSelf: 'flex-start' }, onclick: async () => { const d = await api('app:pickFolder'); if (d && !state.settings.libraryRoots.includes(d)) { await set({ libraryRoots: [...state.settings.libraryRoots, d] }); drawRoots(); } } }, icon('folder-plus', 'sm'), t('library.addFolder')));
  drawRoots();

  const dirRow = (label, desc, key) => {
    const txt = h('span', { class: 'mono', style: { direction: 'ltr', maxWidth: '320px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, state.settings[key]);
    return row(label, desc, h('div', { class: 'row' }, txt, h('button', { class: 'btn sm', onclick: async () => { const d = await api('app:pickFolder', { defaultPath: state.settings[key] }); if (d) { await set({ [key]: d }); txt.textContent = d; } } }, t('common.change'))));
  };

  mount(el,
    h('div', { class: 'panel' },
      row(t('settings.language'), t('settings.languageDesc'), segmented([{ value: 'auto', label: t('settings.auto') }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }], s.language, (v) => set({ language: v }))),
      row(t('settings.theme'), t('settings.themeDesc'), h('div')),
      h('div', { style: { padding: '0 0 14px' } }, themeGrid),
      row(t('settings.accent'), t('settings.accentDesc'), accents)),
    h('div', { class: 'panel' },
      h('h3', { style: { marginBottom: '6px' } }, t('update.section')),
      row(t('update.auto'), t('update.autoDesc'), sw(s.updates.auto, (v) => set({ updates: { auto: v } }))),
      row(t('update.engine'), t('update.engineDesc'), sw(s.updates.engine, (v) => set({ updates: { engine: v } })))),
    h('div', { class: 'panel' },
      h('h3', { style: { marginBottom: '6px' } }, t('settings.library')),
      row(t('settings.libraryFolders'), t('settings.libraryFoldersDesc'), roots),
      dirRow(t('settings.downloadDir'), t('settings.downloadDirDesc'), 'downloadDir'),
      dirRow(t('settings.toolsDir'), t('settings.toolsDirDesc'), 'toolsDir')));
}

function player(el) {
  const p = state.settings.player;
  const up = (k, v) => set({ player: { [k]: v } });
  mount(el,
    h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '6px' } }, t('settings.skipping')),
      row(t('settings.skipShort'), t('settings.skipShortDesc'), num(p.skipShort, 1, 300, 1, (v) => up('skipShort', v), t('common.sec'))),
      row(t('settings.skipLong'), t('settings.skipLongDesc'), num(p.skipLong, 1, 600, 1, (v) => up('skipLong', v), t('common.sec'))),
      row(t('settings.dblClick'), t('settings.dblClickDesc'), segmented([{ value: 'fullscreen', label: t('settings.dblFull') }, { value: 'skip', label: t('settings.dblSkip') }], p.dblClick, (v) => up('dblClick', v))),
      row(t('settings.doubleTapSkip'), t('settings.doubleTapSkipDesc'), num(p.doubleTapSkip, 1, 300, 1, (v) => up('doubleTapSkip', v), t('common.sec')))),
    h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '6px' } }, t('settings.speedVolume')),
      row(t('settings.holdToSpeed'), t('settings.holdToSpeedDesc'), sw(p.holdToSpeed, (v) => up('holdToSpeed', v))),
      row(t('settings.holdSpeed'), t('settings.holdSpeedDesc'), selectEl(['1.5', '2', '2.5', '3', '4'].map((x) => ({ value: x, label: iso(`${x}×`) })), String(p.holdSpeed), (v) => up('holdSpeed', Number(v)))),
      row(t('settings.holdDelay'), t('settings.holdDelayDesc'), num(p.holdDelay, 100, 1000, 50, (v) => up('holdDelay', v), 'ms')),
      row(t('settings.speedStep'), t('settings.speedStepDesc'), selectEl(['0.05', '0.1', '0.25', '0.5'].map((x) => ({ value: x, label: iso(`${x}×`) })), String(p.speedStep), (v) => up('speedStep', Number(v)))),
      row(t('settings.defaultSpeed'), '', selectEl(['0.5', '0.75', '1', '1.25', '1.5', '2'].map((x) => ({ value: x, label: iso(`${x}×`) })), String(p.defaultSpeed), (v) => up('defaultSpeed', Number(v)))),
      row(t('settings.volumeStep'), t('settings.volumeStepDesc'), num(p.volumeStep, 1, 25, 1, (v) => up('volumeStep', v), '%'))),
    h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '6px' } }, t('settings.behaviour')),
      row(t('settings.autoplayNext'), t('settings.autoplayNextDesc'), sw(p.autoplayNext, (v) => up('autoplayNext', v))),
      row(t('settings.autoplayOnOpen'), '', sw(p.autoplayOnOpen, (v) => up('autoplayOnOpen', v))),
      row(t('settings.rememberPosition'), t('settings.rememberPositionDesc'), sw(p.rememberPosition, (v) => up('rememberPosition', v))),
      row(t('settings.hoverPreview'), t('settings.hoverPreviewDesc'), sw(p.hoverPreview, (v) => up('hoverPreview', v))),
      row(t('settings.autoHide'), t('settings.autoHideDesc'), num(p.autoHideControls, 1, 10, 1, (v) => up('autoHideControls', v), t('common.sec'))),
      row(t('settings.openWithSiblings'), t('settings.openWithSiblingsDesc'), sw(p.openWithSiblings, (v) => up('openWithSiblings', v))),
      row(t('settings.transcode'), t('settings.transcodeDesc'), sw(p.transcodeUnsupported, (v) => up('transcodeUnsupported', v)))));
}

function shortcuts(el, offs) {
  const p = () => state.settings.player;
  const labelFor = (a) => {
    if (/^jump\d$/.test(a)) return t('sc.jump', { n: Number(a.slice(4)) * 10 });
    return t(`sc.${a}`, { s: p().skipShort, l: p().skipLong, v: p().volumeStep, sp: p().speedStep });
  };
  const list = h('div');
  let recording = null;

  const save = async (action, bindings) => { await set({ shortcuts: { [action]: bindings } }); };

  const startRecord = (action, idx, chip) => {
    if (recording) recording.cancel();
    state.capturingShortcut = true;
    chip.classList.add('rec'); chip.textContent = t('sc.pressKeys');
    const done = () => { state.capturingShortcut = false; document.removeEventListener('keydown', onKey, true); recording = null; };
    const onKey = async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { done(); draw(); return; }
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const arr = [...state.settings.shortcuts[action]]; arr.splice(idx, 1); done(); await save(action, arr); draw(); return;
      }
      const b = bindingFromEvent(e);
      if (!b) return;
      done();
      const patch = {};
      const arr = [...state.settings.shortcuts[action]];
      // take the key away from the action that had it
      for (const [other, binds] of Object.entries(state.settings.shortcuts)) {
        if (other !== action && binds.includes(b)) { patch[other] = binds.filter((x) => x !== b); toast({ title: t('sc.reassigned'), text: `${labelParts(b).join('+')} · ${labelFor(other)}`, kind: 'warn' }); }
      }
      const dupe = arr.indexOf(b);
      if (dupe >= 0 && dupe !== idx) arr.splice(dupe, 1);
      if (idx >= arr.length) arr.push(b); else arr[idx] = b;
      patch[action] = arr;
      await set({ shortcuts: patch });
      draw();
    };
    document.addEventListener('keydown', onKey, true);
    recording = { cancel: () => { done(); draw(); } };
  };

  const draw = () => {
    const sc = state.settings.shortcuts;
    mount(list, ...ACTION_GROUPS.map((g) => h('div', { class: 'panel' },
      h('h3', { style: { marginBottom: '6px' } }, t(`sc.group.${g.id}`)),
      ...g.actions.map((a) => {
        const binds = sc[a] || [];
        const chips = binds.map((b, i) => {
          const c = h('button', { class: 'kbd-chip', title: t('sc.clickToChange') }, ...labelParts(b).map((x, k, arr) => h('span', { class: 'kbd' }, x)));
          c.addEventListener('click', () => startRecord(a, i, c));
          return c;
        });
        const add = binds.length < 3 ? (() => { const c = h('button', { class: 'kbd-add', title: t('sc.add'), 'aria-label': t('sc.add') }, icon('plus', 'sm')); c.addEventListener('click', () => startRecord(a, binds.length, c)); return c; })() : null;
        const isDefault = JSON.stringify(binds) === JSON.stringify(state.defaults.shortcuts[a]);
        const reset = h('button', { class: 'ibtn sm', title: t('sc.reset'), 'aria-label': t('sc.reset'), style: { visibility: isDefault ? 'hidden' : 'visible' }, onclick: async () => { await save(a, state.defaults.shortcuts[a]); draw(); } }, icon('rotate-ccw', 'sm'));
        const extra = a === 'playPause' ? t('sc.spaceHold', { n: p().holdSpeed }) : '';
        return h('div', { class: 'srow' }, h('div', { class: 'grow' }, h('div', { class: 'sl' }, labelFor(a)), extra ? h('div', { class: 'sd' }, extra) : null), h('div', { class: 'sc' }, ...chips, add, reset));
      }))));
  };
  draw();
  const off = bus.on('settings:changed', draw);
  offs.push(off, () => { if (recording) recording.cancel(); });
  mount(el,
    h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '14px', flexWrap: 'wrap' } }, h('div', { class: 'muted' }, t('sc.intro')),
      h('button', { class: 'btn sm ghost', onclick: async () => { if (await confirmDialog({ title: t('sc.resetAll'), text: t('sc.resetAllText'), confirmLabel: t('sc.resetAll') })) { await set({ shortcuts: state.defaults.shortcuts }); draw(); } } }, icon('rotate-ccw', 'sm'), t('sc.resetAll'))),
    list);
}

function downloads(el) {
  const d = state.settings.download;
  const up = (k, v) => set({ download: { [k]: v } });
  const rate = h('input', { class: 'input', value: d.rateLimit, placeholder: '2M', style: { width: '120px' } });
  rate.addEventListener('change', () => up('rateLimit', rate.value.trim()));
  const proxy = h('input', { class: 'input', value: d.proxy, placeholder: 'http://127.0.0.1:8080', style: { width: '260px' }, spellcheck: 'false' });
  proxy.addEventListener('change', () => up('proxy', proxy.value.trim()));
  mount(el, h('div', { class: 'panel' },
    row(t('settings.concurrency'), t('settings.concurrencyDesc'), selectEl(['1', '2', '3', '4', '5'].map((x) => ({ value: x, label: x })), String(d.concurrency), (v) => up('concurrency', Number(v)))),
    row(t('settings.rateLimit'), t('settings.rateLimitDesc'), rate),
    row(t('settings.cookies'), t('settings.cookiesDesc'), selectEl([{ value: '', label: t('common.none') }, ...['chrome', 'edge', 'firefox', 'brave', 'opera', 'vivaldi', 'chromium', 'safari'].map((b) => ({ value: b, label: b[0].toUpperCase() + b.slice(1) }))], d.cookiesBrowser, (v) => up('cookiesBrowser', v))),
    row(t('settings.proxy'), t('settings.proxyDesc'), proxy)));
}

async function engines(el, offs) {
  let alive = true;
  offs.push(() => { alive = false; });
  const draw = async (latest = null) => {
    const st = await refreshEngines();
    if (!alive) return;
    const card = (name, title, desc, info, key) => {
      const bar = h('div', { class: 'progress', hidden: true, style: { marginTop: '10px' } }, h('i', { style: { width: '0%' } }));
      const needsUpdate = key === 'ytdlp' && info.installed && latest && info.version && latest.replace(/^v/, '') !== info.version.replace(/^v/, '');
      const b = key ? h('button', { class: info.installed && !needsUpdate ? 'btn sm ghost' : 'btn sm primary', onclick: async () => {
        b.disabled = true; bar.hidden = false;
        try { await installEngine(key, (f) => { bar.firstChild.style.width = `${Math.round(f * 100)}%`; }); toast({ title: t('engines.installed'), kind: 'ok' }); void load(); } catch (e) { b.disabled = false; bar.hidden = true; toast({ title: t('engines.installFailed'), text: e.message, kind: 'err' }); }
      } }, icon(info.installed ? 'refresh-cw' : 'download', 'sm'), info.installed ? (needsUpdate ? t('engines.update') : t('engines.reinstall')) : t('engines.install')) : null;
      return h('div', { class: 'panel' }, h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '14px' } },
        h('div', { class: 'eng-ic' }, icon(name, 'lg')),
        h('div', { class: 'grow' }, h('div', { class: 'row' }, h('b', null, title), info.installed ? h('span', { class: 'chip ok' }, info.version || t('engines.ready')) : h('span', { class: 'chip warn' }, t('engines.missing')), needsUpdate ? h('span', { class: 'chip accent' }, `${t('engines.newVersion')} ${iso(latest)}`) : (key === 'ytdlp' && info.installed && latest ? h('span', { class: 'faint' }, t('engines.upToDate')) : null)),
          h('div', { class: 'muted', style: { marginTop: '4px' } }, desc), info.path ? h('div', { class: 'faint mono eng-path', style: { marginTop: '6px' } }, info.path) : null, bar), b));
    };
    mount(el,
      card('download', 'yt-dlp', t('engines.ytdlpDesc'), st.ytdlp, 'ytdlp'),
      card('wand-sparkles', 'FFmpeg', t('engines.ffmpegDesc'), st.ffmpeg, st.ffmpeg.installed ? null : 'ffmpeg'),
      card('activity', 'FFprobe', t('engines.ffprobeDesc'), st.ffprobe, null));
  };
  const load = async () => {
    await draw();
    const st = state.engines;
    if (st?.ytdlp?.installed) {
      const latest = await api('deps:latestYtdlp').catch(() => null);
      if (latest) await draw(latest);
    }
  };
  await load();
}

function updateRow(offs) {
  const msg = h('span', { class: 'muted' });
  const btn = h('button', { class: 'btn sm', onclick: () => { void api('app:checkUpdate').then(draw); } }, icon('refresh-cw', 'sm'), t('about.checkUpdate'));
  let known = { canInstall: false };
  const draw = (u) => {
    known = { ...known, ...u };
    btn.disabled = ['checking', 'downloading'].includes(known.status);
    const link = (label, fn) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); fn(); } }, label);
    const v = iso(known.version);
    if (known.status === 'checking') mount(msg, t('about.checking'));
    else if (known.status === 'none') mount(msg, t('about.upToDate'));
    else if (known.status === 'error') mount(msg, t('about.updateFail'));
    else if (known.status === 'downloading') mount(msg, t('update.downloading', { v, p: iso(`${known.percent}%`) }));
    else if (known.status === 'ready') mount(msg, `${t('update.ready', { v })} `, link(t('update.restart'), () => showUpdate(known)));
    else if (known.status === 'available') mount(msg, `${t('about.updateAvail', { v })} `, link(t('about.download'), () => showUpdate(known)));
    else mount(msg);
  };
  api('app:updateInfo').then(draw).catch(() => {});
  offs.push(bus.on('update:changed', draw));
  return h('div', { class: 'row update-row' }, btn, msg);
}

function about(el, offs) {
  const credits = [['Electron', 'electronjs.org'], ['yt-dlp', 'github.com/yt-dlp/yt-dlp'], ['FFmpeg', 'ffmpeg.org'], ['Lucide icons', 'lucide.dev'], ['Inter', 'rsms.me/inter'], ['IBM Plex Sans Arabic', 'ibm.com/plex']];
  mount(el, h('div', { class: 'panel about' },
    h('img', { src: 'assets/logo-256.png', alt: '', width: 96, height: 96 }),
    h('div', null, h('h1', null, 'ZahPlayer'), h('div', { class: 'muted' }, `${t('about.version')} ${state.version}`), h('div', { style: { marginTop: '10px' } }, updateRow(offs), h('a', { href: '#', class: 'whats-new', onclick: (e) => { e.preventDefault(); void showChanges(); } }, t('update.whatsNew'))), h('p', { style: { marginTop: '10px', maxWidth: '520px' }, class: 'muted' }, t('about.text'))),
  ), h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '10px' } }, t('about.credits')), h('div', { class: 'credits' }, credits.map(([n, u]) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); void api('app:openExternal', `https://${u}`); } }, h('b', null, n), h('span', { class: 'faint' }, u)))),
    h('p', { class: 'hint', style: { marginTop: '12px' } }, t('about.legal'))),
  h('div', { class: 'panel team-card' },
    h('img', { src: 'assets/zahran-logo.png', alt: 'Zahran Software', width: 72, height: 72 }),
    h('div', { class: 'grow' },
      h('div', { class: 'faint' }, t('about.developer')),
      h('div', { class: 'who' }, t('about.devName')),
      h('div', { class: 'team' }, t('about.team')),
      h('div', { class: 'muted tag' }, t('about.teamTag'))),
    h('a', { href: '#', class: 'wa-btn', title: t('about.whatsapp'), 'aria-label': t('about.whatsapp'), html: WA_ICON, onclick: (e) => { e.preventDefault(); void api('app:openExternal', `https://wa.me/${WA_NUMBER}`); } })));
}
