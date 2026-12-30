'use strict';
const { EventEmitter } = require('node:events');
const path = require('node:path');
const crypto = require('node:crypto');
const { dirs } = require('./paths');
const { JsonStore } = require('./store');
const settings = require('./settings');
const ytdlp = require('./ytdlp');
const tools = require('./tools');

const RUNNERS = {
  download: (spec, ctx) => ytdlp.download(spec, ctx),
  analyze: (spec, ctx) => tools.analyze(spec, ctx),
  repair: (spec, ctx) => tools.repair(spec, ctx),
  compress: (spec, ctx) => tools.compress(spec, ctx),
  convert: (spec, ctx) => tools.convert(spec, ctx),
  trim: (spec, ctx) => tools.trim(spec, ctx),
};

const PUBLIC = ['id', 'type', 'title', 'subtitle', 'thumbnail', 'status', 'progress', 'speed', 'eta', 'detail', 'phase', 'item',
  'output', 'outputs', 'folder', 'error', 'report', 'bytes', 'items', 'createdAt', 'startedAt', 'finishedAt', 'spec'];

class Jobs extends EventEmitter {
  constructor() {
    super();
    this.jobs = new Map();
    this.store = null;
    this._lastEmit = new Map();
    this.active = new Set();
    this.closing = false;
  }

  init() {
    this.store = new JsonStore(path.join(dirs.data, 'jobs.json'), { list: [] });
    for (const j of this.store.get('list', [])) {
      if (j.status === 'running' || j.status === 'queued') {
        j.status = j.type === 'download' ? 'paused' : 'canceled';
        j.speed = ''; j.eta = null;
      }
      this.jobs.set(j.id, j);
    }
  }

  view(job) {
    const o = {};
    for (const k of PUBLIC) o[k] = job[k];
    return o;
  }

  list() { return [...this.jobs.values()].map((j) => this.view(j)).sort((a, b) => b.createdAt - a.createdAt); }

  persist() {
    const list = [...this.jobs.values()].filter((j) => j.type !== 'analyze').slice(-120).map((j) => this.view(j));
    this.store.set('list', list);
  }

  emitUpdate(job, force = false) {
    if (!this.jobs.has(job.id)) return; // removed while it was still running
    const now = Date.now();
    if (!force && now - (this._lastEmit.get(job.id) || 0) < 200) return;
    this._lastEmit.set(job.id, now);
    this.emit('update', this.view(job));
  }

  add({ type, title, subtitle = '', thumbnail = '', spec }) {
    const job = {
      id: crypto.randomUUID(), type, title, subtitle, thumbnail, spec, status: 'queued', progress: 0, speed: '', eta: null,
      detail: '', phase: '', item: null, items: null, output: '', outputs: [], folder: '', error: null, report: null, bytes: 0,
      createdAt: Date.now(), startedAt: 0, finishedAt: 0, _kill: null,
    };
    this.jobs.set(job.id, job);
    this.emitUpdate(job, true);
    this.persist();
    this.pump();
    return this.view(job);
  }

  lane(job) { return job.type === 'download' ? 'dl' : 'tool'; }

  limit(lane) { return lane === 'dl' ? Math.max(1, Math.min(6, settings.get().download.concurrency || 2)) : 1; }

  pump() {
    if (this.closing) return;
    for (const lane of ['dl', 'tool']) {
      const running = [...this.jobs.values()].filter((j) => this.lane(j) === lane && j.status === 'running').length;
      let free = this.limit(lane) - running;
      for (const j of this.jobs.values()) {
        if (free <= 0) break;
        if (j.status === 'queued' && this.lane(j) === lane) { free--; this.run(j); }
      }
    }
  }

  async run(job, attempt = 0) {
    this.active.add(job.id);
    job.status = 'running';
    job.startedAt = job.startedAt || Date.now();
    job.error = null;
    this.emitUpdate(job, true);
    const ctx = {
      update: (patch) => { Object.assign(job, patch); this.emitUpdate(job); },
      setKill: (fn) => { job._kill = fn; },
    };
    try {
      const res = await RUNNERS[job.type](job.spec, ctx);
      job.status = 'done';
      job.progress = 1;
      job.speed = ''; job.eta = null; job.phase = ''; job.detail = '';
      if (res) {
        job.output = res.output || '';
        job.outputs = res.outputs || (res.output ? [res.output] : []);
        job.folder = res.folder || (res.output ? path.dirname(res.output) : '');
        job.report = res.report || (res.errors !== undefined ? { errors: res.errors, samples: res.samples, ok: res.ok, info: res.info } : null) || (res.partial ? { partial: true } : null);
      }
      job.finishedAt = Date.now();
      this.emit('done', this.view(job));
    } catch (err) {
      if (err.code === 'RETRY_NO_JS' && attempt < 1) return await this.run(job, attempt + 1);
      job.speed = ''; job.eta = null;
      if (err.code === 'CANCELLED') job.status = 'canceled';
      else if (err.code === 'PAUSED') job.status = 'paused';
      else {
        job.status = 'error';
        job.error = { code: err.code || 'UNKNOWN', message: err.message, detail: err.detail || '' };
      }
      job.finishedAt = Date.now();
    } finally {
      job._kill = null;
      this.active.delete(job.id);
      this.emit('idle');
      this.emitUpdate(job, true);
      this.persist();
      this.pump();
    }
  }

  cancel(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    if (j.status === 'running' && j._kill) j._kill('cancel');
    else if (j.status === 'queued' || j.status === 'paused') { j.status = 'canceled'; this.emitUpdate(j, true); this.persist(); }
  }

  pause(id) {
    const j = this.jobs.get(id);
    if (j && j.type === 'download' && j.status === 'running' && j._kill) j._kill('pause');
    else if (j && j.status === 'queued') { j.status = 'paused'; this.emitUpdate(j, true); }
  }

  resume(id, { noSubtitles = false } = {}) {
    const j = this.jobs.get(id);
    if (j && noSubtitles) j.spec = { ...j.spec, subtitles: 'none' };
    if (j && (j.status === 'paused' || j.status === 'error' || j.status === 'canceled')) {
      j.status = 'queued'; j.error = null; j.finishedAt = 0;
      this.emitUpdate(j, true);
      this.pump();
    }
  }

  remove(id) {
    const j = this.jobs.get(id);
    if (!j) return;
    if (j.status === 'running' && j._kill) j._kill('cancel');
    this.jobs.delete(id);
    this._lastEmit.delete(id);
    this.emit('removed', id);
    this.persist();
  }

  clearFinished() {
    for (const [id, j] of this.jobs) {
      if (['done', 'error', 'canceled'].includes(j.status)) { this.jobs.delete(id); this._lastEmit.delete(id); this.emit('removed', id); }
    }
    this.persist();
  }

  // on quit, so no child processes are left behind; tells whether something was still running
  shutdown() {
    this.closing = true;
    for (const j of this.jobs.values()) if (j.status === 'running' && j._kill) { try { j._kill('pause'); } catch { /* ignore */ } }
    this.store?.flush();
    return this.active.size > 0;
  }

  settled() {
    return new Promise((resolve) => {
      const check = () => { if (!this.active.size) { this.off('idle', check); resolve(); } };
      this.on('idle', check);
      check();
    });
  }

  flush() { this.store?.flush(); }

  folders() { return [...this.jobs.values()].map((j) => j.folder || j.spec?.outputDir).filter(Boolean); }
}

module.exports = new Jobs();
