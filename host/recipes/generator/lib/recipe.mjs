// A runtime recipe document (`rokbot-bytepatch/v1`) from a source and its ordered edits.
//
// ops and `replacements` are derived by the SAME loop shape as bytepatch.py: one walk over the
// original's ranges. Each replacement's `store` is the index of the ADD carrying its payload, so the
// persisted entry cannot point anywhere else. `plan` carries the ranges and payloads themselves
// (base64), which is what a repin replays against a new original (pipelines/lib.mjs).
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const b64 = bytes => Buffer.from(bytes).toString('base64');

/** Deterministic gzip, byte-identical to Python's `save` mod the 4 trailing mtime bytes (level/mtime). */
export function compress(record) {
  const gz = gzipSync(Buffer.from(JSON.stringify(record), 'utf8'), { level: 9, mtime: 0 });
  gz[9] = 3; // Unix, as the existing recipes' gzip header says.
  return gz;
}

export function planOf(source, ordered, tail) {
  const ops = [];
  const replacements = [];
  const plan = [];
  let copied = 0;
  const pushCopy = (start, end) => {
    if (end <= start) return;
    const previous = ops[ops.length - 1];
    if (previous && previous[0] === 'copy' && previous[1] + previous[2] === start) previous[2] += end - start;
    else ops.push(['copy', start, end - start]);
  };
  for (const edit of ordered) {
    pushCopy(copied, edit.start);
    ops.push(['add', b64(edit.payload)]);
    replacements.push({ from: [edit.start, edit.end], store: ops.length - 1, bytes: edit.payload.length });
    plan.push({ from: [edit.start, edit.end], data: b64(edit.payload) });
    copied = edit.end;
  }
  pushCopy(copied, source.bytes.length);
  if (tail.length) {
    ops.push(['add', b64(tail)]);
    plan.push({ append: true, data: b64(tail) });
  }
  return { ops, replacements, plan };
}

/** The full record; `target` is the bytes the ops produce (already cross-checked by the caller). */
export function recipeFor(source, ordered, tail, target) {
  const { ops, replacements, plan } = planOf(source, ordered, tail);
  return {
    schema: 'rokbot-bytepatch/v1',
    sourceSha256: sha256(source.bytes),
    targetSha256: sha256(target),
    sourceBytes: source.bytes.length,
    targetBytes: target.length,
    ops,
    replacements,
    plan,
  };
}

/** A recipe without ops, as bytepatch.from_plan accepts it (plan + pin only). */
export function planRecord(source, record) {
  return { schema: 'rokbot-bytepatch/v1', sourceSha256: sha256(source.bytes), plan: record.plan };
}
