'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE = /^(settings|app|lib|progress|play|dl|jobs|tools|deps|pl):[A-Za-z]+$/;
const EVENTS = new Set(['jobs:update', 'jobs:removed', 'jobs:done', 'settings:changed', 'prepare:progress', 'deps:progress', 'app:open', 'app:focus', 'app:fullscreen']);

contextBridge.exposeInMainWorld('zah', {
  platform: process.platform,
  async invoke(channel, ...args) {
    if (!INVOKE.test(channel)) throw new Error(`Blocked channel: ${channel}`);
    const res = await ipcRenderer.invoke(channel, ...args);
    if (!res.ok) {
      const e = new Error(res.error.message);
      e.code = res.error.code;
      e.detail = res.error.detail;
      throw e;
    }
    return res.data;
  },
  on(channel, cb) {
    if (!EVENTS.has(channel)) throw new Error(`Blocked event: ${channel}`);
    const fn = (_e, ...a) => cb(...a);
    ipcRenderer.on(channel, fn);
    return () => ipcRenderer.removeListener(channel, fn);
  },
  pathForFile(file) {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
});
