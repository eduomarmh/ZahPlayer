import { h, icon, fmtTime, clamp, basename, fmtBytes, fmtBitrate, throttleRaf, mount, clear, iso } from '../util.js';
import { t, langName } from '../i18n.js';
import { api, on } from '../api.js';
import { state, bus } from '../bus.js';
import { notes, loadNotes, addNote } from '../notes.js';
import { toast } from '../ui.js';
import { PlayerMenu } from './menu.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } } };

const cfg = () => state.settings.player;

// Single player instance; it moves between the watch page and the mini player.
export class Player {
  constructor(cb = {}) {
    this.cb = cb;
    this.item = null;
    this.level = 0;
    this.info = null;
    this.subs = [];
    this.activeSub = null;
    this.chapters = [];
    this.chapOpen = false; this.chapActive = -1;
    this.userSpeed = null; // picked in the player, wins over the default from settings
    this.speed = this.baseSpeed = cfg().defaultSpeed || 1;
    this.holdActive = false;
    this.loop = false;
    this.ab = { a: null, b: null };
    this.theater = LS.get('zah.theater', false);
    this.mini = false;
    this.fs = false;
    this.sleepTimer = null;
    this.sleepEnd = false;
    this.audioTrack = 0;
    this.openId = 0;
    this.scrubbing = false;
    this.hoverT = null;
    this.hideTimer = null;
    this.saveTimer = null;
    this.statsTimer = null;
    this.endTimer = null;
    this.life = new AbortController();
    this.zoom = { s: 1, x: 0, y: 0 };
    this.boost = 1;
    this.audio = null; // web audio graph, only built when the volume goes above 100%
    this.silences = null;
    this.ccPref = LS.get('zah.cc', null); // null = off
    this.build();
    this.bind();
    this.menu = new PlayerMenu(this);
    this.applyVolume();
    this.updateSubStyle();
    this.ro = new ResizeObserver(() => { this.applyZoom(); this.updateSubStyle(); this.layoutPreview(); });
    this.ro.observe(this.root);
  }

  // the player is rebuilt when the language changes, the old one has to let go of everything
  dispose() {
    this.stop();
    this.life.abort();
    this.offPrepare?.();
    this.offNotes?.();
    void this.audio?.ctx.close();
    this.ro.disconnect();
    clearTimeout(this.sleepTimer);
    clearInterval(this.statsTimer);
    clearTimeout(this.hideTimer);
    this.root.remove();
  }

  build() {
    const b = (ic, label, cls = '', extra = {}) => h('button', { class: `zp-b ${cls}`, type: 'button', tabindex: '-1', 'aria-label': label, title: label, ...extra }, icon(ic));
    this.video = h('video', { class: 'zp-video', playsinline: '', preload: 'auto' });
    this.el = {};
    const el = this.el;

    el.cover = h('img', { alt: '' });
    el.artBg = h('div', { class: 'bg' });
    el.art = h('div', { class: 'zp-art' }, el.artBg, h('div', { class: 'cover' }, el.cover, icon('audio-lines')), h('div', { class: 'zp-eq' }, h('i'), h('i'), h('i'), h('i'), h('i')));
    el.subs = h('div', { class: 'zp-subs' });
    el.spinner = h('div', { class: 'zp-spinner' }, h('i'));
    el.flashIcon = h('div');
    el.flash = h('div', { class: 'zp-flash' }, el.flashIcon);
    el.noteBar = h('div', { class: 'zp-note', hidden: true });
    el.hud = h('div', { class: 'zp-hud' });
    el.holdLine = h('i', { class: 'line' });
    el.holdPill = h('span', { class: 'pill' });
    el.hold = h('div', { class: 'zp-hold' }, el.holdLine, el.holdPill);
    el.rl = h('div', { class: 'zp-ripple l' });
    el.rr = h('div', { class: 'zp-ripple r' });
    el.title = h('span', { class: 'ttl' });
    el.topClose = h('button', { class: 'zp-b', type: 'button', tabindex: '-1', 'aria-label': t('player.exitTheater'), onclick: () => this.perform('fullscreen') }, icon('minimize-2'));
    el.zoomPct = h('button', { class: 'pct', type: 'button', tabindex: '-1', title: t('sc.zoomReset') + ' (Ctrl+0)', 'aria-label': t('sc.zoomReset'), onclick: () => this.perform('zoomReset') }, h('b'), icon('rotate-ccw', 'sm'));
    el.zoomOut = b('minus', t('sc.zoomOut') + ' (Ctrl+-)', '', { onclick: () => this.perform('zoomOut') });
    el.zoomIn = b('plus', t('sc.zoomIn') + ' (Ctrl++)', '', { onclick: () => this.perform('zoomIn') });
    el.zoom = h('div', { class: 'zp-zoom', dir: 'ltr' }, el.zoomOut, el.zoomPct, el.zoomIn);
    el.top = h('div', { class: 'zp-top' }, el.title, el.zoom);
    el.shade = h('div', { class: 'zp-shade' });

    // progress
    el.track = h('div', { class: 'zp-track' });
    el.knob = h('div', { class: 'zp-knob' });
    el.abA = h('div', { class: 'zp-ab', hidden: true });
    el.abB = h('div', { class: 'zp-ab', hidden: true });
    el.pvCanvas = h('canvas', { width: 352, height: 198 });
    el.pvText = h('div', { class: 'pt' });
    el.preview = h('div', { class: 'zp-preview' }, el.pvCanvas, el.pvText);
    el.noteMarks = h('div', { class: 'zp-notes' });
    el.progress = h('div', { class: 'zp-progress', role: 'slider', 'aria-label': t('player.seek') }, el.track, el.noteMarks, el.abA, el.abB, el.knob, el.preview);

    // buttons
    el.prev = b('skip-back', t('player.prev') + ' (Shift+P)', '', { onclick: () => this.cb.onPrev?.() });
    el.play = b('play', t('player.play'), '', { onclick: () => this.perform('playPause') });
    el.next = b('skip-forward', t('player.next') + ' (Shift+N)', '', { onclick: () => this.cb.onNext?.() });
    el.volBtn = b('volume-2', t('player.mute'), '', { onclick: () => this.perform('mute') });
    el.vfill = h('div', { class: 'zp-vfill' });
    el.vknob = h('div', { class: 'zp-vknob' });
    el.vrail = h('div', { class: 'zp-vrail' }, el.vfill, el.vknob);
    el.vol = h('div', { class: 'zp-vol' }, el.volBtn, h('div', { class: 'zp-vslider' }, el.vrail));
    el.cur = h('span', { class: 'cur' }, '0:00');
    el.tot = h('span', { class: 'tot' }, '0:00');
    el.time = h('div', { class: 'zp-time' }, el.cur, h('span', { class: 'sepr' }, '/'), el.tot);
    el.chapterTxt = h('span');
    el.chapterBtn = h('button', { class: 'zp-chapter-btn', type: 'button', tabindex: '-1', hidden: true, onclick: (e) => { e.stopPropagation(); this.toggleChapters(); } }, el.chapterTxt, icon('chevron-right', 'sm flip'));
    el.autoSw = h('div', { class: 'sw' }, h('i', null, icon('play', 'fill')));
    el.auto = h('button', { class: 'zp-auto', type: 'button', tabindex: '-1', title: t('player.autoplay'), 'aria-label': t('player.autoplay'), onclick: () => this.toggleAutoplay() }, el.autoSw);
    el.cc = b('subtitles', t('player.captions') + ' (C)', '', { onclick: () => this.perform('captions') });
    el.gear = h('button', { class: 'zp-b', type: 'button', tabindex: '-1', title: t('player.settings'), 'aria-label': t('player.settings'), onclick: (e) => { e.stopPropagation(); this.menu.toggle(); } }, icon('settings', 'gear'));
    el.speedBadge = h('span', { class: 'zp-badge', hidden: true });
    el.gear.append(el.speedBadge);
    el.miniBtn = b('square-arrow-down-right', t('player.miniplayer') + ' (I)', '', { onclick: () => this.perform('miniplayer') });
    el.pip = b('picture-in-picture-2', t('player.pip'), '', { onclick: () => this.perform('pip') });
    el.theaterBtn = b('rectangle-horizontal', t('player.theater') + ' (T)', '', { onclick: () => this.perform('theater') });
    el.fsBtn = b('maximize', t('player.fullscreen') + ' (F)', '', { onclick: () => this.perform('fullscreen') });
    el.bar = h('div', { class: 'zp-bar' }, el.prev, el.play, el.next, el.vol, el.time, el.chapterBtn, h('div', { class: 'sp' }), el.auto, el.cc, el.gear, el.miniBtn, el.pip, el.theaterBtn, el.fsBtn);
    el.controls = h('div', { class: 'zp-controls' }, el.progress, el.bar);

    el.menu = h('div', { class: 'zp-menu' });
    el.chapPanel = h('div', { class: 'zp-chaps', role: 'dialog' });
    for (const ev of ['click', 'dblclick', 'contextmenu', 'wheel', 'pointerdown']) el.chapPanel.addEventListener(ev, (e) => e.stopPropagation());
    el.ctx = h('div', { class: 'zp-ctx' });

    // overlays
    el.coverTitle = h('h3');
    el.coverText = h('p');
    el.coverBar = h('div', { class: 'bar' }, h('i'));
    el.coverActs = h('div', { class: 'acts' });
    el.coverIcon = h('div');
    el.overlay = h('div', { class: 'zp-cover' }, h('div', { class: 'card2' }, el.coverIcon, el.coverTitle, el.coverText, el.coverBar, el.coverActs));

    el.endNext = h('div', { class: 'nx' });
    el.countFg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    el.countFg.setAttribute('class', 'fg'); el.countFg.setAttribute('cx', '32'); el.countFg.setAttribute('cy', '32'); el.countFg.setAttribute('r', '28');
    const countBg = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    countBg.setAttribute('class', 'bg'); countBg.setAttribute('cx', '32'); countBg.setAttribute('cy', '32'); countBg.setAttribute('r', '28');
    const countSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    countSvg.setAttribute('viewBox', '0 0 64 64'); countSvg.append(countBg, el.countFg);
    el.count = h('div', { class: 'zp-count' }, countSvg, icon('skip-forward'));
    el.endActs = h('div', { class: 'row' });
    el.end = h('div', { class: 'zp-end' }, el.count, el.endNext, el.endActs);

    el.stats = h('div', { class: 'zp-stats' });

    el.mini = this.buildMini();

    this.root = h('div', { class: 'zp', tabindex: '-1', dataset: { state: 'paused', mode: 'default', kind: 'video', controls: '1' } },
      this.video, el.art, el.subs, el.spinner, el.flash, el.hud, el.noteBar, el.hold, el.rl, el.rr, el.shade, el.top, el.controls, el.chapPanel, el.menu, el.ctx, el.overlay, el.end, el.stats, el.mini);
  }

  buildMini() {
    const el = this.el;
    el.miniTitle = h('span', { class: 'tt' });
    el.miniPlay = h('button', { class: 'zp-b', type: 'button', onclick: (e) => { e.stopPropagation(); this.perform('playPause'); } }, icon('play', 'fill'));
    el.miniProg = h('i');
    return h('div', { class: 'zp-mini', onclick: () => this.cb.onExpand?.() },
      h('div', { class: 'mt' }, el.miniTitle,
        h('button', { class: 'zp-b', type: 'button', style: { width: '34px', height: '34px' }, title: t('player.expand'), onclick: (e) => { e.stopPropagation(); this.cb.onExpand?.(); } }, icon('maximize-2', 'sm')),
        h('button', { class: 'zp-b', type: 'button', style: { width: '34px', height: '34px' }, title: t('common.close'), onclick: (e) => { e.stopPropagation(); this.cb.onClose?.(); } }, icon('x', 'sm'))),
      h('div', { class: 'mc' }, el.miniPlay),
      h('div', { class: 'mp' }, el.miniProg));
  }

  mount(container) {
    if (this.root.parentElement !== container) container.append(this.root);
    this.updateSubStyle();
  }

  bind() {
    const v = this.video;
    const r = this.root;
    const update = throttleRaf(() => this.updateTime());
    const { signal } = this.life;

    v.addEventListener('play', () => { this.setState('playing'); this.hideEnd(); this.startLoops(); void this.audio?.ctx.resume(); });
    v.addEventListener('pause', () => { if (!v.ended) this.setState('paused'); this.stopLoops(); this.showControls(); this.saveProgress(); void this.audio?.ctx.suspend(); });
    v.addEventListener('playing', () => { this.setLoading(false); });
    v.addEventListener('waiting', () => this.setLoading(true));
    v.addEventListener('canplay', () => this.setLoading(false));
    v.addEventListener('seeking', () => { this.keepSilence(); update(); });
    v.addEventListener('timeupdate', () => { this.skipSilence(); update(); });
    v.addEventListener('progress', () => this.updateBuffered());
    v.addEventListener('durationchange', () => { this.buildSegments(); this.updateTime(); });
    v.addEventListener('loadedmetadata', () => { this.buildSegments(); this.updateTime(); });
    v.addEventListener('ratechange', () => this.updateSpeedUi());
    v.addEventListener('volumechange', () => this.updateVolumeUi());
    v.addEventListener('ended', () => this.onEnded());
    v.addEventListener('error', () => this.onError());

    // pointer on the video surface
    let downT = 0; let holdTimer = null; let holdFired = false;
    let pan = null; let panned = false;
    r.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target !== v && !e.target.classList.contains('zp-shade') && e.target !== this.el.art && !e.target.closest('.zp-art')) return;
      holdFired = false;
      panned = false;
      if (this.zoom.s > 1) pan = { x: e.clientX, y: e.clientY };
      if (!cfg().holdToSpeed || this.mini) return;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(() => { holdFired = true; this.beginHold(); }, cfg().holdDelay || 300);
      downT = Date.now();
    });
    const endHold = () => { clearTimeout(holdTimer); if (holdFired) { this.endHold(); setTimeout(() => { holdFired = false; }, 0); } };
    window.addEventListener('pointermove', (e) => {
      if (!pan || holdFired) return;
      const dx = e.clientX - pan.x; const dy = e.clientY - pan.y;
      if (!panned && Math.hypot(dx, dy) < 5) return;
      clearTimeout(holdTimer);
      panned = true;
      this.root.dataset.panning = '1';
      pan = { x: e.clientX, y: e.clientY };
      this.panBy(dx, dy);
    }, { signal });
    const endPan = () => { pan = null; delete this.root.dataset.panning; };
    for (const ev of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(ev, endPan, { signal });
    // a touchpad pinch arrives as a wheel event with ctrlKey set, two-finger scrolling as a plain one
    r.addEventListener('wheel', (e) => {
      if (e.ctrlKey) {
        e.preventDefault();
        // 100 * ln(scale) is what Chromium sends for a pinch; a mouse notch is 100 or more, so cap it
        this.zoomTo(this.zoom.s * Math.exp(-clamp(e.deltaY, -25, 25) / 100), e.clientX, e.clientY);
      } else if (this.zoom.s > 1 && !e.target.closest('.zp-menu, .zp-vol, .zp-stats')) {
        e.preventDefault();
        const k = e.deltaMode === 1 ? 32 : 1;
        this.panBy(-(e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k, -(e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k);
      }
    }, { passive: false });
    window.addEventListener('pointerup', endHold, { signal });
    window.addEventListener('pointercancel', endHold, { signal });
    window.addEventListener('blur', () => { endHold(); this.spaceUp(true); }, { signal });
    r.addEventListener('click', (e) => {
      if (this.mini) return;
      if (holdFired) { e.stopPropagation(); return; }
      if (panned) { panned = false; return; }
      this.menu.close(); this.closeCtx();
      const onSurface = e.target === v || e.target === this.el.shade || e.target.closest('.zp-art') || e.target === this.el.subs;
      if (!onSurface) return;
      this.perform('playPause');
    });
    r.addEventListener('dblclick', (e) => {
      if (this.mini) return;
      const onSurface = e.target === v || e.target === this.el.shade || e.target.closest('.zp-art');
      if (!onSurface) return;
      const rect = r.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      if (cfg().dblClick === 'skip' && (x < 0.3 || x > 0.7)) {
        const s = cfg().doubleTapSkip || 10;
        this.seekBy(x < 0.3 ? -s : s, { ripple: x < 0.3 ? 'l' : 'r' });
      } else this.perform('fullscreen');
    });
    r.addEventListener('contextmenu', (e) => { e.preventDefault(); this.openCtx(e); });
    r.addEventListener('mousemove', () => this.showControls());
    r.addEventListener('mouseleave', () => this.scheduleHide(600));
    this.el.controls.addEventListener('mouseenter', () => { this.overControls = true; this.showControls(); });
    this.el.controls.addEventListener('mouseleave', () => { this.overControls = false; this.scheduleHide(); });
    this.el.controls.addEventListener('click', (e) => { e.target.closest('button')?.blur(); });
    this.el.zoom.addEventListener('mouseenter', () => { this.overControls = true; this.showControls(); });
    this.el.zoom.addEventListener('mouseleave', () => { this.overControls = false; this.scheduleHide(); });
    this.el.zoom.addEventListener('click', (e) => { e.target.closest('button')?.blur(); });
    document.addEventListener('fullscreenchange', () => {
      const f = document.fullscreenElement === this.root;
      if (f !== this.fs) { this.fs = f; this.resetZoom(); this.refreshMode(); this.cb.onModeChange?.(); }
    }, { signal });

    this.bindProgress();
    this.bindVolume();

    this.offNotes = bus.on('notes:changed', () => this.paintNotes());
    this.offPrepare = on('prepare:progress', (p) => {
      if (!this.item || !this.preparing || p.file !== this.item.path) return;
      this.showCover({ busy: true, title: t('player.converting'), text: `${Math.round((p.fraction || 0) * 100)}%${p.speed ? ` · ${p.speed.toFixed(1)}×` : ''}`, fraction: p.fraction || 0, acts: [{ label: t('common.cancel'), onClick: () => this.cancelPrepare() }] });
    });
    window.addEventListener('beforeunload', () => this.saveProgress(), { signal });
  }

  bindProgress() {
    const p = this.el.progress;
    const timeAt = (e) => {
      const r = this.el.track.getBoundingClientRect();
      return clamp((e.clientX - r.left) / r.width, 0, 1) * (this.video.duration || 0);
    };
    p.addEventListener('pointermove', (e) => { this.hoverT = timeAt(e); this.updateHover(e); if (this.scrubbing) this.scrubTo(this.hoverT); });
    p.addEventListener('pointerleave', () => { if (!this.scrubbing) { this.hoverT = null; this.paintHover(); } clearTimeout(this.pvTimer); this.pvTimer = setTimeout(() => this.releasePreview(), 15000); });
    p.addEventListener('pointerenter', () => clearTimeout(this.pvTimer));
    p.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.video.duration) return;
      p.setPointerCapture(e.pointerId);
      this.scrubbing = true;
      this.wasPlaying = !this.video.paused;
      p.classList.add('scrub');
      this.hoverT = timeAt(e);
      this.scrubTo(this.hoverT);
      this.updateHover(e);
    });
    const end = (e) => {
      if (!this.scrubbing) return;
      this.scrubbing = false;
      p.classList.remove('scrub');
      try { p.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
      if (this.wasPlaying) this.video.play().catch(() => {});
      this.scheduleHide();
    };
    p.addEventListener('pointerup', end);
    p.addEventListener('pointercancel', end);
  }

  bindVolume() {
    const rail = this.el.vrail;
    const setFrom = (e) => {
      const r = rail.getBoundingClientRect();
      this.setVolume(clamp((e.clientX - r.left) / r.width, 0, 1));
    };
    rail.addEventListener('pointerdown', (e) => {
      rail.setPointerCapture(e.pointerId); this.el.vol.classList.add('drag'); setFrom(e);
      const mv = (ev) => setFrom(ev);
      const up = () => { rail.removeEventListener('pointermove', mv); rail.removeEventListener('pointerup', up); this.el.vol.classList.remove('drag'); };
      rail.addEventListener('pointermove', mv); rail.addEventListener('pointerup', up);
    });
    this.el.vol.addEventListener('wheel', (e) => { e.preventDefault(); this.perform(e.deltaY < 0 ? 'volumeUp' : 'volumeDown'); }, { passive: false });
  }

  async open(item, { autoplay = true, startAt = null, minLevel = 0, keepAudioTrack = false } = {}) {
    const id = ++this.openId;
    this.saveProgress();
    this.cancelPrepare();
    this.endHold();
    this.releasePreview();
    clearTimeout(this.checkTimer);
    this.hideEnd(); this.closeCtx(); this.menu.close(); this.toggleChapters(false);
    clearTimeout(this.endTimer);
    if (this.item?.path !== item.path || !item.path) this.resetZoom();
    this.item = item;
    if (!keepAudioTrack) this.audioTrack = 0;
    this.level = 0; this.info = null; this.subs = []; this.activeSub = null; this.chapters = [];
    this.ab = { a: null, b: null }; this.paintAb();
    this.root.dataset.kind = item.kind === 'audio' ? 'audio' : 'video';
    this.el.title.textContent = item.name || '';
    this.el.miniTitle.textContent = item.name || '';
    this.setSubtitleTrack(null, true);
    this.hideCover();
    this.setLoading(true);
    this.setState('paused');
    this.video.removeAttribute('src');
    this.video.load();
    this.buildSegments();
    this.updateTime();
    this.updateNavButtons();
    void this.loadCover();
    void this.publishMedia(item);
    void loadNotes(item);
    this.closeNote(false);
    this.silences = null;
    if (cfg().skipSilence) void this.findSilences(item);

    let url = item.url;
    try {
      if (item.path) {
        this.preparing = item.path;
        const res = await api('play:prepare', item.path, minLevel, this.audioTrack);
        if (id === this.openId) this.preparing = null;
        if (id !== this.openId) return;
        this.level = res.level;
        this.info = res.info;
        this.subs = res.subtitles || [];
        this.chapters = (res.info.chapters || []).filter((c) => c.end > c.start);
        url = res.url;
        if (res.info.hasVideo === false && this.root.dataset.kind !== 'audio') this.root.dataset.kind = 'audio';
        if (res.info.hasVideo && item.kind === 'audio') this.root.dataset.kind = 'video';
        this.hideCover();
      }
    } catch (err) {
      if (id !== this.openId) return;
      this.preparing = null;
      this.setLoading(false);
      if (err.code === 'CANCELLED') { this.showError(t('player.convertCancelled'), '', [{ label: t('player.tryAgain'), onClick: () => this.open(item, { autoplay, startAt, minLevel: 2 }) }]); return; }
      if (err.code === 'ENGINE_MISSING') { this.showError(t('player.needFfmpeg'), t('player.needFfmpegText'), [{ label: t('engines.install'), primary: true, onClick: () => this.cb.onInstallEngine?.() }]); return; }
      this.showError(t('player.cannotPlay'), err.detail || err.message, this.errorActions(item));
      return;
    }
    this.updateSubUi();
    this.buildSegments();
    this.speed = this.baseSpeed = this.userSpeed ?? (cfg().defaultSpeed || 1);
    if (this.audio && /^https?:/.test(url)) url = `zah://app/stream?u=${encodeURIComponent(url)}`;
    this.video.src = url;
    // load() resets playbackRate to defaultPlaybackRate
    this.video.defaultPlaybackRate = this.speed;
    this.video.playbackRate = this.speed;
    this.video.loop = this.loop;
    this.video.load();
    const resume = startAt ?? (cfg().rememberPosition && item.path ? await this.resumePoint(item) : 0);
    if (id !== this.openId) return;
    const go = () => {
      if (id !== this.openId) return;
      // a codec this PC can't decode doesn't raise an error, the picture is just missing
      if (this.info?.hasVideo && !this.video.videoWidth && item.path && this.level < 2 && cfg().transcodeUnsupported) { void this.open(item, { autoplay, startAt: resume, minLevel: 2, keepAudioTrack: true }); return; }
      if (this.level === 0 && item.path && this.info?.hasAudio) this.watchAudio(id, item);
      if (resume > 1 && Number.isFinite(this.video.duration) && resume < this.video.duration - 3) this.video.currentTime = resume;
      if (autoplay) this.video.play().catch(() => {});
      this.autoPickSubtitle();
    };
    if (this.video.readyState >= 1) go(); else this.video.addEventListener('loadedmetadata', go, { once: true });
    this.updateNavButtons();
  }

  // same story for sound: if it has been playing and nothing was decoded, convert the audio track
  watchAudio(id, item) {
    const v = this.video;
    let from = null;
    const check = () => {
      if (id !== this.openId || v.webkitAudioDecodedByteCount > 0) return;
      if (!v.paused && !v.seeking && v.readyState >= 3) {
        from ??= v.currentTime;
        if (v.currentTime - from > 1 && cfg().transcodeUnsupported) { void this.open(item, { startAt: from, minLevel: 1, keepAudioTrack: true }); return; }
      }
      this.checkTimer = setTimeout(check, 400);
    };
    this.checkTimer = setTimeout(check, 400);
  }

  async resumePoint(item) {
    try {
      const p = await api('progress:get', item.path);
      if (p && p.dur > 0 && p.pos > 8 && p.pos / p.dur < 0.93) return p.pos;
    } catch { /* no saved position */ }
    return 0;
  }

  async loadCover() {
    const it = this.item;
    this.el.cover.removeAttribute('src');
    this.el.artBg.style.backgroundImage = '';
    if (!it?.path || it.kind !== 'audio') return;
    try {
      const c = await api('lib:card', it.path);
      if (this.item === it && c?.thumb) { this.el.cover.src = c.thumb; this.el.artBg.style.backgroundImage = `url("${c.thumb}")`; }
    } catch { /* artwork is optional */ }
  }

  errorActions(item) {
    const acts = [];
    if (item.path) {
      acts.push({ label: t('player.tryConvert'), primary: true, onClick: () => this.open(item, { minLevel: 2 }) });
      acts.push({ label: t('tools.repair'), onClick: () => this.cb.onRepair?.(item) });
      acts.push({ label: t('common.showInFolder'), onClick: () => api('app:showInFolder', item.path) });
    } else acts.push({ label: t('player.tryAgain'), primary: true, onClick: () => this.open(item) });
    return acts;
  }

  onError() {
    if (!this.item || !this.video.getAttribute('src')) return;
    const item = this.item;
    const code = this.video.error?.code;
    if (item.path && this.level < 2 && cfg().transcodeUnsupported) {
      const next = this.level + 1;
      const at = this.video.currentTime || 0;
      void this.open(item, { autoplay: true, startAt: at, minLevel: next });
      return;
    }
    this.setLoading(false);
    this.showError(t('player.cannotPlay'), code === 4 ? t('player.unsupported') : (this.video.error?.message || ''), this.errorActions(item));
  }

  cancelPrepare() { if (this.preparing) { api('play:cancel', this.preparing).catch(() => {}); this.preparing = null; } }

  stop() {
    this.openId++;
    this.saveProgress();
    this.cancelPrepare();
    this.endHold();
    this.stopLoops();
    this.releasePreview();
    clearTimeout(this.checkTimer);
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.item = null;
    this.clearMedia();
    this.setState('paused');
    clearTimeout(this.endTimer);
  }

  setState(s) {
    this.root.dataset.state = s;
    const playing = s === 'playing';
    this.reportTransport();
    const swap = (btn, name) => { const svg = icon(name, 'fill'); btn.replaceChild(svg, btn.querySelector('svg')); };
    if (this._playIcon !== playing) {
      this._playIcon = playing;
      swap(this.el.play, playing ? 'pause' : 'play');
      this.el.play.title = this.el.play.ariaLabel = playing ? t('player.pause') : t('player.play');
      swap(this.el.miniPlay, playing ? 'pause' : 'play');
    }
    if (!playing) this.showControls();
    else this.scheduleHide();
  }

  setLoading(v) { this.root.dataset.loading = v ? '1' : '0'; }

  get playing() { return !this.video.paused && !this.video.ended; }

  refreshMode() {
    const mode = this.fs ? 'fullscreen' : this.mini ? 'mini' : this.theater ? 'theater' : 'default';
    this.root.dataset.mode = mode;
    const full = this.el.fsBtn;
    full.replaceChild(icon(this.fs ? 'minimize' : 'maximize'), full.querySelector('svg'));
    this.el.theaterBtn.classList.toggle('on', this.theater && !this.mini);
    this.updateSubStyle();
  }


  toggleChapters(force) {
    const want = force === undefined ? !this.chapOpen : !!force;
    if (want && (this.chapters.length < 2 || this.mini)) return;
    if (want === this.chapOpen) return;
    this.chapOpen = want;
    this.el.chapPanel.classList.toggle('on', want);
    this.el.chapterBtn.classList.toggle('open', want);
    if (want) { this.menu.close(); this.closeCtx(); this.renderChapters(); this.showControls(); } else { this.chapActive = -1; this.scheduleHide(); }
  }

  renderChapters() {
    const now = this.video.currentTime || 0;
    const rows = this.chapters.map((c, i) => h('button', { class: 'ch-row', type: 'button', 'data-i': String(i), onclick: () => { this.video.currentTime = c.start; this.markChapter(c.start); } },
      h('span', { class: 'ch-time' }, fmtTime(c.start)),
      h('span', { class: 'ch-main' }, h('span', { class: 'ch-title' }, c.title || `${t('player.chapters')} ${i + 1}`), h('span', { class: 'ch-dur' }, fmtTime(c.end - c.start))),
      h('i', { class: 'ch-prog' }, h('b'))));
    this.chapList = h('div', { class: 'ch-list' }, rows);
    mount(this.el.chapPanel,
      h('div', { class: 'ch-head' }, icon('list-video', 'sm'), h('span', { class: 'grow' }, t('player.chapters'), h('span', { class: 'cnt' }, ` · ${this.chapters.length}`)),
        h('button', { class: 'zp-b', type: 'button', title: t('common.close'), 'aria-label': t('common.close'), onclick: () => this.toggleChapters(false) }, icon('x', 'sm'))),
      this.chapList);
    this.chapActive = -1;
    this.markChapter(now);
  }

  markChapter(time) {
    if (!this.chapList) return;
    const i = this.chapters.findIndex((c) => time >= c.start && time < c.end);
    const rows = this.chapList.children;
    if (i !== this.chapActive) {
      rows[this.chapActive]?.classList.remove('on');
      this.chapActive = i;
      if (rows[i]) {
        rows[i].classList.add('on');
        // scroll the list, not the page
        const lr = this.chapList.getBoundingClientRect(); const rr = rows[i].getBoundingClientRect();
        if (rr.top < lr.top) this.chapList.scrollTop -= lr.top - rr.top + 6;
        else if (rr.bottom > lr.bottom) this.chapList.scrollTop += rr.bottom - lr.bottom + 6;
      }
    }
    const c = this.chapters[i];
    const bar = rows[i]?.querySelector('.ch-prog b');
    if (c && bar) bar.style.width = `${Math.min(100, ((time - c.start) / (c.end - c.start)) * 100)}%`;
  }

  setMini(v) {
    this.mini = v;
    this.refreshMode();
    if (v) { this.menu.close(); this.closeCtx(); this.toggleChapters(false); }
  }

  // name, picture and buttons for the media card in Windows quick settings and on the lock screen
  async publishMedia(item) {
    const ms = navigator.mediaSession;
    const folder = item.path ? item.path.split(/[\\/]/).at(-2) : '';
    const info = { title: item.name || 'ZahPlayer', artist: folder || 'ZahPlayer' };
    ms.metadata = new MediaMetadata(info);
    try {
      let src = /^https?:/.test(item.thumbnail || '') ? item.thumbnail : null;
      if (item.path) {
        const c = await api('lib:card', item.path);
        if (!c?.thumb) return;
        // Chromium ignores artwork on custom schemes like zah://, so hand it over as a data URL
        const blob = await (await fetch(c.thumb)).blob();
        src = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = () => reject(r.error);
          r.readAsDataURL(blob);
        });
      }
      if (src && this.item === item) ms.metadata = new MediaMetadata({ ...info, artwork: [{ src }] });
    } catch { /* the title alone is fine */ }
  }

  clearMedia() {
    const ms = navigator.mediaSession;
    ms.metadata = null;
    for (const a of ['play', 'pause', 'seekto', 'seekbackward', 'seekforward', 'previoustrack', 'nexttrack']) ms.setActionHandler(a, null);
  }

  // zoom works in full screen only; x and y are the offset of the scaled picture in pixels
  get canZoom() { return this.fs && !!this.item && this.root.dataset.kind === 'video' && this.video.videoWidth > 0; }

  zoomTo(scale, cx, cy, smooth = false) {
    if (!this.canZoom) return;
    const z = this.zoom;
    let s = clamp(scale, 1, 8);
    if (s < z.s && s < 1.02) s = 1; // only on the way out, a slow pinch starts with tiny steps
    const r = this.root.getBoundingClientRect();
    const px = (cx ?? r.left + r.width / 2) - r.left;
    const py = (cy ?? r.top + r.height / 2) - r.top;
    // keep whatever is under the pointer where it is
    z.x = px - (px - z.x) * (s / z.s);
    z.y = py - (py - z.y) * (s / z.s);
    z.s = s;
    this.video.classList.toggle('smooth', smooth);
    this.applyZoom();
    this.showControls();
  }

  panBy(dx, dy) {
    if (this.zoom.s <= 1) return;
    this.zoom.x += dx;
    this.zoom.y += dy;
    this.video.classList.remove('smooth');
    this.applyZoom();
  }

  resetZoom(smooth = false) {
    const was = this.zoom.s > 1;
    this.zoom.s = 1;
    this.video.classList.toggle('smooth', smooth);
    this.applyZoom();
    if (was && smooth) this.showControls();
  }

  applyZoom() {
    const z = this.zoom;
    const v = this.video;
    const on = z.s > 1;
    // the zoom buttons vanish from under the mouse, which never fires mouseleave
    if (!on && this.root.dataset.zoom === '1' && this.el.zoom.matches(':hover')) this.overControls = false;
    this.root.dataset.zoom = on ? '1' : '0';
    if (!on) { z.x = z.y = 0; v.style.transform = ''; return; }
    // stop at the edges of the picture, not at the black bars around it
    const W = this.root.clientWidth; const H = this.root.clientHeight;
    const fit = Math.min(W / (v.videoWidth || W), H / (v.videoHeight || H));
    const limit = (off, box, pic) => {
      const bar = (box - pic) / 2;
      const size = pic * z.s;
      return size <= box ? (box - size) / 2 - bar * z.s : clamp(off, box - (bar + pic) * z.s, -bar * z.s);
    };
    z.x = limit(z.x, W, (v.videoWidth || W) * fit);
    z.y = limit(z.y, H, (v.videoHeight || H) * fit);
    v.style.transform = `translate(${z.x.toFixed(2)}px, ${z.y.toFixed(2)}px) scale(${z.s.toFixed(4)})`;
    this.el.zoomPct.firstChild.textContent = `${Math.round(z.s * 100)}%`;
    this.el.zoomIn.disabled = z.s >= 8;
  }

  reportTransport() {
    this.cb.onTransport?.({ active: !!this.item, playing: this.root.dataset.state === 'playing', hasPrev: !!this.cb.hasPrev?.(), hasNext: !!this.cb.hasNext?.() });
  }

  updateMediaButtons() {
    this.reportTransport();
    if (!this.item) return;
    const ms = navigator.mediaSession;
    const v = this.video;
    ms.setActionHandler('play', () => { v.play().catch(() => {}); });
    ms.setActionHandler('pause', () => v.pause());
    ms.setActionHandler('seekto', (d) => { if (Number.isFinite(d.seekTime)) v.currentTime = d.seekTime; });
    ms.setActionHandler('seekbackward', (d) => this.seekBy(-(d.seekOffset || cfg().skipLong)));
    ms.setActionHandler('seekforward', (d) => this.seekBy(d.seekOffset || cfg().skipLong));
    // a missing handler greys the button out
    ms.setActionHandler('previoustrack', this.cb.hasPrev?.() ? () => this.cb.onPrev?.() : null);
    ms.setActionHandler('nexttrack', this.cb.hasNext?.() ? () => this.cb.onNext?.() : null);
  }

  updateNavButtons() {
    this.updateMediaButtons();
    this.el.prev.disabled = !this.cb.hasPrev?.();
    this.el.next.disabled = !this.cb.hasNext?.();
    this.el.auto.classList.toggle('on', !!cfg().autoplayNext);
    this.el.auto.title = `${t('player.autoplay')}: ${cfg().autoplayNext ? t('common.on') : t('common.off')}`;
    this.el.auto.hidden = !this.cb.hasNext?.();
  }

  async toggleAutoplay() {
    const v = !cfg().autoplayNext;
    await api('settings:set', { player: { autoplayNext: v } });
    this.hud(`${t('player.autoplay')}: ${v ? t('common.on') : t('common.off')}`);
    this.updateNavButtons();
  }

  get duration() { const d = this.video.duration; return Number.isFinite(d) && d > 0 ? d : (this.item?.duration || 0); }

  buildSegments() {
    const dur = this.duration;
    const chapters = this.chapters.length > 1 && dur ? this.chapters : [{ start: 0, end: dur || 1, title: '' }];
    this.segs = chapters.map((c) => {
      const buf = h('div', { class: 'buf' }); const hov = h('div', { class: 'hov' }); const played = h('div', { class: 'played' });
      const seg = h('div', { class: 'zp-seg', style: { flex: `${Math.max(0.001, c.end - c.start)} 1 0` } }, buf, hov, played);
      return { c, seg, buf, hov, played };
    });
    mount(this.el.track, ...this.segs.map((s) => s.seg));
    this.updateTime();
    this.updateBuffered();
    this.paintAb();
    this.paintNotes();
  }

  paintSegs(kind, time) {
    for (const s of this.segs || []) {
      const len = s.c.end - s.c.start;
      const f = len > 0 ? clamp((time - s.c.start) / len, 0, 1) : 0;
      const w = `${(f * 100).toFixed(3)}%`;
      const k = `_${kind}`;
      if (s[k] !== w) { s[k] = w; s[kind].style.width = w; }
    }
  }

  updateTime() {
    const dur = this.duration;
    const t0 = this.scrubbing && this.hoverT !== null ? this.hoverT : this.video.currentTime || 0;
    const cur = fmtTime(t0); const tot = fmtTime(dur);
    if (this.el.cur.textContent !== cur) { this.el.cur.textContent = cur; this.el.progress.setAttribute('aria-valuenow', String(Math.floor(t0))); }
    if (this.el.tot.textContent !== tot) this.el.tot.textContent = tot;
    this.paintSegs('played', t0);
    this.el.knob.style.left = `${dur ? (t0 / dur) * 100 : 0}%`;
    this.el.miniProg.style.width = `${dur ? (t0 / dur) * 100 : 0}%`;
    if (this.holdActive) { const pc = `${dur ? (t0 / dur) * 100 : 0}%`; this.el.holdLine.style.width = pc; this.el.holdPill.style.left = pc; }
    const ch = this.chapters.length > 1 ? this.chapters.find((c) => t0 >= c.start && t0 < c.end) : null;
    this.el.chapterBtn.hidden = !ch;
    if (ch && this.el.chapterTxt.textContent !== (ch.title || '')) this.el.chapterTxt.textContent = ch.title || '';
    if (this.chapOpen) this.markChapter(t0);
    if (this.ab.b !== null && this.ab.a !== null && t0 >= this.ab.b) this.video.currentTime = this.ab.a;
  }

  updateBuffered() {
    const v = this.video; let end = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5) end = Math.max(end, v.buffered.end(i));
    this.paintSegs('buf', end);
  }

  updateHover(e) {
    const dur = this.duration;
    if (this.hoverT === null || !dur) return;
    this.paintHover();
    const r = this.el.progress.getBoundingClientRect();
    const px = clamp(e.clientX - r.left, 0, r.width);
    this.hoverX = px;
    this.layoutPreview();
    const ch = this.chapters.length > 1 ? this.chapters.find((c) => this.hoverT >= c.start && this.hoverT < c.end) : null;
    mount(this.el.pvText, fmtTime(this.hoverT), ch && ch.title ? h('small', null, ch.title) : null);
    this.requestPreview(this.hoverT);
  }

  layoutPreview() {
    if (this.hoverX === undefined) return;
    const w = this.el.progress.clientWidth;
    const half = this.el.preview.offsetWidth / 2 || 90;
    this.el.preview.style.left = `${clamp(this.hoverX, half, w - half)}px`;
  }

  paintHover() { this.paintSegs('hov', this.hoverT ?? 0); }

  scrubTo(time) {
    this.video.currentTime = clamp(time, 0, this.duration);
    this.updateTime();
  }

  requestPreview(time) {
    const it = this.item;
    const canvas = this.el.pvCanvas;
    if (!cfg().hoverPreview || !it?.path || this.root.dataset.kind === 'audio') { this.el.preview.classList.remove('has-img'); return; }
    if (!this.pv) {
      this.pv = document.createElement('video');
      this.pv.muted = true; this.pv.preload = 'auto';
      this.pv.addEventListener('seeked', () => {
        try {
          const ctx = canvas.getContext('2d');
          const vw = this.pv.videoWidth; const vh = this.pv.videoHeight;
          if (!vw) return;
          const sc = Math.min(canvas.width / vw, canvas.height / vh);
          ctx.fillStyle = '#000'; ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(this.pv, (canvas.width - vw * sc) / 2, (canvas.height - vh * sc) / 2, vw * sc, vh * sc);
          this.el.preview.classList.add('has-img');
        } catch { /* canvas unavailable */ }
        this.pvBusy = false;
        if (this.pvQueued !== null && this.pvQueued !== undefined) { const q = this.pvQueued; this.pvQueued = null; this.requestPreview(q); }
      });
    }
    const src = this.video.currentSrc || this.video.src;
    if (this.pv.src !== src) { this.pvBusy = false; this.pvQueued = null; this.pv.src = src; this.el.preview.classList.remove('has-img'); }
    if (this.pvBusy) { this.pvQueued = time; return; }
    if (this.pv.readyState < 1) { this.pvQueued = time; this.pv.addEventListener('loadedmetadata', () => { const q = this.pvQueued; this.pvQueued = null; if (q !== null) this.requestPreview(q); }, { once: true }); return; }
    this.pvBusy = true;
    this.pv.currentTime = time;
  }

  // the preview is a second decoder, no reason to keep it around when nobody is hovering
  releasePreview() {
    clearTimeout(this.pvTimer);
    this.pvBusy = false; this.pvQueued = null;
    this.el.preview.classList.remove('has-img');
    if (this.pv?.getAttribute('src')) { this.pv.removeAttribute('src'); this.pv.load(); }
  }

  stopLoops() { clearInterval(this.saveTimer); clearInterval(this.tickTimer); }

  startLoops() {
    this.stopLoops();
    this.saveTimer = setInterval(() => this.saveProgress(), 5000);
    // timeupdate alone (4 per second) looks jumpy on the seek bar, but it is plenty while the bar is hidden
    this.tickTimer = setInterval(() => {
      this.skipSilence();
      if (this.scrubbing || !this.playing) return;
      if (this.root.dataset.controls === '1' || this.holdActive || this.ab.b !== null) this.updateTime();
    }, 80);
  }

  saveProgress() {
    const it = this.item;
    if (!it?.path || !this.video.duration || !Number.isFinite(this.video.duration)) return;
    if (this.video.currentTime < 1 && !this.video.ended) return;
    const dur = this.video.duration;
    const pos = this.video.ended ? dur : this.video.currentTime;
    it.progress = { pos, dur, watched: pos / dur > 0.92 };
    api('progress:set', it.path, pos, dur).catch(() => {});
  }

  showControls() {
    this.root.dataset.controls = '1';
    this.root.dataset.idle = '0';
    clearTimeout(this.hideTimer);
    this.scheduleHide();
  }

  scheduleHide(ms) {
    clearTimeout(this.hideTimer);
    if (!this.playing) return;
    const delay = ms ?? Math.max(1, cfg().autoHideControls || 3) * 1000;
    this.hideTimer = setTimeout(() => {
      if (!this.playing || this.overControls || this.menu.isOpen || this.chapOpen || this.scrubbing) return;
      this.root.dataset.controls = '0';
      this.root.dataset.idle = '1';
    }, delay);
  }

  perform(action) {
    if (!this.item && !['fullscreen', 'theater'].includes(action)) return false;
    const c = cfg();
    const v = this.video;
    switch (action) {
      case 'playPause': this.togglePlay(); break;
      case 'seekBackShort': this.seekBy(-c.skipShort, { ripple: 'l' }); break;
      case 'seekForwardShort': this.seekBy(c.skipShort, { ripple: 'r' }); break;
      case 'seekBackLong': this.seekBy(-c.skipLong, { ripple: 'l' }); break;
      case 'seekForwardLong': this.seekBy(c.skipLong, { ripple: 'r' }); break;
      case 'frameBack': this.stepFrame(-1); break;
      case 'frameForward': this.stepFrame(1); break;
      case 'speedUp': this.setSpeed(this.nextSpeed(1)); break;
      case 'speedDown': this.setSpeed(this.nextSpeed(-1)); break;
      case 'speedReset': this.setSpeed(1); break;
      case 'seekStart': v.currentTime = 0; this.hud(fmtTime(0)); break;
      case 'seekEnd': v.currentTime = Math.max(0, this.duration - 0.05); break;
      case 'loop': this.toggleLoop(); break;
      case 'abLoop': this.cycleAb(); break;
      case 'nextItem': this.cb.onNext?.(); break;
      case 'prevItem': this.cb.onPrev?.(); break;
      case 'volumeUp': this.setVolume(v.volume + c.volumeStep / 100, true); break;
      case 'volumeDown': this.setVolume(v.volume - c.volumeStep / 100, true); break;
      case 'mute': this.toggleMute(); break;
      case 'fullscreen': void this.toggleFullscreen(); break;
      case 'theater': this.toggleTheater(); break;
      case 'note': this.openNote(); break;
      case 'zoomIn': this.zoomTo(this.zoom.s * 1.25, undefined, undefined, true); break;
      case 'zoomOut': this.zoomTo(this.zoom.s / 1.25, undefined, undefined, true); break;
      case 'zoomReset': this.resetZoom(true); break;
      case 'miniplayer': this.cb.onMiniToggle?.(); break;
      case 'pip': void this.togglePip(); break;
      case 'captions': this.toggleCaptions(); break;
      case 'captionSizeUp': this.changeSubSize(10); break;
      case 'captionSizeDown': this.changeSubSize(-10); break;
      case 'screenshot': void this.screenshot(); break;
      case 'stats': this.toggleStats(); break;
      default:
        if (/^jump\d$/.test(action)) { const n = Number(action.slice(4)); v.currentTime = this.duration * (n / 10); this.hud(`${n * 10}%`); } else return false;
    }
    return true;
  }

  togglePlay() {
    const v = this.video;
    if (v.ended) { v.currentTime = 0; v.play().catch(() => {}); this.flash('play'); return; }
    if (v.paused) { v.play().catch(() => {}); this.flash('play'); } else { v.pause(); this.flash('pause'); }
  }

  flash(name) {
    const f = this.el.flashIcon;
    clear(f).append(icon(name, 'fill'));
    f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  }

  seekBy(delta, { ripple } = {}) {
    const v = this.video;
    const from = v.currentTime;
    const target = clamp(from + delta, 0, this.duration || from + delta);
    v.currentTime = target;
    this.updateTime();
    // quick presses in the same direction add up on screen: 10s, 20s, 30s
    const now = performance.now();
    const run = this.skipRun;
    const goesOn = run && run.id === this.openId && run.fwd === delta > 0 && now - run.at < 1000;
    const total = (goesOn ? run.total : 0) + (target - from);
    this.skipRun = { id: this.openId, fwd: delta > 0, at: now, total };
    const n = Math.abs(Math.round(total * 10) / 10);
    const label = `${n ? (delta > 0 ? '+' : '−') : ''}${n}s`;
    this.hud(label);
    if (ripple) {
      const r = ripple === 'l' ? this.el.rl : this.el.rr;
      r.textContent = label;
      r.classList.remove('go'); void r.offsetWidth; r.classList.add('go');
    }
    this.showControls();
  }

  stepFrame(dir) {
    const v = this.video;
    if (!v.paused) { v.pause(); }
    const fps = this.info?.video?.fps || 30;
    v.currentTime = clamp(v.currentTime + dir / fps, 0, this.duration);
    this.hud(`${dir > 0 ? t('player.frameNext') : t('player.framePrev')}`);
  }

  nextSpeed(dir) {
    const step = cfg().speedStep || 0.25;
    const s = Math.round((this.baseSpeed + dir * step) * 100) / 100;
    return clamp(s, 0.25, 4);
  }

  setSpeed(s, { quiet = false } = {}) {
    s = clamp(Math.round(s * 100) / 100, 0.1, 4);
    this.userSpeed = s;
    this.baseSpeed = s;
    this.speed = s;
    this.video.defaultPlaybackRate = s;
    this.video.playbackRate = s;
    if (!quiet) this.hud(`${t('player.speed')} ${s}×`);
  }

  updateSpeedUi() {
    const r = this.video.playbackRate;
    this.speed = r;
    this.el.speedBadge.hidden = r === 1;
    this.el.speedBadge.textContent = `${r}×`;
    this.menu.refresh();
  }

  // speed-up while Space or the mouse is held
  beginHold() {
    if (this.holdActive || !this.item) return;
    this.holdActive = true;
    this.holdPrev = this.baseSpeed;
    this.video.playbackRate = cfg().holdSpeed || 2;
    if (this.video.paused) this.video.play().catch(() => {});
    mount(this.el.holdPill, h('b', null, iso(`${cfg().holdSpeed || 2}×`)), icon('fast-forward', 'sm'));
    this.root.dataset.hold = '1';
    this.updateTime();
  }

  endHold() {
    if (!this.holdActive) return;
    this.holdActive = false;
    this.video.playbackRate = this.holdPrev || this.baseSpeed;
    delete this.root.dataset.hold;
    this.showControls();
  }

  spaceDown(e) {
    if (e.repeat) return;
    if (!cfg().holdToSpeed) { this.togglePlay(); return; }
    this.spaceHeld = true; this.spaceFired = false;
    clearTimeout(this.spaceTimer);
    this.spaceTimer = setTimeout(() => { if (this.spaceHeld) { this.spaceFired = true; this.beginHold(); } }, cfg().holdDelay || 300);
  }

  spaceUp(silent = false) {
    if (!this.spaceHeld) return;
    this.spaceHeld = false;
    clearTimeout(this.spaceTimer);
    if (this.spaceFired) this.endHold();
    else if (!silent) this.togglePlay();
  }

  toggleLoop() {
    this.loop = !this.loop;
    this.video.loop = this.loop;
    this.hud(`${t('player.loop')}: ${this.loop ? t('common.on') : t('common.off')}`);
    this.menu.refresh();
  }

  cycleAb() {
    const now = this.video.currentTime;
    if (this.ab.a === null) { this.ab.a = now; this.hud(`A · ${fmtTime(now)}`); }
    else if (this.ab.b === null) { this.ab.b = Math.max(now, this.ab.a + 0.5); this.hud(`A–B · ${fmtTime(this.ab.a)} → ${fmtTime(this.ab.b)}`); this.video.currentTime = this.ab.a; }
    else { this.ab = { a: null, b: null }; this.hud(t('player.abOff')); }
    this.paintAb();
  }

  paintAb() {
    const dur = this.duration;
    const set = (el, v) => { el.hidden = v === null || !dur; if (!el.hidden) el.style.left = `${(v / dur) * 100}%`; };
    set(this.el.abA, this.ab.a); set(this.el.abB, this.ab.b);
  }

  /* volume */
  applyVolume() {
    const s = LS.get('zah.vol', { v: (cfg().defaultVolume ?? 100) / 100, m: false });
    this.video.volume = clamp(s.v, 0, 1);
    this.video.muted = !!s.m;
    this.updateVolumeUi();
  }

  // The gain sits between the video and the speakers. The compressor after it keeps loud parts from crackling.
  setBoost(n) {
    this.boost = n;
    if (n > 1 && !this.audio) {
      const remote = /^https?:/.test(this.video.src);
      const ctx = new AudioContext();
      const src = ctx.createMediaElementSource(this.video);
      const gain = ctx.createGain();
      const limit = new DynamicsCompressorNode(ctx, { threshold: -3, knee: 0, ratio: 20, attack: 0.003, release: 0.25 });
      src.connect(gain);
      this.audio = { ctx, gain, limit };
      if (remote) void this.open(this.item, { startAt: this.video.currentTime, autoplay: !this.video.paused });
    }
    if (this.audio) {
      const { ctx, gain, limit } = this.audio;
      gain.gain.value = n;
      gain.disconnect(); limit.disconnect();
      if (n > 1) { gain.connect(limit); limit.connect(ctx.destination); } else gain.connect(ctx.destination);
      if (!this.video.paused) void ctx.resume();
    }
    this.hud(`${t('player.boost')} ${iso(`${Math.round(n * 100)}%`)}`, false, 'volume-2');
    this.menu.refresh();
  }

  async findSilences(item) {
    if (!item?.path) { this.hud(t('player.silenceLocal')); return; }
    if (this.silences) return;
    try {
      const list = await api('play:silences', item.path);
      if (this.item === item) this.silences = list;
    } catch { if (this.item === item) this.hud(t('player.silenceFailed')); }
  }

  toggleSilence() {
    const v = !cfg().skipSilence;
    cfg().skipSilence = v;
    void api('settings:set', { player: { skipSilence: v } });
    this.hud(`${t('player.skipSilence')}: ${v ? t('common.on') : t('common.off')}`);
    if (v) void this.findSilences(this.item);
    this.menu.refresh();
  }

  silenceAt(time) {
    const list = this.silences;
    let lo = 0; let hi = (list?.length || 0) - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (time < list[mid][0]) hi = mid - 1; else if (time >= list[mid][1]) lo = mid + 1; else return list[mid];
    }
    return null;
  }

  skipSilence() {
    const v = this.video;
    if (!this.silences || !cfg().skipSilence || v.paused || v.seeking || this.scrubbing || this.holdActive) return;
    const now = v.currentTime;
    const gap = this.silenceAt(now);
    if (!gap) { this.silenceKept = null; return; }
    // a little air on both sides, so words aren't clipped
    if (gap === this.silenceKept || now < gap[0] + 0.3 || now > gap[1] - 0.6) return;
    this.silenceJump = true;
    v.currentTime = gap[1] - 0.25;
  }

  // someone who seeks into a quiet part wants to see it, so that one is left alone
  keepSilence() {
    if (this.silenceJump) { this.silenceJump = false; return; }
    this.silenceKept = this.silenceAt(this.video.currentTime);
  }

  paintNotes() {
    const dur = this.duration;
    mount(this.el.noteMarks, dur ? notes().map((n) => h('i', { style: { left: `${clamp(n.at / dur, 0, 1) * 100}%` } })) : null);
  }

  // quick note without leaving full screen
  openNote() {
    if (!this.item || !this.el.noteBar.hidden) return;
    const at = this.video.currentTime;
    const resume = !this.video.paused;
    const input = h('input', { type: 'text', dir: 'auto', placeholder: t('notes.placeholder'), spellcheck: 'false', maxlength: '5000' });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && !e.isComposing) { if (input.value.trim()) void addNote(at, input.value); this.closeNote(true); }
      if (e.key === 'Escape') this.closeNote(true);
    });
    mount(this.el.noteBar, h('span', { class: 'at' }, fmtTime(at)), input,
      h('button', { type: 'button', class: 'zp-b', 'aria-label': t('common.cancel'), onclick: () => this.closeNote(true) }, icon('x')));
    this.el.noteBar.hidden = false;
    this.noteResume = resume;
    this.video.pause();
    input.focus();
  }

  closeNote(resume) {
    if (this.el.noteBar.hidden) return;
    this.el.noteBar.hidden = true;
    clear(this.el.noteBar);
    this.root.focus({ preventScroll: true });
    if (resume && this.noteResume) this.video.play().catch(() => {});
  }

  setVolume(v, hud = false) {
    v = clamp(Math.round(v * 100) / 100, 0, 1);
    this.video.volume = v;
    if (v > 0 && this.video.muted) this.video.muted = false;
    LS.set('zah.vol', { v: v || LS.get('zah.vol', { v: 0.5 }).v, m: this.video.muted || v === 0 });
    if (hud) this.hud(`${Math.round(v * 100)}%`, false, v === 0 ? 'volume-x' : v < 0.5 ? 'volume-1' : 'volume-2');
  }

  toggleMute() {
    const v = this.video;
    if (v.muted || v.volume === 0) { v.muted = false; if (v.volume === 0) v.volume = LS.get('zah.vol', { v: 0.5 }).v || 0.5; this.hud(`${Math.round(v.volume * 100)}%`, false, 'volume-2'); }
    else { v.muted = true; this.hud(t('player.muted'), false, 'volume-x'); }
    LS.set('zah.vol', { v: v.volume, m: v.muted });
  }

  updateVolumeUi() {
    const v = this.video;
    const eff = v.muted ? 0 : v.volume;
    this.el.vfill.style.width = `${eff * 100}%`;
    this.el.vknob.style.left = `${eff * 100}%`;
    const name = eff === 0 ? 'volume-x' : eff < 0.5 ? 'volume-1' : 'volume-2';
    if (this._volIcon !== name) { this._volIcon = name; this.el.volBtn.replaceChild(icon(name), this.el.volBtn.querySelector('svg')); }
    this.el.volBtn.title = eff === 0 ? t('player.unmute') + ' (M)' : t('player.mute') + ' (M)';
  }

  /* view modes */
  async toggleFullscreen() {
    if (this.mini) { this.cb.onExpand?.(); return; }
    try {
      if (document.fullscreenElement) await document.exitFullscreen(); else await this.root.requestFullscreen();
    } catch { /* denied */ }
  }

  toggleTheater() {
    if (this.mini) return;
    this.theater = !this.theater;
    LS.set('zah.theater', this.theater);
    this.refreshMode();
    this.cb.onModeChange?.();
  }

  async togglePip() {
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (this.root.dataset.kind !== 'audio') await this.video.requestPictureInPicture();
    } catch { toast({ title: t('player.pipFail'), kind: 'warn' }); }
  }

  async screenshot() {
    const v = this.video;
    if (!v.videoWidth) return;
    try {
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const file = await api('app:saveImage', c.toDataURL('image/png'), `${this.item?.name || 'Screenshot'} ${fmtTime(v.currentTime).replace(/:/g, '-')}`);
      this.hud(t('player.screenshotSaved'), false, 'camera');
      toast({ title: t('player.screenshotSaved'), kind: 'ok', action: { label: t('common.showInFolder'), onClick: () => api('app:showInFolder', file) } });
    } catch { toast({ title: t('player.screenshotFail'), kind: 'err' }); }
  }

  /* sleep timer */
  setSleep(minutes) {
    clearTimeout(this.sleepTimer);
    this.sleepEnd = false;
    this.sleepMinutes = minutes;
    if (minutes === 'end') { this.sleepEnd = true; this.hud(t('player.sleepEnd')); }
    else if (minutes > 0) {
      this.sleepTimer = setTimeout(() => { this.video.pause(); this.sleepMinutes = 0; this.hud(t('player.sleepDone')); this.menu.refresh(); }, minutes * 60000);
      this.hud(t('player.sleepSet', { n: minutes }));
    } else this.hud(t('player.sleepOff'));
    this.menu.refresh();
  }

  updateSubStyle() {
    const w = this.root.clientWidth || 800;
    const scale = (cfg().subtitleSize || 100) / 100;
    const base = this.root.dataset.mode === 'fullscreen' ? Math.min(w * 0.03, 46) : clamp(w * 0.034, 13, 38);
    this.root.style.setProperty('--sub-size', `${Math.round(base * scale)}px`);
    this.root.style.setProperty('--sub-bg', String((cfg().subtitleBackground ?? 50) / 100));
  }

  changeSubSize(delta) {
    const v = clamp((cfg().subtitleSize || 100) + delta, 50, 300);
    void api('settings:set', { player: { subtitleSize: v } });
    cfg().subtitleSize = v;
    this.updateSubStyle();
    this.hud(`${t('player.subSize')} ${v}%`);
  }

  setSubtitleTrack(id, silent = false) {
    for (const tr of this.video.querySelectorAll('track')) tr.remove();
    this.activeSub = null;
    clear(this.el.subs);
    if (id) {
      const s = this.subs.find((x) => x.id === id);
      if (s) {
        const tr = document.createElement('track');
        tr.kind = 'subtitles'; tr.src = s.url; tr.default = false;
        this.video.append(tr);
        tr.track.mode = 'hidden';
        tr.track.addEventListener('cuechange', () => this.renderCues(tr.track));
        this.activeSub = id;
        this.ccPref = s.lang || 'any';
        LS.set('zah.cc', this.ccPref);
      }
    } else if (!silent) { this.ccPref = null; LS.set('zah.cc', null); }
    this.updateSubUi();
  }

  renderCues(track) {
    clear(this.el.subs);
    const cues = [...(track.activeCues || [])];
    for (const c of cues) {
      const text = String(c.text || '').replace(/<[^<>]+>/g, '').replace(/\{\\[^{}]*\}/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      for (const line of text.split(/\n/)) if (line.trim()) this.el.subs.append(h('span', { dir: 'auto' }, line.trim()));
    }
  }

  autoPickSubtitle() {
    if (this.ccPref === null || !this.subs.length) return;
    const ui = state.settings.language === 'auto' ? navigator.language.slice(0, 2) : state.settings.language;
    const pick = this.subs.find((s) => s.lang === this.ccPref) || this.subs.find((s) => s.lang === ui) || this.subs[0];
    if (pick) this.setSubtitleTrack(pick.id, true);
  }

  toggleCaptions() {
    if (!this.subs.length) { this.hud(t('player.noSubs'), false, 'captions'); return; }
    if (this.activeSub) { this.setSubtitleTrack(null); this.hud(`${t('player.captions')}: ${t('common.off')}`, false, 'captions'); }
    else {
      const pick = this.subs.find((s) => s.lang === this.ccPref) || this.subs[0];
      this.setSubtitleTrack(pick.id);
      this.hud(`${t('player.captions')}: ${this.subLabel(pick)}`, false, 'captions');
    }
  }

  subLabel(s, i = 0) {
    const name = langName(s.lang);
    const extra = s.label && s.label !== s.lang && !/^[a-z]{2,3}$/i.test(s.label) ? s.label : '';
    return [name || (t('player.subtitle') + ' ' + (i + 1)), extra && extra !== name ? `(${extra})` : ''].filter(Boolean).join(' ');
  }

  updateSubUi() {
    this.el.cc.classList.toggle('on', !!this.activeSub);
    this.el.cc.disabled = false;
    bus.emit('player:subs');
    this.el.cc.style.opacity = this.subs.length ? '' : '.45';
    this.menu.refresh();
  }

  async addSubtitleFile() {
    const files = await api('app:pickFiles', { multiple: false, filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt', 'ass', 'ssa'] }] });
    if (!files.length) return;
    try {
      const s = await api('play:subtitleFile', files[0]);
      this.subs.push(s);
      this.setSubtitleTrack(s.id);
    } catch { toast({ title: t('player.subFail'), kind: 'err' }); }
  }

  onEnded() {
    this.setState('paused');
    this.saveProgress();
    this.showControls();
    if (this.sleepEnd) { this.sleepEnd = false; this.sleepMinutes = 0; this.hud(t('player.sleepDone')); return; }
    const hasNext = this.cb.hasNext?.();
    const nextItem = this.cb.peekNext?.();
    clear(this.el.endActs);
    const replay = h('button', { class: 'btn', onclick: () => { this.hideEnd(); this.video.currentTime = 0; this.video.play(); } }, icon('rotate-ccw', 'sm'), t('player.replay'));
    if (hasNext && cfg().autoplayNext && !this.mini) {
      mount(this.el.endNext, h('small', null, t('player.upNext')), h('b', null, nextItem?.name || ''));
      this.el.count.hidden = false;
      this.el.endActs.append(h('button', { class: 'btn primary', onclick: () => { this.hideEnd(); this.cb.onNext?.(); } }, icon('skip-forward', 'sm'), t('player.playNow')),
        h('button', { class: 'btn ghost', onclick: () => this.hideEnd(true) }, t('common.cancel')), replay);
      this.el.end.classList.add('on');
      this.el.countFg.classList.remove('run'); void this.el.countFg.getBoundingClientRect(); this.el.countFg.classList.add('run');
      this.endTimer = setTimeout(() => { this.hideEnd(); this.cb.onNext?.(); }, 5000);
    } else if (hasNext && this.mini) {
      this.cb.onNext?.();
    } else {
      mount(this.el.endNext);
      this.el.count.hidden = true;
      this.el.endActs.append(replay);
      this.el.end.classList.add('on');
    }
    this.cb.onEnded?.();
  }

  hideEnd(keepOverlay = false) {
    clearTimeout(this.endTimer);
    this.el.countFg.classList.remove('run');
    if (keepOverlay) { this.el.count.hidden = true; mount(this.el.endNext); clear(this.el.endActs).append(h('button', { class: 'btn', onclick: () => { this.hideEnd(); this.video.currentTime = 0; this.video.play(); } }, icon('rotate-ccw', 'sm'), t('player.replay'))); return; }
    this.el.end.classList.remove('on');
  }

  hud(content, sticky = false, ic = null) {
    const el = this.el.hud;
    mount(el, ic ? icon(ic, 'sm') : null, content);
    el.classList.add('on');
    el.classList.toggle('sticky', sticky);
    clearTimeout(this.hudTimer);
    if (!sticky) this.hudTimer = setTimeout(() => el.classList.remove('on'), 1000);
  }

  showCover({ title, text = '', busy = false, fraction = 0, acts = [], error = false }) {
    const el = this.el;
    el.coverTitle.textContent = title;
    el.coverText.textContent = text;
    el.coverText.hidden = !text;
    el.coverBar.hidden = !busy;
    el.coverBar.firstChild.style.width = `${Math.round(fraction * 100)}%`;
    mount(el.coverIcon, busy ? icon('loader-circle', 'big spin') : icon(error ? 'triangle-alert' : 'info', 'big'));
    mount(el.coverActs, ...acts.map((a) => h('button', { class: `btn ${a.primary ? 'primary' : 'ghost'}`, onclick: a.onClick }, a.label)));
    el.overlay.classList.add('on');
    this.setLoading(false);
  }

  showError(title, text, acts) { this.showCover({ title, text, acts, error: true }); }
  hideCover() { this.el.overlay.classList.remove('on'); }

  openCtx(e) {
    const ctx = this.el.ctx;
    const it = this.item;
    if (!it) return;
    const row = (ic, label, fn, kbd) => h('button', { class: 'zp-mi', type: 'button', onclick: () => { this.closeCtx(); fn(); } }, icon(ic), h('span', { class: 'lab' }, label), kbd ? h('span', { class: 'val' }, kbd) : null);
    mount(ctx,
      row('repeat', `${t('player.loop')}${this.loop ? ' ✓' : ''}`, () => this.toggleLoop(), 'R'),
      row('camera', t('player.screenshot'), () => this.screenshot()),
      row('activity', t('player.stats'), () => this.toggleStats()),
      it.path ? row('folder-open', t('common.showInFolder'), () => api('app:showInFolder', it.path)) : null,
      row('copy', it.path ? t('player.copyPath') : t('player.copyUrl'), async () => { await api('app:writeClipboard', it.path || it.sourceUrl || it.url); toast({ title: t('common.copied'), kind: 'ok', timeout: 1800 }); }));
    const r = this.root.getBoundingClientRect();
    ctx.classList.add('on');
    const x = clamp(e.clientX - r.left, 8, r.width - ctx.offsetWidth - 8);
    const y = clamp(e.clientY - r.top, 8, r.height - ctx.offsetHeight - 8);
    ctx.style.left = `${x}px`; ctx.style.top = `${y}px`;
  }

  closeCtx() { this.el.ctx.classList.remove('on'); }

  toggleStats() {
    const el = this.el.stats;
    el.classList.toggle('on');
    clearInterval(this.statsTimer);
    if (!el.classList.contains('on')) return;
    const upd = () => {
      const v = this.video; const q = v.getVideoPlaybackQuality?.() || {};
      let buf = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) buf = v.buffered.end(i) - v.currentTime;
      const i = this.info;
      const rows = [
        [t('stats.source'), this.item?.path ? basename(this.item.path) : (this.item?.url || '').slice(0, 40)],
        [t('stats.mode'), [t('stats.direct'), t('stats.remux'), t('stats.transcode')][this.level]],
        [t('stats.container'), i?.container?.split(',')[0] || '—'],
        [t('stats.video'), i?.video ? `${i.video.codec} ${i.video.profile || ''}`.trim() : '—'],
        [t('stats.audio'), i?.audio?.[this.audioTrack] ? `${i.audio[this.audioTrack].codec} ${i.audio[this.audioTrack].channels || ''}ch` : '—'],
        [t('stats.resolution'), v.videoWidth ? `${v.videoWidth}×${v.videoHeight}@${i?.video?.fps ? Math.round(i.video.fps) : '?'}` : '—'],
        [t('stats.viewport'), `${this.root.clientWidth}×${this.root.clientHeight}`],
        [t('stats.dropped'), `${q.droppedVideoFrames ?? 0} / ${q.totalVideoFrames ?? 0}`],
        [t('stats.buffer'), `${buf.toFixed(1)} s`],
        [t('stats.bitrate'), fmtBitrate(i?.bitrate)],
        [t('stats.size'), i?.size ? fmtBytes(i.size) : '—'],
        [t('stats.speed'), `${v.playbackRate}×`],
      ];
      mount(el, ...rows.map(([k, val]) => h('div', null, h('span', null, k), h('span', null, val))));
    };
    upd();
    this.statsTimer = setInterval(upd, 500);
  }
}
