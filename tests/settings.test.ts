import { describe, expect, it } from 'vitest';
import { checkSettings, defaultSettings, mergeSettings, SETTING_FIELDS } from '../shared/src/settings.js';

describe('app settings', () => {
  it('accepts every documented key and names what is wrong', () => {
    const good = checkSettings({ workloads: ['a/workload.yaml'], extra_sockets: ['default'], poll_ms: 900, frame_ancestors: ['http://127.0.0.1:6050'] });
    expect(good.errors).toEqual([]);
    expect(good.values).toMatchObject({ poll_ms: 900, extra_sockets: ['default'] });

    const bad = checkSettings({ poll_ms: 5, nope: 1, extra_sockets: ['ok', 'not ok;'], frame_ancestors: 'http://x', terminal_font_size: 12.5 });
    expect(bad.errors.map((e) => e.split(':')[0])).toEqual(['poll_ms', 'nope', 'extra_sockets[1]', 'frame_ancestors', 'terminal_font_size']);
    expect(bad.values).toEqual({ extra_sockets: ['ok'] }); // the valid part still counts when loading
    expect(checkSettings(null).errors).toEqual([]);
    expect(checkSettings(['x']).errors).toHaveLength(1);
  });

  it('lets a later layer replace numbers and add to lists', () => {
    const merged = mergeSettings({ poll_ms: 3000, extra_sockets: ['a'] }, { poll_ms: 800, extra_sockets: ['a', 'b'] });
    expect(merged.poll_ms).toBe(800);
    expect(merged.extra_sockets).toEqual(['a', 'b']);
    expect(merged.active_within_s).toBe(defaultSettings().active_within_s);
  });

  it('has a default inside its own limits for every number', () => {
    for (const f of SETTING_FIELDS) if (f.type === 'int') expect(f.def >= f.min && f.def <= f.max).toBe(true);
  });
});
