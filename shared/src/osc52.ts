// The clipboard sequence of a terminal (OSC 52). tmux sends it when a mouse selection in a pane
// ends, so the text can reach the clipboard of the browser. Pure, and free of Node code: the
// frontend imports it.

/** The longest text taken from one sequence, in characters. */
export const OSC52_MAX = 1_000_000;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The text to put on the clipboard for the data of an OSC 52 sequence (`<targets>;<base64>`),
 * or null when there is none. A question (`?`) asks the terminal to send the clipboard back:
 * it is never answered, so a program in a terminal cannot read the clipboard.
 */
export function osc52Text(data: string): string | null {
  const at = data.indexOf(';');
  if (at < 0) return null;
  const payload = data.slice(at + 1);
  if (payload === '' || payload === '?' || !BASE64.test(payload)) return null;
  let text: string;
  try {
    const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
    text = new TextDecoder().decode(bytes);
  } catch {
    return null; // not base64 after all
  }
  return text.length > 0 && text.length <= OSC52_MAX ? text : null;
}

/** How long after a middle click a paste event still belongs to that click, in milliseconds. */
export const MIDDLE_PASTE_MS = 500;

/**
 * True when a paste event comes right after the middle button. On Linux a browser may paste the
 * X selection into the terminal at a middle click; tmux pastes at the same click, so that one
 * would be a second paste.
 */
export function isAfterMiddleClick(middleAt: number | null, now: number): boolean {
  return middleAt !== null && now - middleAt >= 0 && now - middleAt <= MIDDLE_PASTE_MS;
}
