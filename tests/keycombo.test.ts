import { describe, expect, it } from 'vitest';
import { comboParts, comboProblem, eventCombo, normalizeCombo, parseCombo, textFieldUses, type KeyLike } from '../shared/src/keycombo.js';

const ev = (part: Partial<KeyLike>): KeyLike => ({ key: '', code: '', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...part });

describe('key combos: text', () => {
  it('normalizes the order of the modifiers, the case and the usual other names', () => {
    expect(normalizeCombo('shift+ctrl+k')).toBe('Ctrl+Shift+K');
    expect(normalizeCombo(' Control + Shift + p ')).toBe('Ctrl+Shift+P');
    expect(normalizeCombo('cmd+alt+left')).toBe('Alt+Meta+ArrowLeft');
    expect(normalizeCombo('Super+Option+Esc')).toBe('Alt+Meta+Escape');
    expect(normalizeCombo('ctrl+shift+arrowright')).toBe('Ctrl+Shift+ArrowRight');
    expect(normalizeCombo('Ctrl+Shift+/')).toBe('Ctrl+Shift+Slash');
    expect(normalizeCombo('ctrl+]')).toBe('Ctrl+BracketRight');
    expect(normalizeCombo('Ctrl+Plus')).toBeNull(); // no such key: `=` is Equal
    expect(normalizeCombo('alt+f12')).toBe('Alt+F12');
    expect(normalizeCombo('Ctrl+5')).toBe('Ctrl+5');
    expect(normalizeCombo('ctrl+space')).toBe('Ctrl+Space');
    expect(normalizeCombo('Ctrl+Return')).toBe('Ctrl+Enter');
  });

  it('refuses what is not one key with modifiers', () => {
    for (const bad of ['', '   ', 'Ctrl', 'Ctrl+Shift', 'Ctrl+K+L', 'Ctrl++', 'Hyper+K', 'Ctrl+Ctrl+K', 'Ctrl+F13', 'Ctrl+ä', 'Ctrl+K Ctrl+S', null, 7, ['Ctrl+K']]) {
      expect(parseCombo(bad), String(bad)).toBeNull();
    }
  });

  it('gives the parts for display, with the Mac names when asked', () => {
    expect(comboParts('Ctrl+Shift+ArrowLeft')).toEqual(['Ctrl', 'Shift', '←']);
    expect(comboParts('Alt+Meta+Slash')).toEqual(['Alt', 'Super', '/']);
    expect(comboParts('Alt+Meta+Slash', true)).toEqual(['Option', 'Cmd', '/']);
    expect(comboParts('Ctrl+Shift+K', true)).toEqual(['Control', 'Shift', 'K']);
    expect(comboParts('nonsense')).toEqual(['nonsense']);
  });
});

describe('key combos: from a key event', () => {
  it('takes a Latin letter from `key`, so the printed letter counts on every Latin layout', () => {
    expect(eventCombo(ev({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K');
    // AZERTY: the key printed M sits where a US keyboard has the semicolon
    expect(eventCombo(ev({ key: 'M', code: 'Semicolon', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+M');
    // Dvorak: the key printed K sits on the US V
    expect(eventCombo(ev({ key: 'k', code: 'KeyV', ctrlKey: true }))).toBe('Ctrl+K');
  });

  it('falls back to the position when `key` is not a Latin letter', () => {
    // a Cyrillic layout: `key` is the Cyrillic letter
    expect(eventCombo(ev({ key: 'Л', code: 'KeyK', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K');
    // macOS: Option+K types a ring above
    expect(eventCombo(ev({ key: '˚', code: 'KeyK', altKey: true }))).toBe('Alt+K');
    expect(eventCombo(ev({ key: 'Dead', code: 'KeyN', altKey: true }))).toBe('Alt+N');
  });

  it('takes digits and punctuation from the position, whatever Shift makes of them', () => {
    expect(eventCombo(ev({ key: '%', code: 'Digit5', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+5');
    expect(eventCombo(ev({ key: '?', code: 'Slash', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Slash');
    expect(eventCombo(ev({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+BracketRight');
    expect(eventCombo(ev({ key: ' ', code: 'Space', ctrlKey: true }))).toBe('Ctrl+Space');
  });

  it('takes the named keys from `key`', () => {
    expect(eventCombo(ev({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+ArrowRight');
    expect(eventCombo(ev({ key: 'F1', code: 'F1' }))).toBe('F1');
    expect(eventCombo(ev({ key: 'Escape', code: 'Escape' }))).toBe('Escape');
    expect(eventCombo(ev({ key: 'Enter', code: 'NumpadEnter', metaKey: true }))).toBe('Meta+Enter');
  });

  it('is nothing for a modifier alone, an unknown key, or while a text is being composed', () => {
    expect(eventCombo(ev({ key: 'Shift', code: 'ShiftLeft', shiftKey: true, ctrlKey: true }))).toBeNull();
    expect(eventCombo(ev({ key: 'Control', code: 'ControlLeft', ctrlKey: true }))).toBeNull();
    expect(eventCombo(ev({ key: 'AudioVolumeUp', code: 'AudioVolumeUp' }))).toBeNull();
    expect(eventCombo(ev({ key: 'k', code: 'KeyK', ctrlKey: true, isComposing: true }))).toBeNull();
    expect(eventCombo(ev({ key: 'Process', code: 'KeyK', ctrlKey: true }))).toBeNull();
  });
});

describe('key combos: what may be a shortcut', () => {
  const level = (combo: string): string | null => comboProblem(combo)?.level ?? null;

  it('accepts Ctrl+Shift with a letter without a word', () => {
    for (const fine of ['Ctrl+Shift+K', 'Ctrl+Shift+F', 'Ctrl+Shift+ArrowLeft', 'Ctrl+Shift+M', 'Ctrl+Alt+Shift+Z']) expect(comboProblem(fine), fine).toBeNull();
  });

  it('refuses a key without a modifier, or with Shift alone: it would swallow typing', () => {
    for (const bad of ['K', 'Shift+K', 'Enter', 'Escape', 'Tab', 'Shift+Tab', 'ArrowUp', 'Space', '5', 'Shift+Slash', 'Backspace']) {
      expect(level(bad), bad).toBe('error');
      expect(comboProblem(bad)?.text).toMatch(/typing|terminal/);
    }
    // a function key types nothing, but programs in a terminal use it
    expect(level('F2')).toBe('warn');
    expect(level('Shift+F5')).toBe('warn');
  });

  it('refuses the combos no browser hands to a page', () => {
    for (const bad of ['Ctrl+T', 'Ctrl+N', 'Ctrl+W', 'Ctrl+Shift+T', 'Ctrl+Shift+N', 'Ctrl+Shift+W', 'Ctrl+Tab', 'Ctrl+Shift+Tab', 'Ctrl+PageDown', 'Ctrl+PageUp', 'Meta+W', 'Meta+Q', 'Alt+F4']) {
      expect(level(bad), bad).toBe('error');
      expect(comboProblem(bad)?.text).toMatch(/browser|desktop/);
    }
  });

  it('warns where one browser, the desktop or the terminal has the combo', () => {
    expect(comboProblem('Ctrl+Shift+P')).toMatchObject({ level: 'warn', text: expect.stringMatching(/Firefox/) });
    expect(comboProblem('Ctrl+Shift+C')).toMatchObject({ level: 'warn', text: expect.stringMatching(/copy/i) });
    expect(comboProblem('Ctrl+Shift+V')).toMatchObject({ level: 'warn' });
    expect(comboProblem('Ctrl+Shift+B')).toMatchObject({ level: 'warn', text: expect.stringMatching(/Claude/) });
    expect(comboProblem('Ctrl+C')).toMatchObject({ level: 'warn', text: expect.stringMatching(/terminal/) });
    expect(comboProblem('Ctrl+R')).toMatchObject({ level: 'warn' });
    expect(comboProblem('Alt+P')).toMatchObject({ level: 'warn', text: expect.stringMatching(/Claude|shell/) });
    expect(comboProblem('Meta+K')).toMatchObject({ level: 'warn', text: expect.stringMatching(/desktop/) });
    expect(comboProblem('Ctrl+Shift+U')).toMatchObject({ level: 'warn' });
  });

  it('says a malformed combo is one', () => {
    expect(comboProblem('Ctrl+')).toMatchObject({ level: 'error' });
    expect(comboProblem(12)).toMatchObject({ level: 'error' });
  });
});

describe('key combos: in a text field', () => {
  it('leaves the editing keys to the field', () => {
    for (const mine of ['Ctrl+Shift+ArrowLeft', 'Ctrl+Shift+ArrowRight', 'Ctrl+ArrowLeft', 'Ctrl+Backspace', 'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y', 'Ctrl+Shift+Home', 'Meta+A', 'Ctrl+Shift+V', 'Ctrl+Delete', 'Alt+ArrowLeft']) {
      expect(textFieldUses(mine), mine).toBe(true);
    }
    for (const free of ['Ctrl+Shift+K', 'Ctrl+Shift+F', 'Ctrl+Shift+M', 'Ctrl+Shift+O', 'F2', 'Ctrl+Alt+K']) expect(textFieldUses(free), free).toBe(false);
  });
});
