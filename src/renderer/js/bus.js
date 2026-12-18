/** Minimal pub/sub + shared app state. */
const listeners = new Map();
export const bus = {
  on(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); return () => listeners.get(ev).delete(fn); },
  emit(ev, ...a) { listeners.get(ev)?.forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } }); },
};
export const state = {
  settings: null, defaults: null, platform: '', version: '', paths: {},
  engines: null,
  jobs: new Map(),
  library: { roots: [], playlists: [] },
  queue: { items: [], index: -1, title: '', source: '', shuffle: false, loop: 'off' },
  route: { name: 'home', params: {} },
};
