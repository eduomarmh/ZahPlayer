'use strict';
// FFmpeg tools: scan, repair, compress, convert, trim.
// Each takes (spec, ctx) with ctx = { update(patch), setKill(fn) } and resolves with the output path.
const fs = require('node:fs');
const path = require('node:path');
const ff = require('./ffmpeg');
const settings = require('./settings');
const { extOf, safeName } = require('./util');

function uniquePath(dir, base, ext) {
  let p = path.join(dir, `${base}.${ext}`);
  for (let i = 2; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i}).${ext}`);
  return p;
}

function outputFor(spec, suffix, ext, ctx) {
  const parsed = path.parse(spec.input);
  const dir = spec.outputDir || settings.get().toolsDir || parsed.dir;
  fs.mkdirSync(dir, { recursive: true });
  const out = uniquePath(dir, safeName(`${parsed.name} - ${suffix}`), ext);
  if (ctx) ctx.out = out;
  return out;
}

// a cancelled or failed job must not leave half a file behind
const tidy = (fn) => async (spec, ctx) => {
  try { return await fn(spec, ctx); } catch (err) {
    if (ctx.out) { try { fs.rmSync(ctx.out, { force: true }); } catch { /* still locked */ } }
    throw err;
  }
};

async function runStep(args, ctx, { duration, label, scale = [0, 1], onLine } = {}) {
  const [lo, hi] = scale;
  const r = ff.run(args, {
    duration,
    onStderrLine: onLine,
    onProgress: (p) => ctx.update({
      progress: lo + (hi - lo) * p.fraction,
      speed: p.speed ? `${p.speed.toFixed(2)}×` : '',
      eta: p.eta,
      detail: label || '',
      bytes: p.size,
    }),
  });
  ctx.setKill(() => r.kill());
  const res = await r.promise;
  if (res.killed) { const e = new Error('cancelled'); e.code = 'CANCELLED'; throw e; }
  return res;
}

function fail(res, msg) {
  const e = new Error(msg);
  e.detail = res.stderr.split('\n').filter(Boolean).slice(-8).join('\n');
  // an MP4/MOV cut off before it was finalised has no moov atom and can't be rebuilt without a reference file
  if (/moov atom not found/i.test(res.stderr)) e.code = 'NO_INDEX';
  else if (/Invalid data found when processing input/i.test(res.stderr) && !/\bframe=/.test(res.stderr)) e.code = 'UNREADABLE';
  return e;
}

async function analyze(spec, ctx) {
  const info = await ff.probe(spec.input);
  const lines = [];
  let total = 0;
  const res = await runStep(
    ['-v', 'error', '-i', spec.input, '-map', '0:v?', '-map', '0:a?', '-f', 'null', '-'],
    ctx,
    { duration: info.duration, label: 'scan', onLine: (l) => { if (l) { total++; if (lines.length < 40) lines.push(l); } } },
  );
  return { info, errors: total, samples: lines, ok: total === 0 && res.code === 0, exitCode: res.code };
}

const REPAIR_INPUT = ['-fflags', '+genpts+discardcorrupt+igndts', '-err_detect', 'ignore_err', '-analyzeduration', '100M', '-probesize', '100M'];

async function repair(spec, ctx) {
  const mode = spec.mode || 'auto';
  const inExt = extOf(spec.input);
  const info = await ff.probe(spec.input).catch(() => null);
  const duration = info?.duration || 0;
  const outExt = ['mp4', 'mkv', 'mov', 'webm'].includes(inExt) ? inExt : 'mkv';
  const out = outputFor(spec, 'repaired', outExt, ctx);
  const maps = ['-map', '0:v?', '-map', '0:a?'];
  if (outExt === 'mkv') maps.push('-map', '0:s?');

  const remux = (extra = []) => [...REPAIR_INPUT, '-i', spec.input, ...maps, '-c', 'copy', '-ignore_unknown',
    '-avoid_negative_ts', 'make_zero', '-max_muxing_queue_size', '9999', ...extra, ...(outExt === 'mp4' || outExt === 'mov' ? ['-movflags', '+faststart'] : []), out];

  const reencode = () => [...REPAIR_INPUT, '-i', spec.input, '-map', '0:v:0?', '-map', '0:a:0?',
    ...(outExt === 'webm'
      ? ['-c:v', 'libvpx-vp9', '-crf', '28', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-c:a', 'libopus', '-b:a', '160k']
      : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k']),
    '-af', 'aresample=async=1:first_pts=0', '-fps_mode', 'cfr', '-max_muxing_queue_size', '9999',
    ...(outExt === 'mp4' || outExt === 'mov' ? ['-movflags', '+faststart'] : []), out];

  const audiosync = () => [...REPAIR_INPUT, '-i', spec.input, '-map', '0:v?', '-map', '0:a?', '-c:v', 'copy',
    '-c:a', outExt === 'webm' ? 'libopus' : 'aac', '-b:a', '192k', '-af', 'aresample=async=1000:first_pts=0',
    '-max_muxing_queue_size', '9999', ...(outExt === 'mp4' ? ['-movflags', '+faststart'] : []), out];

  const cleanup = () => fs.rmSync(out, { force: true });
  const steps = { remux, reencode, audiosync, index: () => remux() };

  const report = { mode, steps: [] };
  const attempt = async (name, scale) => {
    cleanup();
    const res = await runStep(steps[name](), ctx, { duration, label: name, scale });
    report.steps.push({ name, code: res.code });
    return res;
  };

  if (mode !== 'auto') {
    const res = await attempt(mode, [0, 1]);
    if (res.code !== 0 || !fs.existsSync(out)) { cleanup(); throw fail(res, 'Repair failed'); }
    return { output: out, report };
  }

  // auto: scan, try the cheapest fix that gives a clean file, then verify
  ctx.update({ detail: 'scan', progress: 0 });
  const before = await analyze({ input: spec.input }, { update: (p) => ctx.update({ ...p, progress: (p.progress || 0) * 0.2 }), setKill: ctx.setKill });
  report.before = before.errors;
  let res = await attempt('remux', [0.2, 0.6]);
  let usable = res.code === 0 && fs.existsSync(out);
  if (usable) {
    const after = await analyze({ input: out }, { update: (p) => ctx.update({ ...p, progress: 0.6 + (p.progress || 0) * 0.15 }), setKill: ctx.setKill });
    report.afterRemux = after.errors;
    usable = after.errors === 0 || after.errors < before.errors / 2;
  }
  if (!usable) {
    res = await attempt('reencode', [0.75, 1]);
    if (res.code !== 0 || !fs.existsSync(out)) { cleanup(); throw fail(res, 'Repair failed'); }
    report.reencoded = true;
  }
  return { output: out, report };
}

const CRF = {
  h264: { small: 28, balanced: 23, high: 19 },
  h265: { small: 30, balanced: 26, high: 22 },
  av1: { small: 40, balanced: 34, high: 28 },
  vp9: { small: 40, balanced: 33, high: 28 },
};
const SPEED = { fast: { x: 'veryfast', av1: 10, vp9: 4 }, balanced: { x: 'medium', av1: 8, vp9: 2 }, slow: { x: 'slow', av1: 6, vp9: 1 } };

async function compress(spec, ctx) {
  const info = await ff.probe(spec.input);
  if (!info.hasVideo) throw new Error('This file has no video stream');
  const codec = spec.codec || 'h264';
  const container = codec === 'vp9' ? 'webm' : (spec.container || 'mp4');
  const out = outputFor(spec, 'compressed', container, ctx);
  const speed = SPEED[spec.speed || 'balanced'];
  const args = ['-i', spec.input, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn'];

  const vf = [];
  // 720p means the shorter side, so vertical phone videos keep their detail
  const turned = Math.abs(info.video.rotation || 0) % 180 === 90;
  const [w, hgt] = turned ? [info.video.height, info.video.width] : [info.video.width, info.video.height];
  if (spec.maxHeight && Math.min(w, hgt) > spec.maxHeight) vf.push(hgt > w ? `scale=${spec.maxHeight}:-2` : `scale=-2:${spec.maxHeight}`);
  else vf.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  if (spec.fps && info.video.fps > spec.fps + 0.5) vf.push(`fps=${spec.fps}`);
  args.push('-vf', vf.join(','));

  const audioK = spec.audioKbps || 128;
  let vKbps = null;
  if (spec.mode === 'size') {
    const totalKbps = (spec.targetMB * 8 * 1024 * 1024) / 1000 / Math.max(1, info.duration);
    vKbps = Math.max(60, Math.floor(totalKbps - (spec.removeAudio ? 0 : audioK) - 4));
  }
  const crf = spec.crf || CRF[codec][spec.quality || 'balanced'];

  if (codec === 'h264') {
    args.push('-c:v', 'libx264', '-preset', speed.x, '-pix_fmt', 'yuv420p');
    args.push(...(vKbps ? ['-b:v', `${vKbps}k`, '-maxrate', `${Math.round(vKbps * 1.5)}k`, '-bufsize', `${vKbps * 2}k`] : ['-crf', String(crf)]));
  } else if (codec === 'h265') {
    args.push('-c:v', 'libx265', '-preset', speed.x, '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-x265-params', 'log-level=error');
    args.push(...(vKbps ? ['-b:v', `${vKbps}k`, '-maxrate', `${Math.round(vKbps * 1.5)}k`, '-bufsize', `${vKbps * 2}k`] : ['-crf', String(crf)]));
  } else if (codec === 'av1') {
    args.push('-c:v', 'libsvtav1', '-preset', String(speed.av1), '-pix_fmt', 'yuv420p');
    args.push(...(vKbps ? ['-b:v', `${vKbps}k`] : ['-crf', String(crf)]));
  } else {
    args.push('-c:v', 'libvpx-vp9', '-row-mt', '1', '-deadline', 'good', '-cpu-used', String(speed.vp9), '-pix_fmt', 'yuv420p');
    args.push(...(vKbps ? ['-b:v', `${vKbps}k`] : ['-crf', String(crf), '-b:v', '0']));
  }

  if (spec.removeAudio) args.push('-an');
  else if (container === 'webm') args.push('-c:a', 'libopus', '-b:a', `${audioK}k`, '-ac', '2');
  else args.push('-c:a', 'aac', '-b:a', `${audioK}k`, '-ac', '2');
  if (container === 'mp4') args.push('-movflags', '+faststart');
  if (spec.stripMetadata) args.push('-map_metadata', '-1');
  args.push(out);

  const res = await runStep(args, ctx, { duration: info.duration, label: 'compress' });
  if (res.code !== 0 || !fs.existsSync(out)) { fs.rmSync(out, { force: true }); throw fail(res, 'Compression failed'); }
  const outSize = fs.statSync(out).size;
  return { output: out, report: { before: info.size, after: outSize, ratio: outSize / info.size } };
}

const AUDIO_TARGETS = {
  mp3: ['-c:a', 'libmp3lame'], m4a: ['-c:a', 'aac'], opus: ['-c:a', 'libopus'], ogg: ['-c:a', 'libvorbis'],
  flac: ['-c:a', 'flac'], wav: ['-c:a', 'pcm_s16le'], aac: ['-c:a', 'aac'],
};

async function convert(spec, ctx) {
  const info = await ff.probe(spec.input);
  const target = spec.target;
  const out = outputFor(spec, 'converted', target, ctx);
  const duration = info.duration;
  const kbps = spec.audioKbps || 192;
  let args;

  if (AUDIO_TARGETS[target]) {
    args = ['-i', spec.input, '-vn', '-map', '0:a:' + (spec.audioTrack || 0), ...AUDIO_TARGETS[target]];
    if (!['flac', 'wav'].includes(target)) args.push('-b:a', `${kbps}k`);
    if (target === 'm4a' || target === 'aac') args.push('-movflags', '+faststart');
    args.push(out);
  } else if (target === 'gif') {
    const fps = spec.gifFps || 12;
    const w = spec.gifWidth || 480;
    args = ['-i', spec.input, '-an', '-vf', `fps=${fps},scale=${w}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`, '-loop', '0', out];
  } else {
    args = ['-i', spec.input, '-map', '0:v:0?', '-map', '0:a?'];
    const ext = target;
    const keepSubs = ext === 'mkv';
    if (keepSubs) args.push('-map', '0:s?', '-c:s', 'copy'); else args.push('-sn');
    const vOk = { mp4: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4'], mov: ['h264', 'hevc', 'prores', 'mpeg4'], mkv: null, webm: ['vp8', 'vp9', 'av1'], avi: ['mpeg4', 'h264', 'mjpeg'] }[ext];
    const aOk = { mp4: ['aac', 'mp3', 'ac3', 'alac'], mov: ['aac', 'mp3', 'alac', 'pcm_s16le'], mkv: null, webm: ['opus', 'vorbis'], avi: ['mp3', 'ac3', 'pcm_s16le'] }[ext];
    const canCopyV = spec.quality === 'copy' && (!vOk || !info.hasVideo || vOk.includes(info.video.codec));
    const canCopyA = spec.quality === 'copy' && (!aOk || info.audio.every((a) => aOk.includes(a.codec)));
    if (canCopyV) args.push('-c:v', 'copy');
    else if (ext === 'webm') args.push('-c:v', 'libvpx-vp9', '-crf', spec.quality === 'high' ? '28' : '34', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '3');
    else if (ext === 'avi') args.push('-c:v', 'mpeg4', '-q:v', '3');
    else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', spec.quality === 'high' ? '18' : '22', '-pix_fmt', 'yuv420p');
    if (canCopyA) args.push('-c:a', 'copy');
    else if (ext === 'webm') args.push('-c:a', 'libopus', '-b:a', `${kbps}k`);
    else if (ext === 'avi') args.push('-c:a', 'libmp3lame', '-b:a', `${kbps}k`);
    else args.push('-c:a', 'aac', '-b:a', `${kbps}k`);
    if (ext === 'mp4' || ext === 'mov') args.push('-movflags', '+faststart');
    args.push(out);
  }
  const res = await runStep(args, ctx, { duration, label: 'convert' });
  if (res.code !== 0 || !fs.existsSync(out)) { fs.rmSync(out, { force: true }); throw fail(res, 'Conversion failed'); }
  return { output: out, report: { before: info.size, after: fs.statSync(out).size } };
}

const TRIM_AUDIO = { mp3: ['libmp3lame', '192k'], flac: ['flac'], wav: ['pcm_s16le'], ogg: ['libvorbis', '192k'], opus: ['libopus', '160k'], webm: ['libopus', '160k'] };

async function trim(spec, ctx) {
  const info = await ff.probe(spec.input);
  const start = Math.max(0, Number(spec.start) || 0);
  const end = Number(spec.end) > start ? Number(spec.end) : info.duration;
  const inExt = extOf(spec.input);
  const ext = ['mp4', 'mkv', 'mov', 'webm', 'mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus'].includes(inExt) ? inExt : 'mkv';
  const out = outputFor(spec, 'trimmed', ext, ctx);
  const [aCodec, aRate] = TRIM_AUDIO[ext] || ['aac', '192k'];
  const vCodec = ext === 'webm'
    ? ['-c:v', 'libvpx-vp9', '-crf', '28', '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '3']
    : ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18'];
  const args = spec.mode === 'precise'
    ? ['-i', spec.input, '-ss', String(start), '-to', String(end),
      ...(info.hasVideo ? ['-map', '0:v:0', ...vCodec, '-pix_fmt', 'yuv420p'] : []), '-map', '0:a?',
      '-c:a', aCodec, ...(aRate ? ['-b:a', aRate] : []), out]
    : ['-ss', String(start), '-to', String(end), '-i', spec.input, '-map', '0:v?', '-map', '0:a?', ...(ext === 'mkv' ? ['-map', '0:s?'] : []),
      '-c', 'copy', '-avoid_negative_ts', 'make_zero', out];
  const res = await runStep(args, ctx, { duration: end - start, label: 'trim' });
  if (res.code !== 0 || !fs.existsSync(out)) { fs.rmSync(out, { force: true }); throw fail(res, 'Trim failed'); }
  return { output: out, report: { start, end } };
}

module.exports = { analyze, repair: tidy(repair), compress: tidy(compress), convert: tidy(convert), trim: tidy(trim), AUDIO_TARGETS };
