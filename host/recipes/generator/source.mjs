// The pinned sources: paths, digests and the latin1 text view whose offsets are byte offsets.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const SOURCES = ['host-main.cjs', 'sand-eval-runner.cjs', 'agent-isolation/agent-store-worker.cjs'];

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function loadSource(root, name) {
  const bytes = readFileSync(`${root}/${name}`);
  return { name, bytes, text: bytes.toString('latin1'), sha256: sha256(bytes) };
}
