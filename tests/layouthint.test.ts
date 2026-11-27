import { describe, expect, it } from 'vitest';
import { clock, layoutHint } from '../shared/src/layouthint.js';

const at = new Date(2026, 0, 5, 9, 4, 7).getTime(); // local time, as the bar shows it

describe('what the bottom bar says about the layout', () => {
  it('says nothing before anything was saved', () => {
    expect(layoutHint({ state: 'none' })).toBeNull();
  });

  it('does not claim a save while a change waits to be stored', () => {
    const hint = layoutHint({ state: 'pending' });
    expect(hint?.text).toBe('saving layout…');
    expect(hint?.bad).toBe(false);
  });

  it('says saved, with the time, after a save that worked', () => {
    expect(layoutHint({ state: 'saved', kind: 'auto', at })).toEqual({
      text: 'layout saved', bad: false, title: 'The arrangement of the panels was stored at 09:04:07.',
    });
  });

  it('names the layout that was stored, since a workload has several', () => {
    expect(layoutHint({ state: 'saved', kind: 'named', at, name: 'Review' })?.title).toBe('The layout "Review" was stored at 09:04:07.');
    expect(layoutHint({ state: 'failed', kind: 'named', at, name: 'Review', error: 'full' })).toEqual({
      text: 'layout not saved', bad: true, title: 'The layout "Review" could not be stored at 09:04:07: full',
    });
    expect(layoutHint({ state: 'saved', kind: 'named', at })?.title).toBe('A named layout was stored at 09:04:07.');
  });

  it('says not saved, with the reason, after a save that failed', () => {
    expect(layoutHint({ state: 'failed', kind: 'auto', at, error: 'Failed to fetch' })).toEqual({
      text: 'layout not saved', bad: true, title: 'The arrangement of the panels could not be stored at 09:04:07: Failed to fetch',
    });
  });

  it('writes the time of day with two digits each', () => {
    expect(clock(new Date(2026, 10, 26, 0, 0, 0).getTime())).toBe('00:00:00');
    expect(clock(new Date(2026, 10, 26, 23, 59, 9).getTime())).toBe('23:59:09');
  });
});
