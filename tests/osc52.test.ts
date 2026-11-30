import { describe, expect, it } from 'vitest';
import { isAfterMiddleClick, MIDDLE_PASTE_MS, osc52Text, OSC52_MAX } from '../shared/src/osc52.js';

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

describe('the text of a clipboard sequence (OSC 52) from tmux', () => {
  it('reads what tmux sends for a mouse selection', () => {
    expect(osc52Text(`;${b64('copy-me-12345')}`)).toBe('copy-me-12345'); // tmux leaves the target empty
    expect(osc52Text(`c;${b64('to the clipboard')}`)).toBe('to the clipboard');
    expect(osc52Text(`pc;${b64('two targets')}`)).toBe('two targets');
  });

  it('keeps line breaks and text that is not ASCII', () => {
    expect(osc52Text(`;${b64('first\nsecond\n')}`)).toBe('first\nsecond\n');
    expect(osc52Text(`;${b64('naïve — שלום ✓')}`)).toBe('naïve — שלום ✓');
  });

  it('never answers a question about the clipboard', () => {
    expect(osc52Text('c;?')).toBeNull();
    expect(osc52Text(';?')).toBeNull();
  });

  it('refuses what is empty, broken or too long', () => {
    for (const data of ['', 'c', 'c;', ';', 'c;not base64 !', `c;${b64('x')}*`, 'c;%%%%']) {
      expect(osc52Text(data), data).toBeNull();
    }
    expect(osc52Text(`;${b64('x'.repeat(OSC52_MAX))}`)).toHaveLength(OSC52_MAX);
    expect(osc52Text(`;${b64('x'.repeat(OSC52_MAX + 1))}`)).toBeNull();
  });
});

describe('a paste the browser adds to a middle click', () => {
  it('is one that comes right after the middle button', () => {
    expect(isAfterMiddleClick(1000, 1000)).toBe(true);
    expect(isAfterMiddleClick(1000, 1000 + MIDDLE_PASTE_MS)).toBe(true);
  });

  it('is not a paste at any other time', () => {
    expect(isAfterMiddleClick(null, 1000)).toBe(false); // no middle click yet
    expect(isAfterMiddleClick(1000, 1001 + MIDDLE_PASTE_MS)).toBe(false);
  });
});
