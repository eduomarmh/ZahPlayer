import { h, icon, mount, fmtBytes, fmtTime, fmtBitrate, basename, dirname, parseTime, clamp } from '../util.js';
import { t, langName } from '../i18n.js';
import { api } from '../api.js';
import { state } from '../bus.js';
import { segmented, selectEl, field, switchEl, toast } from '../ui.js';
import { jobList } from './jobs-ui.js';
import { emptyState } from '../components.js';
import { zah } from '../api.js';

const TABS = [
  ['repair', 'wand-sparkles'], ['compress', 'shrink'], ['convert', 'refresh-cw'], ['trim', 'scissors'], ['info', 'info'],
];

export async function toolsView(root, route) {
  const tab = TABS.some(([id]) => id === route.arg) ? route.arg : 'repair';
  const view = h('div', { class: 'view' });
  mount(root, view);

  const ctx = { file: route.query.get('file') || '', info: null, outDir: 'same' };
  const body = h('div');
  const jobsEl = h('div', { class: 'col', style: { gap: '10px' } });
  const stops = [];

  const loadInfo = async () => {
    ctx.info = null;
    if (!ctx.file) return;
    try { ctx.info = await api('play:probe', ctx.file); } catch (e) { toast({ title: t('tools.cantRead'), text: e.detail || e.message, kind: 'err' }); ctx.file = ''; }
  };

  const drawTab = () => {
    const builders = { repair: repairTab, compress: compressTab, convert: convertTab, trim: trimTab, info: infoTab };
    mount(body, builders[tab](ctx, { redraw }));
  };
  const redraw = async () => { await loadInfo(); drawTab(); };

  const tabs = h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, ic]) => h('button', { class: id === tab ? 'on' : '', role: 'tab', onclick: () => { location.hash = `#/tools/${id}${ctx.file ? `?file=${encodeURIComponent(ctx.file)}` : ''}`; } }, icon(ic, 'sm'), t(`tools.${id}`))));

  mount(view,
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, t('nav.tools')), h('div', { class: 'sub' }, t('tools.subtitle')))),
    tabs, body);

  await redraw();

  if (tab !== 'info') {
    const types = tab === 'repair' ? ['repair', 'analyze'] : [tab];
    const wrap = h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('tools.jobs')), h('button', { class: 'btn sm ghost', onclick: () => api('jobs:clearFinished') }, icon('check-check', 'sm'), t('jobs.clearFinished'))), jobsEl);
    view.append(wrap);
    stops.push(jobList(jobsEl, (j) => types.includes(j.type), { renderReport: reportFor, empty: h('div', { class: 'faint', style: { padding: '12px 4px' } }, t('tools.noJobs')) }));
  }
  return () => stops.forEach((s) => s());
}

/* ------------------------------ shared bits ------------------------------ */
function picker(ctx, { redraw }) {
  const choose = async () => { const f = await api('app:pickFiles', { multiple: false, filters: [{ name: 'Media', extensions: ['mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'flv', 'wmv', 'mpg', 'mpeg', 'ts', 'm2ts', '3gp', 'ogv', 'vob', 'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac', 'wma'] }, { name: 'All files', extensions: ['*'] }] }); if (f[0]) { ctx.file = f[0]; redraw(); } };
  const i = ctx.info;
  const zone = h('div', { class: `dz ${ctx.file ? 'has' : ''}`, onclick: ctx.file ? null : choose });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => {
    e.preventDefault(); e.stopPropagation(); zone.classList.remove('over');
    document.getElementById('drop-overlay').hidden = true;
    const f = e.dataTransfer.files[0];
    if (f) { ctx.file = zah.pathForFile(f); redraw(); }
  });
  if (!ctx.file) {
    mount(zone, icon('upload', 'lg'), h('div', null, h('b', null, t('tools.chooseFile')), h('div', { class: 'muted' }, t('tools.dropHint'))));
  } else {
    mount(zone, h('div', { class: 'dz-icon' }, icon(i && !i.hasVideo ? 'music' : 'file-video', 'lg')),
      h('div', { class: 'grow', style: { minWidth: 0 } }, h('div', { class: 'clamp1', style: { fontWeight: 600 }, dir: 'auto' }, basename(ctx.file)),
        h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '6px' } },
          i ? [i.video ? h('span', { class: 'chip accent' }, `${i.video.width}×${i.video.height}`) : null, i.video ? h('span', { class: 'chip' }, String(i.video.codec).toUpperCase()) : null,
            i.audio[0] ? h('span', { class: 'chip' }, String(i.audio[0].codec).toUpperCase()) : null, h('span', { class: 'chip' }, fmtBytes(i.size)), h('span', { class: 'chip' }, fmtTime(i.duration))] : null)),
      h('button', { class: 'btn sm ghost', onclick: (e) => { e.stopPropagation(); choose(); } }, t('common.change')));
  }
  return zone;
}

function outputField(ctx) {
  const sel = selectEl([{ value: 'same', label: t('tools.outSame') }, { value: 'tools', label: `${t('tools.outTools')}` }], ctx.outDir, (v) => { ctx.outDir = v; });
  return field(t('tools.saveTo'), sel, ctx.outDir === 'tools' ? state.settings.toolsDir : t('tools.outSameHint'));
}

function spec(ctx, extra) {
  return { input: ctx.file, outputDir: ctx.outDir === 'same' ? dirname(ctx.file) : '', ...extra };
}

async function start(type, ctx, extra, redraw) {
  try {
    await api('tools:start', type, spec(ctx, extra));
    toast({ title: t('tools.started'), text: basename(ctx.file), kind: 'ok', timeout: 2200 });
  } catch (e) { toast({ title: t('common.error'), text: e.message, kind: 'err' }); }
  void redraw;
}

const noFile = () => emptyState({ ic: 'film', title: t('tools.noFileTitle'), text: t('tools.noFileText') });

function optionList(options, value, onChange) {
  const el = h('div', { class: 'opts' });
  const render = (v) => mount(el, ...options.map((o) => h('button', { type: 'button', class: `opt ${o.value === v ? 'on' : ''}`, onclick: () => { onChange(o.value); render(o.value); } },
    h('span', { class: 'radio' }), h('span', { class: 'grow', style: { textAlign: 'start' } }, h('b', null, o.label), o.hint ? h('span', { class: 'muted' }, o.hint) : null), o.badge ? h('span', { class: 'chip accent' }, o.badge) : null)));
  render(value);
  return el;
}

/* ------------------------------ repair ------------------------------ */
function repairTab(ctx, api2) {
  let mode = 'auto';
  const modes = [
    { value: 'auto', label: t('repair.auto'), hint: t('repair.autoHint'), badge: t('common.recommended') },
    { value: 'remux', label: t('repair.remux'), hint: t('repair.remuxHint') },
    { value: 'index', label: t('repair.index'), hint: t('repair.indexHint') },
    { value: 'audiosync', label: t('repair.audiosync'), hint: t('repair.audiosyncHint') },
    { value: 'reencode', label: t('repair.reencode'), hint: t('repair.reencodeHint') },
  ];
  const form = h('div', { class: 'col', style: { gap: '18px' } },
    picker(ctx, api2));
  if (!ctx.file) { form.append(noFile()); return form; }
  form.append(
    h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '12px' } }, t('repair.method')), optionList(modes, mode, (v) => { mode = v; })),
    h('div', { class: 'panel' }, outputField(ctx)),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary lg', onclick: () => start('repair', ctx, { mode }, api2.redraw) }, icon('wand-sparkles', 'sm'), t('repair.start')),
      h('button', { class: 'btn lg', onclick: () => start('analyze', ctx, {}, api2.redraw) }, icon('activity', 'sm'), t('repair.scan'))),
    h('div', { class: 'hint' }, t('repair.note')));
  return form;
}

/* ------------------------------ compress ------------------------------ */
function compressTab(ctx, api2) {
  const o = { codec: 'h264', mode: 'quality', quality: 'balanced', targetMB: 50, maxHeight: 0, fps: 0, audioKbps: 128, speed: 'balanced', removeAudio: false };
  const form = h('div', { class: 'col', style: { gap: '18px' } }, picker(ctx, api2));
  if (!ctx.file) { form.append(noFile()); return form; }
  if (ctx.info && !ctx.info.hasVideo) { form.append(emptyState({ ic: 'music', title: t('tools.noVideo'), text: t('tools.noVideoText') })); return form; }
  const i = ctx.info;
  const qualityBox = h('div', { class: 'col', style: { gap: '14px' } });
  const sizeBox = h('div', { class: 'col', style: { gap: '14px' } });
  const hint = h('div', { class: 'hint' });
  const sizeInput = h('input', { class: 'input num', type: 'number', min: '1', value: String(o.targetMB), style: { width: '120px' } });
  const upd = () => {
    if (o.mode === 'size') {
      const mb = Number(sizeInput.value) || 1; o.targetMB = mb;
      const kbps = Math.floor((mb * 8 * 1024 * 1024) / 1000 / Math.max(1, i?.duration || 1) - o.audioKbps);
      hint.textContent = i ? `${t('compress.srcSize')}: ${fmtBytes(i.size)} → ≈ ${mb} MB · ${t('compress.videoRate')} ≈ ${Math.max(0, kbps)} kbps${kbps < 150 ? ' · ' + t('compress.tooSmall') : ''}` : '';
    } else hint.textContent = i ? `${t('compress.srcSize')}: ${fmtBytes(i.size)}` : '';
    qualityBox.hidden = o.mode !== 'quality'; sizeBox.hidden = o.mode !== 'size';
  };
  sizeInput.addEventListener('input', upd);

  mount(qualityBox, optionList([
    { value: 'small', label: t('compress.small'), hint: t('compress.smallHint') },
    { value: 'balanced', label: t('compress.balanced'), hint: t('compress.balancedHint'), badge: t('common.recommended') },
    { value: 'high', label: t('compress.high'), hint: t('compress.highHint') }], o.quality, (v) => { o.quality = v; }));
  mount(sizeBox, h('div', { class: 'row', style: { flexWrap: 'wrap' } }, sizeInput, h('span', { class: 'muted' }, 'MB'), ...[8, 25, 50, 100, 500].map((n) => h('button', { class: 'btn sm ghost', onclick: () => { sizeInput.value = String(n); upd(); } }, `${n} MB`))));

  form.append(
    h('div', { class: 'panel col', style: { gap: '16px' } },
      h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '14px' } }, segmented([{ value: 'quality', label: t('compress.byQuality') }, { value: 'size', label: t('compress.bySize') }], o.mode, (v) => { o.mode = v; upd(); }, 'accent')),
      qualityBox, sizeBox, hint),
    h('div', { class: 'panel' }, h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' } },
      field(t('compress.codec'), selectEl([{ value: 'h264', label: 'H.264 · MP4' }, { value: 'h265', label: 'H.265 / HEVC · MP4' }, { value: 'av1', label: 'AV1 · MP4' }, { value: 'vp9', label: 'VP9 · WebM' }], o.codec, (v) => { o.codec = v; }), t(`compress.codecHint`)),
      field(t('compress.maxHeight'), selectEl([{ value: '0', label: t('compress.keepRes') }, { value: '1080', label: '1080p' }, { value: '720', label: '720p' }, { value: '480', label: '480p' }, { value: '360', label: '360p' }, { value: '240', label: '240p' }], '0', (v) => { o.maxHeight = Number(v); })),
      field(t('compress.fps'), selectEl([{ value: '0', label: t('compress.keepFps') }, { value: '60', label: '60 fps' }, { value: '30', label: '30 fps' }, { value: '24', label: '24 fps' }], '0', (v) => { o.fps = Number(v); })),
      field(t('compress.audio'), selectEl(['64', '96', '128', '160', '192'].map((x) => ({ value: x, label: `${x} kbps` })), '128', (v) => { o.audioKbps = Number(v); upd(); })),
      field(t('compress.speed'), selectEl([{ value: 'fast', label: t('compress.fast') }, { value: 'balanced', label: t('compress.medium') }, { value: 'slow', label: t('compress.slow') }], o.speed, (v) => { o.speed = v; })),
      outputField(ctx)),
    h('label', { class: 'row', style: { marginTop: '16px', cursor: 'pointer' } }, switchEl({ checked: false, onChange: (v) => { o.removeAudio = v; } }), t('compress.removeAudio'))),
    h('div', { class: 'row' }, h('button', { class: 'btn primary lg', onclick: () => start('compress', ctx, { ...o, mode: o.mode, quality: o.quality }, api2.redraw) }, icon('shrink', 'sm'), t('compress.start'))));
  upd();
  return form;
}

/* ------------------------------ convert ------------------------------ */
function convertTab(ctx, api2) {
  const o = { target: 'mp4', quality: 'balanced', audioKbps: 192, audioTrack: 0, gifFps: 12, gifWidth: 480 };
  const form = h('div', { class: 'col', style: { gap: '18px' } }, picker(ctx, api2));
  if (!ctx.file) { form.append(noFile()); return form; }
  const VIDEO = ['mp4', 'mkv', 'webm', 'mov', 'avi', 'gif'];
  const AUDIO = ['mp3', 'm4a', 'opus', 'ogg', 'flac', 'wav'];
  const extra = h('div');
  const tiles = h('div', { class: 'fmt-grid' });
  const drawExtra = () => {
    const isAudio = AUDIO.includes(o.target); const isGif = o.target === 'gif';
    const nodes = [];
    if (isGif) nodes.push(h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' } },
      field('FPS', selectEl(['8', '10', '12', '15', '20'].map((x) => ({ value: x, label: x })), String(o.gifFps), (v) => { o.gifFps = Number(v); })),
      field(t('convert.width'), selectEl(['320', '480', '640', '800'].map((x) => ({ value: x, label: `${x}px` })), String(o.gifWidth), (v) => { o.gifWidth = Number(v); }))));
    else if (isAudio) {
      const tracks = ctx.info?.audio || [];
      nodes.push(h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' } },
        field(t('compress.audio'), selectEl(['96', '128', '160', '192', '256', '320'].map((x) => ({ value: x, label: `${x} kbps` })), String(o.audioKbps), (v) => { o.audioKbps = Number(v); })),
        tracks.length > 1 ? field(t('player.audioTrack'), selectEl(tracks.map((a, n) => ({ value: String(n), label: `${n + 1} · ${langName(a.lang) || a.codec}` })), '0', (v) => { o.audioTrack = Number(v); })) : null));
    } else nodes.push(field(t('convert.quality'), optionList([
      { value: 'copy', label: t('convert.copy'), hint: t('convert.copyHint') }, { value: 'balanced', label: t('compress.balanced'), hint: t('convert.balancedHint') }, { value: 'high', label: t('compress.high'), hint: t('convert.highHint') }], o.quality, (v) => { o.quality = v; })));
    mount(extra, ...nodes);
  };
  const drawTiles = () => mount(tiles,
    h('div', { class: 'fmt-group' }, h('div', { class: 'lbl' }, t('dl.video')), h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px' } }, VIDEO.map((f) => h('button', { class: `fmt ${o.target === f ? 'on' : ''}`, onclick: () => { o.target = f; drawTiles(); drawExtra(); } }, f.toUpperCase())))),
    h('div', { class: 'fmt-group' }, h('div', { class: 'lbl' }, t('dl.audio')), h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '8px' } }, AUDIO.map((f) => h('button', { class: `fmt ${o.target === f ? 'on' : ''}`, onclick: () => { o.target = f; drawTiles(); drawExtra(); } }, f.toUpperCase())))));
  drawTiles(); drawExtra();
  form.append(h('div', { class: 'panel col', style: { gap: '18px' } }, h('h3', null, t('convert.target')), tiles, extra, outputField(ctx)),
    h('div', { class: 'row' }, h('button', { class: 'btn primary lg', onclick: () => start('convert', ctx, o, api2.redraw) }, icon('refresh-cw', 'sm'), t('convert.start'))));
  return form;
}

/* ------------------------------ trim ------------------------------ */
function trimTab(ctx, api2) {
  const dur = ctx.info?.duration || 0;
  const o = { start: 0, end: dur, mode: 'fast' };
  const form = h('div', { class: 'col', style: { gap: '18px' } }, picker(ctx, api2));
  if (!ctx.file) { form.append(noFile()); return form; }
  const sIn = h('input', { class: 'input', value: fmtTime(0), style: { width: '130px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' } });
  const eIn = h('input', { class: 'input', value: fmtTime(dur), style: { width: '130px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' } });
  const sR = h('input', { type: 'range', min: '0', max: String(Math.floor(dur)), step: '1', value: '0' });
  const eR = h('input', { type: 'range', min: '0', max: String(Math.floor(dur)), step: '1', value: String(Math.floor(dur)) });
  const len = h('b');
  const sync = () => { len.textContent = fmtTime(Math.max(0, o.end - o.start)); };
  sR.addEventListener('input', () => { o.start = Math.min(Number(sR.value), o.end - 1); sR.value = String(o.start); sIn.value = fmtTime(o.start); sync(); });
  eR.addEventListener('input', () => { o.end = Math.max(Number(eR.value), o.start + 1); eR.value = String(o.end); eIn.value = fmtTime(o.end); sync(); });
  sIn.addEventListener('change', () => { const v = parseTime(sIn.value); if (Number.isFinite(v)) { o.start = clamp(v, 0, o.end - 1); sR.value = String(o.start); } sIn.value = fmtTime(o.start); sync(); });
  eIn.addEventListener('change', () => { const v = parseTime(eIn.value); if (Number.isFinite(v)) { o.end = clamp(v, o.start + 1, dur); eR.value = String(o.end); } eIn.value = fmtTime(o.end); sync(); });
  sync();
  form.append(h('div', { class: 'panel col', style: { gap: '18px' } },
    h('div', { class: 'trim-row' }, h('div', { class: 'col', style: { gap: '6px', alignItems: 'center' } }, h('div', { class: 'lbl' }, t('trim.start')), sIn), h('div', { class: 'grow col', style: { gap: '10px' } }, sR, eR), h('div', { class: 'col', style: { gap: '6px', alignItems: 'center' } }, h('div', { class: 'lbl' }, t('trim.end')), eIn)),
    h('div', { class: 'muted' }, `${t('trim.length')}: `, len),
    optionList([{ value: 'fast', label: t('trim.fast'), hint: t('trim.fastHint'), badge: t('common.recommended') }, { value: 'precise', label: t('trim.precise'), hint: t('trim.preciseHint') }], o.mode, (v) => { o.mode = v; }),
    outputField(ctx)),
  h('div', { class: 'row' }, h('button', { class: 'btn primary lg', onclick: () => start('trim', ctx, { start: o.start, end: o.end, mode: o.mode }, api2.redraw) }, icon('scissors', 'sm'), t('trim.start_btn'))));
  return form;
}

/* ------------------------------ info ------------------------------ */
function infoTab(ctx, api2) {
  const form = h('div', { class: 'col', style: { gap: '18px' } }, picker(ctx, api2));
  const i = ctx.info;
  if (!ctx.file || !i) { form.append(noFile()); return form; }
  const kv = (k, v) => v !== undefined && v !== '' && v !== null ? h('div', { class: 'kv' }, h('span', null, k), h('span', null, String(v))) : null;
  form.append(h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '10px' } }, t('info.general')),
    kv(t('stats.container'), i.containerLong || i.container), kv(t('info.duration'), fmtTime(i.duration)), kv(t('stats.size'), fmtBytes(i.size)), kv(t('stats.bitrate'), fmtBitrate(i.bitrate)), kv(t('info.title'), i.title), kv(t('info.chapters'), i.chapters.length || ''), kv(t('watch.file'), i.path)));
  if (i.video) form.append(h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '10px' } }, t('stats.video')),
    kv(t('stats.video'), `${i.video.codec} ${i.video.profile || ''}`), kv(t('stats.resolution'), `${i.video.width}×${i.video.height}`), kv('FPS', i.video.fps ? i.video.fps.toFixed(2) : ''), kv(t('info.pixfmt'), i.video.pixFmt), kv(t('stats.bitrate'), i.video.bitrate ? fmtBitrate(i.video.bitrate) : ''), kv(t('info.rotation'), i.video.rotation || ''), kv(t('info.interlaced'), i.video.interlaced ? t('common.yes') : '')));
  i.audio.forEach((a, n) => form.append(h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '10px' } }, `${t('stats.audio')} ${i.audio.length > 1 ? n + 1 : ''}`),
    kv(t('stats.audio'), a.codec), kv(t('info.channels'), a.channels), kv(t('info.sampleRate'), a.sampleRate ? `${a.sampleRate} Hz` : ''), kv(t('stats.bitrate'), a.bitrate ? fmtBitrate(a.bitrate) : ''), kv(t('info.language'), langName(a.lang)), kv(t('info.title'), a.title))));
  if (i.subtitles.length) form.append(h('div', { class: 'panel' }, h('h3', { style: { marginBottom: '10px' } }, t('player.captions')), ...i.subtitles.map((s) => kv(langName(s.lang) || `#${s.n + 1}`, `${s.codec}${s.title ? ' · ' + s.title : ''}`))));
  return form;
}

/* ------------------------------ reports ------------------------------ */
function reportFor(j) {
  const r = j.report;
  if (!r) return null;
  if (j.type === 'compress' && r.before) {
    const pct = Math.round((1 - r.ratio) * 100);
    return h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, h('span', { class: 'chip' }, fmtBytes(r.before)), icon('arrow-right', 'sm flip'), h('span', { class: `chip ${pct > 0 ? 'ok' : 'warn'}` }, fmtBytes(r.after)), h('span', { class: `chip ${pct > 0 ? 'ok' : 'warn'}` }, pct > 0 ? `−${pct}%` : `+${Math.abs(pct)}%`));
  }
  if (j.type === 'convert' && r.before) return h('div', { class: 'row', style: { gap: '8px' } }, h('span', { class: 'chip' }, fmtBytes(r.before)), icon('arrow-right', 'sm flip'), h('span', { class: 'chip ok' }, fmtBytes(r.after)));
  if (j.type === 'repair') {
    const chips = [];
    if (r.before !== undefined) chips.push(h('span', { class: 'chip' }, t('repair.errorsBefore', { n: r.before })));
    if (r.reencoded) chips.push(h('span', { class: 'chip warn' }, t('repair.usedReencode')));
    return chips.length ? h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, chips) : null;
  }
  if (j.type === 'analyze') {
    if (r.ok) return h('div', { class: 'chip ok' }, icon('circle-check', 'sm'), t('repair.noErrors'));
    return h('div', { class: 'col', style: { gap: '8px' } }, h('div', { class: 'chip err', style: { alignSelf: 'flex-start' } }, icon('triangle-alert', 'sm'), t('repair.foundErrors', { n: r.errors })),
      h('pre', { class: 'mono faint', style: { whiteSpace: 'pre-wrap', margin: 0, userSelect: 'text', maxHeight: '140px', overflow: 'auto' } }, (r.samples || []).slice(0, 8).join('\n')),
      h('a', { class: 'btn sm', href: `#/tools/repair?file=${encodeURIComponent(j.spec.input)}` }, icon('wand-sparkles', 'sm'), t('repair.fixNow')));
  }
  return null;
}
