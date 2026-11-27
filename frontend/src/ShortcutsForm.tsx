// The Config view's page for the keyboard shortcuts (`shortcuts.yaml` of the local layer).
// Like the other forms it holds no copy of the file: it shows the parsed YAML text and
// turns every change into an edit of that text. Only what differs from the defaults is
// written. The rules are in shared/src/shortcuts.ts and shared/src/keycombo.ts; the
// backend applies the same ones before it saves.
import { useEffect, useMemo, useRef, useState } from 'react';
import { comboProblem, eventCombo } from '../../shared/src/keycombo.js';
import {
  COMMANDS, COMMAND_GROUPS, MAX_PER_COMMAND, checkShortcuts, commandOf, isChanged, mergeShortcuts, recordProblem, valueFor,
  type Bindings, type Command, type RecordProblem,
} from '../../shared/src/shortcuts.js';
import type { Apply } from './ConfigForms.js';
import { selectView } from './dock.js';
import { showHelpPage } from './Help.js';
import { Keys } from './Keys.js';
import { isMac, suspendKeys } from './keystate.js';
import { setAt } from './yamledit.js';

interface Recording { id: string; add: boolean; held: string; problem: RecordProblem | null; combo: string | null }

/** An edit that took the last entry away leaves `{}`: an empty file says the same and reads better. */
const tidy = (text: string): string => (text.trim() === '{}' ? '' : text);

const MOD_KEYS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'OS'];

/** One command: its combos, and the buttons that change them. */
function CommandRow({ command, bindings, recording, onRecord, onSet, onTake, onCancel }: {
  command: Command; bindings: Bindings; recording: Recording | null;
  onRecord: (add: boolean) => void; onSet: (combos: string[]) => void; onTake: () => void; onCancel: () => void;
}): React.ReactElement {
  const combos = bindings[command.id] ?? [];
  const changed = isChanged(bindings, command.id);
  const mine = recording?.id === command.id ? recording : null;
  const owner = mine?.problem?.owner ? commandOf(mine.problem.owner) : undefined;
  return (
    <div className={`cfg-row sc-row ${changed ? 'set' : ''} ${mine ? 'recording' : ''}`} data-command={command.id}>
      <div className="cfg-label">
        <b>{command.title}</b>
        <code>{command.id}</code>
        {changed && <span className="tag warn" title={`The default is ${command.defaults.join(', ') || 'no shortcut'}.`}>changed</span>}
      </div>
      <div className="cfg-desc">{command.desc}</div>
      <div className="cfg-control sc-control">
        {combos.length === 0 && <span className="dim">no shortcut</span>}
        {combos.map((combo) => (
          <span key={combo} className="sc-chip">
            <Keys combo={combo} />
            <button className="sc-x" aria-label={`Remove ${combo} from ${command.title}`} title="Remove this combo" onClick={() => onSet(combos.filter((c) => c !== combo))}>×</button>
          </span>
        ))}
        <span className="spacer" />
        {!mine && (
          <>
            <button onClick={() => onRecord(false)} title="Press the combo this command shall have. It replaces what the command has now.">{combos.length === 0 ? 'Record' : 'Record new'}</button>
            {combos.length > 0 && combos.length < MAX_PER_COMMAND && <button onClick={() => onRecord(true)} title="Give the command one more combo, beside what it has.">Add another</button>}
            {combos.length > 0 && <button onClick={() => onSet([])} title="Leave the command without a shortcut. It stays in the command palette.">Clear</button>}
            {changed && <button onClick={() => onSet([...command.defaults])} title={`Back to the default: ${command.defaults.join(', ') || 'no shortcut'}`}>Reset</button>}
          </>
        )}
      </div>
      {combos.map((combo) => {
        const problem = comboProblem(combo);
        return problem ? <div key={combo} className="cfg-desc warn">{problem.text}</div> : null;
      })}
      {mine && (
        <div className="sc-record" role="status">
          {mine.problem?.level === 'conflict' ? (
            <>
              <span className="warn"><Keys combo={mine.combo ?? ''} /> {mine.problem.text.replace(`${mine.combo} `, '')}</span>
              <button className="primary" onClick={onTake}>Move it here{owner ? ` (“${owner.title}” loses it)` : ''}</button>
              <button onClick={() => onRecord(mine.add)}>Record another</button>
              <button onClick={onCancel}>Cancel</button>
            </>
          ) : (
            <>
              <span className="pulse" />
              <span>Press the new combo for <b>{command.title}</b>{mine.held && <> … <kbd>{mine.held}</kbd></>}</span>
              <span className="dim">Esc cancels</span>
              <button onClick={onCancel}>Cancel</button>
              {mine.problem && <div className="bad">{mine.combo && <Keys combo={mine.combo} />} {mine.problem.text} Press another.</div>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ShortcutsForm({ data, apply }: { data: unknown; apply: Apply }): React.ReactElement {
  const [filter, setFilter] = useState('');
  const [recording, setRecording] = useState<Recording | null>(null);
  const { overrides, errors } = useMemo(() => checkShortcuts(data), [data]);
  const bindings = useMemo(() => mergeShortcuts(overrides), [overrides]);
  const live = useRef({ bindings, recording });
  live.current = { bindings, recording };

  const set = (id: string, combos: string[]): void => apply((text) => tidy(setAt(text, ['bindings', id], valueFor(id, combos))));
  /** Give `combo` to the command being recorded; `from` is the command that had it and loses it. */
  const give = (rec: Recording, combo: string, from?: string): void => {
    const now = live.current.bindings;
    const next = rec.add ? [...(now[rec.id] ?? []).filter((c) => c !== combo), combo].slice(-MAX_PER_COMMAND) : [combo];
    apply((text) => {
      const freed = from === undefined ? text : setAt(text, ['bindings', from], valueFor(from, (now[from] ?? []).filter((c) => c !== combo)));
      return tidy(setAt(freed, ['bindings', rec.id], valueFor(rec.id, next)));
    });
    setRecording(null);
  };

  // While a combo is awaited, every key press is this page's: the cockpit's shortcuts are
  // off, and nothing reaches a field or the browser's own handling of the page.
  const awaiting = recording !== null && recording.problem?.level !== 'conflict';
  useEffect(() => {
    if (!awaiting) return;
    const resume = suspendKeys();
    const onKey = (event: KeyboardEvent): void => {
      const rec = live.current.recording;
      if (!rec) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
        setRecording(null);
        return;
      }
      const combo = eventCombo(event);
      if (combo === null) { // a modifier went down: show what is held so far
        if (MOD_KEYS.includes(event.key)) {
          const held = [event.ctrlKey && (isMac() ? 'Control' : 'Ctrl'), event.altKey && (isMac() ? 'Option' : 'Alt'), event.shiftKey && 'Shift', event.metaKey && (isMac() ? 'Cmd' : 'Super')].filter(Boolean).join('+');
          setRecording({ ...rec, held });
        }
        return;
      }
      const problem = recordProblem(live.current.bindings, rec.id, combo);
      if (problem === null || problem.level === 'warn') give(rec, combo);
      else setRecording({ ...rec, held: '', combo, problem });
    };
    const cancel = (): void => setRecording(null);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', cancel);
    return () => {
      resume();
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', cancel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `give` reads the latest state through `live`
  }, [awaiting]);

  if (data !== null && data !== undefined && (typeof data !== 'object' || Array.isArray(data))) {
    return <div className="note bad">This file is not a mapping with the key <code>bindings</code>. Correct it in the YAML view.</div>;
  }
  const word = filter.trim().toLowerCase();
  const shown = COMMANDS.filter((command) => word === '' || `${command.title} ${command.id} ${command.group} ${(bindings[command.id] ?? []).join(' ')}`.toLowerCase().includes(word));
  const changed = COMMANDS.filter((command) => isChanged(bindings, command.id)).length;
  return (
    <div className="cfg-form sc-form">
      <div className="sc-top">
        <input type="search" aria-label="Filter the commands" placeholder="Filter: a command or a combo" spellCheck={false} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="dim">{changed === 0 ? 'All commands are on their defaults.' : `${changed} command${changed === 1 ? '' : 's'} changed.`}</span>
        <span className="spacer" />
        <button onClick={() => { showHelpPage('guide/shortcuts.md'); selectView('help'); }} title="The manual page with the keyboard drawings of the defaults and the reason for each one">Keyboard drawings</button>
        <button disabled={changed === 0 && errors.length === 0} onClick={() => { setRecording(null); apply((text) => tidy(setAt(text, ['bindings'], undefined))); }} title="Take every change out of the file, so that all the defaults apply again">Reset all</button>
      </div>
      <p className="cfg-desc">
        <b>Record</b> waits for you to press a combo. A combo needs Ctrl, Alt or Super, so that it cannot swallow typing; with Ctrl+Shift a terminal loses nothing.
        Combos that a browser keeps for itself (Ctrl+T, Ctrl+W, Ctrl+N, Ctrl+Tab) never arrive here and cannot be recorded. Nothing is in force until you <b>Save</b>.
      </p>
      {errors.length > 0 && <div className="note bad">The file has entries that are not used: they are named above. A change made here corrects the entry of that command; the rest is corrected in the YAML view.</div>}
      {COMMAND_GROUPS.map((group) => {
        const list = shown.filter((command) => command.group === group);
        if (list.length === 0) return null;
        return (
          <section key={group} className="cfg-section">
            <h3>{group}</h3>
            {list.map((command) => (
              <CommandRow key={command.id} command={command} bindings={bindings} recording={recording}
                onRecord={(add) => setRecording({ id: command.id, add, held: '', problem: null, combo: null })}
                onSet={(combos) => { setRecording(null); set(command.id, combos); }}
                onTake={() => { if (recording?.combo && recording.problem?.owner) give(recording, recording.combo, recording.problem.owner); }}
                onCancel={() => setRecording(null)} />
            ))}
          </section>
        );
      })}
      {shown.length === 0 && <div className="note">No command matches “{filter}”.</div>}
    </div>
  );
}
