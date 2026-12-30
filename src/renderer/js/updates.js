import { h, iso } from './util.js';
import { t, lang } from './i18n.js';
import { api, on } from './api.js';
import { state, bus } from './bus.js';
import { toast, openModal } from './ui.js';
import { refreshEngines, installEngine } from './engines.js';

const lines = (n) => (n ? h('ul', { class: 'changes' }, (n[lang()] || n.en || []).map((l) => h('li', { dir: 'auto' }, l))) : null);
const running = () => [...state.jobs.values()].some((j) => j.status === 'running');

function install() {
  if (running()) { toast({ title: t('update.busy'), kind: 'warn' }); return; }
  void api('app:updateInstall');
}

export function showUpdate(u) {
  const ready = u.status === 'ready';
  const m = openModal({
    title: t('update.title', { v: iso(u.version) }), size: 'sm',
    body: h('div', null, lines(u.notes) || h('p', { class: 'muted' }, t('update.noNotes'))),
    footer: [h('button', { class: 'btn ghost', onclick: () => m.close() }, t('update.later')),
      h('button', { class: 'btn primary', onclick: () => {
        m.close();
        if (ready) install();
        else if (u.canInstall) void api('app:updateDownload');
        else void api('app:openExternal', u.url);
      } }, ready ? t('update.restart') : t('about.download'))],
  });
}

// everything that changed, newest first
export async function showChanges(since = '') {
  const all = Object.entries(await api('app:changes'));
  const list = since ? all.filter(([v]) => newer(v, since)) : all;
  if (!list.length) return;
  const m = openModal({
    title: t('update.whatsNew'), size: 'sm',
    body: h('div', null, list.map(([v, n]) => [h('h3', { class: 'change-v' }, iso(v)), lines(n)])),
    footer: h('button', { class: 'btn primary', onclick: () => m.close() }, t('common.ok')),
  });
}

function newer(a, b) {
  const x = a.split('.').map(Number); const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

async function checkYtdlp() {
  if (!state.settings.updates.engine || !state.engines?.ytdlp?.installed) return;
  let last = 0;
  try { last = Number(localStorage.getItem('zah.ytdlpCheck')) || 0; } catch { /* ignore */ }
  if (Date.now() - last < 20 * 3600 * 1000) return;
  const latest = await api('deps:latestYtdlp').catch(() => null);
  if (!latest) return;
  try { localStorage.setItem('zah.ytdlpCheck', String(Date.now())); } catch { /* ignore */ }
  if (latest.replace(/^v/, '') === String(state.engines.ytdlp.version || '').replace(/^v/, '')) return;
  toast({ title: t('update.ytdlp', { v: iso(latest) }), text: t('update.ytdlpText'), timeout: 0, dismiss: true, action: { label: t('engines.update'), onClick: () => { void updateYtdlp(); } } });
}

async function updateYtdlp() {
  // Windows can't replace the file while a download is using it
  if (running()) { toast({ title: t('update.busy'), kind: 'warn' }); return; }
  const kill = toast({ title: t('update.ytdlpBusy'), timeout: 0 });
  try { await installEngine('ytdlp'); toast({ title: t('engines.installed'), kind: 'ok' }); } catch (e) { toast({ title: t('engines.installFailed'), text: e.message, kind: 'err' }); } finally { kill(); }
}

let announced = '';
export function initUpdates({ firstRun }) {
  on('app:update', (u) => {
    state.update = u;
    bus.emit('update:changed', u);
    if (u.status !== 'ready' || announced === u.version) return;
    announced = u.version;
    toast({ title: t('update.ready', { v: iso(u.version) }), timeout: 0, dismiss: true, action: { label: t('update.whatsNew'), onClick: () => showUpdate({ ...u, canInstall: true }) } });
  });
  const { seen } = state.settings.updates;
  if (seen !== state.version) {
    void api('settings:set', { updates: { seen: state.version } });
    if (!firstRun) toast({ title: t('update.done', { v: iso(state.version) }), timeout: 20000, dismiss: true, action: { label: t('update.whatsNew'), onClick: () => { void showChanges(seen || '1.5.3'); } } });
  }
  setTimeout(() => { refreshEngines().then(checkYtdlp).catch(() => {}); }, 12000);
}
