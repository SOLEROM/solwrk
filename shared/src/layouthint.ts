// What the bottom bar says about the last save of the panel arrangement. Pure, and free of
// Node code: the frontend imports it.

/** `auto`: the workspace, saved after every change. `named`: a layout stored under a name by "Save layout…". */
export type LayoutSaveKind = 'auto' | 'named';

export type LayoutSave =
  | { state: 'none' } // nothing was saved since this workspace was shown
  | { state: 'pending' } // the arrangement changed and is not stored yet
  // `name`: which named layout the save was for; only with the kind `named`.
  | { state: 'saved'; kind: LayoutSaveKind; at: number; name?: string }
  | { state: 'failed'; kind: LayoutSaveKind; at: number; error: string; name?: string };

export interface LayoutHint { text: string; bad: boolean; title: string }

const two = (n: number): string => String(n).padStart(2, '0');
/** Local time of day, `HH:MM:SS`. */
export function clock(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** The text for the bottom bar, or null when there is nothing true to say yet. */
export function layoutHint(save: LayoutSave): LayoutHint | null {
  if (save.state === 'none') return null;
  if (save.state === 'pending') return { text: 'saving layout…', bad: false, title: 'The arrangement changed; it is stored a moment after the last change.' };
  // A workload has several named layouts: the text must say which one, or it says too much.
  const what = save.kind === 'auto' ? 'The arrangement of the panels' : save.name ? `The layout "${save.name}"` : 'A named layout';
  if (save.state === 'saved') return { text: 'layout saved', bad: false, title: `${what} was stored at ${clock(save.at)}.` };
  return { text: 'layout not saved', bad: true, title: `${what} could not be stored at ${clock(save.at)}: ${save.error}` };
}

/** Fixed text: every terminal panel has its own connection to one tmux session. */
export const INPUT_HINT = 'input → focused panel only';
