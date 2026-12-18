// Engine self-test: generates sample media with FFmpeg and runs every tool (analyze/repair/compress/convert/trim/prepare).
// Run:  npm test   (needs a display or xvfb on Linux:  xvfb-run -a npx electron scripts/selftest.js --no-sandbox)
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'zah-selftest-'));
app.setPath('userData', path.join(work, 'ud'));
app.disableHardwareAcceleration();

let pass = 0; let failN = 0;
const ok = (c, name, extra = '') => { (c ? pass++ : failN++); console.log(`${c ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); };

app.whenReady().then(async () => {
  try {
    require('../src/main/paths').dirs; // eslint-disable-line
    const { ensureDirs } = require('../src/main/paths');
    ensureDirs?.();
    const settings = require('../src/main/settings'); settings.init();
    const deps = require('../src/main/deps');
    const ff = require('../src/main/ffmpeg');
    const tools = require('../src/main/tools');
    const FF = deps.ffmpegPath();
    ok(!!FF && fs.existsSync(FF), 'ffmpeg found', FF);
    const gen = (name, args) => { const out = path.join(work, name); const r = spawnSync(FF, ['-y', '-loglevel', 'error', ...args, out]); if (r.status) throw new Error(r.stderr.toString()); return out; };

    const good = gen('good.mp4', ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest']);
    const mkv = gen('exotic.mkv', ['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=6', '-c:v', 'libx265', '-c:a', 'libvorbis', '-shortest']);
    const avi = gen('old.avi', ['-f', 'lavfi', '-i', 'testsrc=size=480x270:rate=25:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=5', '-c:v', 'mpeg4', '-c:a', 'mp3', '-shortest']);
    // damaged copy (index at the front, like most downloads): garbage in the middle + cut-off tail
    const fs1 = gen('good-faststart.mp4', ['-i', good, '-c', 'copy', '-movflags', '+faststart']);
    const buf = fs.readFileSync(fs1); const bad = path.join(work, 'damaged.mp4');
    const cut = Buffer.from(buf.subarray(0, Math.floor(buf.length * 0.8)));
    for (let i = 0; i < 4000; i++) cut[Math.floor(cut.length * 0.4) + i] = (i * 31) & 255;
    fs.writeFileSync(bad, cut);
    // unrecoverable: index at the end was cut off
    const noMoov = path.join(work, 'no-moov.mp4'); fs.writeFileSync(noMoov, fs.readFileSync(good).subarray(0, Math.floor(fs.statSync(good).size * 0.6)));

    const ctx = () => ({ update() {}, setKill() {} });
    const outDir = path.join(work, 'out');

    const info = await ff.probe(good);
    ok(info.video?.width === 1280 && Math.abs(info.duration - 12) < 0.5 && info.audio.length === 1, 'probe', `${info.video?.width}x${info.video?.height} ${info.duration}s`);

    const a = await tools.analyze({ input: good }, ctx());
    ok(a.ok, 'analyze clean file reports no errors');
    const a2 = await tools.analyze({ input: bad }, ctx());
    ok(a2.errors > 0 || !a2.ok, 'analyze damaged file reports problems', `${a2.errors} lines`);

    const rep = await tools.repair({ input: bad, mode: 'auto', outputDir: outDir }, ctx());
    ok(rep.output && fs.existsSync(rep.output) && fs.statSync(rep.output).size > 10000, 'repair damaged → output exists', rep.output && path.basename(rep.output));
    if (rep.output) { const ri = await ff.probe(rep.output).catch(() => null); ok(!!ri && ri.duration > 3, 'repaired file probes OK', ri && `${ri.duration.toFixed(1)}s`); }

    try { await tools.repair({ input: noMoov, mode: 'auto', outputDir: outDir }, ctx()); ok(false, 'repair of index-less truncated mp4 should fail clearly'); }
    catch (e) { ok(e.code === 'NO_INDEX', 'index-less truncated mp4 → clear NO_INDEX error', e.code); }

    const rep2 = await tools.repair({ input: good, mode: 'index', outputDir: outDir }, ctx());
    ok(rep2.output && fs.existsSync(rep2.output), 'repair (index/faststart)');
    const rep3 = await tools.repair({ input: good, mode: 'reencode', outputDir: outDir }, ctx());
    ok(rep3.output && fs.existsSync(rep3.output), 'repair (full re-encode)');

    const cq = await tools.compress({ input: good, mode: 'quality', preset: 'small', codec: 'h264', outputDir: outDir }, ctx());
    ok(cq.output && fs.statSync(cq.output).size < fs.statSync(good).size, 'compress by quality is smaller', cq.output && `${fs.statSync(good).size} → ${fs.statSync(cq.output).size}`);
    const cs = await tools.compress({ input: good, mode: 'size', targetMB: 0.5, codec: 'h264', maxHeight: 480, outputDir: outDir }, ctx());
    ok(cs.output && fs.statSync(cs.output).size < 900000, 'compress to target size', cs.output && `${fs.statSync(cs.output).size} B`);

    for (const [t, ext] of [['mp4', 'mp4'], ['webm', 'webm'], ['mkv', 'mkv'], ['gif', 'gif'], ['mp3', 'mp3'], ['m4a', 'm4a'], ['flac', 'flac']]) {
      try { const c = await tools.convert({ input: mkv, target: t, quality: 'balanced', outputDir: outDir }, ctx()); ok(c.output && fs.existsSync(c.output) && fs.statSync(c.output).size > 500, `convert mkv → ${t}`); }
      catch (e) { ok(false, `convert mkv → ${t}`, e.message); }
    }

    const tf = await tools.trim({ input: good, start: 2, end: 5, mode: 'fast', outputDir: outDir }, ctx());
    const ti = tf.output && await ff.probe(tf.output);
    ok(ti && Math.abs(ti.duration - 3) < 1.6, 'trim fast ≈3s', ti && ti.duration.toFixed(2));
    const tp = await tools.trim({ input: good, start: 2, end: 5, mode: 'precise', outputDir: outDir }, ctx());
    const tpi = tp.output && await ff.probe(tp.output);
    ok(tpi && Math.abs(tpi.duration - 3) < 0.3, 'trim precise ≈3s', tpi && tpi.duration.toFixed(2));

    // playback preparation levels
    ok(ff.decideLevel(await ff.probe(good), good) === 0, 'h264/aac mp4 plays natively (level 0)');
    const lvMkv = ff.decideLevel(await ff.probe(mkv), mkv); ok(lvMkv >= 1, 'hevc/vorbis mkv needs prepare', `level ${lvMkv}`);
    const lvAvi = ff.decideLevel(await ff.probe(avi), avi); ok(lvAvi === 2, 'mpeg4/mp3 avi needs transcode', `level ${lvAvi}`);
    const prep = await ff.prepare(avi, { minLevel: 2, onProgress() {} });
    ok(prep && fs.existsSync(prep.path || prep.file || prep), 'prepare(avi) produced a playable file', JSON.stringify(prep).slice(0, 80));

    // subtitles
    const srt = path.join(work, 'good.ar.srt');
    fs.writeFileSync(srt, '1\n00:00:01,000 --> 00:00:03,000\nمرحبا بالعالم\n\n2\n00:00:04,000 --> 00:00:06,000\nHello world\n');
    const subs = await ff.subtitlesFor(good);
    ok(subs.length === 1 && /WEBVTT/.test(fs.readFileSync(subs[0].file, 'utf8')) && /مرحبا/.test(fs.readFileSync(subs[0].file, 'utf8')), 'external SRT → VTT (Arabic preserved)', subs[0]?.lang);
  } catch (e) { ok(false, 'unexpected error', e.stack); }
  console.log(`\n${pass} passed, ${failN} failed   (work dir: ${work})`);
  app.exit(failN ? 1 : 0);
});
