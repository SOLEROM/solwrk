import { describe, expect, it } from 'vitest';
import { comboProblem, normalizeCombo, textFieldUses } from '../shared/src/keycombo.js';
import {
  COMMANDS, COMMAND_GROUPS, MAX_PER_COMMAND, checkShortcuts, commandFor, commandOf, defaultBindings, isChanged, mergeShortcuts,
  ownerOf, recordProblem, valueFor,
} from '../shared/src/shortcuts.js';

describe('shortcuts: the command list', () => {
  it('has ids of one shape, each once, each in a known group', () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of COMMANDS) {
      expect(c.id).toMatch(/^[a-z]+\.[A-Za-z0-9]+$/);
      expect(COMMAND_GROUPS).toContain(c.group);
      expect(c.title.length).toBeGreaterThan(2);
      expect(c.desc.length).toBeGreaterThan(10);
    }
  });

  it('has defaults that are written the one way, raise no problem and belong to one command each', () => {
    const seen = new Map<string, string>();
    for (const c of COMMANDS) {
      for (const combo of c.defaults) {
        expect(normalizeCombo(combo), `${c.id} ${combo}`).toBe(combo);
        expect(comboProblem(combo), `${c.id} ${combo}`).toBeNull();
        expect(seen.get(combo), `${combo} twice`).toBeUndefined();
        seen.set(combo, c.id);
      }
    }
    // few on purpose: a terminal has the focus most of the time
    expect(seen.size).toBeLessThanOrEqual(10);
  });

  it('keeps the find shortcut that existed before the list did', () => {
    expect(commandOf('terminal.find')?.defaults).toEqual(['Ctrl+Shift+F']);
    expect(commandFor(defaultBindings(), 'Ctrl+Shift+F')).toBe('terminal.find');
  });

  it('has a palette that a default opens, and only arrows among the defaults are left to text fields', () => {
    expect(commandOf('palette.open')?.defaults.length).toBeGreaterThan(0);
    for (const combo of COMMANDS.flatMap((c) => c.defaults).filter(textFieldUses)) expect(combo).toMatch(/Arrow/);
  });
});

describe('shortcuts: the file', () => {
  it('is the defaults when there is no file, an empty one, or one without bindings', () => {
    for (const raw of [undefined, null, {}, { bindings: null }, { bindings: {} }]) {
      const { overrides, errors } = checkShortcuts(raw);
      expect(errors).toEqual([]);
      expect(mergeShortcuts(overrides)).toEqual(defaultBindings());
    }
  });

  it('takes a combo, a list of combos, or nothing for a command', () => {
    const { overrides, errors } = checkShortcuts({ bindings: { 'palette.open': 'ctrl+shift+space', 'view.help': ['Ctrl+Shift+Slash', 'ctrl+alt+h'], 'panel.hide': [], 'panel.maximize': null } });
    expect(errors).toEqual([]);
    const all = mergeShortcuts(overrides);
    expect(all['palette.open']).toEqual(['Ctrl+Shift+Space']);
    expect(all['view.help']).toEqual(['Ctrl+Shift+Slash', 'Ctrl+Alt+H']);
    expect(all['panel.hide']).toEqual([]);
    expect(all['panel.maximize']).toEqual([]);
    expect(all['terminal.find']).toEqual(['Ctrl+Shift+F']); // not named: its default
    expect(commandFor(all, 'Ctrl+Shift+Space')).toBe('palette.open');
    expect(commandFor(all, 'Ctrl+Shift+K')).toBeNull(); // the default went with the change
    expect(commandFor(all, 'Ctrl+Shift+H')).toBeNull();
  });

  it('names what is wrong and keeps the rest', () => {
    const { overrides, errors } = checkShortcuts({
      extra: 1,
      bindings: {
        'no.such': 'Ctrl+Shift+Y', 'view.help': 'Ctrl+Shift', 'view.config': 'x', 'view.skills': 'Ctrl+T', 'view.flow': 7,
        'panel.close': ['Ctrl+Alt+1', 'Ctrl+Alt+2', 'Ctrl+Alt+3', 'Ctrl+Alt+4'].slice(0, MAX_PER_COMMAND + 1), 'notify.toggle': 'Ctrl+Alt+N',
      },
    });
    expect(errors.join('\n')).toMatch(/extra/);
    expect(errors.join('\n')).toMatch(/no\.such/);
    expect(errors.join('\n')).toMatch(/view\.help.*not a key combo/);
    expect(errors.join('\n')).toMatch(/view\.config.*typing/);
    expect(errors.join('\n')).toMatch(/view\.skills.*never reaches/);
    expect(errors.join('\n')).toMatch(/view\.flow/);
    expect(errors.join('\n')).toMatch(/panel\.close.*at most/);
    expect(errors).toHaveLength(7);
    const all = mergeShortcuts(overrides);
    expect(all['notify.toggle']).toEqual(['Ctrl+Alt+N']);
    expect(all['view.help']).toEqual(commandOf('view.help')!.defaults);
    expect(all['palette.open']).toEqual(['Ctrl+Shift+K']);
  });

  it('is the defaults for a file that is not a mapping', () => {
    for (const raw of ['text', 5, ['a'], { bindings: ['a'] }, { bindings: 'x' }]) {
      const { overrides, errors } = checkShortcuts(raw);
      expect(errors).toHaveLength(1);
      expect(mergeShortcuts(overrides)).toEqual(defaultBindings());
    }
  });

  it('refuses one combo for two commands, and lets the first keep it', () => {
    const two = checkShortcuts({ bindings: { 'view.help': 'Ctrl+Alt+H', 'view.config': 'ctrl+alt+h' } });
    expect(two.errors).toHaveLength(1);
    expect(two.errors[0]).toMatch(/Ctrl\+Alt\+H/);
    expect(two.errors[0]).toContain(commandOf('view.help')!.title);
    expect(two.errors[0]).toContain(commandOf('view.config')!.title);
    const all = mergeShortcuts(two.overrides);
    // "first" is the order of the command list, not of the file: Config stands before Help there
    expect(commandFor(all, 'Ctrl+Alt+H')).toBe('view.config');
    expect(all['view.help']).toEqual([]);
  });

  it('refuses a combo that is still the default of another command; what the file says wins', () => {
    const taken = checkShortcuts({ bindings: { 'view.help': 'Ctrl+Shift+M' } });
    expect(taken.errors).toHaveLength(1);
    expect(taken.errors[0]).toContain(commandOf('panel.maximize')!.title);
    const all = mergeShortcuts(taken.overrides);
    expect(commandFor(all, 'Ctrl+Shift+M')).toBe('view.help');
    expect(all['panel.maximize']).toEqual([]);
    // moved properly: the other command gets another combo, or none
    expect(checkShortcuts({ bindings: { 'view.help': 'Ctrl+Shift+M', 'panel.maximize': [] } }).errors).toEqual([]);
    expect(checkShortcuts({ bindings: { 'view.help': 'Ctrl+Shift+M', 'panel.maximize': 'Ctrl+Shift+K', 'palette.open': 'Ctrl+Shift+Space' } }).errors).toEqual([]);
  });

  it('never gives one combo to two commands, whatever the file says', () => {
    const { overrides } = checkShortcuts({ bindings: { 'view.help': ['Ctrl+Shift+K', 'Ctrl+Shift+F'], 'view.config': ['Ctrl+Shift+K', 'Ctrl+Shift+F', 'Ctrl+Shift+M'] } });
    const all = mergeShortcuts(overrides);
    const combos = Object.values(all).flat();
    expect(new Set(combos).size).toBe(combos.length);
    expect(Object.keys(all).sort()).toEqual(COMMANDS.map((c) => c.id).sort());
  });

  it('drops a combo written twice for one command without a word', () => {
    const { overrides, errors } = checkShortcuts({ bindings: { 'view.help': ['Ctrl+Alt+H', 'alt+ctrl+h'] } });
    expect(errors).toEqual([]);
    expect(overrides['view.help']).toEqual(['Ctrl+Alt+H']);
  });
});

describe('shortcuts: changing one', () => {
  const all = defaultBindings();

  it('finds who has a combo', () => {
    expect(ownerOf(all, 'Ctrl+Shift+M')?.id).toBe('panel.maximize');
    expect(ownerOf(all, 'Ctrl+Shift+M', 'panel.maximize')).toBeNull();
    expect(ownerOf(all, 'Ctrl+Alt+Y')).toBeNull();
  });

  it('tells a changed command from one on its default', () => {
    expect(isChanged(all, 'palette.open')).toBe(false);
    expect(isChanged({ ...all, 'palette.open': [] }, 'palette.open')).toBe(true);
    expect(isChanged({ ...all, 'view.help': ['Ctrl+Alt+H'] }, 'view.help')).toBe(true);
  });

  it('writes a command back to the file only when it differs from its default', () => {
    expect(valueFor('palette.open', ['Ctrl+Shift+K'])).toBeUndefined();
    expect(valueFor('palette.open', [])).toEqual([]);
    expect(valueFor('palette.open', ['Ctrl+Shift+Space'])).toEqual(['Ctrl+Shift+Space']);
    expect(valueFor('view.help', [])).toBeUndefined();
  });

  it('judges a combo at the moment it is recorded', () => {
    expect(recordProblem(all, 'view.help', 'Ctrl+Alt+Shift+H')).toBeNull();
    expect(recordProblem(all, 'view.help', 'Ctrl+Shift+M')).toMatchObject({ level: 'conflict', owner: 'panel.maximize' });
    expect(recordProblem(all, 'panel.maximize', 'Ctrl+Shift+M')).toBeNull(); // its own
    expect(recordProblem(all, 'view.help', 'Ctrl+T')).toMatchObject({ level: 'error' });
    expect(recordProblem(all, 'view.help', 'H')).toMatchObject({ level: 'error' });
    expect(recordProblem(all, 'view.help', 'Ctrl+Shift+P')).toMatchObject({ level: 'warn' });
  });
});
