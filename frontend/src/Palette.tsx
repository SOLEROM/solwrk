// The command palette: one text box over the workspace. Type to filter the commands, the
// roles and the layouts; the arrows choose, Enter runs, Esc closes. The focus goes back to
// where it was, so a terminal can be typed into again at once.
import { useEffect, useMemo, useRef, useState } from 'react';
import { markParts, moveSelection, rankEntries } from '../../shared/src/palette.js';
import { closePalette, paletteItems } from './commands.js';
import { Keys } from './Keys.js';
import { toast, useStore } from './store.js';

function PaletteBox({ mode }: { mode: 'all' | 'roles' }): React.ReactElement {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const snapshot = useStore((s) => s.snapshot);
  const shortcuts = useStore((s) => s.shortcuts);
  const list = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the entries follow the roles as they change
  const items = useMemo(() => paletteItems(mode), [mode, snapshot]);
  const ranked = useMemo(() => rankEntries(items, query), [items, query]);
  const at = moveSelection(index, 0, ranked.length);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [at, ranked]);
  useEffect(() => setIndex(0), [mode]);

  const run = (i: number): void => {
    const hit = ranked[i];
    if (!hit) return;
    closePalette(() => {
      const why = hit.item.run();
      if (typeof why === 'string') toast(why, true);
    });
  };
  const onKey = (e: React.KeyboardEvent): void => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : e.key === 'PageDown' ? 8 : e.key === 'PageUp' ? -8 : 0;
    if (step !== 0) setIndex(Math.abs(step) === 1 ? moveSelection(at, step, ranked.length) : Math.min(Math.max(at + step, 0), Math.max(ranked.length - 1, 0)));
    else if (e.key === 'Enter') run(at);
    else if (e.key === 'Escape') closePalette();
    else if (e.key !== 'Tab') return; // Tab stays in the box: there is nothing else to go to
    e.preventDefault();
    e.stopPropagation();
  };
  const opener = shortcuts[mode === 'roles' ? 'palette.roles' : 'palette.open']?.[0];
  return (
    <div className="palette-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) closePalette(); }}>
      <div className="palette" role="dialog" aria-label={mode === 'roles' ? 'Go to role' : 'Command palette'}>
        <input
          type="text" autoFocus spellCheck={false} autoComplete="off" role="combobox" aria-expanded="true" aria-controls="palette-list"
          aria-activedescendant={ranked[at] ? `palette-${at}` : undefined}
          aria-label={mode === 'roles' ? 'Go to role: type a name' : 'Command palette: type a command, a role or a layout'}
          placeholder={mode === 'roles' ? 'Go to role: type a name' : 'Type a command, a role or a layout'}
          value={query} onChange={(e) => { setQuery(e.target.value); setIndex(0); }} onKeyDown={onKey}
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={list}>
          {ranked.length === 0 && <div className="note">{items.length === 0 ? 'Nothing to go to yet.' : 'Nothing matches.'}</div>}
          {ranked.map(({ item, marks }, i) => (
            <div key={item.key} id={`palette-${i}`} role="option" aria-selected={i === at} className={`palette-row ${i === at ? 'sel' : ''}`}
              onMouseMove={() => { if (i !== at) setIndex(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => run(i)}>
              <span className="title">{markParts(item.title, marks).map((part, j) => (part.hit ? <mark key={j}>{part.text}</mark> : <span key={j}>{part.text}</span>))}</span>
              <span className="hint">{item.hint}</span>
              <span className="spacer" />
              {item.command && (shortcuts[item.command.id] ?? []).map((combo) => <Keys key={combo} combo={combo} />)}
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> choose</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span>
          <span className="spacer" />
          {opener && <span>opened with <Keys combo={opener} /></span>}
        </div>
      </div>
    </div>
  );
}

export function Palette(): React.ReactElement | null {
  const mode = useStore((s) => s.palette);
  return mode ? <PaletteBox key={mode} mode={mode} /> : null;
}
