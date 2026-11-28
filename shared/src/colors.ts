// The color palette: a separate YAML file (config/colors.yaml) alongside the app settings.
// Each key maps to a CSS custom property; the cockpit applies them on load.

export interface ColorField { key: string; cssVar: string; label: string; desc: string; def: string }

export const COLOR_FIELDS: ColorField[] = [
  { key: 'bg', cssVar: '--bg', label: 'Background', desc: 'The main background color.', def: '#0e1116' },
  { key: 'bg2', cssVar: '--bg2', label: 'Surface', desc: 'The header, sidebar and card background.', def: '#151a21' },
  { key: 'bg3', cssVar: '--bg3', label: 'Elevated surface', desc: 'Buttons, menus and hover backgrounds.', def: '#1c232c' },
  { key: 'line', cssVar: '--line', label: 'Border', desc: 'Lines and dividers.', def: '#2a323d' },
  { key: 'fg', cssVar: '--fg', label: 'Text', desc: 'The main text color.', def: '#c9d1d9' },
  { key: 'dim', cssVar: '--dim', label: 'Dimmed text', desc: 'Secondary text, hints and labels.', def: '#7d8794' },
  { key: 'accent', cssVar: '--accent', label: 'Accent', desc: 'Active items, links and highlights.', def: '#58a6ff' },
  { key: 'ok', cssVar: '--ok', label: 'Success', desc: 'Running indicators, valid marks.', def: '#3fb950' },
  { key: 'warn', cssVar: '--warn', label: 'Warning', desc: 'Warnings and active-role badges.', def: '#d29922' },
  { key: 'bad', cssVar: '--bad', label: 'Error', desc: 'Errors and destructive actions.', def: '#f85149' },
];

const HEX = /^#[0-9a-fA-F]{6}$/;

export type ColorSettings = Record<string, string>;

export function defaultColors(): ColorSettings {
  const out: ColorSettings = {};
  for (const f of COLOR_FIELDS) out[f.key] = f.def;
  return out;
}

export function checkColors(raw: unknown): { values: ColorSettings; errors: string[] } {
  const values: ColorSettings = {};
  const errors: string[] = [];
  if (raw === null || raw === undefined) return { values, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { values: {}, errors: ['the file must be a mapping of color keys'] };
  for (const [key, value] of Object.entries(raw)) {
    const field = COLOR_FIELDS.find((f) => f.key === key);
    if (!field) {
      errors.push(`${key}: not a known color (known: ${COLOR_FIELDS.map((f) => f.key).join(', ')})`);
    } else if (typeof value !== 'string' || !HEX.test(value)) {
      errors.push(`${key}: must be a hex color like #1a2b3c`);
    } else {
      values[key] = value;
    }
  }
  return { values, errors };
}
