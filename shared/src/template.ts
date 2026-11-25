// `{{name}}` templates for role prompts and boot turns.
export type TemplateVars = Record<string, string>;

const VAR = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/** Replace every `{{var}}`. An unknown variable is an error naming it, never silent. */
export function render(text: string, vars: TemplateVars, where = 'template'): string {
  const unknown = new Set<string>();
  const out = text.replace(VAR, (whole, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key];
    unknown.add(key);
    return whole;
  });
  if (unknown.size > 0) {
    throw new Error(
      `${where}: unknown template variable(s) ${[...unknown].map((k) => `{{${k}}}`).join(', ')}; ` +
        `known: ${Object.keys(vars).sort().join(', ')}`,
    );
  }
  return out;
}
