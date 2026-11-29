// Building one target and the two independent checks around it.
//
//   assemble   plan A: `apply` in edits.mjs - the single loop over the original's ranges.
//   rebuild    plan B: the same bytes rebuilt from the FINISHED structure, piece by piece (payloads
//              where their ranges start, the original's surviving runs between them), not by
//              replaying the edit list in order. Any difference names its first byte.
//   verify     plan C: the produced text is parsed again, every edit's own check reads its own
//              offset in that text, and each rule re-derives its anchors from the new AST.
import { apply, normalize } from './edits.mjs';
import { parseText, units } from './source.mjs';

/** Plan A plus the generated tail. */
export function assemble(source, edits, tail = Buffer.alloc(0)) {
  const ordered = normalize(source, edits);
  const body = apply(source.bytes, ordered);
  return { ordered, target: tail.length ? Buffer.concat([body, tail]) : body };
}

/** Plan B. */
export function rebuild(source, ordered, tail) {
  const insertions = ordered.filter(edit => edit.start === edit.end);
  const replacements = ordered.filter(edit => edit.start < edit.end);
  const pieces = insertions.map(edit => edit.payload);
  const points = [0, source.bytes.length, ...replacements.map(edit => edit.start), ...replacements.map(edit => edit.end)]
    .filter((value, index, all) => all.indexOf(value) === index).sort((a, b) => a - b);
  for (let index = 0; index + 1 < points.length; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const inside = replacements.some(edit => edit.start < to && edit.end > from);
    if (!inside && to > from) pieces.push(source.bytes.subarray(from, to));
    for (const edit of replacements) if (edit.start === from && edit.end <= to) pieces.push(edit.payload);
  }
  if (tail.length) pieces.push(tail);
  return Buffer.concat(pieces);
}

/** First offset where two buffers differ, or -1. */
export function firstDifference(a, b) {
  const limit = Math.min(a.length, b.length);
  for (let offset = 0; offset < limit; offset += 1) if (a[offset] !== b[offset]) return offset;
  return a.length === b.length ? -1 : limit;
}

export function describeDifference(a, b, offset) {
  const context = (buffer, at) => JSON.stringify(buffer.subarray(Math.max(0, at - 40), at + 40).toString('latin1'));
  return `first difference at byte ${offset} (sizes ${a.length} vs ${b.length})\n  plan A: ${context(a, offset)}\n  plan B: ${context(b, offset)}`;
}

/** Where an edit's payload lands in the produced text: its start, plus what every earlier edit added. */
export function producedOffset(ordered, index) {
  let delta = 0;
  for (let earlier = 0; earlier < index; earlier += 1) delta += ordered[earlier].payload.length - (ordered[earlier].end - ordered[earlier].start);
  return ordered[index].start + delta;
}

/**
 * Plan C: parse the produced text, run every edit's own check AT ITS PRODUCED OFFSET (same-length
 * edits keep their own offset; insertions and removals move later ones, which the recipe's loop
 * maps here), then the rule's AST checks.
 */
export function verify(source, ordered, target, { name, rules }) {
  const text = target.toString('latin1');
  const failures = [];
  let delta = 0;
  for (let index = 0; index < ordered.length; index += 1) {
    const edit = ordered[index];
    const at = edit.start + delta;
    delta += edit.payload.length - (edit.end - edit.start);
    if (typeof edit.verify !== 'function') { failures.push(`${edit.label}${edit.start}: no check`); continue; }
    try {
      if (edit.verify(text, edit, at) !== true) {
        const own = edit.payload.toString('latin1');
        failures.push(`${edit.label}@${edit.start} -> ${at} payload=${JSON.stringify(own)} direct=${JSON.stringify(text.slice(at, at + own.length))}`);
      }
    } catch (error) {
      failures.push(`${edit.label}@${edit.start}: threw ${error.message}`);
    }
  }
  if (failures.length) throw new Error(`${name}: ${failures.length} of ${ordered.length} edits failed their own check:\n  ${failures.slice(0, 10).join('\n  ')}`);
  const ast = parseText(text);
  const parsed = { name, text, bytes: target, ast, units: units(text) };
  for (const rule of rules ?? []) if (rule.check) rule.check(parsed, { source, ordered, text });
  return parsed;
}
