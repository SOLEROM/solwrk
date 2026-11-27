// The cockpit's keyboard shortcuts. One listener on the window, in the capture phase, sees
// every key press before the element that has the focus does, a terminal included: xterm.js
// listens on its own text area, further down. A press that is a shortcut is stopped there
// and never reaches the terminal; every other press goes on untouched.
import { eventCombo, textFieldUses } from '../../shared/src/keycombo.js';
import { commandFor } from '../../shared/src/shortcuts.js';
import { runCommand } from './commands.js';
import { isTextField, keysSuspended } from './keystate.js';
import { store } from './store.js';

/** Held down, these repeat; the others run once per press. */
const REPEATS = ['panel.next', 'panel.prev'];

function onKey(event: KeyboardEvent): void {
  if (keysSuspended()) return; // the Config page is recording this press
  const state = store.getState();
  if (!state.signedIn) return;
  const combo = eventCombo(event);
  if (combo === null) return;
  const id = commandFor(state.shortcuts, combo);
  if (id === null) return;
  if (state.palette !== null) {
    // Open: its own keys are handled by its text box. The palette's shortcuts close it or change its list.
    if (!id.startsWith('palette.')) return;
  } else {
    // A dialog asks something: no shortcut acts behind it. Its own keys (Esc, Enter) are its own.
    if (document.querySelector('.scrim')) return;
    // In a text field the editing keys belong to the field.
    if (isTextField(document.activeElement) && textFieldUses(combo)) return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat && !REPEATS.includes(id)) return;
  if (state.menu) store.setState({ menu: null });
  runCommand(id);
}

let installed = false;
export function installKeys(): void {
  if (installed) return;
  installed = true;
  window.addEventListener('keydown', onKey, true);
}
