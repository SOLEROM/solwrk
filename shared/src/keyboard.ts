// The keyboard drawn in the manual: where each key sits, and the small text block of a
// manual page that says which keys a drawing marks. Pure, and free of Node code: the Help
// view imports it and draws from it; a test reads the manual page through it, so that the
// drawings cannot drift from the defaults in shortcuts.ts.
import { comboText, parseCombo } from './keycombo.js';

/** One key of the drawing. Sizes are in key widths: a letter key is 1 wide, every key 1 high. */
export interface KeyCap {
  /** The key as a combo names it (`K`, `ArrowLeft`), a modifier (`Ctrl`, `Shift`, `Alt`, `Meta`), or '' for a key no combo can name. */
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
}

type Spec = [id: string, label: string, w?: number] | number; // a number is a gap

function row(y: number, x: number, specs: Spec[]): KeyCap[] {
  const out: KeyCap[] = [];
  let at = x;
  for (const spec of specs) {
    if (typeof spec === 'number') {
      at += spec;
      continue;
    }
    const [id, label, w = 1] = spec;
    out.push({ id, label, x: at, y, w });
    at += w;
  }
  return out;
}

const letters = (keys: string): Spec[] => [...keys].map((k): Spec => [k, k]);
const NAV = 15.5;

/** A US ANSI keyboard without the number pad. The rows differ between ANSI and ISO only in keys no default uses. */
export const KEYBOARD: KeyCap[] = [
  ...row(0, 0, [['Escape', 'Esc'], 1, ['F1', 'F1'], ['F2', 'F2'], ['F3', 'F3'], ['F4', 'F4'], 0.5, ['F5', 'F5'], ['F6', 'F6'], ['F7', 'F7'], ['F8', 'F8'], 0.5,
    ['F9', 'F9'], ['F10', 'F10'], ['F11', 'F11'], ['F12', 'F12']]),
  ...row(1.25, 0, [['Backquote', '`'], ...letters('1234567890'), ['Minus', '-'], ['Equal', '='], ['Backspace', 'Backspace', 2]]),
  ...row(2.25, 0, [['Tab', 'Tab', 1.5], ...letters('QWERTYUIOP'), ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\', 1.5]]),
  ...row(3.25, 0, [['', 'Caps', 1.75], ...letters('ASDFGHJKL'), ['Semicolon', ';'], ['Quote', "'"], ['Enter', 'Enter', 2.25]]),
  ...row(4.25, 0, [['Shift', 'Shift', 2.25], ...letters('ZXCVBNM'), ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['Shift', 'Shift', 2.75]]),
  ...row(5.25, 0, [['Ctrl', 'Ctrl', 1.25], ['Meta', 'Super', 1.25], ['Alt', 'Alt', 1.25], ['Space', '', 6.25], ['Alt', 'Alt', 1.25], ['Meta', 'Super', 1.25], ['', 'Menu', 1.25], ['Ctrl', 'Ctrl', 1.25]]),
  ...row(1.25, NAV, [['Insert', 'Ins'], ['Home', 'Home'], ['PageUp', 'PgUp']]),
  ...row(2.25, NAV, [['Delete', 'Del'], ['End', 'End'], ['PageDown', 'PgDn']]),
  ...row(4.25, NAV + 1, [['ArrowUp', '↑']]),
  ...row(5.25, NAV, [['ArrowLeft', '←'], ['ArrowDown', '↓'], ['ArrowRight', '→']]),
];
export const KEYBOARD_SIZE = { w: NAV + 3, h: 6.25 };

export interface KeyboardBlock {
  title: string;
  /** The modifiers held for every key of the drawing, as a combo writes them. */
  hold: string[];
  keys: { key: string; text: string }[];
  errors: string[];
}

const HOLD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'];

/**
 * Read a ```keyboard block of a manual page:
 *
 *     title: The defaults
 *     hold: Ctrl+Shift
 *     K: Command palette
 *     ArrowLeft: Previous panel
 *
 * `hold` names the modifiers of the drawing (`none`, or no such line: no modifier). Every
 * other line is a key and what it does.
 */
export function parseKeyboardBlock(text: string): KeyboardBlock {
  const block: KeyboardBlock = { title: '', hold: [], keys: [], errors: [] };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    const colon = line.indexOf(':', 1); // a key may be the colon's neighbour, never the colon itself
    const name = colon === -1 ? '' : line.slice(0, colon).trim();
    const value = colon === -1 ? '' : line.slice(colon + 1).trim();
    if (name === '' || value === '') {
      block.errors.push(`"${line}": write a key, a colon and what the key does`);
    } else if (name.toLowerCase() === 'title') {
      block.title = value;
    } else if (name.toLowerCase() === 'hold') {
      if (value.toLowerCase() === 'none') continue;
      const combo = parseCombo(`${value}+A`);
      if (!combo) block.errors.push(`hold: "${value}" is not a list of modifiers such as Ctrl+Shift`);
      else block.hold = HOLD_ORDER.filter((mod) => combo[mod.toLowerCase() as 'ctrl' | 'alt' | 'shift' | 'meta']);
    } else {
      const named = parseCombo(name);
      const key = named && !named.ctrl && !named.alt && !named.shift && !named.meta ? named.key : null;
      if (key === null) {
        block.errors.push(`"${name}" is not a key`);
      } else if (block.keys.some((k) => k.key === key)) {
        block.errors.push(`${key} is named twice`);
      } else block.keys.push({ key, text: value });
    }
  }
  return block;
}

/** The marked keys of a block as whole combos, in the block's order. */
export function blockCombos(block: KeyboardBlock): { combo: string; text: string }[] {
  const mods = parseCombo([...block.hold, 'A'].join('+')) ?? { ctrl: false, alt: false, shift: false, meta: false };
  return block.keys.map(({ key, text }) => ({ combo: comboText({ ...mods, key }), text }));
}

/** Every ```keyboard block of a Markdown page, parsed, in the page's order. */
export function keyboardBlocks(markdown: string): KeyboardBlock[] {
  const out: KeyboardBlock[] = [];
  const fence = /^```keyboard[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  for (let m = fence.exec(markdown); m !== null; m = fence.exec(markdown)) out.push(parseKeyboardBlock(m[1]));
  return out;
}
