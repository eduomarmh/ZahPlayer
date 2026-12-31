// Text for the GitHub release, taken from src/shared/changes.json.
// usage: node scripts/release-notes.js (writes dist/notes.md)
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');
const notes = require('../src/shared/changes.json')[version];
const dist = path.join(__dirname, '..', 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'notes.md'), notes ? `${notes.en.map((l) => `- ${l}`).join('\n')}\n` : `Version ${version}\n`);
