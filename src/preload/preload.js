'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const INVOKE = /^(settings|app|lib|progress|play|dl|jobs|tools|deps|pl):[A-Za-z]+$/;
const EVENTS = new Set(['jobs:update', 'jobs:removed', 'jobs:done', 'settings:changed', 'prepare:progress', 'deps:progress', 'app:open', 'app:focus', 'app:fullscreen', 'app:transport', 'app:update']);

contextBridge.exposeInMainWorld('zah', {
  platform: process.platform,
  async invoke(channel, ...args) {
    if (!INVOKE.test(channel)) throw new Error(`Blocked channel: ${channel}`);
    // the bridge strips code and detail from thrown errors, so api.js does the throwing
    return ipcRenderer.invoke(channel, ...args);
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
