// Recipe records: an appended recipe from a target file, or a runtime recipe from source edits.
//
// Both are the same `rokbot-bytepatch/v1` document; a runtime recipe also carries `replacements`
// whose `store` points at the `add` operation that holds each replacement payload. The Python side
// (`host/release/bytepatch.py`) re-checks all of it; the JS model here only builds the record.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function compress(recipe) {
  const gz = gzipSync(Buffer.from(JSON.stringify(recipe), 'utf8'), { level: 9, mtime: 0 });
  gz[9] = 3; // Unix in the gzip OS byte, like the existing recipes, so --check is byte exact.
  return gz;
}

export function record(source, target, ops, replacements) {
  const recipe = {
    schema: 'rokbot-bytepatch/v1', sourceSha256: sha256(source), targetSha256: sha256(target),
    sourceBytes: source.length, targetBytes: target.length, ops,
  };
  if (replacements) recipe.replacements = replacements.map(({ from, store, bytes }) => ({ from, store, bytes }));
  return recipe;
}

/**
 * Runtime recipe for `target = source with edits applied, then appended bytes`.
 * Edits are `{start, end, quote, payload}` over the original; they must be disjoint and in order.
 */
export function runtimeRecipe(sourceBytes, targetBytes, edits, appended) {
  const ops = [];
  const replacements = [];
  const pushCopy = (start, end) => {
    if (end <= start) return;
    const last = ops[ops.length - 1];
    if (last && last[0] === 'copy' && last[1] + last[2] === start) last[2] += end - start;
    else ops.push(['copy', start, end - start]);
  };
  // A replacement must consume original bytes; two adjacent ones belong to a single edit.
  const ordered = [];
  for (const edit of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (edit.end === edit.start) throw new Error(`edit ${edit.name} is an insertion, not a replacement`);
    const last = ordered[ordered.length - 1];
    if (last && edit.start < last.end) throw new Error(`edit ${edit.name} overlaps ${last.name}`);
    if (last && last.start === edit.start && last.end === edit.end && last.payload.equals(edit.payload)) {
      throw new Error(`edit ${edit.name} repeats ${last.name}`);
    }
    ordered.push(edit);
  }
  let cursor = 0;
  for (const edit of ordered) {
    if (edit.start < cursor) throw new Error(`edit ${edit.name} is out of order`);
    pushCopy(cursor, edit.start);
    const kind = edit.payload.length ? (edit.payload.length === edit.end - edit.start ? 'same-length' : (edit.payload.length > edit.end - edit.start ? 'grows' : 'shrinks')) : 'empty';
    ops.push(['add', Buffer.from(edit.payload).toString('base64')]);
    replacements.push({ from: [edit.start, edit.end], store: ops.length - 1, bytes: edit.payload.length, _name: edit.name, _kind: kind });
    if (kind !== 'same-length' && !/rokbot00/.test(edit.name)) console.error(`[recipe] ${edit.name}: [${edit.start},${edit.end}) -> ${edit.payload.length} bytes (${kind})`);
    cursor = edit.end;
  }
  if (process.env.ROKBOT_RECIPE_TRACE) for (const r of replacements) console.error(JSON.stringify(r));
  pushCopy(cursor, sourceBytes.length);
  if (appended && appended.length) ops.push(['add', Buffer.from(appended).toString('base64')]);
  const rebuilt = apply(sourceBytes, ops);
  if (targetBytes && !rebuilt.equals(targetBytes)) throw new Error('runtime recipe does not rebuild the target');
  return record(sourceBytes, rebuilt, ops, replacements);
}

export function apply(sourceBytes, ops) {
  return Buffer.concat(ops.map(op => (op[0] === 'copy' ? sourceBytes.subarray(op[1], op[1] + op[2]) : Buffer.from(op[1], 'base64'))));
}
