// The models the Config view offers. Claude Code's are a fixed list; the local ones are
// asked from the local model server each time, so a model pulled a minute ago is listed.
// The server's address is the app setting `local_model_url`, never a value from a request.
// What the server answers is foreign data: only short strings and numbers are taken from it.
import { loadSettings } from '../../shared/src/appconfig.js';
import { CLAUDE_MODELS, MODEL_NAME_PATTERN } from '../../shared/src/models.js';
import type { LocalModel, ModelsView } from '../../shared/src/protocol.js';

const TIMEOUT_MS = 3000;
const MAX_MODELS = 200;
const MAX_BYTES = 1024 * 1024;
const NAME = new RegExp(MODEL_NAME_PATTERN);

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error', headers: { Accept: 'application/json', ...headers } });
  if (!res.ok) throw new Error(`it answered ${res.status}`);
  // Read no more than the limit, whatever the server sends.
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of res.body ?? []) {
    bytes += (chunk as Uint8Array).byteLength;
    if (bytes > MAX_BYTES) throw new Error('its answer is too large');
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const short = (v: unknown): string | null => (typeof v === 'string' && /^[\w .:-]{1,24}$/.test(v) ? v : null);

function size(bytes: unknown): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

function named(list: unknown, key: string, more: (item: Record<string, unknown>) => Pick<LocalModel, 'size' | 'params'>): LocalModel[] {
  if (!Array.isArray(list)) throw new Error('its answer is not a model list');
  const out: LocalModel[] = [];
  for (const item of list.slice(0, MAX_MODELS)) {
    if (!isObj(item) || typeof item[key] !== 'string' || !NAME.test(item[key])) continue;
    if (!out.some((m) => m.name === item[key])) out.push({ name: item[key], ...more(item) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The models of the server at `url`: Ollama's own list, else the list of an OpenAI-style `/v1/models`. */
export async function localModels(url: string): Promise<ModelsView['local']> {
  try {
    const tags = await getJson(`${url}/api/tags`);
    const models = named(isObj(tags) ? tags.models : null, 'name', (m) => ({ size: size(m.size), params: isObj(m.details) ? short(m.details.parameter_size) : null }));
    return { url, models, error: null };
  } catch (first) {
    try {
      const list = await getJson(`${url}/v1/models`);
      return { url, models: named(isObj(list) ? list.data : null, 'id', () => ({ size: null, params: null })), error: null };
    } catch {
      const e = first as Error & { cause?: { code?: string } };
      const why = e.name === 'TimeoutError' ? 'no answer in time' : e.cause?.code === 'ECONNREFUSED' ? 'nothing listens there' : e.cause?.code ?? e.message;
      return { url, models: [], error: `The local model server at ${url} could not be asked (${why}).` };
    }
  }
}

const ANTHROPIC_API = 'https://api.anthropic.com';

/**
 * The models offered for Claude Code. The built-in names are always there: Claude Code
 * signs in on its own, so no key is needed to use them. With an API key in the backend's
 * environment (`ANTHROPIC_API_KEY`), the models Anthropic lists for that key are added.
 * The key goes to Anthropic's API and nowhere else, and is never part of an answer.
 */
export async function claudeModels(key = process.env.ANTHROPIC_API_KEY ?? '', api = ANTHROPIC_API): Promise<ModelsView['claude']> {
  const builtIn = [...CLAUDE_MODELS] as string[];
  if (key === '') return { models: builtIn, listed: false, error: null };
  try {
    const list = await getJson(`${api}/v1/models?limit=100`, { 'x-api-key': key, 'anthropic-version': '2023-06-01' });
    const live = named(isObj(list) ? list.data : null, 'id', () => ({ size: null, params: null })).map((m) => m.name);
    return { models: [...builtIn, ...live.filter((name) => !builtIn.includes(name)).sort().reverse()], listed: true, error: null };
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    const why = e.name === 'TimeoutError' ? 'no answer in time' : e.cause?.code ?? e.message;
    return { models: builtIn, listed: false, error: `Anthropic's model list could not be read (${why}); the built-in names are shown.` };
  }
}

export async function modelsView(): Promise<ModelsView> {
  const s = loadSettings();
  const [claude, local] = await Promise.all([claudeModels(), localModels(s.local_model_url)]);
  return { source: s.model_source, localModel: s.local_model, claude, local };
}
