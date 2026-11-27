import { describe, expect, it } from 'vitest';
import { addFront, baseOf, FrontError, frontProblem, frontsOf, removeFront } from '../shared/src/fronts.js';
import { parseWorkload } from '../shared/src/spec.js';

const FILE = `# the team
name: demo
root: .
roles:
  - id: mgr                      # the manager
    kind: shell
  - id: wrk                      # one worker per front
    kind: shell
    fronts: [alpha, beta]        # add fronts here
  - { id: side, kind: shell, fronts: [ one ], default_up: [ one ] }
  - id: wrk-solo
    kind: shell
`;
const roles = (text: string): { id: string; front: string | null; defaultUp: boolean }[] =>
  parseWorkload(text, '/nowhere/workload.yaml').roles.map((r) => ({ id: r.id, front: r.front, defaultUp: r.defaultUp }));
const REFS = roles(FILE);

describe('the fronts of a role', () => {
  it('finds the id written in the file, also when it holds a dash', () => {
    expect(baseOf({ id: 'wrk-alpha', front: 'alpha' })).toBe('wrk');
    expect(baseOf({ id: 'my-team-wrk-a-b', front: 'a-b' })).toBe('my-team-wrk');
    expect(baseOf({ id: 'wrk-solo', front: null })).toBe('wrk-solo');
    expect(frontsOf(REFS, 'wrk')).toEqual(['alpha', 'beta']);
    expect(frontsOf(REFS, 'mgr')).toEqual([]);
    expect(frontsOf(REFS, 'wrk-solo')).toEqual([]);
  });

  it('takes a new name that is a front id and makes a free role id', () => {
    expect(frontProblem(REFS, 'wrk', 'gamma')).toBeNull();
    expect(frontProblem(REFS, 'wrk', 'g_2-x')).toBeNull();
    expect(frontProblem(REFS, 'wrk', '9')).toBeNull();
  });

  it('refuses an empty, malformed, doubled or too long name', () => {
    expect(frontProblem(REFS, 'wrk', '')).toMatch(/needs a name/);
    for (const name of ['two words', '-lead', '_x', 'a/b', 'a.b', 'ä', 'a;b', 'x'.repeat(25), ' gamma']) {
      expect(frontProblem(REFS, 'wrk', name)).toMatch(/letters, digits/);
    }
    expect(frontProblem(REFS, 'wrk', 'alpha')).toMatch(/already has the front "alpha"/);
    expect(frontProblem(REFS, 'wrk', 'Alpha')).toMatch(/differs only in capitals/);
    expect(frontProblem(REFS, 'wrk', 'solo')).toMatch(/a role named "wrk-solo" exists already/);
    const long = [{ id: `${'w'.repeat(30)}-a`, front: 'a' }];
    expect(frontProblem(long, 'w'.repeat(30), 'x'.repeat(9))).toBeNull();
    expect(frontProblem(long, 'w'.repeat(30), 'x'.repeat(10))).toMatch(/at most 40 characters/);
  });

  it('refuses a role that has no fronts', () => {
    expect(frontProblem(REFS, 'mgr', 'gamma')).toMatch(/not a role with fronts/);
    expect(frontProblem(REFS, 'nobody', 'gamma')).toMatch(/not a role with fronts/);
  });
});

describe('adding a front to the workload file', () => {
  it('appends it and leaves comments, order and the rest of the text alone', () => {
    const next = addFront(FILE, 'wrk', 'gamma', true);
    expect(next).toBe(FILE.replace('fronts: [alpha, beta] ', 'fronts: [alpha, beta, gamma] '));
    expect(roles(next).filter((r) => r.front !== null).map((r) => `${r.id}:${r.defaultUp}`)).toEqual(['wrk-alpha:true', 'wrk-beta:true', 'wrk-gamma:true', 'side-one:true']);
  });

  it('keeps the new front out of the default set by writing default_up where there was none', () => {
    const next = addFront(FILE, 'wrk', 'gamma', false);
    // a new key means the document is written anew: comments stay, their columns and the habit of the lists do not
    expect(next).toContain('fronts: [ alpha, beta, gamma ] # add fronts here');
    expect(next).toContain('default_up: [ alpha, beta ]');
    expect(next).toContain('# the team');
    expect(roles(next).find((r) => r.id === 'wrk-gamma')).toMatchObject({ defaultUp: false });
    expect(roles(next).find((r) => r.id === 'wrk-beta')).toMatchObject({ defaultUp: true });
  });

  it('follows a default_up list that is there, in a one-line role too', () => {
    const inSet = addFront(FILE, 'side', 'two', true);
    expect(inSet).toContain('{ id: side, kind: shell, fronts: [ one, two ], default_up: [ one, two ] }');
    const out = addFront(FILE, 'side', 'two', false);
    expect(out).toContain('{ id: side, kind: shell, fronts: [ one, two ], default_up: [ one ] }');
    expect(roles(out).find((r) => r.id === 'side-two')).toMatchObject({ defaultUp: false });
  });

  it('writes a name that YAML would read as a number or a truth value as text', () => {
    for (const name of ['123', 'true', 'null', 'no']) {
      expect(roles(addFront(FILE, 'wrk', name, true)).map((r) => r.id)).toContain(`wrk-${name}`);
    }
  });

  it('throws on a bad name, a role without fronts and a file that does not parse', () => {
    expect(() => addFront(FILE, 'wrk', 'beta', true)).toThrow(FrontError);
    expect(() => addFront(FILE, 'wrk', 'no good', true)).toThrow(/letters, digits/);
    expect(() => addFront(FILE, 'wrk', 'solo', true)).toThrow(/exists already/);
    expect(() => addFront(FILE, 'mgr', 'gamma', true)).toThrow(/not a role with fronts/);
    expect(() => addFront('roles: [a\n', 'wrk', 'gamma', true)).toThrow(/not valid YAML/);
  });
});

describe('a list that does not stand on one line', () => {
  const BLOCK = `name: demo
roles:
  - id: wrk            # workers
    kind: shell
    fronts:
      - alpha          # first
      - beta
    default_up: [alpha,
      beta]
`;
  it('is written through the document: the data is right and the comments stay', () => {
    const next = addFront(BLOCK, 'wrk', 'gamma', true);
    expect(roles(next).map((r) => `${r.id}:${r.defaultUp}`)).toEqual(['wrk-alpha:true', 'wrk-beta:true', 'wrk-gamma:true']);
    expect(next).toContain('# workers');
    expect(next).toContain('# first');
    expect(next).toMatch(/- beta\n {6}- gamma\n/);
    const less = removeFront(next, 'wrk', 'alpha');
    expect(roles(less).map((r) => `${r.id}:${r.defaultUp}`)).toEqual(['wrk-beta:true', 'wrk-gamma:true']);
  });
});

describe('removing a front from the workload file', () => {
  it('takes it out of fronts and of default_up', () => {
    expect(removeFront(FILE, 'wrk', 'alpha')).toBe(FILE.replace('fronts: [alpha, beta] ', 'fronts: [beta] '));
    const two = addFront(FILE, 'side', 'two', true);
    const back = removeFront(two, 'side', 'two');
    expect(back).toBe(FILE);
    expect(removeFront(two, 'side', 'one')).toContain('fronts: [ two ], default_up: [ two ]');
  });

  it('refuses the last front and a front that is not there', () => {
    expect(() => removeFront(FILE, 'side', 'one')).toThrow(/last front/);
    expect(() => removeFront(FILE, 'wrk', 'gamma')).toThrow(/no front "gamma"/);
    expect(() => removeFront(FILE, 'mgr', 'alpha')).toThrow(/not a role with fronts/);
  });
});
