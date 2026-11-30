// The Config view's forms: one for the app settings (general and local layer), one for a
// workload file, one for the colors. The frame they share is in ConfigShell.tsx. A form never holds its own copy of the file: it shows the parsed YAML
// text and turns every change into an edit of that text (see yamledit.ts).
import { useEffect, useState } from 'react';
import { COLOR_FIELDS } from '../../shared/src/colors.js';
import { OUTPUT_LOG } from '../../shared/src/loglimits.js';
import { MODEL_SOURCES, SOURCE_LABELS, type ModelSource } from '../../shared/src/models.js';
import type { ModelsView } from '../../shared/src/protocol.js';
import { SETTING_FIELDS, SETTING_GROUPS, type SettingField } from '../../shared/src/settings.js';
import { FilterGroup, FormShell, Row, Section } from './ConfigShell.js';
import { listProblem, ModelInput, modelOptions, unlisted, useModels } from './ModelPick.js';
import { addAt, moveAt, renameKey, setAt, type Path } from './yamledit.js';

/** Replace the text with an edited one. */
export type Apply = (edit: (text: string) => string) => void;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const asObj = (v: unknown): Obj => (isObj(v) ? v : {});
const shownText = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map((item) => shownText(item)) : []);
const splitLines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter(Boolean);

// ---- controls -------------------------------------------------------------------------

function TextInput({ value, onChange, placeholder, wide, label }: { value: unknown; onChange: (v: string | undefined) => void; placeholder?: string; wide?: boolean; label: string }): React.ReactElement {
  return <input type="text" className={wide ? 'wide' : ''} aria-label={label} spellCheck={false} value={shownText(value)} placeholder={placeholder}
    onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
}

function AreaInput({ value, onChange, placeholder, label }: { value: unknown; onChange: (v: string | undefined) => void; placeholder?: string; label: string }): React.ReactElement {
  const text = shownText(value);
  return <textarea className="wide" aria-label={label} spellCheck={false} rows={Math.min(16, Math.max(3, text.split('\n').length, Math.ceil(text.length / 100)))} value={text}
    placeholder={placeholder} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
}

function NumberInput({ value, onChange, placeholder, min, max, unit, label }: {
  value: unknown; onChange: (v: number | undefined) => void; placeholder?: string; min: number; max: number; unit: string; label: string;
}): React.ReactElement {
  return (
    <span className="cfg-number">
      <input type="number" aria-label={label} min={min} max={max} value={typeof value === 'number' ? value : shownText(value)} placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' || Number.isNaN(e.target.valueAsNumber) ? undefined : e.target.valueAsNumber)} />
      <span className="dim">{unit}</span>
    </span>
  );
}

/** A list, one entry per line. What is typed is kept as typed; the file gets the clean list. */
function ListInput({ items, onChange, placeholder, label }: { items: string[]; onChange: (v: string[] | undefined) => void; placeholder?: string; label: string }): React.ReactElement {
  const joined = items.join('\n');
  const [draft, setDraft] = useState(joined);
  useEffect(() => {
    setDraft((now) => (splitLines(now).join('\n') === joined ? now : joined));
  }, [joined]);
  return <textarea className="wide" aria-label={label} spellCheck={false} rows={Math.min(10, Math.max(2, draft.split('\n').length))} value={draft} placeholder={placeholder}
    onChange={(e) => {
      setDraft(e.target.value);
      const next = splitLines(e.target.value);
      onChange(next.length > 0 ? next : undefined);
    }} />;
}

function ColorInput({ value, fallback, onChange, label }: { value: unknown; fallback: string; onChange: (v: string | undefined) => void; label: string }): React.ReactElement {
  const current = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
  return (
    <span className="cfg-color">
      <input type="color" aria-label={label} value={current} onChange={(e) => onChange(e.target.value === fallback ? undefined : e.target.value)} />
      <input type="text" aria-label={`${label} hex`} spellCheck={false} value={shownText(value)} placeholder={fallback}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />
      {typeof value === 'string' && value !== fallback && <button className="cfg-reset" onClick={() => onChange(undefined)} title="Reset to default">reset</button>}
    </span>
  );
}

function SelectInput({ value, options, labels, fallback, onChange, label }: { value: unknown; options: readonly string[]; labels?: Record<string, string>; fallback: string; onChange: (v: string | undefined) => void; label: string }): React.ReactElement {
  const current = shownText(value);
  return (
    <select aria-label={label} value={current} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}>
      <option value="">{fallback}</option>
      {current !== '' && !options.includes(current) && <option value={current}>{current}</option>}
      {options.map((o) => <option key={o} value={o}>{labels?.[o] ?? o}</option>)}
    </select>
  );
}

function BoolInput({ value, fallback, onChange, label }: { value: unknown; fallback: boolean; onChange: (v: boolean) => void; label: string }): React.ReactElement {
  const on = typeof value === 'boolean' ? value : fallback;
  return <label className="cfg-check"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /> {label}</label>;
}

/** A text that is written to the file when the field is left, not on every key. */
function CommitInput({ value, onCommit, label }: { value: string; onCommit: (v: string) => void; label: string }): React.ReactElement {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = (): void => {
    if (draft.trim() !== '' && draft !== value) onCommit(draft.trim());
    setDraft(value); // a rename that worked shows the new key; one that was refused shows the old one again
  };
  return <input type="text" aria-label={label} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

// ---- the app settings (general and local layer) ---------------------------------------

type Inherited = Record<string, number | string | string[]> | null;
function inheritedNote(field: SettingField, inherited: Inherited, local: boolean, set: boolean): string | null {
  const below = inherited?.[field.key];
  if (field.type === 'path') return set || !local || !below ? null : `Not set here: ${String(below)} applies (from the general layer).`;
  const source = local ? 'from the general layer or the built-in default' : 'the built-in default';
  if (field.type === 'int') return set ? null : `Not set here: ${String(below ?? field.def)} applies (${source}).`;
  if (field.type === 'choice' || field.type === 'text') {
    const value = String(below ?? field.def);
    const shown = field.type === 'choice' ? field.labels[value] ?? value : value;
    return set ? null : shown === '' ? 'Not set here, and nowhere else.' : `Not set here: ${shown} applies (${source}).`;
  }
  const list = Array.isArray(below) ? below : [];
  return local && list.length > 0 ? `Added to the general layer's: ${list.join(', ')}` : null;
}

export function SettingsForm({ data, inherited, local, apply, stamp }: {
  data: unknown; inherited: Inherited; local: boolean; apply: Apply; stamp?: unknown;
}): React.ReactElement {
  const { models, failed } = useModels(stamp);
  if (data !== null && data !== undefined && !isObj(data)) return <div className="note bad">This file is not a mapping of settings. Correct it in the YAML view.</div>;
  const values = asObj(data);
  const unknown = Object.keys(values).filter((k) => !SETTING_FIELDS.some((f) => f.key === k));
  const edit = (path: Path, value: unknown): void => apply((text) => setAt(text, path, value));
  return (
    <FormShell>
      {unknown.length > 0 && <div className="note bad">Not a known setting: {unknown.join(', ')}. Remove {unknown.length > 1 ? 'them' : 'it'} in the YAML view.</div>}
      {SETTING_GROUPS.map((group) => (
        <Section key={group} title={group}>
          {SETTING_FIELDS.filter((f) => f.group === group).map((f) => {
            const set = values[f.key] !== undefined;
            return (
              <Row key={f.key} label={f.label} name={f.key} find={f.desc} set={set} onReset={() => edit([f.key], undefined)}
                warn={f.type === 'text' && f.pick === 'local-model' ? listProblem(models, failed, 'local') ?? unlisted(models, 'local', values[f.key]) : null}
                desc={<>{f.desc} <span className="dim">{inheritedNote(f, inherited, local, set)}</span></>}>
                {f.type === 'path' ? <TextInput label={f.label} wide value={values[f.key]} placeholder={`for example ${f.example}`} onChange={(v) => edit([f.key], v)} />
                  : f.type === 'int' ? <NumberInput label={f.label} value={values[f.key]} min={f.min} max={f.max} unit={`${f.unit} · ${f.min} to ${f.max}`}
                      placeholder={String(inherited?.[f.key] ?? f.def)} onChange={(v) => edit([f.key], v)} />
                  : f.type === 'choice' ? <SelectInput label={f.label} value={values[f.key]} options={f.options} labels={f.labels}
                      fallback={`not set here (${f.labels[String(inherited?.[f.key] ?? f.def)] ?? f.def})`} onChange={(v) => edit([f.key], v)} />
                  : f.type === 'text' && f.pick === 'local-model' ? <ModelInput label={f.label} value={values[f.key]} options={modelOptions(models, 'local')}
                      fallback={`not set here (${String(inherited?.[f.key] ?? '') || 'no default local model'})`} onChange={(v) => edit([f.key], v)} />
                  : f.type === 'text' ? <TextInput label={f.label} wide value={values[f.key]} placeholder={String(inherited?.[f.key] ?? f.def) || `for example ${f.example}`} onChange={(v) => edit([f.key], v)} />
                  : <ListInput label={f.label} items={asList(values[f.key])} placeholder={`one per line, for example ${f.example}`} onChange={(v) => edit([f.key], v)} />}
              </Row>
            );
          })}
        </Section>
      ))}
    </FormShell>
  );
}

// ---- a workload file ------------------------------------------------------------------

const MODES = ['default', 'acceptEdits', 'plan'] as const;
const KINDS = ['claude', 'shell'] as const;
const LAYOUTS = ['mgr-wide', 'grid', 'all', 'knowledge'] as const;
const CLAUDE_ONLY = ['prompt', 'boot', 'tools', 'disallowed_tools', 'permission_mode', 'model', 'claude_command'];
const DEFAULT_TOOLS = 'Bash, Read, Write, Edit, Grep, Glob';
const DEFAULT_DISALLOWED = 'Agent';
const DISALLOWED_DESC = 'Tools the agent cannot use at all, one per line. Default: Agent, so that a role starts no subagents of its own. Leave the field empty to take none away; reset goes back to the default.';

function freshName(taken: string[], base: string): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** The models of a workload's forms: the lists, the source in force, and what a role gets when it names no model. */
interface ModelCtx { models: ModelsView | null; failed: string | null; source: ModelSource }
const isSource = (v: unknown): v is ModelSource => MODEL_SOURCES.includes(v as ModelSource);
/** What applies when neither the role nor the defaults name a model. */
const noModel = (ctx: ModelCtx): string =>
  ctx.source === 'claude' ? 'Claude\'s own default' : ctx.models?.localModel ? `${ctx.models.localModel}, from the app settings` : 'none: choose one, or set the default local model in the app settings';

function RoleCard({ role, index, count, defaults, apply, ctx }: { role: unknown; index: number; count: number; defaults: Obj; apply: Apply; ctx: ModelCtx }): React.ReactElement {
  const path: Path = ['roles', index];
  if (!isObj(role)) return <div className="cfg-card"><div className="note bad">roles[{index}] is not a mapping. Correct it in the YAML view.</div></div>;
  const edit = (key: string, value: unknown): void => apply((text) => setAt(text, [...path, key], value));
  const kind = shownText(role.kind ?? defaults.kind) === 'shell' ? 'shell' : 'claude';
  const fronts = asList(role.fronts);
  const has = (key: string): boolean => role[key] !== undefined;
  const show = (key: string): boolean => has(key) || (kind === 'claude') === CLAUDE_ONLY.includes(key);
  const misplaced = (key: string): string | null =>
    !has(key) ? null : kind === 'shell' && CLAUDE_ONLY.includes(key) ? 'Does not apply to a shell role: remove it.'
      : kind === 'claude' && key === 'command' ? 'Applies to a shell role only: remove it.' : null;
  const row = (key: string, label: string, desc: string, control: React.ReactNode, warn: string | null = null): React.ReactNode =>
    show(key) && <Row label={label} name={key} desc={desc} set={has(key)} onReset={() => edit(key, undefined)} warn={misplaced(key) ?? warn}>{control}</Row>;
  return (
    <details className="cfg-card" open data-nav={shownText(role.id) || '(no id)'} data-nav-sub="">
      <summary>
        <b>{shownText(role.id) || '(no id)'}</b>
        <span className="tag">{kind}</span>
        {fronts.length > 0 && <span className="dim">{fronts.length} front{fronts.length > 1 ? 's' : ''}</span>}
        <span className="spacer" />
        <button disabled={index === 0} onClick={(e) => { e.preventDefault(); apply((t) => moveAt(t, ['roles'], index, -1)); }} title="Move up">↑</button>
        <button disabled={index === count - 1} onClick={(e) => { e.preventDefault(); apply((t) => moveAt(t, ['roles'], index, 1)); }} title="Move down">↓</button>
        <button className="danger" disabled={count === 1} onClick={(e) => { e.preventDefault(); apply((t) => setAt(t, path, undefined)); }} title="Remove this role from the file">Remove</button>
      </summary>
      <FilterGroup name={shownText(role.id)}>
      <Row label="Id" name="id" set desc="How the role is shown and addressed. With fronts, each role is id-front.">
        <TextInput label="Role id" value={role.id} onChange={(v) => edit('id', v ?? '')} />
      </Row>
      <Row label="Kind" name="kind" set={has('kind')} onReset={() => edit('kind', undefined)} desc="A Claude agent, or a plain shell.">
        <SelectInput label="Kind" value={role.kind} options={KINDS} fallback={`default (${shownText(defaults.kind) || 'claude'})`} onChange={(v) => edit('kind', v)} />
      </Row>
      {row('prompt', 'Prompt', 'The system prompt: builtin:<name> from the role library, or a file path relative to this workload file.',
        <TextInput label="Prompt" wide value={role.prompt} placeholder="builtin:worker" onChange={(v) => edit('prompt', v)} />)}
      {row('boot', 'Boot turn', 'The first message the agent receives: builtin:<name>, a file path, or the text itself. Empty: the agent waits.',
        <AreaInput label="Boot turn" value={role.boot} onChange={(v) => edit('boot', v)} />)}
      {row('tools', 'Tools', 'Tools the agent may use without asking, one per line.',
        <ListInput label="Tools" items={asList(role.tools)} placeholder={`default: ${asList(defaults.tools).join(', ') || DEFAULT_TOOLS}`} onChange={(v) => edit('tools', v)} />)}
      {row('disallowed_tools', 'Disallowed tools', DISALLOWED_DESC,
        <ListInput label="Disallowed tools" items={asList(role.disallowed_tools)} placeholder={Array.isArray(role.disallowed_tools) ? 'none' : `default: ${Array.isArray(defaults.disallowed_tools) ? asList(defaults.disallowed_tools).join(', ') || 'none' : DEFAULT_DISALLOWED}`} onChange={(v) => edit('disallowed_tools', v ?? [])} />)}
      {row('permission_mode', 'Permission mode', 'All Claude roles of one workload must use the same mode.',
        <SelectInput label="Permission mode" value={role.permission_mode} options={MODES} fallback={`default (${shownText(defaults.permission_mode) || 'acceptEdits'})`} onChange={(v) => edit('permission_mode', v)} />)}
      {row('model', 'Model', `The model this agent runs with, from the workload's model source (${SOURCE_LABELS[ctx.source]}; see Defaults). Not set: the default.`,
        <ModelInput label="Model" value={role.model} options={modelOptions(ctx.models, ctx.source)}
          fallback={`default (${shownText(defaults.model) || noModel(ctx)})`} onChange={(v) => edit('model', v)} />,
        unlisted(ctx.models, ctx.source, role.model))}
      {row('claude_command', 'Claude command', 'The command that starts the Claude session for this role, instead of the workload\'s claude_command. Takes effect when the role is next started.',
        <TextInput label="Claude command" wide value={role.claude_command} placeholder="workload default" onChange={(v) => edit('claude_command', v)} />)}
      {row('command', 'Command', 'What the shell runs. Empty: an interactive login shell.',
        <TextInput label="Command" wide value={role.command} placeholder={'exec "$SHELL" -i'} onChange={(v) => edit('command', v)} />)}
      <Row label="Fronts" name="fronts" set={has('fronts')} onReset={() => edit('fronts', undefined)} desc="One role per front, one per line. Empty: a single role.">
        <ListInput label="Fronts" items={fronts} onChange={(v) => edit('fronts', v)} />
      </Row>
      {fronts.length > 0 || Array.isArray(role.default_up) ? (
        <Row label="Started by default" name="default_up" set={has('default_up')} onReset={() => edit('default_up', undefined)} desc="The fronts that `wrk up` starts, one per line. Not set: all of them.">
          <ListInput label="Fronts started by default" items={asList(role.default_up)} placeholder={fronts.join('\n')} onChange={(v) => edit('default_up', v ?? [])} />
        </Row>
      ) : (
        <Row label="Started by default" name="default_up" set={has('default_up')} onReset={() => edit('default_up', undefined)}>
          <BoolInput label="`wrk up` starts this role" value={role.default_up} fallback onChange={(v) => edit('default_up', v)} />
        </Row>
      )}
      <Row label="Pinned" name="pin" set={has('pin')} onReset={() => edit('pin', undefined)}>
        <BoolInput label="Keep this role at the top of the tree" value={role.pin} fallback={false} onChange={(v) => edit('pin', v)} />
      </Row>
      <Row label="Title side" name="title_side" set={has('title_side')} onReset={() => edit('title_side', undefined)}
        desc="Which side of the panel the role title label appears on.">
        <SelectInput label="Title side" value={role.title_side} options={['left', 'right'] as readonly string[]} fallback="default (right)" onChange={(v) => edit('title_side', v)} />
      </Row>
      <Row label="Title color" name="title_color" set={has('title_color')} onReset={() => edit('title_color', undefined)}
        desc="The text color of the role title label in the panel.">
        <ColorInput label="Title color" value={role.title_color} fallback="#7d8794" onChange={(v) => edit('title_color', v)} />
      </Row>
      <Row label="Border color" name="border_color" set={has('border_color')} onReset={() => edit('border_color', undefined)}
        desc="The color of this panel's border in the layout.">
        <ColorInput label="Border color" value={role.border_color} fallback="#2a323d" onChange={(v) => edit('border_color', v)} />
      </Row>
      <Row label="Border width" name="border_width" set={has('border_width')} onReset={() => edit('border_width', undefined)}
        desc="The thickness of this panel's border in px (0 to 5).">
        <NumberInput label="Border width" value={role.border_width} min={0} max={5} unit="px · 0 to 5" placeholder="1" onChange={(v) => edit('border_width', v)} />
      </Row>
      <Row label="Background color" name="bgcolor" set={has('bgcolor')} onReset={() => edit('bgcolor', undefined)}
        desc="The background color of this role's terminal panel, the same in every layout.">
        <ColorInput label="Background color" value={role.bgcolor} fallback="#0b0e13" onChange={(v) => edit('bgcolor', v)} />
      </Row>
      </FilterGroup>
    </details>
  );
}

export function WorkloadForm({ data, apply }: { data: unknown; apply: Apply }): React.ReactElement {
  const { models, failed } = useModels(); // before any return: a hook must run on every render
  if (!isObj(data)) return <div className="note bad">A workload file must be a mapping. Correct it in the YAML view.</div>;
  const edit = (path: Path, value: unknown): void => apply((text) => setAt(text, path, value));
  const defaults = asObj(data.defaults);
  const board = isObj(data.board) ? data.board : null;
  const state = asObj(data.state);
  const roles = Array.isArray(data.roles) ? data.roles : [];
  const presets = Array.isArray(data.presets) ? data.presets : [];
  const ctx: ModelCtx = { models, failed, source: isSource(defaults.model_source) ? defaults.model_source : models?.source ?? 'claude' };
  const top = (key: string, label: string, desc: string, placeholder: string): React.ReactElement => (
    <Row label={label} name={key} desc={desc} set={data[key] !== undefined} onReset={key === 'name' ? undefined : () => edit([key], undefined)}>
      <TextInput label={label} value={data[key]} placeholder={placeholder} onChange={(v) => edit([key], key === 'name' ? v ?? '' : v)} />
    </Row>
  );
  const sub = (group: string, from: Obj, key: string, label: string, desc: string, control: (value: unknown, set: (v: unknown) => void) => React.ReactNode): React.ReactElement => (
    <Row label={label} name={`${group}.${key}`} desc={desc} set={from[key] !== undefined} onReset={() => edit([group, key], undefined)}>
      {control(from[key], (v) => edit([group, key], v))}
    </Row>
  );
  return (
    <FormShell>
      <Section title="Workload">
        {top('name', 'Name', 'The workload\'s id. It names the tmux sessions: changing it while roles run detaches them from the cockpit. Stop the workload first.', '')}
        {top('base', 'Workspace group', 'Set the same value in two or more workload files to show them as one group that shares the board, the state folders and the root folder. Default: the workload name (no group).', '(same as name)')}
        {top('root', 'Root folder', 'Where the roles work, relative to this file.', '.')}
        {top('name_prefix', 'Agent name prefix', 'Put before each agent\'s name, so that two teams on one host do not both have a "mgr".', '(none)')}
        <Row label="Activity hooks" name="activity_hooks" set={data.activity_hooks !== undefined} onReset={() => edit(['activity_hooks'], undefined)}
          desc="Start each agent with hooks that tell the cockpit whether it is working, idle or waiting for you. They record a time and one word per event, never a prompt or a tool call. Takes effect when a role is next started.">
          <BoolInput label="Agents report working / idle / needs you" value={data.activity_hooks} fallback={false} onChange={(on) => edit(['activity_hooks'], on)} />
        </Row>
        <Row label="Output log" name="output_log" set={data.output_log !== undefined} onReset={() => edit(['output_log'], undefined)}
          desc="Write everything each role prints to a file in the solWrk state folder, so that it can be read after the role was stopped (role menu: Open output log). The log holds whatever appears in the terminal, secrets included. Off unless turned on here. Takes effect when a role is next started or restarted."
          warn={data.output_log === true ? 'On: the terminal output of this workload\'s roles is kept on disk.' : null}>
          <BoolInput label="Keep a log of what each role prints" value={data.output_log} fallback={false} onChange={(on) => edit(['output_log'], on)} />
        </Row>
        <Row label="Output log size" name="output_log_max_kb" set={data.output_log_max_kb !== undefined} onReset={() => edit(['output_log_max_kb'], undefined)}
          desc="The most disk one role's log may take. At the limit the oldest output is dropped: the newest half of the limit, at least, is always kept. Used only while the output log is on.">
          <NumberInput label="Output log size" value={data.output_log_max_kb} min={OUTPUT_LOG.minKb} max={OUTPUT_LOG.maxKb} unit={`kB per role · ${OUTPUT_LOG.minKb} to ${OUTPUT_LOG.maxKb}`}
            placeholder={String(OUTPUT_LOG.defKb)} onChange={(v) => edit(['output_log_max_kb'], v)} />
        </Row>
        {top('claude_command', 'Claude command', 'The command that starts a Claude session for this workload\'s roles, instead of the default `claude`. Overrides the SOLWRK_CLAUDE environment variable. Takes effect when a role is next started.', 'claude')}
      </Section>

      <Section title="Defaults" desc="What a role gets when it does not say otherwise.">
        {sub('defaults', defaults, 'kind', 'Kind', '', (v, set) => <SelectInput label="Default kind" value={v} options={KINDS} fallback="default (claude)" onChange={set} />)}
        {sub('defaults', defaults, 'permission_mode', 'Permission mode', '', (v, set) => <SelectInput label="Default permission mode" value={v} options={MODES} fallback="default (acceptEdits)" onChange={set} />)}
        {sub('defaults', defaults, 'tools', 'Tools', 'Tools an agent may use without asking, one per line.', (v, set) => <ListInput label="Default tools" items={asList(v)} placeholder={`default: ${DEFAULT_TOOLS}`} onChange={set} />)}
        {sub('defaults', defaults, 'disallowed_tools', 'Disallowed tools', DISALLOWED_DESC, (v, set) => <ListInput label="Default disallowed tools" items={asList(v)} placeholder={Array.isArray(v) ? 'none' : `default: ${DEFAULT_DISALLOWED}`} onChange={(next) => set(next ?? [])} />)}
        <Row label="Model source" name="defaults.model_source" set={defaults.model_source !== undefined} onReset={() => edit(['defaults', 'model_source'], undefined)}
          desc="Where the agents of this workload find their model: Claude Code's own models, or a model on this host (the local model server of the app settings) that Claude Code talks to instead. It decides which models the lists below and in the roles offer. Not set: the app setting. Takes effect when a role is next started."
          warn={listProblem(models, failed, ctx.source)}>
          <SelectInput label="Model source" value={defaults.model_source} options={MODEL_SOURCES} labels={SOURCE_LABELS}
            fallback={`app setting (${models ? SOURCE_LABELS[models.source] : '…'})`} onChange={(v) => edit(['defaults', 'model_source'], v)} />
        </Row>
        <Row label="Model" name="defaults.model" set={defaults.model !== undefined} onReset={() => edit(['defaults', 'model'], undefined)}
          desc="The model of every agent that names none." warn={unlisted(models, ctx.source, defaults.model)}>
          <ModelInput label="Default model" value={defaults.model} options={modelOptions(models, ctx.source)} fallback={`not set (${noModel(ctx)})`} onChange={(v) => edit(['defaults', 'model'], v)} />
        </Row>
      </Section>

      <Section title="Task board" desc="The shared task ledger that `wrk task` writes and the board panel shows.">
        <div className="cfg-row cfg-bare">
          <BoolInput label="This workload has a board" value={board !== null} fallback={false}
            onChange={(on) => edit(['board'], on ? { file: 'board/queue.jsonl' } : undefined)} />
        </div>
        {board && (
          <>
            <Row label="File" name="board.file" set desc="The ledger file, relative to the root folder.">
              <TextInput label="Board file" wide value={board.file} onChange={(v) => edit(['board', 'file'], v ?? '')} />
            </Row>
            {sub('board', board, 'fields', 'Fields', 'The fields of a task, one per line.', (v, set) => <ListInput label="Board fields" items={asList(v)} placeholder="default: id, title, objective, target, status, owner, priority, …" onChange={set} />)}
            {sub('board', board, 'status_enum', 'Statuses', 'Must include open and done.', (v, set) => <ListInput label="Statuses" items={asList(v)} placeholder="default: open, claimed, blocked, done, dropped" onChange={set} />)}
            {sub('board', board, 'front_field', 'Front field', 'The field that says which front a task belongs to.', (v, set) => <TextInput label="Front field" value={v} placeholder="target" onChange={set} />)}
            {sub('board', board, 'columns', 'Columns', 'The columns of the board panel, one per line.', (v, set) => <ListInput label="Columns" items={asList(v)} placeholder="default: status, priority, target, objective, id, title" onChange={set} />)}
          </>
        )}
      </Section>

      <Section title="State folders" count={Object.keys(state).length} desc="Folders inside the root that the cockpit shows read-only. The key is also a prompt variable.">
        {Object.entries(state).map(([key, value]) => (
          <div key={key} className="cfg-pair">
            <CommitInput label="Key" value={key} onCommit={(to) => apply((t) => renameKey(t, ['state'], key, to))} />
            <TextInput label={`Folder for ${key}`} wide value={value} placeholder="folder, relative to the root" onChange={(v) => edit(['state', key], v ?? '')} />
            <button className="danger" onClick={() => edit(['state', key], undefined)} title="Remove this folder from the file">Remove</button>
          </div>
        ))}
        <div className="cfg-actions"><button onClick={() => { const key = freshName(Object.keys(state), 'folder'); edit(['state', key], key); }}>Add a folder</button></div>
      </Section>

      <Section title="Roles" count={roles.length} desc="The terminals of this workload, in the order of the tree.">
        {!Array.isArray(data.roles) && data.roles !== undefined && <div className="note bad">roles is not a list. Correct it in the YAML view.</div>}
        {roles.map((role, i) => <RoleCard key={i} role={role} index={i} count={roles.length} defaults={defaults} apply={apply} ctx={ctx} />)}
        <div className="cfg-actions">
          <button onClick={() => apply((t) => addAt(t, ['roles'], { id: freshName(roles.map((r) => shownText(asObj(r).id)), 'worker'), prompt: 'builtin:worker' }))}>Add a Claude role</button>
          <button onClick={() => apply((t) => addAt(t, ['roles'], { id: freshName(roles.map((r) => shownText(asObj(r).id)), 'sh'), kind: 'shell' }))}>Add a shell role</button>
        </div>
      </Section>

      <Section title="Layout presets" count={presets.length} desc="The layout buttons in the cockpit's footer for this workload.">
        {presets.map((preset, i) => (
          <div key={i} className="cfg-pair">
            <TextInput label="Preset name" value={asObj(preset).name} placeholder="name" onChange={(v) => edit(['presets', i, 'name'], v ?? '')} />
            <SelectInput label="Layout" value={asObj(preset).layout} options={LAYOUTS} fallback="(choose a layout)" onChange={(v) => edit(['presets', i, 'layout'], v ?? '')} />
            <button className="danger" onClick={() => edit(presets.length === 1 ? ['presets'] : ['presets', i], undefined)} title="Remove this preset from the file">Remove</button>
          </div>
        ))}
        <div className="cfg-actions"><button onClick={() => apply((t) => addAt(t, ['presets'], { name: freshName(presets.map((p) => shownText(asObj(p).name)), 'Layout'), layout: 'grid' }))}>Add a preset</button></div>
      </Section>
    </FormShell>
  );
}

// ---- the color palette (config/colors.yaml) -------------------------------------------

export function ColorsForm({ data, apply }: { data: unknown; apply: Apply }): React.ReactElement {
  if (data !== null && data !== undefined && !isObj(data)) return <div className="note bad">This file is not a mapping of color keys. Correct it in the YAML view.</div>;
  const values = asObj(data);
  const unknown = Object.keys(values).filter((k) => !COLOR_FIELDS.some((f) => f.key === k));
  const edit = (key: string, value: unknown): void => apply((text) => setAt(text, [key], value));
  return (
    <FormShell>
      {unknown.length > 0 && <div className="note bad">Not a known color: {unknown.join(', ')}. Remove {unknown.length > 1 ? 'them' : 'it'} in the YAML view.</div>}
      <Section title="Colors" desc="The palette of the cockpit. A color that is not set here has its default.">
      {COLOR_FIELDS.map((f) => {
        const set = values[f.key] !== undefined;
        return (
          <Row key={f.key} label={f.label} name={f.key} find={f.desc} set={set} onReset={() => edit(f.key, undefined)}
            desc={<>{f.desc} <span className="dim">Default: {f.def}</span></>}>
            <ColorInput label={f.label} value={values[f.key]} fallback={f.def} onChange={(v) => edit(f.key, v)} />
          </Row>
        );
      })}
      </Section>
    </FormShell>
  );
}
