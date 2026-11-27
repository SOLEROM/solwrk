// Drawings in a manual page. A fenced block whose language is one of BLOCK_LANGS is not
// shown as code: the Help view draws it. Everything is built node by node from the block's
// text, never from HTML of the page, so the manual stays as inert as its sanitizer makes it.
//
//   ```keyboard     a keyboard with some keys marked (the format is in shared/src/keyboard.ts)
//   ```shortcuts    the shortcuts in force in this cockpit, as a table and as keyboards
import { comboParts, parseCombo } from '../../shared/src/keycombo.js';
import { KEYBOARD, KEYBOARD_SIZE, blockCombos, parseKeyboardBlock, type KeyboardBlock } from '../../shared/src/keyboard.js';
import { COMMANDS, COMMAND_GROUPS, isChanged, type Bindings } from '../../shared/src/shortcuts.js';

export const BLOCK_LANGS = ['keyboard', 'shortcuts'];
/** What a drawing may need of the cockpit: the shortcuts in force, and whether the keys have their Mac names. */
export interface BlockContext { bindings: Bindings; mac: boolean }

const SVG = 'http://www.w3.org/2000/svg';
const UNIT = 44;
const GAP = 4;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
function svg(tag: string, attrs: Record<string, string | number>, text = ''): SVGElement {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
  if (text) node.textContent = text;
  return node;
}
function keyCaps(combo: string, mac: boolean): HTMLElement {
  const box = el('span', 'keys');
  for (const part of comboParts(combo, mac)) box.append(el('kbd', '', part));
  return box;
}

/** A keyboard with the held modifiers and the marked keys coloured, and under it what each marked key does. */
function drawKeyboard(block: KeyboardBlock, mac: boolean): HTMLElement {
  const figure = el('figure', 'kbd-fig');
  if (block.title) figure.append(el('figcaption', '', block.title));
  const what = new Map(block.keys.map((k) => [k.key, k.text]));
  const width = KEYBOARD_SIZE.w * UNIT + GAP;
  const height = KEYBOARD_SIZE.h * UNIT + GAP;
  const picture = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'kbd-svg', preserveAspectRatio: 'xMinYMin meet' });
  const spoken = blockCombos(block).map((k) => `${comboParts(k.combo, mac).join('+')}: ${k.text}`).join('; ');
  picture.setAttribute('aria-label', `Keyboard drawing. ${spoken || 'No key is marked.'}`);
  const modLabel: Record<string, string> = mac ? { Ctrl: 'Control', Alt: 'Option', Meta: 'Cmd' } : {};
  for (const key of KEYBOARD) {
    const hit = what.has(key.id);
    const held = block.hold.includes(key.id);
    const group = svg('g', { class: `k ${hit ? 'hit' : held ? 'hold' : ''}` });
    const x = key.x * UNIT + GAP;
    const y = key.y * UNIT + GAP;
    group.append(svg('rect', { x, y, width: key.w * UNIT - GAP, height: UNIT - GAP, rx: 5 }));
    const label = modLabel[key.id] ?? key.label;
    group.append(svg('text', { x: x + (key.w * UNIT - GAP) / 2, y: y + (UNIT - GAP) / 2, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: label.length > 2 ? 'small' : '' }, label));
    if (hit) group.append(svg('title', {}, what.get(key.id) ?? ''));
    picture.append(group);
  }
  figure.append(picture);
  const legend = el('ul', 'kbd-legend');
  if (block.hold.length > 0) {
    const held = el('li', 'held');
    held.append(el('span', 'swatch hold'), document.createTextNode(`hold ${block.hold.map((m) => comboParts(`${m}+A`, mac)[0]).join(' + ')}`), el('span', 'swatch hit'), document.createTextNode('then press'));
    legend.append(held);
  }
  for (const { combo, text } of blockCombos(block)) {
    const row = el('li');
    row.append(keyCaps(combo, mac), el('span', '', text));
    legend.append(row);
  }
  figure.append(legend);
  for (const error of block.errors) figure.append(el('div', 'note bad', `This drawing's text has a line that cannot be read: ${error}`));
  return figure;
}

/** The shortcuts in force: every command with its combos, and one keyboard per set of modifiers when they are not the defaults. */
function drawNow(context: BlockContext | undefined): HTMLElement {
  const box = el('div', 'kbd-now');
  if (!context) {
    box.append(el('p', '', 'Open this page in the cockpit\'s Help view to see the shortcuts in force here.'));
    return box;
  }
  const { bindings, mac } = context;
  const changed = COMMANDS.filter((command) => isChanged(bindings, command.id));
  box.append(el('p', '', changed.length === 0
    ? 'This cockpit uses the defaults: nothing was changed in the Config view.'
    : `This cockpit differs from the defaults in ${changed.length} command${changed.length === 1 ? '' : 's'}; they are marked "changed".`));
  if (changed.length > 0) {
    const layers = new Map<string, KeyboardBlock>();
    for (const command of COMMANDS) {
      for (const text of bindings[command.id] ?? []) {
        const combo = parseCombo(text);
        if (!combo) continue;
        const hold = [combo.ctrl && 'Ctrl', combo.alt && 'Alt', combo.shift && 'Shift', combo.meta && 'Meta'].filter((m): m is string => Boolean(m));
        const name = hold.join('+');
        const layer = layers.get(name) ?? { title: `Your shortcuts with ${hold.map((m) => comboParts(`${m}+A`, mac)[0]).join(' + ') || 'no modifier'}`, hold, keys: [], errors: [] };
        layer.keys.push({ key: combo.key, text: command.title });
        layers.set(name, layer);
      }
    }
    for (const layer of layers.values()) box.append(drawKeyboard(layer, mac));
  }
  const table = el('table');
  const head = el('tr');
  for (const title of ['Command', 'Shortcut here', 'Default']) head.append(el('th', '', title));
  table.append(head);
  for (const group of COMMAND_GROUPS) {
    for (const command of COMMANDS.filter((one) => one.group === group)) {
      const row = el('tr');
      const name = el('td', '', `${group}: ${command.title}`);
      const now = el('td');
      const combos = bindings[command.id] ?? [];
      if (combos.length === 0) now.append(el('span', 'dim', 'none'));
      for (const combo of combos) now.append(keyCaps(combo, mac), document.createTextNode(' '));
      if (isChanged(bindings, command.id)) now.append(el('span', 'tag warn', 'changed'));
      const def = el('td');
      if (command.defaults.length === 0) def.append(el('span', 'dim', 'none'));
      for (const combo of command.defaults) def.append(keyCaps(combo, mac), document.createTextNode(' '));
      row.append(name, now, def);
      table.append(row);
    }
  }
  box.append(table);
  return box;
}

export function drawBlock(lang: string, text: string, context?: BlockContext): HTMLElement {
  return lang === 'keyboard' ? drawKeyboard(parseKeyboardBlock(text), context?.mac ?? false) : drawNow(context);
}
