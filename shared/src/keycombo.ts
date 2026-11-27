// A key combo: one key with its modifiers, written `Ctrl+Shift+K`. Pure, and free of Node
// code: the frontend imports it. This file knows how a combo is written, how one is read
// from a key event, and which combos should not be a cockpit shortcut.
//
// Which key a combo names:
//   - a letter is the letter the key types (`event.key`) on every Latin layout, so the
//     shortcut is the key printed K on QWERTY, AZERTY, QWERTZ and Dvorak alike, and it is
//     the same letter whose control byte a terminal would have got. Where `key` is no Latin
//     letter (a Cyrillic or Greek layout, Option on a Mac) the position counts (`event.code`).
//   - a digit or a punctuation key is its position (`event.code`), named as on a US
//     keyboard: Shift and the layout change what these keys type.
//   - the other keys (arrows, Enter, F1 …) are named by `event.key`.

export interface Combo { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; key: string }
/** What is read of a KeyboardEvent. */
export interface KeyLike { key: string; code: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean; isComposing?: boolean }
export interface ComboProblem { level: 'error' | 'warn'; text: string }

/** Punctuation keys by position, with what a US keyboard prints on them. */
const PUNCT: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backquote: '`',
};
const NAMED = [
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape', 'Space', 'Backspace', 'Delete', 'Insert',
  'Home', 'End', 'PageUp', 'PageDown', ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];
const ALIASES: Record<string, string> = {
  left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', esc: 'Escape', return: 'Enter', del: 'Delete', ins: 'Insert',
  pgup: 'PageUp', pgdn: 'PageDown', pgdown: 'PageDown',
};
const KEY_BY_LOWER = new Map<string, string>([
  ...NAMED.map((k): [string, string] => [k.toLowerCase(), k]),
  ...Object.keys(PUNCT).map((k): [string, string] => [k.toLowerCase(), k]),
  ...Object.entries(PUNCT).map(([k, ch]): [string, string] => [ch, k]),
  ...Object.entries(ALIASES).map(([a, k]): [string, string] => [a, k]),
]);
const MODS: Record<string, keyof Omit<Combo, 'key'>> = {
  ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift',
  meta: 'meta', cmd: 'meta', command: 'meta', super: 'meta', win: 'meta',
};
const KEY_LABEL: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc', ...PUNCT };

function keyName(raw: string): string | null {
  if (/^[a-z]$/i.test(raw)) return raw.toUpperCase();
  if (/^[0-9]$/.test(raw)) return raw;
  return KEY_BY_LOWER.get(raw.toLowerCase()) ?? null;
}

/** A combo from its text, or null if the text is not one key with modifiers. */
export function parseCombo(text: unknown): Combo | null {
  if (typeof text !== 'string' || text.length > 60) return null;
  const parts = text.trim().split('+').map((p) => p.trim());
  // `Ctrl++` would be the plus key, which has no name of its own here: the key is Equal
  if (parts.some((p) => p === '')) return null;
  const combo: Combo = { ctrl: false, alt: false, shift: false, meta: false, key: '' };
  for (const part of parts.slice(0, -1)) {
    const mod = MODS[part.toLowerCase()];
    if (!mod || combo[mod]) return null;
    combo[mod] = true;
  }
  const key = keyName(parts[parts.length - 1]);
  if (key === null) return null;
  return { ...combo, key };
}

/** The one way a combo is written: `Ctrl+Alt+Shift+Meta+Key`. */
export function comboText(combo: Combo): string {
  return [combo.ctrl && 'Ctrl', combo.alt && 'Alt', combo.shift && 'Shift', combo.meta && 'Meta', combo.key].filter(Boolean).join('+');
}

export function normalizeCombo(text: unknown): string | null {
  const combo = parseCombo(text);
  return combo ? comboText(combo) : null;
}

/** The combo of a key press, or null when the press is no whole combo (a modifier alone, a key without a name here). */
export function eventCombo(e: KeyLike): string | null {
  if (e.isComposing || e.key === 'Process') return null;
  let key: string | null = null;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit[0-9]$/.test(e.code)) key = e.code.slice(5);
  else if (e.code in PUNCT) key = e.code;
  else if (e.code === 'Space') key = 'Space';
  else if (NAMED.includes(e.key)) key = e.key;
  if (key === null) return null;
  return comboText({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey, key });
}

/** The combo as key caps to show: `['Ctrl', 'Shift', '←']`. On a Mac the modifiers have their Mac names. */
export function comboParts(text: string, mac = false): string[] {
  const combo = parseCombo(text);
  if (!combo) return [text];
  return [
    combo.ctrl && (mac ? 'Control' : 'Ctrl'), combo.alt && (mac ? 'Option' : 'Alt'), combo.shift && 'Shift',
    combo.meta && (mac ? 'Cmd' : 'Super'), KEY_LABEL[combo.key] ?? combo.key,
  ].filter((p): p is string => Boolean(p));
}

export const comboLabel = (text: string, mac = false): string => comboParts(text, mac).join('+');

/** Combos that Chrome and Firefox keep for themselves, or the desktop does: a page never gets them. */
const NEVER: Record<string, string> = {
  'Ctrl+T': 'the browser opens a new tab with it', 'Ctrl+N': 'the browser opens a new window with it', 'Ctrl+W': 'the browser closes the tab with it',
  'Ctrl+Shift+T': 'the browser reopens a closed tab with it', 'Ctrl+Shift+N': 'the browser opens a private window with it',
  'Ctrl+Shift+W': 'the browser closes the window with it', 'Ctrl+Tab': 'the browser goes to the next tab with it',
  'Ctrl+Shift+Tab': 'the browser goes to the previous tab with it', 'Ctrl+PageDown': 'the browser goes to the next tab with it',
  'Ctrl+PageUp': 'the browser goes to the previous tab with it',
  'Meta+T': 'the browser opens a new tab with it', 'Meta+N': 'the browser opens a new window with it', 'Meta+W': 'the browser closes the tab with it',
  'Meta+Q': 'the desktop quits the browser with it', 'Shift+Meta+T': 'the browser reopens a closed tab with it',
  'Shift+Meta+N': 'the browser opens a private window with it', 'Shift+Meta+W': 'the browser closes the window with it',
  'Meta+Tab': 'the desktop switches windows with it', 'Alt+Tab': 'the desktop switches windows with it',
  'Alt+Shift+Tab': 'the desktop switches windows with it', 'Alt+F4': 'the desktop closes the window with it',
};

/** Combos that work in some places only, or that take something useful away. */
const RISKY: Record<string, string> = {
  'Ctrl+Shift+P': 'Firefox opens a private window with it and does not hand it to the page; in Chrome it works',
  'Ctrl+Shift+Q': 'Chrome quits with it', 'Ctrl+Q': 'Firefox quits with it',
  'Ctrl+Shift+C': 'it is the usual copy key of a terminal, and the browser opens its inspector with it',
  'Ctrl+Shift+V': 'it is the paste key of the terminal panels',
  'Ctrl+Shift+I': 'it opens the browser\'s developer tools', 'Ctrl+Shift+J': 'it opens the browser\'s console',
  'Ctrl+Shift+R': 'it is the browser\'s reload without cache',
  'Ctrl+Shift+B': 'Claude Code has a key of its own on it (its brief view)',
  'Ctrl+Shift+Minus': 'Claude Code has a key of its own on it (undo)',
  'Ctrl+Shift+U': 'Linux input methods start a Unicode entry with it, before the browser sees it',
  'Ctrl+Shift+E': 'some Linux input methods open the emoji entry with it, before the browser sees it',
  'Ctrl+Shift+Delete': 'the browser opens its "clear data" dialog with it',
  'Ctrl+Shift+PageUp': 'the browser moves the tab with it', 'Ctrl+Shift+PageDown': 'the browser moves the tab with it',
};

const error = (text: string): ComboProblem => ({ level: 'error', text });
const warn = (text: string): ComboProblem => ({ level: 'warn', text });
const isFunctionKey = (key: string): boolean => /^F\d+$/.test(key);

/**
 * Why a combo should not be a shortcut of the cockpit, or null. An `error` cannot work or
 * would break typing: it is refused. A `warn` works, at a price that the text names.
 */
export function comboProblem(text: unknown): ComboProblem | null {
  const combo = parseCombo(text);
  if (!combo) return error(`"${String(text)}" is not a key combo. Write modifiers and one key, for example Ctrl+Shift+K.`);
  const name = comboText(combo);
  if (name in NEVER) return error(`${name} never reaches the cockpit: ${NEVER[name]}.`);
  if (!combo.ctrl && !combo.alt && !combo.meta) {
    if (isFunctionKey(combo.key)) return warn(`${name} has no Ctrl, Alt or Super: programs in a terminal (htop, mc, an editor) lose their own ${combo.key}, and the browser may use it too.`);
    return error(`${name} has no Ctrl, Alt or Super: it would swallow typing in a terminal and in every text field.`);
  }
  if (name in RISKY) return warn(`${name}: ${RISKY[name]}.`);
  if (combo.meta) return warn(`${name}: the desktop or the browser usually takes combos with Super (Cmd on a Mac) before a page sees them.`);
  if (combo.alt && !combo.ctrl) return warn(`${name}: Claude Code and the shell use Alt keys of their own (Alt+P, Alt+T, Alt+B, Alt+F …), and window managers often take Alt combos. The program in the terminal no longer gets this one.`);
  if (combo.ctrl && !combo.shift && !combo.alt) {
    return warn(`${name} is taken away from the program in the terminal: the shell, Claude Code and tmux use the plain Ctrl keys (Ctrl+C, Ctrl+R, Ctrl+B …). With Shift added the terminal loses nothing.`);
  }
  return null;
}

const FIELD_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Backspace', 'Delete', 'Enter', 'Tab', 'Space'];
const FIELD_LETTERS = ['A', 'C', 'V', 'X', 'Z', 'Y'];

/**
 * True for a combo that a text field uses itself: moving and selecting by word, deleting,
 * copy, paste, undo. Such a shortcut is not taken while the cursor is in a text field.
 */
export function textFieldUses(text: string): boolean {
  const combo = parseCombo(text);
  if (!combo) return false;
  if (FIELD_KEYS.includes(combo.key)) return true;
  return (combo.ctrl || combo.meta) && !combo.alt && FIELD_LETTERS.includes(combo.key);
}
