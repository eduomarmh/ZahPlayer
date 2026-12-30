import { h, icon, mount, fmtTime, debounce } from '../util.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { state, bus } from '../bus.js';
import { toast, selectEl } from '../ui.js';
import { currentItem } from '../playback.js';
import { notes, noteKey, addNote, editNote, removeNote, restoreNote } from '../notes.js';
import { parseVtt, findIn } from '../transcript.js';

const TAB = 'zah.studyTab';
const readTab = () => { try { return localStorage.getItem(TAB) || 'notes'; } catch { return 'notes'; } };

// grows with its text; Enter saves, Shift+Enter starts a new line
function noteBox({ value = '', placeholder = '', onSave, onCancel, onStart }) {
  const el = h('textarea', { class: 'note-input', rows: '1', dir: 'auto', placeholder, spellcheck: 'false' });
  el.value = value;
  const fit = () => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };
  el.addEventListener('input', () => { fit(); if (el.value.trim()) onStart?.(); });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); onSave(el.value); } else if (e.key === 'Escape') { e.stopPropagation(); onCancel?.(); }
  });
  requestAnimationFrame(fit);
  return Object.assign(el, { fit });
}

// notes and searchable subtitles under the video
export function studyPanel(player) {
  const el = h('section', { class: 'study' });
  const seek = (at) => { player.video.currentTime = at; player.showControls(); };
  let tab = readTab();
  const offs = [];

  const tabBtn = (id) => h('button', { type: 'button', 'data-tab': id, onclick: () => { tab = id; try { localStorage.setItem(TAB, id); } catch { /* ignore */ } show(); } });
  const tNotes = tabBtn('notes');
  const tText = tabBtn('text');
  const extra = h('div', { class: 'study-extra' });
  const notesEl = h('div', { class: 'notes' });
  const textEl = h('div', { class: 'lines-wrap' });
  mount(el, h('div', { class: 'study-head' }, tNotes, tText, extra), notesEl, textEl);

  // notes
  let stamp = null; // the second the new note belongs to, taken when typing starts
  const stampEl = h('span', { class: 'at new' });
  const box = noteBox({
    placeholder: t('notes.placeholder'),
    onStart: () => { if (stamp === null) { stamp = player.video.currentTime; stampEl.textContent = fmtTime(stamp); } },
    onSave: async (text) => {
      if (!text.trim()) return;
      const at = stamp ?? player.video.currentTime;
      box.value = ''; stamp = null; box.fit();
      await addNote(at, text);
    },
    onCancel: () => { box.value = ''; stamp = null; box.fit(); box.blur(); },
  });
  const listEl = h('div');
  mount(notesEl, h('div', { class: 'note add' }, stampEl, box), listEl);

  const noteRow = (n) => {
    const row = h('div', { class: 'note' });
    const view = () => mount(row,
      h('button', { type: 'button', class: 'at', title: t('notes.goTo'), onclick: () => seek(n.at) }, fmtTime(n.at)),
      h('div', { class: 'body', dir: 'auto', title: t('notes.edit'), onclick: () => { if (!String(getSelection())) edit(); } }, n.text),
      h('button', { type: 'button', class: 'ibtn sm del', 'aria-label': t('common.delete'), title: t('common.delete'), onclick: async () => {
        await removeNote(n.id);
        toast({ title: t('notes.deleted'), action: { label: t('common.undo'), onClick: () => { void restoreNote(n); } } });
      } }, icon('x', 'sm')));
    const edit = () => {
      let done = false;
      const finish = async (text) => {
        if (done) return;
        done = true;
        if (text !== null && text.trim() && text.trim() !== n.text) await editNote(n.id, text); else view();
      };
      const input = noteBox({ value: n.text, onSave: finish, onCancel: () => finish(null) });
      input.addEventListener('blur', () => { void finish(input.value); });
      mount(row, h('span', { class: 'at' }, fmtTime(n.at)), input);
      input.focus();
    };
    view();
    return row;
  };

  const exportNotes = async (items) => {
    const file = await api('lib:exportNotes', items.map((i) => ({ key: noteKey(i), name: i.name })), items.length > 1 ? state.queue.title : items[0].name);
    if (file) toast({ title: t('notes.saved'), kind: 'ok', action: { label: t('common.showInFolder'), onClick: () => { void api('app:showInFolder', file); } } });
    else if (file === null && !notes().length) toast({ title: t('notes.none') });
  };

  const drawNotes = () => {
    mount(listEl, notes().map(noteRow));
    tNotes.textContent = notes().length ? `${t('notes.title')} ${notes().length}` : t('notes.title');
    drawExtra();
  };

  // subtitles
  const search = h('input', { class: 'input', type: 'search', dir: 'auto', placeholder: t('lines.search'), spellcheck: 'false' });
  const count = h('span', { class: 'faint' });
  const linesEl = h('div', { class: 'lines', tabindex: '-1' });
  let cues = []; let loaded = ''; let picked = null; let rows = []; let active = null;

  const mark = (text, hits) => {
    const out = []; let at = 0;
    for (const [a, b] of hits) { out.push(text.slice(at, a), h('mark', null, text.slice(a, b))); at = b; }
    out.push(text.slice(at));
    return out;
  };
  const drawLines = () => {
    const q = search.value.trim();
    rows = []; active = null;
    let n = 0;
    for (const c of cues) {
      const hits = q ? findIn(c.text, q) : [];
      if (q && !hits.length) continue;
      n += hits.length;
      const el2 = h('button', { type: 'button', class: 'cue', onclick: () => seek(c.start) }, h('span', { class: 'at' }, fmtTime(c.start)), h('span', { class: 'body', dir: 'auto' }, mark(c.text, hits)));
      rows.push({ c, el: el2 });
    }
    count.textContent = q ? (n ? t('lines.count', { n }) : t('lines.nothing')) : '';
    mount(linesEl, rows.map((r) => r.el));
    follow();
  };
  search.addEventListener('input', debounce(drawLines, 120));
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter' && rows[0]) seek(rows[0].c.start); });

  const loadLines = async () => {
    const subs = player.subs || [];
    const sub = subs.find((s) => s.id === picked) || subs.find((s) => s.id === player.activeSub) || subs[0];
    if (!sub) {
      loaded = ''; cues = [];
      mount(textEl, h('p', { class: 'muted empty-line' }, t('lines.noSubs'), ' ', h('button', { type: 'button', class: 'btn sm', onclick: () => player.addSubtitleFile() }, t('player.addSubtitle'))));
      return;
    }
    if (loaded === sub.url) return;
    loaded = sub.url;
    const text = await fetch(sub.url).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    if (loaded !== sub.url) return;
    cues = parseVtt(text);
    mount(textEl, h('div', { class: 'lines-top' }, search, count,
      subs.length > 1 ? selectEl(subs.map((s, i) => ({ value: s.id, label: player.subLabel(s, i) })), sub.id, (v) => { picked = v; void loadLines(); }) : null), linesEl);
    drawLines();
  };

  // light up the line being said, and keep it in view unless the person is reading elsewhere in the list
  const follow = () => {
    if (tab !== 'text' || !rows.length) return;
    const now = player.video.currentTime;
    let lo = 0; let hi = rows.length - 1; let hit = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (rows[mid].c.start <= now + 0.05) { hit = mid; lo = mid + 1; } else hi = mid - 1; }
    const next = hit >= 0 && (!search.value.trim() || now <= rows[hit].c.end) ? rows[hit].el : null;
    if (next === active) return;
    active?.classList.remove('now');
    active = next;
    active?.classList.add('now');
    if (active && !search.value.trim() && !linesEl.matches(':hover')) linesEl.scrollTop = active.offsetTop - linesEl.clientHeight / 2;
  };
  player.video.addEventListener('timeupdate', follow);
  offs.push(() => player.video.removeEventListener('timeupdate', follow));

  const drawExtra = () => {
    const it = currentItem();
    const many = state.queue.items.length > 1;
    mount(extra, tab === 'notes' && it ? [
      notes().length ? h('button', { type: 'button', class: 'btn sm ghost', onclick: () => exportNotes([it]) }, t('notes.export')) : null,
      many ? h('button', { type: 'button', class: 'btn sm ghost', onclick: () => exportNotes(state.queue.items) }, t('notes.exportAll')) : null,
    ] : null);
  };

  const show = () => {
    for (const b of [tNotes, tText]) b.classList.toggle('on', b.dataset.tab === tab);
    notesEl.hidden = tab !== 'notes';
    textEl.hidden = tab !== 'text';
    drawExtra();
    if (tab === 'text') { void loadLines(); follow(); } else box.fit();
  };
  tText.textContent = t('lines.title');

  let lastKey = null;
  const refresh = () => {
    const it = currentItem();
    el.hidden = !it;
    if (noteKey(it) !== lastKey) { lastKey = noteKey(it); picked = null; search.value = ''; stamp = null; box.value = ''; box.fit(); }
    show();
  };
  const tick = () => { if (stamp === null) { const s = fmtTime(player.video.currentTime || 0); if (stampEl.textContent !== s) stampEl.textContent = s; } };
  player.video.addEventListener('timeupdate', tick);
  offs.push(() => player.video.removeEventListener('timeupdate', tick), bus.on('notes:changed', drawNotes), bus.on('player:subs', () => { if (tab === 'text') void loadLines(); }));
  drawNotes(); refresh(); tick();
  return { el, refresh, dispose: () => offs.forEach((f) => f()) };
}
