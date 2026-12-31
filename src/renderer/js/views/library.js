import { h, icon, mount, fmtBytes, dirname } from '../util.js';
import { t, fmtDurationLong } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { videoCard, playlistCard, videoRow, emptyState, playlistMenu, thumb } from '../components.js';
import { playQueue, playInContext, openPaths } from '../playback.js';
import { navigate } from '../shell.js';
import { toast, promptDialog, selectEl, menuFor } from '../ui.js';
import { pasteLinkDialog } from './home.js';
import { downloadMissing } from '../dialogs/missing.js';

export async function libraryView(root) {
  const view = h('div', { class: 'view' });
  mount(root, view);
  let sort = state.settings.ui.librarySort || 'name';
  let alive = true;

  const render = () => {
    if (!alive) return;
    const pls = [...state.library.playlists];
    if (sort === 'date') pls.sort((a, b) => b.mtime - a.mtime);
    else if (sort === 'size') pls.sort((a, b) => b.size - a.size);
    else if (sort === 'count') pls.sort((a, b) => b.count - a.count);
    else pls.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const singles = [...state.library.singles];
    if (sort === 'date') singles.sort((a, b) => b.mtime - a.mtime);
    else if (sort === 'size') singles.sort((a, b) => b.size - a.size);
    else singles.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const sel = selectEl([{ value: 'name', label: t('sort.name') }, { value: 'date', label: t('sort.date') }, { value: 'size', label: t('sort.size') }, { value: 'count', label: t('sort.count') }], sort, (v) => { sort = v; void api('settings:set', { ui: { librarySort: v === 'count' ? 'name' : v } }); render(); });
    sel.style.width = '170px';
    const head = h('div', { class: 'view-head' },
      h('div', null, h('h1', null, t('nav.library')), h('div', { class: 'sub' }, [singles.length ? t('library.videosCount', { n: singles.length }) : null, t('library.subtitle', { n: pls.length })].filter(Boolean).join(' · '))),
      h('div', { class: 'row', style: { flexWrap: 'wrap' } }, sel,
        h('button', { class: 'btn', onclick: async () => {
          const name = await promptDialog({ title: t('library.newPlaylist'), label: t('library.playlistName'), confirmLabel: t('common.create') });
          if (name) { const p = await api('lib:createPlaylist', name); bus.emit('library:changed'); navigate(`#/playlist/${encodeURIComponent(p)}`); }
        } }, icon('folder-plus', 'sm'), t('library.newPlaylist')),
        h('button', { class: 'btn', onclick: async () => {
          const dir = await api('app:pickFolder');
          if (dir && !state.settings.libraryRoots.includes(dir)) await api('settings:set', { libraryRoots: [...state.settings.libraryRoots, dir] });
        } }, icon('folder-open', 'sm'), t('library.addFolder'))));
    if (!pls.length && !singles.length) {
      mount(view, head, emptyState({ ic: 'folder', title: t('library.emptyTitle'), text: t('library.emptyText'), actions: [h('button', { class: 'btn primary', onclick: pasteLinkDialog }, icon('link', 'sm'), t('home.pasteLink'))] }));
      return;
    }
    const plGrid = h('div', { class: 'grid' }, pls.map((p) => playlistCard(p, { onOpen: (pl) => navigate(`#/playlist/${encodeURIComponent(pl.path)}`) })));
    if (!singles.length) { mount(view, head, plGrid); return; }
    const section = (title, grid) => h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, title)), grid);
    mount(view, head,
      pls.length ? section(t('nav.playlists'), plGrid) : null,
      section(t('library.singles'), h('div', { class: 'grid' }, singles.map((it) => videoCard(it, { onPlay: (i) => playInContext(i.path, i.playlistPath), onChanged: () => bus.emit('library:changed') })))));
  };
  render();
  const off = bus.on('library:refreshed', render);
  return () => { alive = false; off(); };
}

export async function playlistView(root, route) {
  const dir = decodeURIComponent(route.arg || '');
  const view = h('div', { class: 'view' });
  mount(root, view);
  let alive = true;
  let sort = state.settings.ui.librarySort === 'date' ? 'date' : 'name';

  const render = async () => {
    let data;
    try { data = await api('lib:list', dir, sort); } catch { navigate('#/library'); return; }
    if (!alive) return;
    const items = data.items;
    const total = items.reduce((a, i) => a + (i.duration || 0), 0);
    const size = items.reduce((a, i) => a + i.size, 0);
    const pl = { path: dir, name: data.name, count: items.length };
    const playAll = (shuffle) => playQueue(items, shuffle ? Math.floor(Math.random() * items.length) : 0, { title: data.name, source: dir }).then(async () => {
      if (shuffle) { const { setShuffle } = await import('../playback.js'); setShuffle(true); }
    });

    const cover = items[0] ? thumb({ ...items[0], progress: null }, { badge: false, play: false }) : h('div', { class: 'thumb' }, h('div', { class: 'ph' }, icon('folder')));
    const more = h('button', { class: 'ibtn', 'aria-label': t('common.more'), onclick: () => menuFor(more, [
      ...playlistMenu(pl, { onChanged: () => navigate('#/library') }),
    ]) }, icon('ellipsis-vertical'));

    const side = h('aside', { class: 'pl-side' },
      cover,
      h('h1', { dir: 'auto', style: { marginTop: '16px', fontSize: '22px' } }, data.name),
      h('div', { class: 'muted', style: { marginTop: '6px' } }, [t('library.videosCount', { n: items.length }), total ? fmtDurationLong(total) : null, fmtBytes(size)].filter(Boolean).join(' · ')),
      items.length ? h('div', { class: 'row', style: { marginTop: '8px', gap: '8px', flexWrap: 'wrap' } }, h('span', { class: 'chip ok' }, icon('circle-check', 'sm'), t('history.plFinished', { a: String(items.filter((i) => i.progress?.watched).length), b: String(items.length) })), items.some((i) => i.progress && !i.progress.watched && i.progress.pos >= 3) ? h('span', { class: 'chip accent' }, icon('play', 'sm fill'), t('history.plInProgress', { n: String(items.filter((i) => i.progress && !i.progress.watched && i.progress.pos >= 3).length) })) : null) : null,
      h('div', { class: 'faint mono', style: { marginTop: '6px', wordBreak: 'break-all', direction: 'ltr', textAlign: 'start' } }, dir),
      h('div', { class: 'row', style: { marginTop: '18px', flexWrap: 'wrap' } },
        h('button', { class: 'btn primary', disabled: !items.length, onclick: () => playAll(false) }, icon('play', 'sm fill'), t('library.playAll')),
        h('button', { class: 'btn', disabled: !items.length, onclick: () => playAll(true) }, icon('shuffle', 'sm'), t('library.shuffle')),
        more),
      h('div', { class: 'row', style: { marginTop: '10px', flexWrap: 'wrap' } },
        h('button', { class: 'btn sm ghost', onclick: () => api('app:showInFolder', dir) }, icon('folder-open', 'sm'), t('common.showInFolder')),
        h('button', { class: 'btn sm ghost', onclick: () => downloadMissing(dir) }, icon('download', 'sm'), t('missing.button')),
        h('button', { class: 'btn sm ghost', onclick: async () => {
          const files = await api('app:pickFiles');
          if (!files.length) return;
          const kill = toast({ title: t('library.copying'), timeout: 0 });
          try { await api('lib:addFiles', dir, files, false); } catch (e) { toast({ title: t('common.error'), text: e.message, kind: 'err' }); return; } finally { kill(); }
          toast({ title: t('library.filesAdded', { n: files.length }), kind: 'ok' });
          void render(); bus.emit('library:changed');
        } }, icon('file-plus', 'sm'), t('library.addFiles'))));

    const sel = selectEl([{ value: 'name', label: t('sort.name') }, { value: 'date', label: t('sort.date') }, { value: 'size', label: t('sort.size') }, { value: 'duration', label: t('sort.duration') }], sort, (v) => { sort = v; void render(); });
    sel.style.width = '170px';
    const list = items.length
      ? h('div', { class: 'col', style: { gap: '2px' } }, items.map((it, i) => videoRow(it, i, { onPlay: (_item, idx) => playQueue(items, idx, { title: data.name, source: dir }), onChanged: () => { void render(); bus.emit('library:changed'); } })))
      : emptyState({ ic: 'film', title: t('library.emptyPlaylist'), text: t('library.emptyPlaylistText'), actions: [h('button', { class: 'btn primary', onclick: pasteLinkDialog }, icon('link', 'sm'), t('home.pasteLink'))] });

    mount(view, h('div', { class: 'pl-layout' }, side, h('div', { style: { minWidth: 0 } }, h('div', { class: 'row', style: { justifyContent: 'space-between', marginBottom: '8px' } }, h('div', { class: 'muted' }, t('library.sortBy')), sel), list)));
  };
  await render();
  const off = bus.on('library:refreshed', render);
  return () => { alive = false; off(); };
}

export async function searchView(root, route) {
  const q = decodeURIComponent(route.arg || '');
  const view = h('div', { class: 'view' });
  mount(root, view);
  const results = await api('lib:search', q);
  const head = h('div', { class: 'view-head' }, h('div', null, h('h1', null, t('search.title')), h('div', { class: 'sub' }, t('search.results', { n: results.length, q }))));
  if (!results.length) {
    mount(view, head, emptyState({ ic: 'search', title: t('search.noneTitle'), text: t('search.noneText') }));
    return;
  }
  mount(view, head, h('div', { class: 'grid' }, results.map((it) => videoCard(it, { showPlaylist: true, onPlay: (i) => playInContext(i.path, i.playlistPath), onChanged: () => navigate(location.hash) }))));
  void dirname; void openPaths;
}
