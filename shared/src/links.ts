// Links in terminal output. The text of a terminal is untrusted: a program, or a file an agent
// prints, decides what it says. Pure, and free of Node code: the frontend imports it.

/**
 * The address to open for a link found in terminal text, or null when it must not open. Only
 * `http:` and `https:` pass: no `javascript:`, `data:`, `file:` or application scheme.
 */
export function openableUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return null; // not an absolute address
  }
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
}

/** A press and a release this close together (in pixels) are a click; farther apart they are a drag. */
const CLICK_SLOP = 4;

/** True when the mouse did not travel between press and release: a drag over a link must not open it. */
export function isClick(down: { x: number; y: number } | null, up: { x: number; y: number }): boolean {
  return down !== null && Math.abs(up.x - down.x) <= CLICK_SLOP && Math.abs(up.y - down.y) <= CLICK_SLOP;
}

/**
 * The rows of a terminal screen as text. A row that continues the one above (a long line the
 * terminal wrapped) is joined to it; trailing blanks of a line and blank lines at the end are dropped.
 */
export function screenText(rows: readonly { text: string; wrapped: boolean }[]): string {
  const joined: string[] = [];
  for (const row of rows) {
    if (row.wrapped && joined.length > 0) joined[joined.length - 1] += row.text;
    else joined.push(row.text);
  }
  const lines = joined.map((line) => line.trimEnd());
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.join('\n');
}
