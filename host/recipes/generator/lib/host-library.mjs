// host-main.cjs -> host-library.cjs. Every rule below is anchored on an AST node of the pinned
// original; no offset is ever adjusted by hand. Each edit carries its own check (`verify`), which
// reads the PRODUCED text at the edit's own offset (all other edits before it are same-length or
// whole-line removals, so line-relative offsets do not move). `check` re-derives every anchor from
// the produced AST.
import { declaration, topLevel, topLevelNames, textOf, variable } from './ast.mjs';
import { insert, remove, replace } from './edits.mjs';
import { fixture } from './fixtures.mjs';

const OPTIONAL = ['import_piscina', 'import_piscina2', 'import_tree_sitter', 'import_tree_sitter2', 'import_tree_sitter_bash', 'import_tree_sitter_bash2'];
const OPTIONAL_MODULES = new Set(['piscina', 'tree-sitter', 'tree-sitter-bash']);
const BRIDGE_NAMES = ['__sandEvalLib', '__libraryPath', '__libraryFs', '__sharedCanonicalOverlay'];

export const HOST_LIBRARY = {
  source: 'host-main.cjs',
  target: 'host-library.cjs',
  provenance: 'host-library-provenance.json',

  edits(s) {
    const edits = [];
    const add = (edit, verify) => { edit.verify = verify; edits.push(edit); return edit; };

    // 1. Six bundled requires of optional native modules -> the optional helper (same length).
    for (const name of OPTIONAL) {
      const { declarator } = variable(s, name);
      let call = declarator.init;
      if (call?.type === 'CallExpression' && call.callee?.name === '__toESM') call = call.arguments[0];
      if (call?.type !== 'CallExpression' || call.callee?.type !== 'Identifier' || call.callee.name !== 'require'
          || call.arguments.length !== 1 || call.arguments[0].type !== 'StringLiteral' || !OPTIONAL_MODULES.has(call.arguments[0].value)) {
        throw new Error(`${s.name}: ${name} is not require("piscina"|"tree-sitter"|"tree-sitter-bash") (optionally in __toESM)`);
      }
      const id = call.arguments[0].value;
      // Callee only: require(7) and __rokbotOptionalRequire(23) are different lengths, so the
      // range is the inner call's own (call.callee) - call itself would carry the argument list.
      const { start, end } = call.callee;
      add(replace(start, end, '__rokbotOptionalRequire', `optional-require:${id}`, { module: id }),
        (text, _edit, producedAt) => text.startsWith(`__rokbotOptionalRequire("${id}")`, producedAt));
    }

    // 2. No "use strict": it would make the whole library (and the appended tail) strict code.
    //    Babel marks `directive` only at a block's start and the preamble has code before it, so the
    //    statement's shape is what identifies it.
    const isStrict = node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict';
    const strict = topLevel(s).filter(isStrict);
    if (strict.length !== 1) throw new Error(`${s.name}: expected one "use strict" statement, found ${strict.length}`);
    add(remove(strict[0].start, strict[0].end + 1, 'drop-use-strict'), text => !/^["']use strict["'];?$/m.test(text));

    // 3. runHostMain and the boot call whose only argument it is: a library must not boot.
    const { statement: runHostMain } = declaration(s, 'runHostMain');
    add(remove(runHostMain.start, runHostMain.end + 1, 'drop-runHostMain'), text => !/^function runHostMain\(/m.test(text));
    const last = topLevel(s).at(-1);
    const boot = last?.type === 'ExpressionStatement' ? last.expression : null;
    const boots = boot?.type === 'CallExpression' && boot.callee?.type === 'MemberExpression' && boot.callee.property?.name === 'catch'
      && boot.callee.object?.type === 'CallExpression' && boot.callee.object.callee?.name === 'bootSandHost'
      && boot.callee.object.arguments?.[0]?.type === 'Identifier' && boot.callee.object.arguments[0].name === 'runHostMain';
    if (!boots) throw new Error(`${s.name}: the last top-level statement is not bootSandHost(runHostMain).catch(...)`);
    add(remove(last.start, last.end + 1, 'drop-boot-call'), text => !/bootSandHost\(runHostMain\)/.test(text));

    // 4. The license trailer the bundler wrote after the last statement.
    const trailers = s.ast.comments.filter(comment => comment.start >= last.end);
    if (!trailers.length) throw new Error(`${s.name}: no license trailer after the boot call`);
    for (const comment of trailers) {
      add(remove(comment.start, comment.end + 1, 'drop-license-trailer'), text => !text.includes(textOf(s, comment).slice(0, 40)));
    }

    // 5. Neutralise every producing `/* @__PURE__ */` - they are COMMENT nodes; the same characters
    //    in a string literal are data. The 8 bytes after "/* " become "rokbot00" (same length).
    const pure = s.ast.comments.filter(comment => comment.type === 'CommentBlock' && textOf(s, comment) === '/* @__PURE__ */');
    if (pure.length < 1000) throw new Error(`${s.name}: only ${pure.length} @__PURE__ annotations, expected thousands`);
    for (const comment of pure) {
      const at = comment.start + 3;
      add(replace(at, at + 8, 'rokbot00', 'neutralize-pure', { at }), (text, _edit, producedAt) => text.slice(producedAt, producedAt + 8) === 'rokbot00');
    }

    // 6. The optional helper and the dependency bridge go first, before the preamble's own requires.
    //    Both insert at 0; the bridge is declared last, so at the same point it comes first.
    add(insert(0, fixture('host-main-library-optional-require.cjs'), 'insert-optional-require'),
      (text, _edit, producedAt) => text.startsWith(fixture('host-main-library-optional-require.cjs'), producedAt));
    const clashes = BRIDGE_NAMES.filter(name => topLevelNames(s).has(name));
    if (clashes.length) throw new Error(`${s.name}: the dependency bridge would shadow ${clashes.join(', ')}`);
    add(insert(0, fixture('host-library-dependency-bridge.cjs'), 'insert-dependency-bridge'),
      (text, _edit, producedAt) => text.startsWith(fixture('host-library-dependency-bridge.cjs'), producedAt));
    return { edits, pure: pure.length, requires: OPTIONAL.length };
  },

  /** The generated tail after the original's end: the boot module's exports and the recovery getters. */
  tail() {
    return fixture('host-library-tail.cjs');
  },

  /** Plan C on the produced AST. */
  check(target) {
    const problems = [];
    for (const name of OPTIONAL) {
      const { declarator } = variable(target, name);
      const init = declarator.init?.type === 'CallExpression' && declarator.init.callee?.name === '__toESM' ? declarator.init.arguments[0] : declarator.init;
      if (!(init?.type === 'CallExpression' && init.callee?.name === '__rokbotOptionalRequire')) problems.push(`${name} does not call __rokbotOptionalRequire`);
    }
    if (topLevel(target).some(node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict')) problems.push('a "use strict" statement survived');
    if (topLevelNames(target).has('runHostMain')) problems.push('runHostMain survived');
    if (/\bbootSandHost\(runHostMain\)/.test(target.text)) problems.push('the boot call survived');
    if (target.ast.comments.some(comment => textOf(target, comment) === '/* @__PURE__ */')) problems.push('a @__PURE__ annotation survived');
    const names = topLevelNames(target);
    for (const name of ['getSandEvalLib', 'getSharedCanonicalOverlay']) if (!names.has(name)) problems.push(`${name} is missing`);
    if (!/^module\.exports = \{/m.test(target.text)) problems.push('the exports block is missing');
    // Every name the tail exports directly must be a binding of the produced bundle (a name that is not
    // would be a ReferenceError at load time, the failure the 2bb5e41-era fixture had on 7891cb0).
    const exported = /^module\.exports = \{([^}]*)\};$/m.exec(target.text.slice(target.text.lastIndexOf('\nmodule.exports = {')));
    if (!exported) problems.push('the exports block cannot be read');
    else for (const name of exported[1].split(',').map(part => part.trim()).filter(Boolean)) if (!names.has(name)) problems.push(`exports ${name}, which the bundle does not bind`);
    if (problems.length) throw new Error(`host-library target: ${problems.join('; ')}`);
  },
};

export { OPTIONAL };
