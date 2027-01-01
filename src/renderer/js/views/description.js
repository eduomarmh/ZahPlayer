import { h, mount } from '../util.js';
import { t, fmtDate, fmtNumber } from '../i18n.js';
import { api } from '../api.js';
import { toast } from '../ui.js';
import { linkify, topTags } from '../linkify.js';

const open = (url) => {
  api('app:openExternal', url).catch((e) => toast({ title: e.code === 'NOT_ALLOWED' ? t('dl.err.NOT_ALLOWED') : t('common.error'), kind: 'warn' }));
};
const link = (text, url, cls = '') => h('a', { href: url, title: url, class: cls, dir: 'auto', onclick: (e) => { e.preventDefault(); e.stopPropagation(); open(url); } }, text);
// one side for the whole text, otherwise English lines in an Arabic description jump to the other edge
const side = (text) => ((text.match(/[\u0590-\u08ff]/g) || []).length * 2 > (text.replace(/https?:\S+/g, '').match(/[a-z]/gi) || []).length ? 'right' : 'left');
const day = (d) => fmtDate(new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8))).getTime());

// channel name and the description box under the title, hidden when there is nothing to show
export function descriptionBox(player) {
  const channel = h('div', { class: 'channel' });
  const el = h('section', { class: 'desc', hidden: true });
  let current = null;
  let about = null;
  let timed = false; // times are only links once the length is known
  let watch = new ResizeObserver(() => {});

  const draw = () => {
    channel.hidden = !about?.channel;
    mount(channel, about?.channel ? (about.channelUrl ? link(about.channel, about.channelUrl) : h('span', { dir: 'auto' }, about.channel)) : null);
    el.hidden = !about || !(about.text || about.date || about.views);
    if (el.hidden) { mount(el); return; }

    timed = !!player.info?.duration;
    const parts = linkify(about.text, { source: about.url, duration: player.info?.duration || 0 });
    const facts = h('div', { class: 'desc-facts' },
      about.views ? h('span', null, t('desc.views', { n: fmtNumber(about.views) })) : null,
      about.date ? h('span', null, day(about.date)) : null,
      topTags(parts).map((p) => link(p.text, p.href)));
    const text = h('div', { class: 'desc-text', style: { textAlign: side(about.text) } }, parts.map((p) => {
      if (p.href) return link(p.text, p.href);
      if (p.at !== undefined) return h('button', { type: 'button', class: 'time', onclick: (e) => { e.stopPropagation(); player.video.currentTime = p.at; player.showControls(); } }, p.text);
      return p.text;
    }));
    const source = about.url ? h('button', { type: 'button', class: 'btn sm desc-source', onclick: (e) => { e.stopPropagation(); open(about.url); } }, t('desc.source')) : null;
    const more = h('button', { type: 'button', class: 'desc-more', onclick: (e) => { e.stopPropagation(); set(!el.classList.contains('open')); } });
    const set = (on) => {
      el.classList.toggle('open', on);
      more.textContent = on ? t('desc.less') : t('desc.more');
      more.setAttribute('aria-expanded', String(on));
    };
    el.onclick = () => { if (!el.classList.contains('open') && !more.hidden && !String(getSelection())) set(true); };
    mount(el, facts, about.text ? text : null, more, source);
    set(false);
    // short ones are shown whole, without the button
    const fit = () => { if (el.classList.contains('open') || !el.isConnected) return; more.hidden = text.scrollHeight <= text.clientHeight + 2; el.classList.toggle('whole', more.hidden); };
    watch.disconnect();
    watch = new ResizeObserver(fit);
    watch.observe(el);
  };

  const refresh = async (item) => {
    const key = item?.path || item?.sourceUrl || '';
    if (key === current) {
      if (about && !timed && player.info?.duration) draw();
      return;
    }
    current = key;
    about = null;
    draw();
    if (!key) return;
    const found = item.path ? await api('lib:about', item.path).catch(() => null) : item.about;
    if (current !== key) return;
    about = found || null;
    draw();
  };
  return { channel, el, refresh, dispose: () => watch.disconnect() };
}
