// Identifier rules. Ids end up in tmux session names, file names and URLs, so the
// alphabet is deliberately small.
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

/** A front of a worker role (`fronts:` in the workload file). The role's id is `<role>-<front>`. */
export const FRONT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/;

/** tmux session name for a role. For humans only: identity travels in tmux user options. */
export const sessionName = (workload: string, role: string): string => `${workload}__${role}`;

export const terminalIdForRole = (workload: string, role: string): string => `term:${workload}/${role}`;
export const terminalIdForOther = (socket: string, session: string): string => `other:${socket}/${session}`;

/** One argument for a POSIX shell: as it is when it is plain, in single quotes otherwise. */
const shellWord = (word: string): string => (/^[A-Za-z0-9_][A-Za-z0-9_.:@%+,-]*$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);

/** What to type in a normal terminal to attach to a role: `wrk attach <workload> <role>`. */
export const attachCommand = (workload: string, role: string): string => `wrk attach ${shellWord(workload)} ${shellWord(role)}`;
