import { h, icon, mount, fmtBytes, fmtBitrate, fmtTime } from '../util.js';
import { t, langName } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { videoRow } from '../components.js';
import { playIndex, currentItem, setShuffle, setLoopAll } from '../playback.js';
import { switchEl } from '../ui.js';
import { navigate } from '../shell.js';
import { studyPanel } from './study.js';
import { descriptionBox } from './description.js';

export async function watchView(root, _route, { player }) {
  const slot = h('div', { class: 'player-slot' });
  const info = h('div', { class: 'watch-info' });
  const queue = h('aside', { class: 'watch-queue' });
  const study = studyPanel(player);
  const desc = descriptionBox(player);
  const details = h('div', { class: 'watch-info' });
  const layout = h('div', { class: 'watch' }, h('div', { class: 'watch-main' }, slot, info, desc.el, study.el, details), queue);
  mount(root, layout);
  player.mount(slot);
  player.setMini(false);
  player.root.focus({ preventScroll: true });

  const applyMode = () => { layout.classList.toggle('theater', player.theater); };
  applyMode();

  const renderInfo = () => {
    const it = currentItem();
    if (!it) return;
    const i = player.info;
    const chips = [];
    if (i?.video) {
      chips.push(h('span', { class: 'chip accent' }, `${i.video.width}×${i.video.height}`));
      chips.push(h('span', { class: 'chip' }, String(i.video.codec).toUpperCase()));
      if (i.video.fps) chips.push(h('span', { class: 'chip' }, `${Math.round(i.video.fps)} fps`));
    }
    if (i?.audio?.[0]) chips.push(h('span', { class: 'chip' }, String(i.audio[0].codec).toUpperCase()));
    if (i) chips.push(h('span', { class: 'chip' }, fmtBytes(i.size)));
    if (i?.duration) chips.push(h('span', { class: 'chip' }, fmtTime(i.duration)));
    if (player.level === 1) chips.push(h('span', { class: 'chip warn' }, t('stats.remux')));
    if (player.level === 2) chips.push(h('span', { class: 'chip warn' }, t('stats.transcode')));
    if (it.stream) chips.push(h('span', { class: 'chip accent' }, t('watch.streaming')));

    const go = (tab) => navigate(`#/tools/${tab}?file=${encodeURIComponent(it.path)}`);
    const acts = it.path ? [
      h('button', { class: 'btn sm', onclick: () => api('app:showInFolder', it.path) }, icon('folder-open', 'sm'), t('common.showInFolder')),
      h('button', { class: 'btn sm', onclick: () => go('repair') }, icon('wand-sparkles', 'sm'), t('tools.repair')),
      h('button', { class: 'btn sm', onclick: () => go('compress') }, icon('shrink', 'sm'), t('tools.compress')),
      h('button', { class: 'btn sm', onclick: () => go('convert') }, icon('refresh-cw', 'sm'), t('tools.convert')),
      h('button', { class: 'btn sm', onclick: () => go('trim') }, icon('scissors', 'sm'), t('tools.trim')),
    ] : [it.sourceUrl ? h('button', { class: 'btn sm primary', onclick: () => import('../dialogs/download.js').then((m) => m.openDownloadDialog(it.sourceUrl)) }, icon('download', 'sm'), t('dl.download')) : null];

    const rows = [];
    if (i) {
      const add = (k, v) => v && rows.push(h('div', { class: 'kv' }, h('span', null, k), h('span', null, v)));
      add(t('stats.container'), i.containerLong || i.container);
      add(t('stats.video'), i.video ? `${i.video.codec} ${i.video.profile || ''} · ${i.video.pixFmt || ''}`.trim() : '');
      add(t('stats.bitrate'), fmtBitrate(i.bitrate));
      i.audio.forEach((a, n) => add(`${t('stats.audio')} ${i.audio.length > 1 ? n + 1 : ''}`.trim(), `${a.codec} · ${a.channels || '?'}ch · ${a.sampleRate ? Math.round(a.sampleRate / 1000) + ' kHz' : ''}${langName(a.lang) ? ' · ' + langName(a.lang) : ''}`));
      if (i.subtitles.length) add(t('player.captions'), i.subtitles.map((s) => langName(s.lang) || s.codec).join(', '));
      if (i.path) add(t('watch.file'), i.path);
    }
    mount(info,
      h('h1', { dir: 'auto', class: 'watch-title' }, it.name),
      desc.channel,
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '10px' } }, chips),
      h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap', marginTop: '16px' } }, acts));
    mount(details,
      rows.length ? h('div', { class: 'panel details' }, h('h3', { style: { marginBottom: '10px' } }, t('watch.details')), ...rows) : null);
  };

  let listEl = null; let listItems = null; let listCur = -1;
  const makeRow = (item, i, cur) => videoRow(item, i, { current: i === cur, showMore: false, onPlay: (_it, idx) => playIndex(idx) });

  const renderQueue = () => {
    const q = state.queue;
    const cur = q.index;
    const sw = switchEl({ checked: !!state.settings.player.autoplayNext, onChange: (v) => api('settings:set', { player: { autoplayNext: v } }).then(() => player.updateNavButtons()) });
    const head = h('div', { class: 'q-head' },
      h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'q-title', dir: 'auto' }, q.title || t('watch.queue')), h('div', { class: 'faint', style: { fontSize: '12.5px' } }, q.items.length > 1 ? `${cur + 1} / ${q.items.length}` : t('library.videosCount', { n: q.items.length }))),
        h('button', { class: `ibtn sm ${q.shuffle ? 'on' : ''}`, title: t('library.shuffle'), 'aria-label': t('library.shuffle'), onclick: () => { setShuffle(!q.shuffle); } }, icon('shuffle', 'sm')),
        h('button', { class: `ibtn sm ${q.loop === 'all' ? 'on' : ''}`, title: t('watch.repeatAll'), 'aria-label': t('watch.repeatAll'), onclick: () => setLoopAll(q.loop !== 'all') }, icon('repeat', 'sm'))),
      h('label', { class: 'row', style: { gap: '10px', marginTop: '10px', cursor: 'pointer', fontSize: '13px' } }, sw, t('player.autoplay')));
    if (listItems === q.items && queue.firstChild) {
      // same list: swap the header and the two rows that changed, a long playlist is slow to rebuild
      queue.firstChild.replaceWith(head);
      for (const i of new Set([listCur, cur])) listEl.children[i]?.replaceWith(makeRow(q.items[i], i, cur));
    } else {
      listEl = h('div', { class: 'q-list' }, q.items.map((item, i) => makeRow(item, i, cur)));
      mount(queue, q.items.length > 1 ? head : null, q.items.length > 1 ? listEl : null);
    }
    const moved = listItems !== q.items || listCur !== cur;
    listItems = q.items; listCur = cur;
    queue.hidden = q.items.length <= 1;
    layout.classList.toggle('solo', q.items.length <= 1);
    if (moved) requestAnimationFrame(() => listEl.querySelector('.current')?.scrollIntoView({ block: 'nearest' }));
  };

  const refresh = () => { renderInfo(); void desc.refresh(currentItem()); study.refresh(); renderQueue(); player.updateNavButtons(); };
  refresh();
  const offs = [bus.on('queue:changed', refresh), bus.on('player:mode', applyMode)];
  return () => { study.dispose(); desc.dispose(); offs.forEach((f) => f()); };
}
