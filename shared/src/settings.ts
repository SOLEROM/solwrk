// The app settings: one schema, read from two YAML layers. Pure code, no Node imports, so
// the cockpit's form and the backend's checks use the same table.
//
//   general  config/solwrk.yaml in the solWrk folder   (kept in git, the same on every host)
//   local    ~/.config/solwrk/config.yaml              (this host only; wins over general)
//
// A number in the local layer replaces the general one. Lists are joined.

export interface AppSettings {
  workloads: string[];
  /** Where the Config view creates a new workload. Empty: the `workloads` folder of solWrk. */
  workloads_dir: string;
  extra_sockets: string[];
  frame_ancestors: string[];
  allowed_hosts: string[];
  poll_ms: number;
  active_within_s: number;
  terminal_font_size: number;
  terminal_scrollback: number;
}
export type SettingKey = keyof AppSettings;

interface FieldBase { key: SettingKey; group: string; label: string; desc: string }
export interface IntField extends FieldBase { type: 'int'; def: number; min: number; max: number; unit: string }
export interface ListField extends FieldBase { type: 'list'; pattern: string; item: string; example: string }
export interface PathField extends FieldBase { type: 'path'; example: string }
export type SettingField = IntField | ListField | PathField;

export const SETTING_GROUPS = ['Workloads', 'Cockpit', 'Terminal panels', 'Network'] as const;

export const SETTING_FIELDS: SettingField[] = [
  {
    key: 'workloads', group: 'Workloads', type: 'list', label: 'Workload files',
    desc: 'Workload files that are always shown in the menu, running or not. A relative path starts at the folder of the file that names it (the solWrk folder for the general layer, the config folder for the local layer); "~/" is your home folder.',
    pattern: '^[^\\0\\n]{1,1024}$', item: 'file path', example: 'workloads/demo/workload.yaml',
  },
  {
    key: 'workloads_dir', group: 'Workloads', type: 'path', label: 'Folder for new workloads',
    desc: 'Where "New workload" in this view creates a workload: each one gets its own folder there, with a workload.yaml in it. A relative path starts at the same place as for workload files. Not set anywhere: the workloads folder of solWrk.',
    example: '~/teams',
  },
  {
    key: 'extra_sockets', group: 'Workloads', type: 'list', label: 'Other tmux sockets',
    desc: 'Other tmux sockets whose sessions are listed under "Other terminals". "default" is your normal tmux server.',
    pattern: '^[A-Za-z0-9_.-]{1,40}$', item: 'tmux socket name', example: 'default',
  },
  {
    key: 'poll_ms', group: 'Cockpit', type: 'int', label: 'Refresh interval', unit: 'ms',
    desc: 'How often the cockpit asks tmux which roles are running.',
    def: 2000, min: 500, max: 60000,
  },
  {
    key: 'active_within_s', group: 'Cockpit', type: 'int', label: 'Active window', unit: 's',
    desc: 'A role is shown as "active" when its terminal printed something within this many seconds.',
    def: 4, min: 1, max: 600,
  },
  {
    key: 'terminal_font_size', group: 'Terminal panels', type: 'int', label: 'Font size', unit: 'px',
    desc: 'Text size in terminal panels. Applies to panels opened after the change.',
    def: 13, min: 8, max: 32,
  },
  {
    key: 'terminal_scrollback', group: 'Terminal panels', type: 'int', label: 'Scrollback', unit: 'lines',
    desc: 'Lines of history the browser keeps per panel. tmux keeps its own, longer history. Applies to panels opened after the change.',
    def: 2000, min: 100, max: 100000,
  },
  {
    key: 'frame_ancestors', group: 'Network', type: 'list', label: 'May embed the cockpit',
    desc: 'Web origins that may show the cockpit inside a frame, for example a local dock shell. Without an entry, only the cockpit itself may.',
    pattern: '^https?://[A-Za-z0-9.-]+(:\\d+)?$', item: 'web origin such as http://127.0.0.1:6050', example: 'http://127.0.0.1:6050',
  },
  {
    key: 'allowed_hosts', group: 'Network', type: 'list', label: 'Extra host names',
    desc: 'With --public: extra host names by which this machine is reached. Its own addresses and host name are accepted already. Removing the name you are browsing by shuts this browser out.',
    pattern: '^[A-Za-z0-9.-]{1,253}$', item: 'host name', example: 'mybox.lan',
  },
];

export function defaultSettings(): AppSettings {
  const out: Record<string, number | string | string[]> = {};
  for (const f of SETTING_FIELDS) out[f.key] = f.type === 'int' ? f.def : f.type === 'path' ? '' : [];
  return out as unknown as AppSettings;
}

/**
 * Check one parsed layer. `values` holds every entry that is valid; `errors` names the
 * rest. Loading uses the valid part and reports the errors; saving refuses on any error.
 */
export function checkSettings(raw: unknown): { values: Partial<AppSettings>; errors: string[] } {
  const values: Record<string, number | string | string[]> = {};
  const errors: string[] = [];
  if (raw === null || raw === undefined) return { values: {}, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { values: {}, errors: ['the file must be a mapping of settings'] };
  for (const [key, value] of Object.entries(raw)) {
    const field = SETTING_FIELDS.find((f) => f.key === key);
    if (!field) {
      errors.push(`${key}: is not a known setting (known: ${SETTING_FIELDS.map((f) => f.key).join(', ')})`);
    } else if (field.type === 'int') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min || value > field.max) {
        errors.push(`${key}: must be a whole number from ${field.min} to ${field.max}`);
      } else values[key] = value;
    } else if (field.type === 'path') {
      if (typeof value !== 'string' || !/^[^\0\n]{1,1024}$/.test(value)) errors.push(`${key}: must be a folder path`);
      else values[key] = value;
    } else if (!Array.isArray(value)) {
      errors.push(`${key}: must be a list`);
    } else {
      const pattern = new RegExp(field.pattern);
      const good: string[] = [];
      value.forEach((item: unknown, i) => {
        if (typeof item === 'string' && pattern.test(item)) good.push(item);
        else errors.push(`${key}[${i}]: must be a ${field.item}`);
      });
      if (value.length > 200) errors.push(`${key}: has more than 200 entries`);
      else values[key] = good;
    }
  }
  return { values: values as Partial<AppSettings>, errors };
}

/** Later layers win for numbers and paths; lists are joined, without repeats. */
export function mergeSettings(...layers: Partial<AppSettings>[]): AppSettings {
  const out = defaultSettings() as unknown as Record<string, number | string | string[]>;
  for (const layer of layers) {
    for (const [key, value] of Object.entries(layer)) {
      if (value === undefined) continue;
      out[key] = Array.isArray(value) ? [...new Set([...(out[key] as string[]), ...value])] : value;
    }
  }
  return out as unknown as AppSettings;
}
