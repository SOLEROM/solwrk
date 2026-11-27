import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeCombo } from '../shared/src/keycombo.js';
import { KEYBOARD, KEYBOARD_SIZE, blockCombos, keyboardBlocks, parseKeyboardBlock } from '../shared/src/keyboard.js';
import { COMMANDS } from '../shared/src/shortcuts.js';
import { REPO } from './helpers.js';

describe('keyboard drawing: the keys', () => {
  it('has every key a combo can name, once', () => {
    const ids = KEYBOARD.map((k) => k.id).filter((id) => id !== '' && !['Ctrl', 'Shift', 'Alt', 'Meta'].includes(id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(normalizeCombo(`Ctrl+${id}`), id).toBe(`Ctrl+${id}`);
    for (const need of ['A', 'Z', '0', '9', 'F1', 'F12', 'ArrowLeft', 'ArrowUp', 'Enter', 'Escape', 'Space', 'Tab', 'Slash', 'Backquote', 'PageDown', 'Delete']) expect(ids).toContain(need);
    expect(KEYBOARD.filter((k) => k.id === 'Ctrl')).toHaveLength(2);
    expect(KEYBOARD.filter((k) => k.id === 'Shift')).toHaveLength(2);
  });

  it('lays them out without one key over another, inside the drawing', () => {
    for (const a of KEYBOARD) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.w).toBeLessThanOrEqual(KEYBOARD_SIZE.w + 1e-9);
      expect(a.y + 1).toBeLessThanOrEqual(KEYBOARD_SIZE.h + 1e-9);
      for (const b of KEYBOARD) {
        if (a === b || a.y !== b.y) continue;
        expect(a.x + a.w <= b.x + 1e-9 || b.x + b.w <= a.x + 1e-9, `${a.label} over ${b.label}`).toBe(true);
      }
    }
  });
});

describe('keyboard drawing: a block of a manual page', () => {
  it('reads the keys to hold and the keys to mark', () => {
    const block = parseKeyboardBlock('title: The defaults\nhold: ctrl + shift\n\nK: Command palette\nleft: Previous panel\n/: Help: with a colon\n');
    expect(block.errors).toEqual([]);
    expect(block.title).toBe('The defaults');
    expect(block.hold).toEqual(['Ctrl', 'Shift']);
    expect(block.keys).toEqual([{ key: 'K', text: 'Command palette' }, { key: 'ArrowLeft', text: 'Previous panel' }, { key: 'Slash', text: 'Help: with a colon' }]);
    expect(blockCombos(block)).toEqual([
      { combo: 'Ctrl+Shift+K', text: 'Command palette' }, { combo: 'Ctrl+Shift+ArrowLeft', text: 'Previous panel' }, { combo: 'Ctrl+Shift+Slash', text: 'Help: with a colon' },
    ]);
  });

  it('holds nothing when the block says so, or says nothing', () => {
    expect(parseKeyboardBlock('hold: none\nEnter: Run').hold).toEqual([]);
    expect(parseKeyboardBlock('Enter: Run').hold).toEqual([]);
    expect(blockCombos(parseKeyboardBlock('Enter: Run'))).toEqual([{ combo: 'Enter', text: 'Run' }]);
  });

  it('names the lines it cannot read and draws the rest', () => {
    const block = parseKeyboardBlock('hold: Hyper\nK: one\nK: two\nNoKey: x\njust words\nM:');
    expect(block.errors).toHaveLength(5);
    expect(block.keys).toEqual([{ key: 'K', text: 'one' }]);
  });

  it('finds the keyboard blocks of a page', () => {
    const page = 'text\n\n```keyboard\nhold: Ctrl\nK: x\n```\n\n```sh\nls\n```\n\n```keyboard\nEnter: y\n```\n';
    expect(keyboardBlocks(page).map((b) => b.keys.map((k) => k.key))).toEqual([['K'], ['Enter']]);
  });
});

describe('the manual page of the shortcuts', () => {
  const page = readFileSync(join(REPO, 'help', 'guide', 'shortcuts.md'), 'utf8');
  const drawn = keyboardBlocks(page).filter((b) => b.hold.length > 0);

  it('draws every default shortcut, under the name of its command, and no other', () => {
    for (const block of drawn) expect(block.errors).toEqual([]);
    const got = drawn.flatMap(blockCombos).map((k) => `${k.combo} = ${k.text}`).sort();
    const want = COMMANDS.flatMap((c) => c.defaults.map((combo) => `${combo} = ${c.title}`)).sort();
    expect(got).toEqual(want);
  });

  it('lists every command in its table, with its default', () => {
    for (const command of COMMANDS) {
      const row = page.split('\n').find((line) => line.startsWith('|') && line.includes(`\`${command.id}\``));
      expect(row, command.id).toBeDefined();
      expect(row).toContain(command.title);
      for (const combo of command.defaults) expect(row, command.id).toContain(`\`${combo}\``);
      if (command.defaults.length === 0) expect(row, command.id).toMatch(/\| none \|/);
    }
  });
});
