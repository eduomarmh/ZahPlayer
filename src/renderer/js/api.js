// wrapper around the preload bridge
export const zah = window.zah;
export async function api(channel, ...args) {
  const res = await zah.invoke(channel, ...args);
  if (res.ok) return res.data;
  throw Object.assign(new Error(res.error.message), { code: res.error.code, detail: res.error.detail });
}
export const on = (channel, cb) => zah.on(channel, cb);
export const isMac = zah.platform === 'darwin';
export const isWin = zah.platform === 'win32';
