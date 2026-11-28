// The frame every config form sits in: a column on the left with a search field and the
// list of the form's sections, and the sections themselves as cards on the right. The
// section list is read from the rendered cards (`data-nav`), so a form only has to use
// <Section>; the search hides the rows that do not match.
import { createContext, useContext, useEffect, useRef, useState } from 'react';

/** The search word in force for the rows below, in lower case. Empty: show everything. */
const Filter = createContext('');
const matches = (word: string, ...texts: (string | undefined)[]): boolean => word === '' || texts.some((t) => t?.toLowerCase().includes(word));

interface NavItem { title: string; count: number; sub: boolean }
/** An outside search field, for a form that filters its own rows (the shortcuts). */
export interface ShellSearch { value: string; onChange: (value: string) => void; placeholder: string }

const shown = (el: Element): boolean => getComputedStyle(el).display !== 'none';

/** The cards the list names, in the order of the page: those that are shown now. */
function navTargets(body: HTMLElement): HTMLElement[] {
  return Array.from(body.querySelectorAll<HTMLElement>('[data-nav]')).filter((el) => {
    const section = el.closest('.cfg-section');
    return shown(el) && (!section || shown(section));
  });
}

function readNav(body: HTMLElement): NavItem[] {
  return navTargets(body).map((el) => {
    const given = el.dataset.count;
    return { title: el.dataset.nav ?? '', count: given !== undefined ? Number(given) : el.querySelectorAll('.cfg-row').length, sub: el.dataset.navSub !== undefined };
  });
}

export function FormShell({ children, search, className }: { children: React.ReactNode; search?: ShellSearch; className?: string }): React.ReactElement {
  const [own, setOwn] = useState('');
  const [items, setItems] = useState<NavItem[]>([]);
  const [active, setActive] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const value = search ? search.value : own;
  const word = value.trim().toLowerCase();

  // After every render: the cards that are there now are the entries of the list.
  useEffect(() => {
    if (!body.current) return;
    const next = readNav(body.current);
    setItems((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  });

  const onScroll = (): void => {
    const el = body.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + 48;
    let at = 0;
    navTargets(el).forEach((target, i) => { if (target.getBoundingClientRect().top <= top) at = i; });
    setActive(at);
  };

  const go = (index: number): void => {
    const target = body.current ? navTargets(body.current)[index] : undefined;
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setActive(index);
  };

  return (
    <div className={`cfg-form ${word !== '' ? 'filtering' : ''} ${className ?? ''}`}>
      <nav className="cfg-nav" aria-label="Sections of this file">
        <input type="search" className="cfg-search" aria-label={search?.placeholder ?? 'Search the settings'} placeholder={search?.placeholder ?? 'Search settings…'} spellCheck={false}
          value={value} onChange={(e) => (search ? search.onChange(e.target.value) : setOwn(e.target.value))} />
        <div className="cfg-nav-list">
          {items.map((item, i) => (
            <button key={`${i} ${item.title}`} className={`cfg-nav-row ${item.sub ? 'sub' : ''} ${i === active ? 'sel' : ''}`} aria-current={i === active ? 'true' : undefined} onClick={() => go(i)}>
              <span className="name">{item.title}</span>
              <span className="count">{item.count}</span>
            </button>
          ))}
        </div>
      </nav>
      <div className="cfg-body" ref={body} onScroll={onScroll}>
        <div className="cfg-cards">
          <Filter.Provider value={search ? '' : word}>{children}</Filter.Provider>
          {word !== '' && items.length === 0 && <div className="note">Nothing matches “{value.trim()}”.</div>}
        </div>
      </div>
    </div>
  );
}

/** One card of the form. A search word found in the title shows the whole card. */
export function Section({ title, desc, count, children }: { title: string; desc?: React.ReactNode; count?: number; children: React.ReactNode }): React.ReactElement {
  const word = useContext(Filter);
  const whole = matches(word, title);
  return (
    <section className={`cfg-section ${whole ? '' : 'partial'}`} data-nav={title} data-count={count}>
      <header className="cfg-section-head">
        <h3>{title}</h3>
        {desc && <p className="cfg-desc">{desc}</p>}
      </header>
      <Filter.Provider value={whole ? '' : word}>{children}</Filter.Provider>
    </section>
  );
}

/** Rows that belong to one named thing (a role): its name found by the search shows all of them. */
export function FilterGroup({ name, children }: { name: string; children: React.ReactNode }): React.ReactElement {
  const word = useContext(Filter);
  return <Filter.Provider value={matches(word, name) ? '' : word}>{children}</Filter.Provider>;
}

/** One setting. `find` is more text the search looks in, for a description that is not plain text. */
export function Row({ label, name, desc, find, set, onReset, warn, children }: {
  label: string; name: string; desc?: React.ReactNode; find?: string; set: boolean; onReset?: () => void; warn?: string | null; children: React.ReactNode;
}): React.ReactElement | null {
  const word = useContext(Filter);
  if (!matches(word, label, name, find, typeof desc === 'string' ? desc : undefined)) return null;
  return (
    <div className={`cfg-row ${set ? 'set' : ''}`}>
      <div className="cfg-label">
        <b>{label}</b>
        <code>{name}</code>
        {set && onReset && <button className="cfg-reset" onClick={onReset} title="Remove this key from the file, so that the default applies">remove</button>}
      </div>
      {desc && <div className="cfg-desc">{desc}</div>}
      {warn && <div className="cfg-desc warn">{warn}</div>}
      <div className="cfg-control">{children}</div>
    </div>
  );
}
