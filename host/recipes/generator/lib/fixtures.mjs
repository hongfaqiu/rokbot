// The generated content that the rules append: the optional-require helper and the recovery bridge.
// Both are checked-in source here (they are hand-written, reviewed code, not derived from a bundle),
// except the exports list, which is derived from the produced bundle and stored as JSON.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { overlay } from './outputs.mjs';

export const FIXTURES = fileURLToPath(new URL('../src/fixtures/', import.meta.url));

export function fixture(name) {
  const fromOverlay = overlay(name);
  if (fromOverlay !== null) return fromOverlay;
  return readFileSync(FIXTURES + name, 'latin1');
}
