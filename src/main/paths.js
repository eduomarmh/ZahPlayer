'use strict';
const { app } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const userData = () => app.getPath('userData');
const dirs = {
  get data() { return userData(); },
  get bin() { return path.join(userData(), 'bin'); },
  get thumbs() { return path.join(userData(), 'cache', 'thumbs'); },
  get prepared() { return path.join(userData(), 'cache', 'prepared'); },
  get subs() { return path.join(userData(), 'cache', 'subs'); },
  get tmp() { return path.join(userData(), 'cache', 'tmp'); },
  get videos() { return app.getPath('videos'); },
  get defaultLibrary() { return path.join(app.getPath('videos'), 'ZahPlayer'); },
  get pictures() { return app.getPath('pictures'); },
};

function ensureDirs() {
  for (const d of [dirs.bin, dirs.thumbs, dirs.prepared, dirs.subs, dirs.tmp]) fs.mkdirSync(d, { recursive: true });
}

module.exports = { dirs, ensureDirs };
