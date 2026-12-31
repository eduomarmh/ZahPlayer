// Copies the bundled engines to build/bin/<platform>/ for electron-builder.
// ffprobe comes from ffprobe-static. ffmpeg is only copied if a matching binary is available here,
// otherwise the app downloads it on first run (Settings, Engines).
// usage: node scripts/stage-bin.js win32 x64
const fs = require('node:fs');
const path = require('node:path');
const PLATFORMS = ['win32', 'darwin', 'linux'];
const ARCHS = ['x64', 'arm64', 'ia32'];
const wanted = [process.argv[2] || process.platform, process.argv[3] || process.arch];
const platform = PLATFORMS.find((p) => p === wanted[0]);
const arch = ARCHS.find((a) => a === wanted[1]);
if (!platform || !arch) { console.error(`Unsupported target: ${wanted.join(' ')}`); process.exit(1); }
const exe = platform === 'win32' ? '.exe' : '';
const out = path.join(__dirname, '..', 'build', 'bin', platform);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const root = path.join(__dirname, '..', 'node_modules');
const probe = path.join(root, 'ffprobe-static', 'bin', platform, arch, `ffprobe${exe}`);
if (fs.existsSync(probe)) { fs.copyFileSync(probe, path.join(out, `ffprobe${exe}`)); fs.chmodSync(path.join(out, `ffprobe${exe}`), 0o755); console.log('staged ffprobe'); } else console.log('! ffprobe not found for', platform, arch);
if (platform === process.platform && arch === process.arch) {
  try { const ff = require('ffmpeg-static'); if (ff && fs.existsSync(ff)) { fs.copyFileSync(ff, path.join(out, `ffmpeg${exe}`)); fs.chmodSync(path.join(out, `ffmpeg${exe}`), 0o755); console.log('staged ffmpeg'); } } catch { /* optional */ }
} else console.log('ffmpeg is downloaded by the app on first run for', platform, arch);
