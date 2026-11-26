import { describe, expect, it } from 'vitest';
import { attentionOf } from '../shared/src/attention.js';

describe('a session that waits for the human', () => {
  it('sees a permission question', () => {
    const screen = ['● Bash(rm -rf build)', '', ' Bash command', '   rm -rf build', '', ' Do you want to proceed?', ' ❯ 1. Yes', "   2. Yes, and don't ask again for rm commands", '   3. No, and tell Claude what to do differently (esc)', ''].join('\n');
    expect(attentionOf(screen)).toBe('Do you want to proceed?');
  });
  it('sees a question drawn in a box, with the cursor on a later row', () => {
    const screen = ['│ Would you like to proceed?', '│   1. Yes, and auto-accept edits', '│ ❯ 2. Yes, and manually approve edits', '│   3. No, keep planning'].join('\n');
    expect(attentionOf(screen)).toBe('Would you like to proceed?');
  });
  it('sees the prompt as Claude Code 2.1 draws it, wherever the cursor is', () => {
    const screen = (cursor: number): string => [
      '─'.repeat(60), ' Bash command', ' Tip: auto mode handles these prompts for you', ' Create empty probe file', '╌'.repeat(60),
      ' touch probe.txt', '╌'.repeat(60), ' Do you want to proceed?',
      ...['1. Yes', '2. Yes, and always allow access to\n      /some/folder from\n      this project', '3. Yes, and switch to auto mode · auto mode handles these prompts for you', '4. No']
        .map((o, i) => (i + 1 === cursor ? ` ❯ ${o}` : `   ${o}`)),
      '', ' Esc to cancel · Tab to amend',
    ].join('\n');
    for (const cursor of [1, 2, 3, 4]) expect(attentionOf(screen(cursor))).toBe('Do you want to proceed?');
  });
  it('names a choice without a question line', () => {
    expect(attentionOf('Pick the storage engine\n❯ 1. sqlite\n  2. postgres\nEnter to select · Esc to cancel')).toBe('is asking you to choose');
  });
  it('is quiet for an idle prompt, a numbered list in the text, and an empty screen', () => {
    expect(attentionOf('● done t1\n\n❯ \n  ⏵⏵ accept edits on')).toBeNull();
    expect(attentionOf('Steps:\n  1. read\n  2. write\n\n❯ ')).toBeNull();
    expect(attentionOf('❯ 1. a note typed by the user')).toBeNull();
    expect(attentionOf('')).toBeNull();
  });
  it('looks at the bottom of the screen only', () => {
    const old = 'Do you want to proceed?\n❯ 1. Yes\n  2. No\n';
    expect(attentionOf(old + 'line\n'.repeat(60))).toBeNull();
  });
});
