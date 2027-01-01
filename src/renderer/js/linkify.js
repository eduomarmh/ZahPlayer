// Splits a description into plain text, links, hashtags, mentions and times.

const TLD = 'com|net|org|info|io|co|me|ly|gg|be|tv|app|dev|link|shop|store|online|site|edu|gov|eg|sa|ae|uk|de|fr';
const PATTERN = new RegExp([
  String.raw`(?<mail>[\w.+-]+@[\w-]+(?:\.[\w-]+)+)`,
  String.raw`(?<url>https?:\/\/[^\s<>"]+|(?<![\w@.\/-])(?:[a-z0-9-]+\.)+(?:${TLD})(?![\w.-]*[\w-])(?:[\/?][^\s<>"]*)?)`,
  String.raw`(?<tag>[#＃][\p{L}\p{M}\p{N}_]+)`,
  String.raw`(?<at>@[\p{L}\p{M}\p{N}_.-]+)`,
  String.raw`(?<time>(?<![\d:.,])(?:\d{1,2}:)?\d{1,2}:[0-5]\d(?![\d:]))`,
].join('|'), 'giu');

// the full stop or bracket after a link is not part of it, unless the bracket was opened inside
function trimEnd(s) {
  for (;;) {
    const c = s.at(-1);
    if (/[.,;:!?'"،؛؟»”’*]/.test(c)) s = s.slice(0, -1);
    else if (')]}'.includes(c) && s.split(c).length > s.split('([{'[')]}'.indexOf(c)]).length) s = s.slice(0, -1);
    else return s;
  }
}

const SITES = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, { tag: (x) => `https://www.youtube.com/hashtag/${x}`, at: (x) => `https://www.youtube.com/@${x}` }],
  [/(^|\.)tiktok\.com$/, { tag: (x) => `https://www.tiktok.com/tag/${x}`, at: (x) => `https://www.tiktok.com/@${x}` }],
  [/(^|\.)instagram\.com$/, { tag: (x) => `https://www.instagram.com/explore/tags/${x}/`, at: (x) => `https://www.instagram.com/${x}/` }],
  [/(^|\.)(x|twitter)\.com$/, { tag: (x) => `https://x.com/hashtag/${x}`, at: (x) => `https://x.com/${x}` }],
  [/(^|\.)(facebook\.com|fb\.watch)$/, { tag: (x) => `https://www.facebook.com/hashtag/${x}`, at: (x) => `https://www.facebook.com/${x}` }],
  [/(^|\.)soundcloud\.com$/, { tag: (x) => `https://soundcloud.com/tags/${x}`, at: (x) => `https://soundcloud.com/${x}` }],
  [/(^|\.)dailymotion\.com$/, { tag: (x) => `https://www.dailymotion.com/search/${x}/videos`, at: (x) => `https://www.dailymotion.com/${x}` }],
];

export function siteOf(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  return SITES.find(([re]) => re.test(host))?.[1] || null;
}

const toSeconds = (s) => s.split(':').reduce((sum, n) => sum * 60 + Number(n), 0);

// parts: { text } with one of: href, at (seconds)
export function linkify(text, { source = '', duration = 0 } = {}) {
  const site = siteOf(source);
  const out = [];
  let from = 0;
  let tagEnd = -1;
  const plain = (to) => { if (to > from) out.push({ text: text.slice(from, to) }); };
  PATTERN.lastIndex = 0;
  for (let m; (m = PATTERN.exec(text));) {
    const g = m.groups;
    const before = text[m.index - 1] || ' ';
    let word = m[0];
    let part = null;
    if (g.url) {
      word = trimEnd(word);
      part = { href: /^https?:/i.test(word) ? word : `https://${word}` };
    } else if (g.tag) {
      // "#one#two" is two tags, "a#b" is none
      const ok = m.index === tagEnd || !/[\p{L}\p{N}&/]/u.test(before);
      if (ok && /\p{L}/u.test(word)) { tagEnd = m.index + word.length; part = { tag: true, href: site?.tag(encodeURIComponent(word.slice(1))) }; }
    } else if (g.at) {
      word = word.replace(/[.-]+$/, '');
      if (word.length > 1 && site && !/[\p{L}\p{N}]/u.test(before)) part = { href: site.at(encodeURIComponent(word.slice(1))) };
    } else if (g.time) {
      const at = toSeconds(word);
      if (!duration || at <= duration) part = { at };
    }
    PATTERN.lastIndex = m.index + Math.max(1, word.length);
    if (!part || (!part.href && part.at === undefined && !part.tag)) continue;
    plain(m.index);
    out.push({ text: word, ...part });
    from = m.index + word.length;
  }
  plain(text.length);
  return out;
}

// the first few hashtags, each once
export function topTags(parts, max = 3) {
  const seen = new Set();
  return parts.filter((p) => p.tag && p.href && !seen.has(p.text.toLowerCase()) && seen.add(p.text.toLowerCase())).slice(0, max);
}
