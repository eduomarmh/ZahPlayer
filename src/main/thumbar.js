'use strict';
// Previous / play / next under the taskbar preview (Windows only).
const path = require('node:path');
const { nativeImage, nativeTheme } = require('electron');

const icon = (name) => {
  // the taskbar follows the Windows theme, not the theme picked in the app
  const dark = nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ?? true;
  return nativeImage.createFromPath(path.join(__dirname, 'thumbar', `${name}-${dark ? 'light' : 'dark'}.png`));
};

function setThumbar(win, s, click) {
  if (!win?.setThumbarButtons) return;
  if (!s?.active) { win.setThumbarButtons([]); return; }
  const btn = (name, tooltip, action, enabled = true) => ({ tooltip, icon: icon(name), flags: enabled ? ['enabled'] : ['disabled'], click: () => click(action) });
  win.setThumbarButtons([
    btn('prev', s.labels.prev, 'prev', s.hasPrev),
    s.playing ? btn('pause', s.labels.pause, 'toggle') : btn('play', s.labels.play, 'toggle'),
    btn('next', s.labels.next, 'next', s.hasNext),
  ]);
}

module.exports = { setThumbar };
