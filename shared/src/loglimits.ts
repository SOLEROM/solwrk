// The fixed numbers of the per-role output log (shared/src/outputlog.ts), and how a size is
// written. No Node code here: the cockpit's frontend imports this file too.
export const OUTPUT_LOG = {
  /** `output_log_max_kb`: the default and the bounds, in kB of 1024 bytes, per role. */
  defKb: 4096, minKb: 64, maxKb: 1048576,
  /** What one read of a log sends at most: by default, and when more is asked for. */
  readDef: 1 << 20, readMax: 8 << 20,
  /** A read that starts in the middle of the log starts after the next line break, if one is this near. */
  lineSeek: 4096,
  /** Room the writer leaves in each file for the start line the runner adds. */
  slack: 512,
} as const;

/** A size for people: `812 B`, `3.4 kB`, `2.1 MB`. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = (bytes / 1024).toFixed(1);
  if (bytes < 1024 * 1024 && kb !== '1024.0') return `${kb} kB`; // a little under a megabyte is `1.0 MB`, not `1024.0 kB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
