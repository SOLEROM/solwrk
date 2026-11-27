// What the key handler, the palette and the Config page's recorder share, kept apart from
// them so that none has to import the other.

let holds = 0;
/**
 * Stop the cockpit's shortcuts while a key press is being recorded as a new shortcut.
 * Returns the call that lets them go again.
 */
export function suspendKeys(): () => void {
  holds += 1;
  let done = false;
  return () => {
    if (!done) holds -= 1;
    done = true;
  };
}
export const keysSuspended = (): boolean => holds > 0;

/** On a Mac the modifier keys have other names; the combos are the same. */
export const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform ?? '');

/** True when the element is a text field of the page. The hidden text area of a terminal is not one: there the terminal rules apply. */
export function isTextField(el: Element | null): boolean {
  if (!(el instanceof HTMLElement) || el.closest('.xterm')) return false;
  if (el instanceof HTMLInputElement) return !['checkbox', 'radio', 'button', 'submit', 'range', 'file'].includes(el.type);
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || el.isContentEditable;
}
