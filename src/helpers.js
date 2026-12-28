'use strict';

const crypto = require('crypto');

const NUMPAD_ALT = {
  0: 'NumpadInsert',
  1: 'NumpadEnd',
  2: 'NumpadArrowDown',
  3: 'NumpadPageDown',
  4: 'NumpadArrowLeft',
  6: 'NumpadArrowRight',
  7: 'NumpadHome',
  8: 'NumpadArrowUp',
  9: 'NumpadPageUp'
};

const NAMED_KEYS = {
  space: ['Space'], tab: ['Tab'], enter: ['Enter'], return: ['Enter'], esc: ['Escape'], escape: ['Escape'],
  backspace: ['Backspace'], delete: ['Delete'], insert: ['Insert'], home: ['Home'], end: ['End'],
  pageup: ['PageUp'], pagedown: ['PageDown'], up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'],
  '-': ['Minus'], '=': ['Equal'], ',': ['Comma'], '.': ['Period'], '/': ['Slash'], ';': ['Semicolon'],
  "'": ['Quote'], '`': ['Backquote'], '[': ['BracketLeft'], ']': ['BracketRight'], '\\': ['Backslash'],
  numadd: ['NumpadAdd'], numsub: ['NumpadSubtract'], nummult: ['NumpadMultiply'], numdiv: ['NumpadDivide'],
  numdec: ['NumpadDecimal', 'NumpadDelete']
};

function parseAccelerator(accelerator, lib, platform = process.platform) {
  const parts = String(accelerator).split('+').map(p => p.trim());
  if (parts.some(p => !p)) {
    return null;
  }
  const keyToken = parts.pop();
  const spec = { ctrl: false, alt: false, shift: false, meta: false, keycodes: new Set(), typing: true };
  for (const mod of parts) {
    const m = mod.toLowerCase();
    if (m === 'commandorcontrol' || m === 'cmdorctrl') {
      spec[platform === 'darwin' ? 'meta' : 'ctrl'] = true;
    } else if (m === 'control' || m === 'ctrl') {
      spec.ctrl = true;
    } else if (m === 'alt' || m === 'option') {
      spec.alt = true;
    } else if (m === 'shift') {
      spec.shift = true;
    } else if (m === 'super' || m === 'meta' || m === 'command' || m === 'cmd') {
      spec.meta = true;
    } else {
      return null;
    }
  }

  const names = [];
  const lower = keyToken.toLowerCase();
  let isFKey = false;
  if (/^[a-z]$/.test(lower)) {
    names.push(lower.toUpperCase());
  } else if (/^\d$/.test(lower)) {
    names.push(lower);
  } else if (/^f\d{1,2}$/.test(lower)) {
    names.push(lower.toUpperCase());
    isFKey = true;
  } else if (/^num\d$/.test(lower)) {
    const d = Number(lower.slice(3));
    names.push(`Numpad${d}`);
    if (NUMPAD_ALT[d]) {
      names.push(NUMPAD_ALT[d]);
    }
  } else if (NAMED_KEYS[lower]) {
    names.push(...NAMED_KEYS[lower]);
  } else {
    return null;
  }

  for (const name of names) {
    const code = lib && lib.UiohookKey ? lib.UiohookKey[name] : undefined;
    if (typeof code === 'number') {
      spec.keycodes.add(code);
    }
  }
  if (!spec.keycodes.size) {
    return null;
  }
  spec.typing = !spec.ctrl && !spec.alt && !spec.meta && !isFKey;
  return spec;
}

function sanitizeSoundboard(raw) {
  const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.soundboard) ? raw.soundboard : []);
  return list
    .filter(item => item && typeof item.label === 'string' && typeof item.text === 'string')
    .map(item => {
      const clean = { label: item.label.trim().slice(0, 60), text: item.text.trim().slice(0, 1000) };
      if (typeof item.gameHotkey === 'string' && item.gameHotkey && item.gameHotkey.length <= 40) {
        clean.gameHotkey = item.gameHotkey;
      }
      return clean;
    })
    .filter(item => item.label && item.text);
}

// Stable SHA-1 cache key across engines, voices, and optional Kokoro blend.
function buildCacheKey(voice, text, blendVoice = '', blendRatio = 0.5) {
  const parts = ['vb-v3.3', voice, blendVoice || '', blendVoice ? String(blendRatio) : '', text];
  return crypto
    .createHash('sha1')
    .update(parts.join('\u0000'))
    .digest('hex');
}

function pushHistory(history, text, maxItems = 50) {
  const list = Array.isArray(history) ? history : [];
  return [text, ...list.filter(h => h !== text)].slice(0, maxItems);
}

function clampWindowBounds(bounds, displays, fallback = { width: 1020, height: 760 }) {
  const width = Math.max(520, Number(bounds && bounds.width) || fallback.width);
  const height = Math.max(480, Number(bounds && bounds.height) || fallback.height);
  const x = bounds && typeof bounds.x === 'number' ? bounds.x : undefined;
  const y = bounds && typeof bounds.y === 'number' ? bounds.y : undefined;

  if (x === undefined || y === undefined || !Array.isArray(displays) || !displays.length) {
    return { width, height };
  }

  const visible = displays.some(d => {
    const area = d.workArea || d.bounds;
    if (!area) {
      return false;
    }
    const overlapX = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapY = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    return overlapX >= 100 && overlapY >= 80;
  });

  return visible ? { width, height, x, y } : { width, height };
}

module.exports = {
  parseAccelerator,
  sanitizeSoundboard,
  buildCacheKey,
  pushHistory,
  clampWindowBounds
};
