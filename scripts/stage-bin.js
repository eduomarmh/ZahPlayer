// Copies the engines that ship inside the installer into build/bin/<platform>/ (picked up by electron-builder's extraResources).
// ffprobe comes from the ffprobe-static npm package (it contains every platform). ffmpeg is staged only when the matching
// binary is available locally; otherwise the app offers a one-click download of it on first run (Settings → Engines).
// usage: node scripts/stage-bin.js win32 x64
const fs = require('node:fs');
const path = require('node:path');
const PLATFORMS = ['win32', 'darwin', 'linux'];
const ARCHS = ['x64', 'arm64', 'ia32'];
const platform = process.argv[2] || process.platform;
const arch = process.argv[3] || process.arch;
if (!PLATFORMS.includes(platform) || !ARCHS.includes(arch)) { console.error(`Unsupported target: ${platform} ${arch}`); process.exit(1); }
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
