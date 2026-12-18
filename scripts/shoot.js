// Dev-only harness: boots the real app against a throwaway profile, visits routes, saves screenshots and console errors.
// usage: xvfb-run -a npx electron scripts/shoot.js --no-sandbox -- <outDir> <mediaRoot> <steps.json>
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(process.argv.indexOf('--') + 1);
const [outDir, mediaRoot, stepsFile] = argv;
const ud = fs.mkdtempSync('/tmp/zah-ud-');
app.setPath('userData', ud);
fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ libraryRoots: [mediaRoot], downloadDir: mediaRoot, language: 'en', theme: 'dark' }));
fs.mkdirSync(outDir, { recursive: true });
require('../src/main/main.js');
const steps = JSON.parse(fs.readFileSync(stepsFile, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  let win;
  for (let i = 0; i < 100 && !(win = BrowserWindow.getAllWindows()[0]); i++) await sleep(100);
  win.setSize(1360, 860);
  const logs = [];
  win.webContents.on('console-message', (e, ...rest) => { const d = e.message !== undefined ? e : { level: rest[0], message: rest[1], lineNumber: rest[2], sourceId: rest[3] }; logs.push(`[${d.level}] ${d.message} (${String(d.sourceId || '').split('/').slice(-2).join('/')}:${d.lineNumber})`); });
  win.webContents.on('render-process-gone', (_e, d) => logs.push('RENDER GONE ' + JSON.stringify(d)));
  await sleep(2500);
  for (const s of steps) {
    try {
      if (s.js) { const r = await win.webContents.executeJavaScript(s.js, true); if (s.print) logs.push(`[js] ${JSON.stringify(r)}`); }
      if (s.input) win.webContents.sendInputEvent(s.input);
      if (s.hash) await win.webContents.executeJavaScript(`location.hash=${JSON.stringify(s.hash)}`);
      if (s.wait) await sleep(s.wait);
      if (s.shot) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(outDir, s.shot + '.png'), img.toPNG()); }
    } catch (e) { logs.push('STEP ERROR ' + JSON.stringify(s).slice(0, 120) + ' :: ' + e.message); }
  }
  fs.writeFileSync(path.join(outDir, 'console.log'), logs.join('\n'));
  app.exit(0);
});
