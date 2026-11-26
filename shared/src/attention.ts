// Does a Claude session wait for the human? Read from what its terminal shows: Claude asks
// for a permission, a plan approval or a choice with a numbered menu whose cursor is `❯`:
//
//   Do you want to proceed?
//   ❯ 1. Yes
//     2. Yes, and don't ask again for …
//     3. No, and tell Claude what to do differently (esc)
//
// Nothing else on the screen looks like that, so the menu is the sign. It is a reading of
// the screen, not a signal from Claude: a new Claude layout may need a new pattern here.

const EDGE = /^[\s│|]*/; // a dialog may be drawn inside a box
const CURSOR = /^❯\s*\d+\.\s+\S/;
const OPTION = /^\d+\.\s+\S/;
const LOOK_BACK = 40; // screen lines from the bottom
const MAX_REASON = 140;

/** The question a session is waiting on, or null if it is not waiting. */
export function attentionOf(screen: string): string | null {
  const lines = screen.split('\n').map((l) => l.replace(EDGE, '').trimEnd()).filter((l) => l !== '').slice(-LOOK_BACK);
  let at = lines.length - 1;
  while (at >= 0 && !CURSOR.test(lines[at])) at--;
  if (at < 0) return null;
  // a menu has at least two numbered rows next to each other
  const menu = (i: number): boolean => i >= 0 && i < lines.length && (OPTION.test(lines[i]) || CURSOR.test(lines[i]));
  if (!menu(at - 1) && !menu(at + 1)) return null;
  let top = at;
  while (menu(top - 1)) top--;
  const asked = lines.slice(Math.max(0, top - 6), top).reverse().find((l) => /\?\s*$/.test(l));
  const reason = asked ?? 'is asking you to choose';
  return reason.length > MAX_REASON ? `${reason.slice(0, MAX_REASON - 1)}…` : reason;
}
