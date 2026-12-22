import { h, icon, mount, fmtBytes, fmtTime } from '../util.js';
import { t } from '../i18n.js';

const STATUS_ICON = { done: 'circle-check', failed: 'circle-x', downloading: 'arrow-down-to-line', processing: 'loader-circle', preparing: 'loader-circle', retrying: 'rotate-cw', queued: 'clock' };

// per-video breakdown of a playlist download
export function playlistDetail() {
  let open = false;
  let filter = 'all';
  const rows = new Map();
  const summary = h('div', { class: 'pd-summary' });
  const map = h('div', { class: 'pd-map' });
  const tabs = h('div', { class: 'pd-tabs' }, ['all', 'active', 'done', 'failed'].map((k) => h('button', { type: 'button', 'data-k': k, onclick: () => { filter = k; render(last); } }, t(`pd.f.${k}`))));
  const rowsEl = h('div', { class: 'pd-rows' });
  const list = h('div', { class: 'pd-list', hidden: true }, tabs, rowsEl);
  let shown = null;
  const toggle = h('button', { class: 'btn sm ghost pd-toggle', type: 'button' });
  const el = h('div', { class: 'pd', hidden: true }, summary, map, toggle, list);
  let last = null;

  toggle.addEventListener('click', () => { open = !open; render(last); });

  const label = (s) => t(`pd.${s}`);
  function makeRow(it) {
    const title = h('div', { class: 'pd-title clamp1', dir: 'auto' });
    const sub = h('div', { class: 'pd-sub clamp1' });
    const bar = h('i');
    const prog = h('div', { class: 'progress thin' }, bar);
    const stat = h('div', { class: 'pd-stat' });
    const ic = h('span', { class: 'pd-ic' });
    const row = h('div', { class: 'pd-row' }, h('span', { class: 'pd-idx' }, String(it.index)), ic, h('div', { class: 'grow', style: { minWidth: 0 } }, title, sub, prog), stat);
    return { row, title, sub, bar, prog, stat, ic };
  }

  function updateRow(r, it) {
    r.row.dataset.status = it.status;
    r.title.textContent = it.title || `#${it.index}`;
    const sub = [it.quality ? (it.quality === 'best' ? t('dl.best') : `${it.quality}p`) : '', it.duration ? fmtTime(it.duration) : '', it.size ? fmtBytes(it.size) : ''].filter(Boolean).join(' · ');
    r.sub.textContent = it.status === 'failed' && it.error ? it.error : sub;
    r.sub.classList.toggle('err', it.status === 'failed' && !!it.error);
    const active = it.status === 'downloading' || it.status === 'processing';
    r.prog.hidden = !active;
    r.prog.classList.toggle('ind', it.status === 'processing');
    r.bar.style.width = `${Math.round((it.pct || 0) * 100)}%`;
    if (r.status !== it.status) { r.status = it.status; mount(r.ic, icon(STATUS_ICON[it.status] || 'clock', 'sm')); }
    r.stat.textContent = it.status === 'downloading' ? `${Math.round((it.pct || 0) * 100)}%${it.speed ? ` · ${it.speed}` : ''}` : label(it.status);
  }

  function render(job) {
    last = job;
    const items = job?.items;
    el.hidden = !items || !items.length;
    if (el.hidden) return;
    const c = { done: 0, failed: 0, active: 0, wait: 0 };
    for (const it of items) {
      if (it.status === 'done') c.done++;
      else if (it.status === 'failed') c.failed++;
      else if (it.status === 'downloading' || it.status === 'processing' || it.status === 'preparing' || it.status === 'retrying') c.active++;
      else c.wait++;
    }
    const chip = (cls, ic, txt) => h('span', { class: `chip ${cls}` }, icon(ic, 'sm'), txt);
    mount(summary,
      chip('ok', 'circle-check', t('pd.nDone', { n: c.done })),
      c.active ? chip('accent', 'arrow-down-to-line', t('pd.nActive', { n: c.active })) : null,
      c.wait ? chip('', 'clock', t('pd.nWait', { n: c.wait })) : null,
      c.failed ? chip('err', 'circle-x', t('pd.nFailed', { n: c.failed })) : null);
    mount(map, ...items.map((it) => h('i', { class: `pd-seg ${it.status}`, title: `${it.index}. ${it.title || ''} — ${label(it.status)}` })));
    toggle.replaceChildren(icon('chevron-down', open ? 'sm flip' : 'sm'), document.createTextNode(open ? t('pd.hide') : t('pd.show', { n: items.length })));
    list.hidden = !open;
    if (!open) return;
    const wanted = items.filter((it) => filter === 'all' || (filter === 'failed' ? it.status === 'failed' : filter === 'active' ? ['downloading', 'processing', 'preparing', 'retrying'].includes(it.status) : it.status === 'done'));
    const nodes = [];
    for (const it of wanted) {
      let r = rows.get(it.index);
      if (!r) { r = makeRow(it); rows.set(it.index, r); }
      updateRow(r, it);
      nodes.push(r.row);
    }
    for (const b of tabs.children) b.classList.toggle('on', b.dataset.k === filter);
    // leave the rows in place while the set is the same, so the list keeps its scroll position
    const key = `${filter}:${wanted.map((it) => it.index).join(',')}`;
    if (key === shown) return;
    shown = key;
    mount(rowsEl, nodes.length ? nodes : h('div', { class: 'faint', style: { padding: '10px' } }, t('pd.none')));
  }
  return { el, render };
}
