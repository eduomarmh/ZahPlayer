import { api, on } from './api.js';
import { state, bus } from './bus.js';

export async function refreshEngines() {
  state.engines = await api('deps:status');
  bus.emit('engines:changed');
  return state.engines;
}

/** Install an engine ('ytdlp' | 'ffmpeg') reporting progress 0..1 through onProgress. */
export async function installEngine(name, onProgress) {
  const off = on('deps:progress', (p) => { if (p.name === name) onProgress?.(p.fraction); });
  try {
    await api(name === 'ytdlp' ? 'deps:installYtdlp' : 'deps:installFfmpeg');
    await api('deps:resetJs');
  } finally { off(); }
  return refreshEngines();
}
