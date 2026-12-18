'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Small JSON file store with atomic, debounced writes. No native deps. */
class JsonStore {
  constructor(file, fallback = {}) {
    this.file = file;
    this.data = fallback;
    this._timer = null;
    this._load(fallback);
  }

  _load(fallback) {
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.data = fallback;
    }
  }

  get(key, def) {
    return key in this.data ? this.data[key] : def;
  }

  set(key, value) {
    this.data[key] = value;
    this.save();
  }

  delete(key) {
    delete this.data[key];
    this.save();
  }

  save() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 400);
  }

  flush() {
    clearTimeout(this._timer);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] write failed', this.file, err.message);
    }
  }
}

module.exports = { JsonStore };
