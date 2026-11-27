// Which model a Claude role runs with. Pure code, no Node imports: the cockpit's forms, the
// backend and the runner all use it.
//
// A role is always a `claude` process. The model source says where that process finds its
// model:
//   claude   Claude Code's own models (`--model opus`, or none: Claude's default)
//   local    a model server on this host that speaks the Anthropic API (Ollama); the role
//            gets its address in the environment and the model's name as `--model`
//
// The source is one choice per workload (`defaults.model_source`); a workload that does not
// say uses the app setting `model_source`. A role only picks a model of that source.

export const MODEL_SOURCES = ['claude', 'local'] as const;
export type ModelSource = (typeof MODEL_SOURCES)[number];
export const SOURCE_LABELS: Record<ModelSource, string> = { claude: 'Claude Code', local: 'Local model' };

/** The models offered for the `claude` source: Claude Code's aliases, then full names. Any other name can be typed. */
export const CLAUDE_MODELS = [
  'fable', 'opus', 'sonnet', 'haiku',
  'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5',
] as const;

/** Where Ollama listens unless told otherwise. A loopback address, not a host path. */
export const LOCAL_URL_DEFAULT = 'http://127.0.0.1:11434';
/** A server address: scheme, host and port, no path. */
export const LOCAL_URL_PATTERN = '^https?://[A-Za-z0-9.-]{1,253}(:\\d{1,5})?$';
/** A model name as a server lists it (`qwen3.5:9b`, `library/model:tag`). */
export const MODEL_NAME_PATTERN = '^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$';

/** The part of the app settings that decides a role's model. */
export interface ModelSettings {
  model_source: ModelSource;
  local_model_url: string;
  local_model: string;
}
export const DEFAULT_MODEL_SETTINGS: ModelSettings = { model_source: 'claude', local_model_url: LOCAL_URL_DEFAULT, local_model: '' };

export interface ModelChoice {
  source: ModelSource;
  /** Null: no `--model`, so Claude's own default. Never null for the local source. */
  model: string | null;
  /** What the role's process gets in its environment on top of its own. */
  env: Record<string, string>;
}

export class ModelError extends Error {}

/**
 * What a role of the local source must not inherit from the shell that started it: each of
 * these would send the role to another provider, rename its model, or hand a real
 * credential to the local server.
 */
export const LOCAL_UNSET = [
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_CUSTOM_HEADERS',
] as const;

/** A name that can only be one of Claude Code's own models. */
const isClaudeModel = (name: string): boolean => (CLAUDE_MODELS as readonly string[]).includes(name) || name.startsWith('claude-');

/** What Claude Code needs to talk to a local server instead of Anthropic's. The token is a placeholder: the server asks for none. */
export function localEnv(url: string): Record<string, string> {
  return { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: 'ollama', ANTHROPIC_API_KEY: '' };
}

/**
 * The model a role starts with. `workloadSource` is the workload's `defaults.model_source`
 * (null: not in the file), `roleModel` the role's model after the workload's defaults.
 */
export function chooseModel(workloadSource: ModelSource | null, roleModel: string | null, settings: ModelSettings): ModelChoice {
  const source = workloadSource ?? settings.model_source;
  if (source === 'claude') return { source, model: roleModel, env: {} };
  const model = roleModel ?? (settings.local_model || null);
  if (model === null) {
    throw new ModelError('uses a local model, but none is named: set `model` for the role or in `defaults`, or the default local model in the app settings');
  }
  if (isClaudeModel(model)) {
    throw new ModelError(`has the model "${model}", a Claude model, but the model source is local: choose a model of the local server, or set the model source to claude`);
  }
  return { source, model, env: localEnv(settings.local_model_url) };
}
