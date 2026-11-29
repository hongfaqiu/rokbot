// A pinned bundle source: bytes, the latin1 text view whose string offsets ARE byte offsets, and its
// parsed AST. There is exactly one parser call per source; every rule reads the AST, never a regex
// that could mistake a string literal for code.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from '@babel/parser';

/** The units a rollup bundle marks in a `// src/<module>` line comment. */
export function units(text) {
  return [...text.matchAll(/^\/\/ src\/(\S+)$/gm)].map(match => ({ start: match.index, module: match[1] }));
}

/** The `// src/<module>` unit that contains `offset` (null before the first marker). */
export function unitAt(list, offset) {
  let found = null;
  for (const unit of list) { if (unit.start > offset) break; found = unit; }
  return found;
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Parse once. Comments and tokens are kept: they are how a rule finds a directive or an annotation
 * without searching the text (a string literal may hold the very same characters).
 */
export function parseText(text) {
  // Tokens are not kept: they triple parse time on a 40 MB bundle and comments are what rules need.
  return parse(text, { sourceType: 'script', errorRecovery: false, plugins: [], comments: true, tokens: false, attachComment: false });
}

export function loadSource(path, name = path.split('/').pop()) {
  const bytes = readFileSync(path);
  const text = bytes.toString('latin1');
  const ast = parseText(text);
  return { name, path, bytes, text, ast, units: units(text), sha256: sha256(bytes), parsedAt: new Date() };
}

/** Elapsed milliseconds since the source was loaded (for the timing summary). */
export const since = source => Date.now() - source.parsedAt.getTime();
