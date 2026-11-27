import { describe, expect, it } from 'vitest';
import { attachCommand } from '../shared/src/ids.js';

describe('the attach command the cockpit copies', () => {
  it('is wrk attach with the workload and the role', () => {
    expect(attachCommand('demo', 'mgr')).toBe('wrk attach demo mgr');
    expect(attachCommand('my_team-2', 'wrk-alpha')).toBe('wrk attach my_team-2 wrk-alpha');
  });

  it('quotes a word a shell would not take as it is', () => {
    expect(attachCommand('two words', 'mgr')).toBe("wrk attach 'two words' mgr");
    expect(attachCommand('demo', "it's;rm")).toBe("wrk attach demo 'it'\\''s;rm'");
    expect(attachCommand('-x', '')).toBe("wrk attach '-x' ''");
  });
});
