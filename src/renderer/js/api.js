/** Thin wrapper over the preload bridge. */
export const zah = window.zah;
export const api = (channel, ...args) => zah.invoke(channel, ...args);
export const on = (channel, cb) => zah.on(channel, cb);
export const isMac = zah.platform === 'darwin';
export const isWin = zah.platform === 'win32';
