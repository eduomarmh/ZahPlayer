import { h, icon, mount, clear, $ } from './util.js';
import { t } from './i18n.js';

/* ------------------------------- toast ------------------------------- */
export function toast({ title, text = '', kind = '', timeout = 4500, action } = {}) {
  const host = $('#layer-toast');
  const ic = kind === 'ok' ? 'circle-check' : kind === 'err' ? 'circle-x' : kind === 'warn' ? 'triangle-alert' : 'info';
  const el = h('div', { class: `toast ${kind}` },
    icon(ic),
    h('div', { class: 'tx' }, h('b', null, title), text ? h('span', null, text) : null),
    action ? h('button', { class: 'btn sm ghost', onclick: () => { action.onClick(); kill(); } }, action.label) : null,
  );
  const kill = () => { el.style.transition = 'opacity .2s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 200); };
  host.append(el);
  if (timeout) setTimeout(kill, timeout);
  while (host.children.length > 4) host.firstChild.remove();
  return kill;
}

/* ------------------------------- modal ------------------------------- */
export function openModal({ title, body, footer, size = '', onClose, closable = true }) {
  const host = $('#layer-modal');
  const close = (result) => {
    document.removeEventListener('keydown', onKey, true);
    wrap.remove();
    onClose?.(result);
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && closable && wrap === host.lastElementChild) { e.stopPropagation(); e.preventDefault(); close(); }
  };
  const bodyEl = h('div', { class: 'modal-body' }, body);
  const footEl = h('div', { class: 'modal-foot' }, footer);
  const modal = h('div', { class: `modal ${size}`, role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal-head' }, h('h2', null, title), closable ? h('button', { class: 'ibtn sm', onclick: () => close(), 'aria-label': t('common.close') }, icon('x')) : null),
    bodyEl, footer ? footEl : null);
  const wrap = h('div', { class: 'modal-wrap', onmousedown: (e) => { if (e.target === wrap && closable) close(); } }, modal);
  host.append(wrap);
  document.addEventListener('keydown', onKey, true);
  return { close, el: modal, body: bodyEl, foot: footEl, setFooter: (...n) => mount(footEl, ...n) };
}

export const modalOpen = () => !!$('#layer-modal').children.length;

export function confirmDialog({ title, text, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    const m = openModal({
      title, size: 'sm', body: h('p', { class: 'muted' }, text), onClose: () => { if (!done) { done = true; resolve(false); } },
      footer: [h('button', { class: 'btn ghost', onclick: () => finish(false) }, t('common.cancel')),
        h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => finish(true) }, confirmLabel || t('common.ok'))],
    });
    setTimeout(() => m.foot.lastElementChild?.focus(), 30);
  });
}

export function promptDialog({ title, label, value = '', confirmLabel, placeholder = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const input = h('input', { class: 'input', value, placeholder, spellcheck: 'false' });
    const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(input.value.trim() || null); });
    const m = openModal({
      title, size: 'sm', onClose: () => { if (!done) { done = true; resolve(null); } },
      body: h('div', { class: 'field' }, label ? h('label', null, label) : null, input),
      footer: [h('button', { class: 'btn ghost', onclick: () => finish(null) }, t('common.cancel')),
        h('button', { class: 'btn primary', onclick: () => finish(input.value.trim() || null) }, confirmLabel || t('common.ok'))],
    });
    setTimeout(() => { input.focus(); input.select(); }, 40);
  });
}

/* ------------------------------- menus ------------------------------- */
let closeMenu = null;

export function contextMenu(x, y, items) {
  closeMenu?.();
  const host = $('#layer-menu');
  const el = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') { el.append(h('div', { class: 'msep' })); continue; }
    el.append(h('button', { class: `mi ${it.danger ? 'danger' : ''}`, role: 'menuitem', onclick: () => { close(); it.onClick?.(); } },
      it.icon ? icon(it.icon) : h('span', { style: { width: '20px' } }), h('span', null, it.label), it.kbd ? h('kbd', null, it.kbd) : null));
  }
  host.append(el);
  const r = el.getBoundingClientRect();
  const rtl = document.documentElement.dir === 'rtl';
  let left = rtl ? x - r.width : x;
  left = Math.max(8, Math.min(left, innerWidth - r.width - 8));
  const top = Math.max(8, Math.min(y, innerHeight - r.height - 8));
  el.style.left = `${left}px`; el.style.top = `${top}px`;
  const onDown = (e) => { if (!el.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { el.remove(); document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey, true); window.removeEventListener('blur', close); closeMenu = null; }
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); document.addEventListener('keydown', onKey, true); window.addEventListener('blur', close); });
  closeMenu = close;
  return close;
}

export function menuFor(anchor, items) {
  const r = anchor.getBoundingClientRect();
  const rtl = document.documentElement.dir === 'rtl';
  return contextMenu(rtl ? r.right : r.left, r.bottom + 4, items);
}

/* ------------------------------ controls ------------------------------ */
export function switchEl({ checked = false, onChange }) {
  const input = h('input', { type: 'checkbox', role: 'switch' });
  input.checked = !!checked;
  input.addEventListener('change', () => onChange?.(input.checked));
  return Object.assign(h('label', { class: 'switch' }, input, h('i')), { input });
}

export function segmented(options, value, onChange, cls = '') {
  const el = h('div', { class: `seg ${cls}` });
  const render = (v) => {
    mount(el, ...options.map((o) => h('button', { class: o.value === v ? 'on' : '', type: 'button', onclick: () => { onChange(o.value); render(o.value); } }, o.icon ? icon(o.icon, 'sm') : null, o.label)));
  };
  render(value);
  el.set = render;
  return el;
}

export function selectEl(options, value, onChange) {
  const s = h('select', { class: 'select' }, options.map((o) => h('option', { value: o.value }, o.label)));
  s.value = String(value);
  s.addEventListener('change', () => onChange?.(s.value));
  return s;
}

export function field(label, control, hint) {
  return h('div', { class: 'field' }, h('label', null, label), control, hint ? h('div', { class: 'hint' }, hint) : null);
}

export function setupLazyImage(img, getSrc) {
  img.classList.remove('ready');
  const done = () => img.classList.add('ready');
  img.addEventListener('load', done, { once: true });
  return getSrc;
}

void clear;
