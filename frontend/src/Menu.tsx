// The context menu of the tree: the entries the store holds, and for an entry with `items`
// a submenu beside it (the Skills of a workload). A click on an entry runs it and closes
// the menu; a click elsewhere and Escape close it (App.tsx).
//
// The submenu opens when the pointer is on its entry, on a click, and from the keyboard:
// Enter, Space or Right on the entry open it and put the focus on its first entry; Left
// goes back to the entry. Tab walks the entries of both, as in the rest of the menu.
import { useEffect, useRef, useState } from 'react';
import { useStore, type MenuItem } from './store.js';

/** The height of an entry and the width of a menu, as the styles have them: for keeping it inside the window. */
const ROW = 28;
const WIDTH = 250;

export function Menu(): React.ReactElement | null {
  const menu = useStore((s) => s.menu);
  const set = useStore((s) => s.set);
  /** The index of the entry whose submenu is open. */
  const [open, setOpen] = useState<number | null>(null);
  const sub = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(false);
  const focusFirst = (): void => sub.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();

  useEffect(() => setOpen(null), [menu]); // another menu starts with its submenu closed
  useEffect(() => {
    if (open !== null && wantFocus.current) focusFirst();
    wantFocus.current = false;
  }, [open]);

  if (!menu) return null;
  const left = Math.min(menu.x, window.innerWidth - WIDTH);
  const top = Math.min(menu.y, window.innerHeight - menu.items.length * ROW - 16);
  const run = (item: MenuItem): void => { set({ menu: null }); item.run?.(); };
  const entry = (item: MenuItem, key: number): React.ReactElement => (item.separator ? <div key={key} className="sep" /> : (
    <button key={key} role="menuitem" disabled={item.disabled} className={item.danger ? 'danger' : ''} onClick={() => run(item)}>{item.label}</button>
  ));
  /** Open the submenu of entry `i`; with `focus`, put the keyboard on its first entry. */
  const enter = (i: number, focus: boolean): void => {
    if (open === i) {
      if (focus) focusFirst();
      return;
    }
    wantFocus.current = focus;
    setOpen(i);
  };

  return (
    <div className="menu" role="menu" style={{ left, top }}>
      {menu.items.map((item, i) => {
        if (!item.items) return entry(item, i);
        const items = item.items;
        // Beside the entry, to the right and downwards, unless the window ends there.
        const place = `${left + 2 * WIDTH > window.innerWidth ? 'left' : ''} ${top + (i + items.length) * ROW + 16 > window.innerHeight ? 'up' : ''}`;
        return (
          <div key={i} className="has-sub" onMouseEnter={() => { if (!item.disabled) enter(i, false); }}>
            <button
              role="menuitem" aria-haspopup="menu" aria-expanded={open === i} disabled={item.disabled}
              // The window closes the menu on a click: this one only opens the submenu. `detail` is 0 for Enter and Space.
              onClick={(e) => { e.stopPropagation(); enter(i, e.detail === 0); }}
              onKeyDown={(e) => { if (e.key === 'ArrowRight') { e.preventDefault(); enter(i, true); } }}
            >
              <span>{item.label}</span><span className="arrow" aria-hidden="true">▸</span>
            </button>
            {open === i && (
              <div
                className={`menu sub ${place}`} role="menu" aria-label={item.label} ref={sub}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft') return;
                  e.preventDefault();
                  const parent = e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(':scope > button');
                  setOpen(null);
                  parent?.focus();
                }}
              >
                {items.map(entry)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
