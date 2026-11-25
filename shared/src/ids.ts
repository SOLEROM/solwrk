// Identifier rules. Ids end up in tmux session names, file names and URLs, so the
// alphabet is deliberately small.
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

export const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);

/** tmux session name for a role. For humans only: identity travels in tmux user options. */
export const sessionName = (workload: string, role: string): string => `${workload}__${role}`;

export const terminalIdForRole = (workload: string, role: string): string => `term:${workload}/${role}`;
export const terminalIdForOther = (socket: string, session: string): string => `other:${socket}/${session}`;
