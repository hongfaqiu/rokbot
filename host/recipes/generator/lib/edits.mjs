// Edits live in ORIGINAL coordinates only. An edit says "replace [start, end) of the original with
// payload"; nothing here ever adds a length to a later offset. The one place offsets are "computed"
// is `apply`, the single loop that walks the original from 0 to its end.
export const empty = Object.freeze(Buffer.alloc(0));

/** Insertions keep their declaration order at one point: the later declaration goes first. */
const DECLARED = new WeakMap();
export const declarationOrder = edit => DECLARED.get(edit) ?? -1;

export const replace = (start, end, payload, label, facts = {}) => ({ start, end, payload: Buffer.from(payload), label, facts });
export const remove = (start, end, label, facts = {}) => ({ start, end, payload: empty, label, facts });
export const insert = (at, payload, label, facts = {}) => ({ start: at, end: at, payload: Buffer.from(payload), label, facts });

/** Everything about a character position: both the original's and the produced text's (the loop's). */
export const produced = (edit, at) => at;

export const describe = edit => `${edit.label} [${edit.start}, ${edit.end}) -> ${edit.payload.length}B`;

/** [a.start, a.end) and [b.start, b.end) share a byte; two zero-width edits at one point never do. */
export function overlaps(a, b) {
  if (a.start === a.end || b.start === b.end) return false;
  return a.start < b.end && b.start < a.end;
}

/**
 * Order (start, then end, then declaration order), reject ranges outside the original, overlapping
 * ranges, and the same replacement twice. Returns the edits in original order.
 */
export function normalize(source, edits) {
  edits.forEach((edit, index) => DECLARED.set(edit, index));
  const ordered = edits.slice().sort((a, b) => a.start - b.start || a.end - b.end || DECLARED.get(a) - DECLARED.get(b));
  for (const edit of ordered) {
    if (edit.start < 0 || edit.end > source.length || edit.start > edit.end) throw new Error(`${source.name}: ${describe(edit)} is outside the original (${source.length} bytes)`);
  }
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const edit = ordered[index];
    if (overlaps(previous, edit)) throw new Error(`${source.name}: edits overlap: ${describe(previous)} and ${describe(edit)}`);
    if (previous.start === edit.start && previous.end === edit.end && previous.payload.equals(edit.payload)) {
      throw new Error(`${source.name}: the same replacement twice: ${describe(edit)}`);
    }
  }
  return ordered;
}

/**
 * THE loop. Walk the original from 0: keep the bytes between the last edit's end and this edit's
 * start, emit this edit's payload, continue after this edit's end; finally keep the rest.
 */

/**
 * THE loop, and the only code that moves over the original. It collects the original's bytes between
 * the edits and each edit's payload, in original order, then lets the runtime concatenate them.
 */
export function apply(original, ordered) {
  const parts = [];
  let copied = 0;
  for (const edit of ordered) {
    if (edit.start > copied) parts.push(original.subarray(copied, edit.start));
    if (edit.payload.length) parts.push(edit.payload);
    copied = edit.end;
  }
  parts.push(original.subarray(copied));
  return Buffer.concat(parts);
}
