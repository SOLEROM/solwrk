// The roles view: each role of a workload as the workload file defines it, after the
// defaults and the fronts are applied, with the prompt and the boot turn rendered. It is
// what `wrk up` would start now; a role that is running keeps what it was started with.
import { chooseModel, DEFAULT_MODEL_SETTINGS, type ModelChoice, type ModelSettings } from './models.js';
import type { RoleDef, RolesView } from './protocol.js';
import { launchArgv, refSource, renderRole, type RoleSpec, type Workload } from './spec.js';

const quote = (arg: string): string => (/^[A-Za-z0-9_\-./:=@%+,]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);

/** The role's command line, with a name in place of each long text. */
function launchLine(workload: Workload, role: RoleSpec, hasBoot: boolean, choice: ModelChoice | null): string {
  if (role.kind === 'shell') return role.command ?? 'login shell ($SHELL -i)';
  const argv = launchArgv(workload, role, {}, choice ? choice.model : role.model); // no environment: `claude`, not this host's override of it
  const named = argv.map((arg, i) => {
    if (argv[i - 1] === '--append-system-prompt') return '<prompt>';
    if (argv[i - 1] === '--settings') return '<activity hooks>';
    if (hasBoot && i === argv.length - 1) return '<boot turn>';
    return quote(arg);
  });
  // What a local model adds to the environment; the placeholder token says nothing and is left out.
  const env = choice?.env.ANTHROPIC_BASE_URL ? [`ANTHROPIC_BASE_URL=${quote(choice.env.ANTHROPIC_BASE_URL)}`] : [];
  return [...env, ...named].join(' ');
}

function roleDef(workload: Workload, role: RoleSpec, settings: ModelSettings): RoleDef {
  const claude = role.kind === 'claude';
  let prompt: string | null = null;
  let boot: string | null = null;
  let launch = '';
  let error: string | null = null;
  let choice: ModelChoice | null = null;
  try {
    if (claude) ({ prompt, boot } = renderRole(workload, role));
    if (claude) choice = chooseModel(workload.modelSource, role.model, settings);
    launch = launchLine(workload, role, boot !== null, choice);
  } catch (err) { // the files were good at load, one may have gone since; or a local model is asked for and none is named
    error = (err as Error).message;
  }
  return {
    id: role.id, base: role.base, front: role.front, kind: role.kind, name: role.name, pin: role.pin, defaultUp: role.defaultUp,
    permissionMode: claude ? role.permissionMode : null,
    tools: claude ? [...role.tools] : [],
    disallowedTools: claude ? [...role.disallowedTools] : [],
    model: claude ? (choice ? choice.model : role.model) : null,
    modelSource: claude ? workload.modelSource ?? settings.model_source : null,
    promptRef: claude ? role.prompt : null,
    promptSource: claude && role.prompt !== null ? refSource(workload, role.prompt) : null,
    prompt,
    bootRef: claude ? role.boot : null,
    bootSource: claude && role.boot !== null ? refSource(workload, role.boot) : null,
    boot,
    command: claude ? null : role.command,
    launch, error,
  };
}

/** `settings`: the app settings that decide a role's model. Without them: Claude Code's own models. */
export function buildRoles(workload: Workload, settings: ModelSettings = DEFAULT_MODEL_SETTINGS): RolesView {
  return {
    workload: workload.name, file: workload.file, namePrefix: workload.namePrefix, activityHooks: workload.activityHooks,
    roles: workload.roles.map((role) => roleDef(workload, role, settings)),
  };
}
