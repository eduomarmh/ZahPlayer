import { t } from '../i18n.js';
import { api } from '../api.js';
import { state } from '../bus.js';
import { isUrl, basename } from '../util.js';
import { toast, promptDialog, confirmDialog } from '../ui.js';
import { navigate } from '../shell.js';

/** Finds the videos of a downloaded playlist that are not on disk yet and downloads just those. */
export async function downloadMissing(dir) {
  let meta = null;
  try { meta = await api('pl:meta', dir); } catch { /* no sidecar */ }
  let url = meta?.url || '';
  if (!url) {
    url = await promptDialog({ title: t('missing.title'), label: t('missing.askUrl'), placeholder: 'https://www.youtube.com/playlist?list=...', confirmLabel: t('dl.continue') });
    if (!url) return;
    if (!isUrl(url)) { toast({ title: t('dl.invalidUrl'), kind: 'warn' }); return; }
  }
  const kill = toast({ title: t('missing.checking'), timeout: 0 });
  let r;
  try { r = await api('pl:missing', dir, url); } catch (e) {
    kill();
    toast({ title: t('missing.failed'), text: e.message, kind: 'err', timeout: 8000 });
    return;
  }
  kill();
  await api('pl:setUrl', dir, url).catch(() => {});
  if (!r.missing.length) { toast({ title: t('missing.allThere', { n: r.total }), kind: 'ok' }); return; }

  const sample = r.missing.slice(0, 6).map((m) => `${m.index}. ${m.title}`).join(' \u2022 ');
  const ok = await confirmDialog({ title: t('missing.title'), text: `${t('missing.confirm', { n: r.missing.length, total: r.total })}\n${sample}${r.missing.length > 6 ? ' \u2026' : ''}`, confirmLabel: t('missing.download') });
  if (!ok) return;

  const d = state.settings.download || {};
  const o = meta?.options || {};
  await api('dl:start', {
    url: r.url, title: r.title, uploader: r.uploader, thumbnail: r.thumbnail, extractor: '', kind: 'playlist',
    mode: o.mode || d.mode || 'video', quality: o.quality || d.videoQuality || '1080', container: o.container || d.videoContainer || 'mp4',
    audioFormat: o.audioFormat || d.audioFormat || 'mp3', audioBitrate: o.audioBitrate || d.audioBitrate || '192',
    subtitles: o.subtitles || d.subtitles || 'none', subtitleLangs: o.subtitleLangs || d.subtitleLangs || 'ar,en',
    embedThumbnail: o.embedThumbnail ?? d.embedThumbnail, embedMetadata: o.embedMetadata ?? d.embedMetadata,
    indexPrefix: o.indexPrefix ?? (d.playlistIndexPrefix !== false),
    outputDirExact: dir, playlistTitle: basename(dir), items: r.missing.map((m) => m.index), count: r.missing.length, itemInfo: r.missing,
  });
  toast({ title: t('missing.started', { n: r.missing.length }), kind: 'ok', action: { label: t('nav.downloads'), onClick: () => navigate('#/downloads') } });
}
