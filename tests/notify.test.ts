import { describe, expect, it } from 'vitest';
import { browserNotice, noticeText, notifySwitch, titleMark, transitions } from '../shared/src/notify.js';
import type { RoleView, Runtime, Snapshot } from '../shared/src/protocol.js';

function role(id: string, runtime: Runtime, attention: string | null = null, exitStatus: number | null = null): RoleView {
  return {
    id, name: `demo-${id}`, kind: 'claude', front: null, pin: false, defaultUp: true, runtime, exitStatus,
    startedAt: null, exitedAt: null, clients: 0, activity: 'unknown', attention, failure: null, terminalId: `solwrk/demo-${id}`,
  };
}
function snap(roles: RoleView[], workload = 'demo'): Snapshot {
  return { socket: 'solwrk', workloads: [{ id: workload, file: 'demo.yaml', root: '', error: null, roles, presets: [], board: null, state: [] }], others: [] };
}

describe('which changes of a snapshot are worth a notification', () => {
  it('says nothing about the state found at page load', () => {
    expect(transitions(null, snap([role('mgr', 'up', 'Do you want to proceed?'), role('w1', 'exited')]))).toEqual([]);
  });

  it('tells when a role starts to need you, with the question', () => {
    const events = transitions(snap([role('mgr', 'up')]), snap([role('mgr', 'up', 'Do you want to proceed?')]));
    expect(events).toEqual([{ kind: 'needs', workload: 'demo', role: 'mgr', terminalId: 'solwrk/demo-mgr', question: 'Do you want to proceed?', exitStatus: null }]);
  });

  it('tells when a running role exits, with the status', () => {
    const events = transitions(snap([role('w1', 'up')]), snap([role('w1', 'exited', null, 3)]));
    expect(events).toEqual([{ kind: 'exited', workload: 'demo', role: 'w1', terminalId: 'solwrk/demo-w1', question: null, exitStatus: 3 }]);
  });

  it('says nothing while the state stays as it is', () => {
    const waiting = snap([role('mgr', 'up', 'Do you want to proceed?'), role('w1', 'exited', null, 1)]);
    expect(transitions(waiting, waiting)).toEqual([]);
    // The same wait read with other words (the screen, then the hook) is still the same wait.
    expect(transitions(waiting, snap([role('mgr', 'up', 'is waiting for your answer'), role('w1', 'exited', null, 1)]))).toEqual([]);
  });

  it('tells again when a role that was answered asks once more', () => {
    const asks = snap([role('mgr', 'up', 'Do you want to proceed?')]);
    const works = snap([role('mgr', 'up')]);
    expect(transitions(asks, works)).toEqual([]);
    expect(transitions(works, asks)).toHaveLength(1);
  });

  it('does not call a role stopped from the cockpit, or restarted, exited', () => {
    // `wrk down` ends the tmux session: the role is then missing, not exited.
    expect(transitions(snap([role('w1', 'up')]), snap([role('w1', 'missing')]))).toEqual([]);
    expect(transitions(snap([role('w1', 'exited')]), snap([role('w1', 'up')]))).toEqual([]);
    expect(transitions(snap([role('w1', 'missing')]), snap([role('w1', 'exited')]))).toEqual([]);
  });

  it('tells that a role exited even when it was waiting for you', () => {
    const events = transitions(snap([role('mgr', 'up', 'Proceed?')]), snap([role('mgr', 'exited', null, 0)]));
    expect(events.map((e) => e.kind)).toEqual(['exited']);
  });

  it('takes a role it has not seen before as it is', () => {
    const before = snap([role('mgr', 'up')]);
    expect(transitions(before, snap([role('mgr', 'up'), role('w9', 'up', 'Proceed?')]))).toEqual([]);
    expect(transitions(before, snap([role('mgr', 'exited')], 'other'))).toEqual([]); // the same role id in another workload
    expect(transitions({ ...before, workloads: [] }, snap([role('mgr', 'exited')]))).toEqual([]);
  });

  it('reports every role that changed, in the order of the tree', () => {
    const before = snap([role('mgr', 'up'), role('w1', 'up'), role('w2', 'up')]);
    const after = snap([role('mgr', 'up', 'Proceed?'), role('w1', 'up'), role('w2', 'exited')]);
    expect(transitions(before, after).map((e) => `${e.role}:${e.kind}`)).toEqual(['mgr:needs', 'w2:exited']);
  });
});

describe('what a notification says', () => {
  it('names the role and the workload, and gives the question', () => {
    expect(noticeText({ kind: 'needs', workload: 'demo', role: 'mgr', terminalId: 'solwrk/demo-mgr', question: 'Do you want to proceed?', exitStatus: null })).toEqual({
      title: 'mgr needs you · demo', body: 'Do you want to proceed?', tag: 'solwrk:solwrk/demo-mgr',
    });
  });

  it('gives the exit status when tmux reported one', () => {
    const event = { kind: 'exited' as const, workload: 'demo', role: 'w1', terminalId: 'solwrk/demo-w1', question: null, exitStatus: 3 };
    expect(noticeText(event).title).toBe('w1 exited (status 3) · demo');
    expect(noticeText({ ...event, exitStatus: null }).title).toBe('w1 exited · demo');
    expect(noticeText(event).body).toBe('The session is kept: its last screen can still be read.');
  });
});

describe('the mark in the tab title', () => {
  it('puts the count before the title, and takes it off again', () => {
    expect(titleMark('solWrk cockpit', 0)).toBe('solWrk cockpit');
    expect(titleMark('solWrk cockpit', 1)).toBe('(1) solWrk cockpit');
    expect(titleMark('solWrk cockpit', 12)).toBe('(12) solWrk cockpit');
  });

  it('does not stack marks', () => {
    expect(titleMark(titleMark('solWrk cockpit', 2), 3)).toBe('(3) solWrk cockpit');
    expect(titleMark(titleMark('solWrk cockpit', 2), 0)).toBe('solWrk cockpit');
  });
});

describe('whether the browser can show a notification', () => {
  it('cannot on a plain-HTTP address, whatever the permission says', () => {
    expect(browserNotice({ secure: false, api: true, permission: 'granted' })).toBe('insecure');
    expect(browserNotice({ secure: false, api: false, permission: null })).toBe('insecure');
  });

  it('cannot in a browser without the Notification API', () => {
    expect(browserNotice({ secure: true, api: false, permission: null })).toBe('unsupported');
  });

  it('follows the permission otherwise', () => {
    expect(browserNotice({ secure: true, api: true, permission: 'granted' })).toBe('granted');
    expect(browserNotice({ secure: true, api: true, permission: 'denied' })).toBe('denied');
    expect(browserNotice({ secure: true, api: true, permission: 'default' })).toBe('ask');
  });
});

describe('what the switch in the top bar says', () => {
  it('is plain when off, and does not complain about a permission nobody asked for', () => {
    const off = notifySwitch(false, 'ask');
    expect(off.text).toBe('notify: off');
    expect(off.warn).toBe(false);
    expect(notifySwitch(false, 'granted').text).toBe('notify: off');
  });

  it('says on when the browser shows notifications', () => {
    expect(notifySwitch(true, 'granted')).toMatchObject({ text: 'notify: on', warn: false });
  });

  it('says why only the tab title is marked', () => {
    const insecure = notifySwitch(true, 'insecure');
    expect(insecure).toMatchObject({ text: 'notify: title only', warn: true });
    expect(insecure.title).toContain('plain HTTP');
    expect(notifySwitch(true, 'denied').title).toContain('blocked');
    expect(notifySwitch(true, 'unsupported').title).toContain('does not have');
    expect(notifySwitch(true, 'ask').title).toContain('not been asked');
  });

  it('tells a plain-HTTP user before the switch is turned on', () => {
    expect(notifySwitch(false, 'insecure').title).toContain('plain HTTP');
  });
});
