import { h, icon, mount, fmtTime, iso } from '../util.js';
import { t, langName } from '../i18n.js';
import { state } from '../bus.js';
import { api } from '../api.js';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3, 4];
const BOOST = [1, 1.5, 2, 3];
const SLEEP = [0, 15, 30, 45, 60, 'end'];

// settings gear menu
export class PlayerMenu {
  constructor(player) {
    this.p = player;
    this.el = player.el.menu;
    this.cur = 'root';
    this.isOpen = false;
    this.el.addEventListener('click', (e) => e.stopPropagation());
    this.el.addEventListener('input', () => { this.sliding = true; });
    this.el.addEventListener('change', () => { this.sliding = false; });
    this.el.addEventListener('dblclick', (e) => e.stopPropagation());
    this.el.addEventListener('contextmenu', (e) => e.stopPropagation());
  }

  toggle() { this.isOpen ? this.close() : this.open('root'); }

  open(panel = 'root') {
    this.cur = panel;
    this.isOpen = true;
    this.el.classList.add('on');
    this.p.el.gear.classList.add('open');
    this.p.showControls();
    this.render();
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.sliding = false;
    this.el.classList.remove('on');
    this.p.el.gear.classList.remove('open');
    this.p.scheduleHide();
  }

  // rebuilding the menu would yank a slider out from under the mouse
  refresh() { if (this.isOpen && !this.sliding) this.render(); }

  go(panel) { this.cur = panel; this.render(); }

  render() {
    const panel = this.panels()[this.cur] || this.panels().root;
    const nodes = [];
    if (this.cur !== 'root') {
      nodes.push(h('div', { class: 'zp-mh', onclick: () => this.go(panel.back || 'root') }, icon('chevron-left', 'flip'), panel.title));
    }
    nodes.push(...panel.items);
    mount(this.el, ...nodes);
    this.el.scrollTop = 0;
  }

  row({ ic, label, value, next, onClick, checked, disabled }) {
    const click = () => { if (disabled) return; if (next) this.go(next); else onClick?.(); };
    return h('button', { class: `zp-mi ${checked ? 'sel' : ''}`, type: 'button', onclick: click, style: disabled ? { opacity: '.6', cursor: 'default' } : null },
      ic ? icon(ic) : h('span', { class: 'ck-slot' }, checked ? icon('check', 'ck') : null),
      h('span', { class: 'lab' }, label),
      value !== undefined ? h('span', { class: 'val' }, value, next ? icon('chevron-right', 'sm flip') : null) : null);
  }

  panels() {
    const p = this.p;
    const info = p.info;
    const speedLabel = p.baseSpeed === 1 ? t('player.normal') : `${p.baseSpeed}×`;
    const subName = p.activeSub ? p.subLabel(p.subs.find((s) => s.id === p.activeSub) || {}) : t('common.off');
    const root = [];
    root.push(this.row({ ic: 'subtitles', label: t('player.captions'), value: subName, next: 'subtitles' }));
    root.push(this.row({ ic: 'gauge', label: t('player.speed'), value: speedLabel, next: 'speed' }));
    if (p.item?.qualityOptions?.length) {
      root.push(this.row({ ic: 'sparkles', label: t('player.quality'), value: p.item.qualityLabel || t('player.auto'), next: 'quality' }));
    } else if (info?.video) {
      const modes = [t('stats.direct'), t('stats.remux'), t('stats.transcode')];
      root.push(this.row({ ic: 'sparkles', label: t('player.quality'), value: `${info.video.height}p · ${modes[p.level]}`, disabled: true }));
    }
    if (info && info.audio.length > 1) root.push(this.row({ ic: 'audio-lines', label: t('player.audioTrack'), value: this.audioLabel(p.audioTrack), next: 'audio' }));
    if (p.chapters.length > 1) root.push(this.row({ ic: 'list-video', label: t('player.chapters'), value: p.chapters.length, onClick: () => { this.close(); p.toggleChapters(true); } }));
    root.push(this.row({ ic: 'timer', label: t('player.sleep'), value: p.sleepMinutes ? (p.sleepMinutes === 'end' ? t('player.sleepEndShort') : `${p.sleepMinutes} ${t('common.min')}`) : t('common.off'), next: 'sleep' }));
    root.push(this.row({ ic: 'volume-2', label: t('player.boost'), value: iso(`${p.boost * 100}%`), next: 'boost' }));
    if (p.item?.path) root.push(this.row({ ic: 'chevrons-right', label: t('player.skipSilence'), value: state.settings.player.skipSilence ? t('common.on') : t('common.off'), onClick: () => p.toggleSilence() }));
    root.push(this.row({ ic: 'pencil', label: t('sc.note'), onClick: () => { this.close(); p.openNote(); } }));
    root.push(this.row({ ic: 'repeat', label: t('player.loop'), value: p.loop ? t('common.on') : t('common.off'), onClick: () => p.toggleLoop() }));

    return {
      root: { items: root },
      subtitles: { title: t('player.captions'), items: this.subtitleItems() },
      speed: { title: t('player.speed'), items: this.speedItems() },
      quality: { title: t('player.quality'), items: this.qualityItems() },
      audio: { title: t('player.audioTrack'), items: this.audioItems() },
      chapters: { title: t('player.chapters'), items: this.chapterItems() },
      boost: { title: t('player.boost'), items: BOOST.map((n) => this.row({ label: iso(`${n * 100}%`), checked: p.boost === n, onClick: () => { p.setBoost(n); this.go('root'); } })) },
      sleep: { title: t('player.sleep'), items: SLEEP.map((m) => this.row({ label: m === 0 ? t('common.off') : m === 'end' ? t('player.sleepEndShort') : `${m} ${t('common.min')}`, checked: (p.sleepMinutes || 0) === m, onClick: () => { p.setSleep(m); this.go('root'); } })) },
    };
  }

  audioLabel(n) {
    const a = this.p.info?.audio?.[n];
    if (!a) return '';
    return [langName(a.lang) || `${t('player.track')} ${n + 1}`, a.title && a.title !== langName(a.lang) ? `(${a.title})` : '', `${a.codec}${a.channels ? ' ' + a.channels + 'ch' : ''}`].filter(Boolean).join(' ');
  }

  audioItems() {
    const p = this.p;
    return (p.info?.audio || []).map((a, i) => this.row({
      label: this.audioLabel(i), checked: i === p.audioTrack,
      onClick: () => { if (i === p.audioTrack) return; p.audioTrack = i; const at = p.video.currentTime; p.open(p.item, { startAt: at, keepAudioTrack: true }); this.close(); },
    }));
  }

  chapterItems() {
    const p = this.p;
    const now = p.video.currentTime;
    return p.chapters.map((c) => this.row({
      label: c.title || fmtTime(c.start), value: fmtTime(c.start), checked: now >= c.start && now < c.end,
      onClick: () => { p.video.currentTime = c.start; this.close(); },
    }));
  }

  qualityItems() {
    const p = this.p;
    return (p.item?.qualityOptions || []).map((q) => this.row({ label: q.label, checked: q.value === p.item.quality, onClick: () => { this.close(); p.item.onQuality?.(q.value); } }));
  }

  speedItems() {
    const p = this.p;
    const items = SPEEDS.map((s) => this.row({ label: s === 1 ? t('player.normal') : `${s}×`, checked: p.baseSpeed === s, onClick: () => { p.setSpeed(s, { quiet: true }); this.go('root'); } }));
    const val = h('span', { class: 'rv' }, `${p.baseSpeed}×`);
    const slider = h('input', { type: 'range', min: '0.25', max: '4', step: '0.05', value: String(p.baseSpeed) });
    slider.addEventListener('input', () => { p.setSpeed(Number(slider.value), { quiet: true }); val.textContent = `${p.baseSpeed}×`; });
    slider.addEventListener('change', () => { this.sliding = false; this.render(); });
    items.push(h('div', { class: 'zp-msl' }, icon('gauge', 'sm'), slider, val));
    return items;
  }

  subtitleItems() {
    const p = this.p;
    const items = [this.row({ label: t('common.off'), checked: !p.activeSub, onClick: () => { p.setSubtitleTrack(null); this.go('root'); } })];
    p.subs.forEach((s, i) => items.push(this.row({ label: p.subLabel(s, i), value: s.external ? t('player.external') : '', checked: p.activeSub === s.id, onClick: () => { p.setSubtitleTrack(s.id); this.go('root'); } })));
    items.push(this.row({ ic: 'file-plus', label: t('player.addSubtitle'), onClick: () => { this.close(); p.addSubtitleFile(); } }));
    const sz = h('input', { type: 'range', min: '50', max: '300', step: '10', value: String(state.settings.player.subtitleSize || 100) });
    const szv = h('span', { class: 'rv' }, `${sz.value}%`);
    sz.addEventListener('input', () => { state.settings.player.subtitleSize = Number(sz.value); szv.textContent = `${sz.value}%`; p.updateSubStyle(); });
    sz.addEventListener('change', () => api('settings:set', { player: { subtitleSize: Number(sz.value) } }));
    const bg = h('input', { type: 'range', min: '0', max: '100', step: '5', value: String(state.settings.player.subtitleBackground ?? 50) });
    const bgv = h('span', { class: 'rv' }, `${bg.value}%`);
    bg.addEventListener('input', () => { state.settings.player.subtitleBackground = Number(bg.value); bgv.textContent = `${bg.value}%`; p.updateSubStyle(); });
    bg.addEventListener('change', () => api('settings:set', { player: { subtitleBackground: Number(bg.value) } }));
    items.push(h('div', { class: 'zp-mi', style: { height: 'auto', paddingBlock: '6px 0', opacity: '.8', cursor: 'default' } }, icon('type', 'sm'), h('span', { class: 'lab' }, t('player.subSize'))));
    items.push(h('div', { class: 'zp-msl' }, sz, szv));
    items.push(h('div', { class: 'zp-mi', style: { height: 'auto', paddingBlock: '2px 0', opacity: '.8', cursor: 'default' } }, icon('layers', 'sm'), h('span', { class: 'lab' }, t('player.subBg'))));
    items.push(h('div', { class: 'zp-msl' }, bg, bgv));
    return items;
  }
}
