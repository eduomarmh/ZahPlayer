// Shortcut matching works on KeyboardEvent.code, so it doesn't depend on the keyboard layout.

export const ACTION_GROUPS = [
  { id: 'playback', actions: ['playPause', 'seekBackShort', 'seekForwardShort', 'seekBackLong', 'seekForwardLong', 'frameBack', 'frameForward', 'speedUp', 'speedDown', 'speedReset', 'seekStart', 'seekEnd', 'loop', 'abLoop', 'note', 'nextItem', 'prevItem'] },
  { id: 'audio', actions: ['volumeUp', 'volumeDown', 'mute'] },
  { id: 'view', actions: ['fullscreen', 'theater', 'miniplayer', 'pip', 'zoomIn', 'zoomOut', 'zoomReset', 'screenshot', 'stats'] },
  { id: 'subtitles', actions: ['captions', 'captionSizeUp', 'captionSizeDown'] },
  { id: 'jump', actions: ['jump0', 'jump1', 'jump2', 'jump3', 'jump4', 'jump5', 'jump6', 'jump7', 'jump8', 'jump9'] },
  { id: 'app', actions: ['focusSearch', 'toggleSidebar'] },
];
export const GLOBAL_ACTIONS = new Set(['focusSearch', 'toggleSidebar']);

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

const ALIAS = { NumpadAdd: 'Equal', NumpadSubtract: 'Minus', NumpadDecimal: 'Period' };

export function bindingFromEvent(e) {
  if (MODIFIER_CODES.test(e.code) || !e.code) return null;
  const mods = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Meta');
  return [...mods, ALIAS[e.code] || e.code].join('+');
}

const CODE_LABEL = {
  Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Comma: ',', Period: '.', Slash: '/', Backslash: '\\',
  Equal: '+', Minus: '−', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Enter: 'Enter', Escape: 'Esc',
  Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', Delete: 'Del', Backspace: '⌫', Tab: 'Tab',
};
const SPECIAL = { 'Shift+Period': '>', 'Shift+Comma': '<', 'Shift+Equal': '+' };

export function labelParts(binding) {
  if (!binding) return [];
  if (SPECIAL[binding]) return [SPECIAL[binding]];
  return binding.split('+').map((p) => {
    if (CODE_LABEL[p]) return CODE_LABEL[p];
    if (/^Key[A-Z]$/.test(p)) return p.slice(3);
    if (/^Digit\d$/.test(p)) return p.slice(5);
    if (/^Numpad\d$/.test(p)) return 'Num ' + p.slice(6);
    return p;
  });
}

export class Shortcuts {
  constructor() { this.map = new Map(); }

  load(bindings) {
    this.map.clear();
    for (const [action, list] of Object.entries(bindings || {})) for (const b of list) if (b) this.map.set(b, action);
  }

  match(e) {
    const b = bindingFromEvent(e);
    if (!b) return null;
    // "+" is Shift+Equal on most layouts, so let a plain Equal binding match it too
    return this.map.get(b) || (b === 'Shift+Equal' ? this.map.get('Equal') : null) || null;
  }

  // which other action already uses this binding
  conflict(binding, exceptAction) {
    const a = this.map.get(binding);
    return a && a !== exceptAction ? a : null;
  }
}

export const shortcuts = new Shortcuts();
