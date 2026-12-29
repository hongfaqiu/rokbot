import { truncateHeadTailUtf16Safe } from '../util/text-safe.js';

const ENTRY_FIELDS = ['name', 'type', 'size', 'mode', 'mtimeMs'];
export const WORKSPACE_PREVIEW_BYTES = 4096;

interface WorkspaceRows {
  header: Record<string, unknown>;
  field: 'matches' | 'entries';
  rows: unknown[];
}

/** Model view only. The tool runner, filesystem guards and transcript retain
 * the exact result. Batch reads already have per-file byte counts and spill
 * handles, so their ordered, byte-verifiable receipts must pass through. */
export function workspaceRows(tool: string | undefined, raw: unknown): WorkspaceRows | undefined {
  if (!raw || typeof raw !== 'object') return;
  const result = raw as Record<string, unknown>;
  if (typeof result.path !== 'string' || !result.path || result.error || result.ok === false) return;

  if (tool === 'box_grep' || tool === 'box_glob') {
    const { matches, ...header } = result;
    if (result.ok !== true || !Array.isArray(matches) || !matches.every(m => typeof m === 'string')) return;
    // Strip only a complete leading directory component. Never rewrite grep
    // text, a single-file line number, or a similarly named sibling path.
    const root = result.path;
    const separator = /^(?:[A-Za-z]:\\|\\\\)/.test(root) ? '\\' : '/';
    const prefix = root.endsWith(separator) ? root : root + separator;
    const rows = matches.map(line => {
      if (!line.startsWith(prefix)) return line;
      header.matchesRelativeToPath = true;
      return line.slice(prefix.length);
    });
    return { header, field: 'matches', rows };
  }

  if (tool === 'box_list_files') {
    const { entries, ...header } = result;
    // Both boxd and Host return the same stat fields. Name the columns once,
    // keeping permissions, timestamps and file types available to the model.
    if (!Array.isArray(entries) || entries.length < 2 || !entries.every(e =>
      e && typeof e === 'object' && Object.keys(e).length === ENTRY_FIELDS.length &&
      ENTRY_FIELDS.every(k => Object.hasOwn(e, k)))) return;
    return { header: { ...header, entryFields: ENTRY_FIELDS }, field: 'entries',
      rows: entries.map(e => ENTRY_FIELDS.map(k => e[k])) };
  }
}

/** One JSON value per physical line lets ReadSpilledOutput page or grep the
 * complete result. Give the model complete rows from both ends when possible. */
export function workspaceSpill({ header, field, rows }: WorkspaceRows) {
  const lines = rows.map(row => JSON.stringify(row));
  const text = [JSON.stringify(header), ...lines].join('\n');
  const preview = (spillId: string) => {
    const info = {
      truncated: true, ...(header.truncated === true ? { sourceTruncated: true } : {}),
      spillId, spillRows: rows.length, read: 'ReadSpilledOutput',
    };
    const meta = { ...header, ...info, [field]: [] };
    const available = WORKSPACE_PREVIEW_BYTES - Buffer.byteLength(JSON.stringify(meta));
    // A pattern or base directory can itself exceed the preview budget.
    if (available <= 0) return JSON.stringify({ ...info, [field]: [] });
    const head: unknown[] = [];
    const tail: unknown[] = [];
    let remaining = available;
    for (let i = 0; i < rows.length; i++) {
      const fromEnd = i % 2 === 1;
      const index = fromEnd ? rows.length - 1 - Math.floor(i / 2) : i / 2;
      let row = rows[index];
      let cost = Buffer.byteLength(lines[index]!) + 1;
      if (cost > available / 2 && typeof row === 'string') {
        row = truncateHeadTailUtf16Safe(row, 256, 128, '…[clipped]…');
        cost = Buffer.byteLength(JSON.stringify(row)) + 1;
      }
      if (cost > remaining) break;
      remaining -= cost;
      (fromEnd ? tail : head).push(row);
    }
    return JSON.stringify({ ...meta, [field]: [...head, ...tail.reverse()] });
  };
  return { text, preview };
}
