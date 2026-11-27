// Choosing a model in the Config view's forms: the list of the source in force (Claude
// Code's own models, or what the local model server lists), with "Other…" to type a name
// that is not listed. The lists come from the backend (`/api/models`).
import { useEffect, useState } from 'react';
import { CLAUDE_MODELS, SOURCE_LABELS, type ModelSource } from '../../shared/src/models.js';
import type { ModelsView } from '../../shared/src/protocol.js';
import { api } from './api.js';

export interface ModelOption { name: string; note: string }

/** The model lists, asked once per `stamp` (a form passes what changes when the settings were saved). Null until they arrive. */
export function useModels(stamp: unknown = null): { models: ModelsView | null; failed: string | null } {
  const [models, setModels] = useState<ModelsView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    api.get<ModelsView>('/api/models').then(
      (view) => { if (!stale) { setModels(view); setFailed(null); } },
      (e: Error) => { if (!stale) setFailed(e.message); },
    );
    return () => { stale = true; };
  }, [stamp]);
  return { models, failed };
}

export function modelOptions(models: ModelsView | null, source: ModelSource): ModelOption[] {
  // Claude Code's names are built in: they are offered also before, or without, an answer of the backend.
  if (source === 'claude') return (models?.claude.models ?? CLAUDE_MODELS).map((name) => ({ name, note: '' }));
  if (!models) return [];
  return models.local.models.map((m) => ({ name: m.name, note: [m.params, m.size].filter(Boolean).join(', ') }));
}

/** Why the list of this source is not to be trusted, if so. */
export function listProblem(models: ModelsView | null, failed: string | null, source: ModelSource): string | null {
  if (source === 'claude') return models?.claude.error ?? null;
  if (failed) {
    return failed === 'not found'
      ? 'The list of local models could not be loaded: the running cockpit is older than this page. Restart the cockpit, then reload. A model name can still be typed (Other…).'
      : `The list of local models could not be loaded: ${failed}. A model name can still be typed (Other…).`;
  }
  if (!models) return null;
  if (models.local.error) return `${models.local.error} A model name can still be typed (Other…).`;
  return models.local.models.length === 0 ? `The local model server at ${models.local.url} lists no model.` : null;
}

/** For a model that is set: a note when the source's list does not hold it. Claude Code knows more names than the list. */
export function unlisted(models: ModelsView | null, source: ModelSource, value: unknown): string | null {
  if (typeof value !== 'string' || value === '' || !models || source !== 'local' || models.local.error) return null;
  return models.local.models.some((m) => m.name === value) ? null : `"${value}" is not among the models of the local server (${SOURCE_LABELS.local} is the source in force).`;
}

const OTHER = '\u0000other';

/** A model from the list, or a typed one. An empty choice removes the key: `fallback` says what applies then. */
export function ModelInput({ value, options, fallback, onChange, label }: {
  value: unknown; options: ModelOption[]; fallback: string; onChange: (v: string | undefined) => void; label: string;
}): React.ReactElement {
  const current = typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value);
  const [typing, setTyping] = useState(false);
  if (typing) {
    return (
      <span className="cfg-number">
        <input type="text" aria-label={label} autoFocus spellCheck={false} value={current} placeholder="model name"
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />
        <button onClick={() => setTyping(false)} title="Choose from the list again">List</button>
      </span>
    );
  }
  return (
    <select aria-label={label} value={current} onChange={(e) => (e.target.value === OTHER ? setTyping(true) : onChange(e.target.value === '' ? undefined : e.target.value))}>
      <option value="">{fallback}</option>
      {current !== '' && !options.some((o) => o.name === current) && <option value={current}>{current}</option>}
      {options.map((o) => <option key={o.name} value={o.name}>{o.note ? `${o.name}  (${o.note})` : o.name}</option>)}
      <option value={OTHER}>Other… (type a name)</option>
    </select>
  );
}
