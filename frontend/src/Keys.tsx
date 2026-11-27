import { comboParts } from '../../shared/src/keycombo.js';
import { isMac } from './keystate.js';

/** A combo as key caps. On a Mac the modifiers carry their Mac names. */
export function Keys({ combo }: { combo: string }): React.ReactElement {
  const parts = comboParts(combo, isMac());
  return <span className="keys" aria-label={parts.join(' + ')}>{parts.map((part, i) => <kbd key={i}>{part}</kbd>)}</span>;
}
