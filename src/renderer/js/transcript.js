// Subtitle text as a searchable list.
const TIME = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})/;
const secs = (h, m, s, ms) => Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
const ENT = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&lrm;': '', '&rlm;': '' };

export function parseVtt(text) {
  const out = [];
  let last = '';
  for (const block of String(text).replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    const m = i >= 0 ? TIME.exec(lines[i]) : null;
    if (!m) continue;
    // YouTube's automatic captions repeat the previous line in every cue
    const fresh = [];
    for (const raw of lines.slice(i + 1)) {
      const l = raw.replace(/<[^<>]*>/g, '').replace(/&[a-z]+;/g, (e) => ENT[e] ?? e).trim();
      if (!l || l === last) continue;
      last = l;
      fresh.push(l);
    }
    if (fresh.length) out.push({ start: secs(m[1], m[2], m[3], m[4]), end: secs(m[5], m[6], m[7], m[8]), text: fresh.join(' ') });
  }
  return out;
}

const SAME = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ى: 'ي', ة: 'ه', ؤ: 'و', ئ: 'ي' };

// lower case, no diacritics, one shape for each Arabic letter; map[i] is where character i came from
export function fold(text) {
  let s = '';
  const map = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i].toLowerCase();
    if (/[\u064B-\u065F\u0670\u0640]/.test(c)) continue;
    s += (SAME[c] || c)[0];
    map.push(i);
  }
  map.push(text.length);
  return { s, map };
}

// [from, to] in the original text for every match
export function findIn(text, query) {
  const q = fold(query.trim()).s;
  if (!q) return [];
  const { s, map } = fold(text);
  const hits = [];
  for (let i = s.indexOf(q); i >= 0; i = s.indexOf(q, i + q.length)) hits.push([map[i], map[i + q.length]]);
  return hits;
}
