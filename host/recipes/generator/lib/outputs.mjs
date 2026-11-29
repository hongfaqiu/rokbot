// Output payloads shared by rules. `src/fixtures/` is the canonical copy (generate.mjs writes it);
// a run over an input archive takes its copy from `overlays/fixtures/`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const SOURCE_FIXTURES = fileURLToPath(new URL('../src/fixtures/', import.meta.url));
export const OVERLAY_FIXTURES = fileURLToPath(new URL('../overlays/fixtures/', import.meta.url));

/** An overlay (input-archive mode) when present, otherwise the checked-in source fixture. */
export function overlay(name) {
  for (const directory of [OVERLAY_FIXTURES, SOURCE_FIXTURES]) {
    try { return readFileSync(directory + name, 'latin1'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return null;
}
