import { describe, expect, it } from 'vitest';
import { isClick, openableUrl, screenText } from '../shared/src/links.js';

const row = (...texts: string[]): { text: string; wrapped: boolean }[] => texts.map((text) => ({ text, wrapped: false }));

describe('which links of a terminal may open', () => {
  it('opens http and https addresses', () => {
    expect(openableUrl('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c');
    expect(openableUrl('http://127.0.0.1:6009/')).toBe('http://127.0.0.1:6009/');
    expect(openableUrl('  https://example.com  ')).toBe('https://example.com/');
    expect(openableUrl('HTTPS://Example.com/Path')).toBe('https://example.com/Path');
  });

  it('refuses every other scheme', () => {
    for (const text of [
      'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\tscript:alert(1)',
      'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', 'vscode://file/etc/passwd',
      'ftp://example.com/', 'blob:https://example.com/1', 'view-source:https://example.com', 'about:blank',
    ]) expect(openableUrl(text), text).toBeNull();
  });

  it('refuses text that is not an absolute address', () => {
    for (const text of ['', 'example.com', '//example.com/x', '/etc/passwd', 'https://', 'not a url']) {
      expect(openableUrl(text), text).toBeNull();
    }
  });
});

describe('a click against a drag', () => {
  it('is a click when the mouse stayed in place', () => {
    expect(isClick({ x: 100, y: 50 }, { x: 100, y: 50 })).toBe(true);
    expect(isClick({ x: 100, y: 50 }, { x: 103, y: 46 })).toBe(true);
  });

  it('is a drag when the mouse travelled, or when the press was elsewhere', () => {
    expect(isClick({ x: 100, y: 50 }, { x: 140, y: 50 })).toBe(false);
    expect(isClick({ x: 100, y: 50 }, { x: 100, y: 70 })).toBe(false);
    expect(isClick(null, { x: 100, y: 50 })).toBe(false);
  });
});

describe('the screen of a terminal as text', () => {
  it('drops trailing blanks and the blank rows at the end, and keeps blank rows between text', () => {
    expect(screenText(row('$ ls   ', '', 'a  b ', '', '   '))).toBe('$ ls\n\na  b');
  });

  it('joins a row to the one above when the terminal wrapped a long line', () => {
    expect(screenText([
      { text: 'see https://example.com/a-long-', wrapped: false },
      { text: 'address/end  and more          ', wrapped: true },
      { text: 'next line                      ', wrapped: false },
    ])).toBe('see https://example.com/a-long-address/end  and more\nnext line');
    expect(screenText([{ text: 'first row is a continuation', wrapped: true }])).toBe('first row is a continuation');
  });

  it('is empty for an empty screen', () => {
    expect(screenText(row('', '  '))).toBe('');
    expect(screenText([])).toBe('');
  });
});
