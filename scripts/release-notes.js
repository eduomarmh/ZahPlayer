// Text for the GitHub release, taken from src/shared/changes.json.
// usage: node scripts/release-notes.js dist/notes.md
const fs = require('node:fs');
const { version } = require('../package.json');
const notes = require('../src/shared/changes.json')[version];
fs.writeFileSync(process.argv[2], notes ? `${notes.en.map((l) => `- ${l}`).join('\n')}\n` : `Version ${version}\n`);
