import { h, icon, mount, append, fmtTime, fmtBytes, clear } from '../util.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state } from '../bus.js';
import { openModal, toast, segmented, selectEl, field, switchEl } from '../ui.js';
import { installEngine } from '../engines.js';
import { playStream } from '../playback.js';

const HEIGHT_LABEL = (hgt) => (hgt >= 4320 ? '8K' : hgt >= 2160 ? '4K' : hgt >= 1440 ? '2K' : `${hgt}p`);
const GENERIC_HEIGHTS = [2160, 1440, 1080, 720, 480, 360, 240, 144];

function errorText(err) {
  const key = `dl.err.${err.code}`;
  const msg = t(key);
  return msg === key ? t('dl.err.UNKNOWN') : msg;
}

export function openDownloadDialog(url) {
  const body = h('div', { class: 'col', style: { gap: '16px' } });
  const m = openModal({ title: t('dl.addLink'), body, size: '' });
  const set = (...n) => mount(body, ...n);
  m.setFooter(h('button', { class: 'btn ghost', onclick: () => m.close() }, t('common.cancel')));

  const loading = () => set(h('div', { class: 'row', style: { padding: '28px 4px', gap: '14px' } }, icon('loader-circle', 'lg spin'), h('div', null, h('b', null, t('dl.analyzing')), h('div', { class: 'muted', style: { wordBreak: 'break-all' } }, url.slice(0, 120)))));

  const showEngineInstall = () => {
    const bar = h('div', { class: 'progress', hidden: true }, h('i', { style: { width: '0%' } }));
    const btn = h('button', { class: 'btn primary', onclick: async () => {
      btn.disabled = true; bar.hidden = false;
      try { await installEngine('ytdlp', (f) => { bar.firstChild.style.width = `${Math.round(f * 100)}%`; }); start(); } catch (e) { btn.disabled = false; bar.hidden = true; toast({ title: t('engines.installFailed'), text: e.message, kind: 'err' }); }
    } }, icon('download', 'sm'), t('engines.installYtdlp'));
    set(h('div', { class: 'empty', style: { padding: '28px 8px' } }, h('div', { class: 'art' }, icon('package')), h('h2', null, t('engines.ytdlpTitle')), h('p', null, t('engines.ytdlpText')), btn, bar));
  };

  const showError = (err, noPlaylist) => {
    set(h('div', { class: 'empty', style: { padding: '24px 8px' } }, h('div', { class: 'art', style: { color: 'var(--danger)' } }, icon('triangle-alert')), h('h2', null, t('dl.cantRead')), h('p', null, errorText(err)),
      err.code === 'AUTH_REQUIRED' ? h('a', { href: '#/settings/downloads', class: 'btn ghost sm', onclick: () => m.close() }, t('dl.openCookieSettings')) : null,
      h('details', { style: { maxWidth: '100%', textAlign: 'start' } }, h('summary', { class: 'faint', style: { cursor: 'pointer' } }, t('common.details')), h('pre', { class: 'mono faint', style: { whiteSpace: 'pre-wrap', userSelect: 'text', margin: '8px 0 0' } }, err.message)),
      h('button', { class: 'btn', onclick: () => start(noPlaylist) }, icon('refresh-cw', 'sm'), t('player.tryAgain'))));
  };

  async function start(noPlaylist = false) {
    if (!state.engines?.ytdlp.installed) { showEngineInstall(); return; }
    loading();
    try {
      const info = await api('dl:info', url, { noPlaylist });
      render(info, noPlaylist);
    } catch (err) {
      if (err.code === 'YTDLP_MISSING') showEngineInstall(); else showError(err, noPlaylist);
    }
  }

  function render(info, noPlaylist) {
    const d = state.settings.download;
    const isPl = info.kind === 'playlist';
    const opts = { mode: d.mode || 'video', quality: d.videoQuality || '1080', container: d.videoContainer || 'mp4', audioFormat: d.audioFormat || 'mp3', audioBitrate: d.audioBitrate || '192',
      subtitles: d.subtitles || 'none', subtitleLangs: d.subtitleLangs || 'ar,en', embedThumbnail: d.embedThumbnail, embedMetadata: d.embedMetadata, baseDir: state.settings.downloadDir,
      playlistTitle: info.title, indexPrefix: d.playlistIndexPrefix !== false };
    const selected = new Set(isPl ? info.entries.map((e) => e.index) : []);
    const perQ = {}; // playlist index -> own quality (overrides the common one)
    const rowSels = [];

    const heights = isPl || !info.heights.length ? GENERIC_HEIGHTS : info.heights;
    const qualityOptions = [{ value: 'best', label: t('dl.best') }, ...heights.map((x) => ({ value: String(x), label: HEIGHT_LABEL(x) + (HEIGHT_LABEL(x) !== `${x}p` ? ` (${x}p)` : '') }))];
    if (!qualityOptions.some((o) => o.value === opts.quality)) {
      const lower = heights.filter((x) => x <= Number(opts.quality))[0];
      opts.quality = lower ? String(lower) : 'best';
    }

    const videoBox = h('div', { class: 'col', style: { gap: '14px' } });
    const audioBox = h('div', { class: 'col', style: { gap: '14px' } });
    const grid2 = (...n) => h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' } }, ...n);

    // ---- quality panel: always on top, with one-tap presets and a size estimate (to save data)
    const MB_PER_HOUR = { 144: 40, 240: 90, 360: 250, 480: 450, 720: 900, 1080: 1800, 1440: 3500, 2160: 8000, 4320: 25000 };
    const totalSeconds = () => (isPl ? info.entries.filter((e) => selected.has(e.index)).reduce((a, e) => a + (e.duration || 0), 0) : (info.duration || 0));
    const estEl = h('div', { class: 'est' });
    const estimate = () => {
      const secs = totalSeconds();
      let bytes = 0;
      if (opts.mode === 'audio') {
        if (['mp3', 'm4a', 'opus'].includes(opts.audioFormat)) bytes = (Number(opts.audioBitrate) || 192) * 1000 / 8 * secs;
      } else {
        const perSec = (q) => {
          const hh = q === 'best' ? (heights[0] || 1080) : Number(q);
          const key = Object.keys(MB_PER_HOUR).map(Number).sort((a, b) => a - b).find((k) => k >= hh) || 4320;
          return MB_PER_HOUR[key] * 1024 * 1024 / 3600;
        };
        if (isPl) for (const e of info.entries) { if (selected.has(e.index)) bytes += perSec(perQ[e.index] || opts.quality) * (e.duration || 0); }
        else bytes = perSec(opts.quality) * secs;
      }
      estEl.hidden = !bytes;
      estEl.replaceChildren(icon('hard-drive', 'sm'), h('span', null, t('dl.estSize', { size: fmtBytes(bytes) })), h('span', { class: 'faint' }, ` · ${t('dl.estNote')}`));
    };
    const resetOverrides = () => { for (const k of Object.keys(perQ)) delete perQ[k]; rowSels.forEach((x) => { x.value = ''; }); };
    const qSel = selectEl(qualityOptions, opts.quality, (v) => { opts.quality = v; resetOverrides(); estimate(); });
    const pick = (maxH) => { const c = heights.filter((x) => x <= maxH)[0]; return c ? String(c) : String(heights[heights.length - 1]); };
    const presets = [[t('dl.presetSaver'), pick(360)], [t('dl.presetBalanced'), pick(720)], [t('dl.presetHd'), pick(1080)], [t('dl.best'), 'best']];
    const chips = h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, presets.map(([label, v]) => h('button', { type: 'button', class: 'chip pick', onclick: () => { qSel.value = v; opts.quality = v; resetOverrides(); estimate(); } }, label, v === 'best' ? null : h('span', { class: 'faint' }, HEIGHT_LABEL(Number(v))))));
    mount(videoBox, h('div', { class: 'qpanel' },
      grid2(
        field(t('dl.quality'), qSel, isPl ? t('dl.qualityHintPl') : ''),
        field(t('dl.container'), selectEl([{ value: 'mp4', label: 'MP4 (H.264)' }, { value: 'mkv', label: 'MKV' }, { value: 'webm', label: 'WebM (VP9)' }], opts.container, (v) => { opts.container = v; }))),
      h('div', { class: 'col', style: { gap: '6px' } }, h('div', { class: 'hint' }, t('dl.quickPick')), chips)));
    const langInput = h('input', { class: 'input', value: opts.subtitleLangs, placeholder: 'ar,en', spellcheck: 'false' });
    langInput.addEventListener('input', () => { opts.subtitleLangs = langInput.value; });
    const langField = field(t('dl.subLangs'), langInput, t('dl.subLangsHint'));
    langField.hidden = opts.subtitles === 'none';
    append(videoBox, [grid2(
      field(t('dl.subtitles'), selectEl([{ value: 'none', label: t('dl.subNone') }, { value: 'files', label: t('dl.subFiles') }, { value: 'embed', label: t('dl.subEmbed') }], opts.subtitles, (v) => { opts.subtitles = v; langField.hidden = v === 'none'; })), langField)]);
    videoBox.prepend(...[]);
    mount(audioBox, grid2(
      field(t('dl.audioFormat'), selectEl([{ value: 'mp3', label: 'MP3' }, { value: 'm4a', label: 'M4A (AAC)' }, { value: 'opus', label: 'Opus' }, { value: 'flac', label: 'FLAC' }, { value: 'wav', label: 'WAV' }, { value: 'best', label: t('dl.original') }], opts.audioFormat, (v) => { opts.audioFormat = v; estimate(); })),
      field(t('dl.audioBitrate'), selectEl(['128', '192', '256', '320'].map((x) => ({ value: x, label: `${x} kbps` })), opts.audioBitrate, (v) => { opts.audioBitrate = v; estimate(); }))));

    const modeSeg = segmented([{ value: 'video', label: t('dl.video'), icon: 'video' }, { value: 'audio', label: t('dl.audio'), icon: 'music' }], opts.mode, (v) => { opts.mode = v; sync(); estimate(); }, 'accent');
    const sync = () => { videoBox.hidden = opts.mode !== 'video'; audioBox.hidden = opts.mode !== 'audio'; watchBtn.hidden = isPl || opts.mode !== 'video'; };

    const dirText = h('span', { class: 'mono grow', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', direction: 'ltr', textAlign: 'start' } }, opts.baseDir);
    const changeDir = h('button', { class: 'btn sm ghost', onclick: async () => { const p = await api('app:pickFolder', { defaultPath: opts.baseDir }); if (p) { opts.baseDir = p; dirText.textContent = p; } } }, icon('folder-open', 'sm'), t('common.change'));
    const saveField = field(t('dl.saveTo'), h('div', { class: 'row', style: { background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 'var(--r-md)', padding: '4px 4px 4px 12px', height: '44px' } }, icon('folder', 'sm'), dirText, changeDir));

    const plName = h('input', { class: 'input', value: info.title, spellcheck: 'false', dir: 'auto' });
    plName.addEventListener('input', () => { opts.playlistTitle = plName.value; });

    const head = h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '16px' } },
      h('div', { class: 'thumb', style: { width: '200px', flex: 'none' } }, info.thumbnail ? h('img', { src: info.thumbnail, class: 'ready', alt: '', referrerpolicy: 'no-referrer' }) : h('div', { class: 'ph' }, icon('film')), info.duration ? h('span', { class: 'dur' }, fmtTime(info.duration)) : null),
      h('div', { class: 'grow col', style: { gap: '6px' } }, h('div', { style: { fontWeight: 600, fontSize: '16px', lineHeight: 1.35 }, class: 'clamp2', dir: 'auto' }, info.title),
        h('div', { class: 'muted' }, info.uploader || ''),
        h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, info.extractor ? h('span', { class: 'chip' }, info.extractor) : null,
          isPl ? h('span', { class: 'chip accent' }, icon('list-video', 'sm'), t('library.videosCount', { n: info.count })) : null,
          !isPl && info.heights?.[0] ? h('span', { class: 'chip' }, `${HEIGHT_LABEL(info.heights[0])}`) : null,
          info.isLive ? h('span', { class: 'chip err' }, 'LIVE') : null)));

    const parts = [];
    const hasBoth = /[?&]v=/.test(url) && /[?&]list=/.test(url);
    if (hasBoth) {
      parts.push(segmented([{ value: 'pl', label: t('dl.wholePlaylist') }, { value: 'one', label: t('dl.thisVideoOnly') }], isPl ? 'pl' : 'one', (v) => start(v === 'one')));
    }
    parts.push(head, h('div', { class: 'row' }, modeSeg), videoBox, audioBox, estEl);

    if (isPl) {
      const allCb = h('input', { type: 'checkbox', checked: true });
      const count = h('span', { class: 'muted' });
      const upd = () => { count.textContent = t('dl.selectedOf', { n: selected.size, total: info.entries.length }); dlBtn.disabled = selected.size === 0; allCb.checked = selected.size === info.entries.length; estimate(); };
      allCb.addEventListener('change', () => { selected.clear(); if (allCb.checked) info.entries.forEach((e) => selected.add(e.index)); listEl.querySelectorAll('input').forEach((i) => { i.checked = allCb.checked; }); upd(); });
      const listEl = h('div', { style: { maxHeight: '230px', overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 'var(--r-md)', background: 'var(--surface-2)' } },
        info.entries.map((e) => {
          const cb = h('input', { type: 'checkbox', checked: true });
          cb.addEventListener('change', () => { if (cb.checked) selected.add(e.index); else selected.delete(e.index); upd(); });
          const qOne = selectEl([{ value: '', label: t('dl.sameAsAbove') }, ...qualityOptions], '', (v) => { if (v) perQ[e.index] = v; else delete perQ[e.index]; estimate(); });
          rowSels.push(qOne); qOne.classList.add('qrow'); qOne.title = t('dl.quality'); qOne.addEventListener('click', (ev) => ev.stopPropagation());
          return h('label', { class: 'row', style: { padding: '7px 12px', gap: '12px', cursor: 'pointer', borderBottom: '1px solid var(--line)' } }, cb, h('span', { class: 'faint', style: { width: '26px', textAlign: 'end', fontVariantNumeric: 'tabular-nums' } }, String(e.index)), h('span', { class: 'grow clamp1', dir: 'auto' }, e.title), e.duration ? h('span', { class: 'faint', style: { fontVariantNumeric: 'tabular-nums' } }, fmtTime(e.duration)) : null, qOne);
        }));
      parts.push(h('div', { class: 'col', style: { gap: '8px' } }, h('div', { class: 'row' }, h('label', { class: 'row', style: { cursor: 'pointer' } }, allCb, h('b', null, t('dl.selectAll'))), h('span', { class: 'grow' }), count), listEl));
      parts.push(field(t('dl.playlistFolder'), plName, t('dl.playlistFolderHint')));
      queueMicrotask(upd);
    }
    parts.push(saveField);

    const extras = h('div', { class: 'row', style: { gap: '22px', flexWrap: 'wrap' } },
      h('label', { class: 'row', style: { cursor: 'pointer' } }, switchEl({ checked: opts.embedMetadata, onChange: (v) => { opts.embedMetadata = v; } }), t('dl.embedMetadata')),
      h('label', { class: 'row', style: { cursor: 'pointer' } }, switchEl({ checked: opts.embedThumbnail, onChange: (v) => { opts.embedThumbnail = v; } }), t('dl.embedThumbnail')),
      isPl ? h('label', { class: 'row', style: { cursor: 'pointer' } }, switchEl({ checked: opts.indexPrefix, onChange: (v) => { opts.indexPrefix = v; } }), t('dl.indexPrefix')) : null);
    parts.push(extras);
    set(...parts);

    const watchBtn = h('button', { class: 'btn', onclick: async () => {
      watchBtn.disabled = true;
      try {
        const q = opts.quality;
        await playStream({ url: info.url || url, sourceUrl: info.url || url, title: info.title, thumbnail: info.thumbnail, quality: q === 'best' ? 'best' : q,
          qualityOptions: [{ value: 'best', label: t('player.auto') }, ...heights.filter((x) => x <= 1080).map((x) => ({ value: String(x), label: `${x}p` }))] });
        m.close();
      } catch (err) { watchBtn.disabled = false; toast({ title: t('dl.streamFail'), text: errorText(err), kind: 'err' }); }
    } }, icon('play', 'sm fill'), t('dl.watchNow'));
    const dlBtn = h('button', { class: 'btn primary', onclick: async () => {
      const overrides = isPl ? Object.fromEntries([...selected].filter((i) => perQ[i] && perQ[i] !== opts.quality).map((i) => [i, perQ[i]])) : {};
      const hasOv = Object.keys(overrides).length > 0;
      const spec = {
        url: isPl ? (info.url || url) : (info.url || url), title: info.title, uploader: info.uploader, thumbnail: info.thumbnail, extractor: info.extractor,
        kind: isPl ? 'playlist' : 'video', mode: opts.mode, quality: opts.quality, container: opts.container, audioFormat: opts.audioFormat, audioBitrate: opts.audioBitrate,
        subtitles: opts.subtitles, subtitleLangs: opts.subtitleLangs, embedThumbnail: opts.embedThumbnail, embedMetadata: opts.embedMetadata, baseDir: opts.baseDir,
        playlistTitle: opts.playlistTitle, indexPrefix: opts.indexPrefix, count: isPl ? selected.size : 1,
        items: isPl && (selected.size !== info.entries.length || hasOv) ? [...selected].sort((a, b) => a - b) : null,
        itemQualities: hasOv ? overrides : null,
        itemInfo: isPl ? info.entries.filter((e) => selected.has(e.index)).map((e) => ({ index: e.index, title: e.title, duration: e.duration })) : null,
      };
      await api('dl:start', spec);
      api('settings:set', { download: { mode: opts.mode, videoQuality: opts.quality, videoContainer: opts.container, audioFormat: opts.audioFormat, audioBitrate: opts.audioBitrate, subtitles: opts.subtitles, subtitleLangs: opts.subtitleLangs, embedThumbnail: opts.embedThumbnail, embedMetadata: opts.embedMetadata, playlistIndexPrefix: opts.indexPrefix } });
      toast({ title: t('dl.added'), text: info.title, kind: 'ok', action: { label: t('dl.viewQueue'), onClick: () => { location.hash = '#/downloads'; } } });
      m.close();
    } }, icon('download', 'sm'), isPl ? t('dl.downloadN', { n: selected.size }) : t('dl.download'));
    m.setFooter(h('button', { class: 'btn ghost', onclick: () => m.close() }, t('common.cancel')), watchBtn, dlBtn);
    if (isPl) dlBtn.disabled = selected.size === 0;
    sync();
    estimate();
  }

  start();
  void clear;
}
