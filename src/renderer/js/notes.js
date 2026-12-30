import { api } from './api.js';
import { bus } from './bus.js';

// notes of the video that is open right now
const cur = { key: '', list: [] };

export const noteKey = (item) => item?.path || item?.sourceUrl || '';
export const notes = () => cur.list;

export async function loadNotes(item) {
  const key = noteKey(item);
  if (key === cur.key) return;
  cur.key = key;
  cur.list = [];
  const list = key ? await api('lib:notes', key).catch(() => []) : [];
  if (cur.key !== key) return;
  cur.list = list;
  bus.emit('notes:changed');
}

async function save(list) {
  const key = cur.key;
  if (!key) return;
  const saved = await api('lib:setNotes', key, list);
  if (cur.key !== key) return;
  cur.list = saved;
  bus.emit('notes:changed');
}

export const addNote = (at, text) => save([...cur.list, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at, text }]);
export const editNote = (id, text) => save(cur.list.map((n) => (n.id === id ? { ...n, text } : n)));
export const removeNote = (id) => save(cur.list.filter((n) => n.id !== id));
export const restoreNote = (note) => save([...cur.list, note]);
