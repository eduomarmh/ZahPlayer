import { h, icon, mount } from '../util.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { videoCard, playlistCard, emptyState } from '../components.js';
import { playInContext, openPaths } from '../playback.js';
import { navigate } from '../shell.js';
import { toast, promptDialog } from '../ui.js';
import { isUrl } from '../util.js';
import { openDownloadDialog } from '../dialogs/download.js';

export async function openFolderAndOffer() {
  const dir = await api('app:pickFolder');
  if (!dir) return;
  await openPaths([dir]);
  if (!state.settings.libraryRoots.includes(dir)) {
    toast({ title: t('library.addFolderQ'), text: dir, timeout: 9000, action: { label: t('library.addToLibrary'), onClick: () => api('settings:set', { libraryRoots: [...state.settings.libraryRoots, dir] }) } });
  }
}

export async function pasteLinkDialog() {
  const clip = (await api('app:readClipboard')).trim();
  const url = await promptDialog({ title: t('dl.addLink'), label: t('dl.pasteHere'), value: isUrl(clip) ? clip : '', placeholder: 'https://', confirmLabel: t('common.continue') });
  if (url && isUrl(url)) openDownloadDialog(url); else if (url) toast({ title: t('dl.invalidUrl'), kind: 'warn' });
}

export async function homeView(root) {
  const view = h('div', { class: 'view' });
  mount(root, view);
  let alive = true;

  const render = async () => {
    const [cont, recent] = await Promise.all([api('lib:continue'), api('lib:recent')]);
    if (!alive) return;
    const pls = state.library.playlists;
    const quick = h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '10px' } },
      h('button', { class: 'btn primary', onclick: async () => { const f = await api('app:pickFiles'); if (f.length) await openPaths(f); } }, icon('file-video', 'sm'), t('home.openFiles')),
      h('button', { class: 'btn', onclick: openFolderAndOffer }, icon('folder-open', 'sm'), t('home.openFolder')),
      h('button', { class: 'btn', onclick: pasteLinkDialog }, icon('link', 'sm'), t('home.pasteLink')),
      h('button', { class: 'btn ghost', onclick: () => navigate('#/tools') }, icon('wrench', 'sm'), t('nav.tools')));

    const nodes = [h('div', { class: 'view-head' }, h('div', null, h('h1', null, t('home.title')), h('div', { class: 'sub' }, t('home.subtitle'))), quick)];

    if (!recent.length && !pls.length) {
      nodes.push(emptyState({ ic: 'film', title: t('home.emptyTitle'), text: t('home.emptyText'), actions: [
        h('button', { class: 'btn primary lg', onclick: pasteLinkDialog }, icon('link', 'sm'), t('home.pasteLink')),
        h('button', { class: 'btn lg', onclick: async () => { const f = await api('app:pickFiles'); if (f.length) await openPaths(f); } }, icon('file-video', 'sm'), t('home.openFiles'))] }));
    }
    if (cont.length) {
      nodes.push(h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('home.continue'))),
        h('div', { class: 'grid dense' }, cont.slice(0, 6).map((it) => videoCard(it, { showPlaylist: true, onPlay: (i) => playInContext(i.path, i.playlistPath), onChanged: render })))));
    }
    if (pls.length) {
      nodes.push(h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('nav.playlists')), h('a', { href: '#/library', class: 'btn sm ghost' }, t('common.viewAll'))),
        h('div', { class: 'grid dense' }, pls.slice(0, 6).map((p) => playlistCard(p, { onOpen: (pl) => navigate(`#/playlist/${encodeURIComponent(pl.path)}`) })))));
    }
    if (recent.length) {
      nodes.push(h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', null, t('home.recent'))),
        h('div', { class: 'grid' }, recent.slice(0, 24).map((it) => videoCard(it, { showPlaylist: true, onPlay: (i) => playInContext(i.path, i.playlistPath), onChanged: render })))));
    }
    mount(view, ...nodes);
  };
  await render();
  const off = [bus.on('library:refreshed', render)];
  return () => { alive = false; off.forEach((f) => f()); };
}
