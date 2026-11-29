// Runtime recipe for `host-library.cjs`: the pinned host-main.cjs with the optional in-bundle
// requires, the original's boot call, the "use strict" directive line and the license trailer gone,
// every `/* @__PURE__ */` annotation neutralised, then the library tail appended.
//
// Ordinary code is untouched; the recipe only makes the bundle loadable as a library (piscina and
// tree-sitter are absent in the Host, the boot call would start a second Host, and the bundler's
// "use strict" directive would make the appended library tail strict code).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { locate, parseSource, statementContaining } from '../locator.mjs';
import { runtimeRecipe } from '../recipe.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, '..', 'fixtures');
export const TARGET = 'host-library.cjs';
export const SOURCE = 'host-main.cjs';

const PURE = '/* @__PURE__ */';

function at(main, quote) {
  return locate(main, main, quote).offset;
}

export function editsFor(main) {
  const optional = readFileSync(join(fixtures, 'host-main-optional-require.cjs'), 'latin1');
  const edits = [];
  const insert = (start, payload, name) => edits.push({ name, start, end: start, payload: Buffer.from(payload, 'latin1') });
  const replace = (quote, payload, name, length = quote.length) => {
    const start = at(main, quote);
    edits.push({ name, start, end: start + length, payload: Buffer.from(payload, 'latin1') });
  };
  const drop = (quote, name) => edits.push({ name, start: at(main, quote), end: at(main, quote) + quote.length, payload: Buffer.alloc(0) });
  // The optional require replaces the bundle's "use strict" directive line (found through the line
  // that follows it, which is unique): it must precede the bundle to wrap `require`, and the library
  // tail may not run in strict mode.
  const strict = '"use strict";\n';
  const strictAt = at(main, strict + 'var __create');
  edits.push({ name: 'optional-require-for-use-strict', start: strictAt, end: strictAt + strict.length, payload: Buffer.from(optional + '\n', 'latin1') });
  replace('var import_piscina = require("piscina");', 'var import_piscina = __rokbotOptionalRequire("piscina");', 'piscina');
  replace('var import_piscina2 = require("piscina");', 'var import_piscina2 = __rokbotOptionalRequire("piscina");', 'piscina2');
  replace('var import_tree_sitter = __toESM(require("tree-sitter"), 1);', 'var import_tree_sitter = __toESM(__rokbotOptionalRequire("tree-sitter"), 1);', 'tree-sitter');
  replace('var import_tree_sitter2 = __toESM(require("tree-sitter"), 1);', 'var import_tree_sitter2 = __toESM(__rokbotOptionalRequire("tree-sitter"), 1);', 'tree-sitter2');
  replace('var import_tree_sitter_bash = __toESM(require("tree-sitter-bash"), 1);', 'var import_tree_sitter_bash = __toESM(__rokbotOptionalRequire("tree-sitter-bash"), 1);', 'tree-sitter-bash');
  replace('var import_tree_sitter_bash2 = __toESM(require("tree-sitter-bash"), 1);', 'var import_tree_sitter_bash2 = __toESM(__rokbotOptionalRequire("tree-sitter-bash"), 1);', 'tree-sitter-bash2');
  // No engine may treat the bundle as annotated: keep the comment's length, drop the `@` keyword.
  // Only comments in producing position are annotations; the same text inside a string literal (the
  // bundler copies templates) is data and stays untouched.
  const PURE_IN_STRING = /(["'`])\/\* @__PURE__ \*\//g;
  for (const offset of pureAnnotations(main)) {
    const kind = main.text.startsWith('Symbol.', offset + PURE.length) ? 'nospace' : 'spaced';
    edits.push({ name: `non-pure-${kind}`, start: offset + 3, end: offset + 11, payload: Buffer.from('rokbot00') });
  }
  // The bundle boots itself through `bootSandHost(runHostMain)` at the end of `runHostMain`. The
  // library must not boot, and `runHostMain` exists only for that call, so the whole declaration and
  // the boot call that follows it go; `bootSandHost` itself stays exported.
  // Two separate top-level items must go: the boot call that ends the file, and `runHostMain`, which
  // only the boot call uses and whose body is much of the Host. Everything else stays.
  const boot = at(main, 'bootSandHost(runHostMain).catch((error');
  const ast = parseSource(main);
  const statements = ast.program.body;
  const last = statements[statements.length - 1];
  if (!last || last.type !== 'ExpressionStatement' || last.start !== boot || !main.text.slice(boot, last.end).endsWith(');')) {
    throw new Error('the boot call is not the last top-level statement');
  }
  const runHostMain = statements.filter(statement => statement.type === 'FunctionDeclaration' && statement.id?.name === 'runHostMain');
  if (runHostMain.length !== 1) throw new Error('runHostMain is not a single top-level declaration');
  edits.push({ name: 'drop-run-host-main', start: runHostMain[0].start, end: runHostMain[0].end, payload: Buffer.alloc(0) });
  edits.push({ name: 'drop-boot-call', start: boot, end: main.text.indexOf('\n', last.end) + 1, payload: Buffer.alloc(0) });
  // The license trailer belongs to the original file, not to the library target.
  const trailer = at(main, '/*! Bundled license information:');
  edits.push({ name: 'drop-license-trailer', start: trailer, end: main.bytes.length, payload: Buffer.alloc(0) });
  return edits;
}

/** Offsets of producing `/* @__PURE__ *\/` annotations (preceded by punctuation and followed by code). */
export function pureAnnotations(main) {
  const offsets = [];
  const before = new Set([' ', '(', '=', ',', '[', '{', '?', ':', '>', '.', '\n']);
  for (let offset = main.text.indexOf(PURE); offset >= 0; offset = main.text.indexOf(PURE, offset + 1)) {
    const previous = main.text[offset - 1];
    const next = main.text.slice(offset + PURE.length);
    // A producing annotation sits after punctuation (not after a quote, a word or another `/`) and
    // before code (not before a `*`, a quote or the end of a literal).
    if (!before.has(previous)) continue;
    // The next token starts the annotated expression: a name, a number, `(`, `[`, an arrow's `(`
    // or a plain string (the bundler annotates a literal). A `\"` that already opens a string, a
    // backtick, `*` or `/` is not the start of an expression.
    if (!/^\s*(?:[A-Za-z_$0-9.^\[("]|\()/.test(next)) continue;
    if (/^\s*[*`]/.test(next)) continue;
    offsets.push(offset);
  }
  return offsets;
}

export function build(main) {
  const library = readFileSync(join(fixtures, 'host-main-library-tail.cjs'));
  return runtimeRecipe(main.bytes, null, editsFor(main), library);
}
