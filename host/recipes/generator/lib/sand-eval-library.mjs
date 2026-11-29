// sand-eval-runner.cjs -> sand-eval-library.cjs (and release-reliability/sand-eval-library-reliable.cjs).
// Same AST-anchored discipline as host-library.mjs: every edit lives in original coordinates only.
import { topLevel, topLevelNames, textOf, variable } from './ast.mjs';
import { insert, remove, replace } from './edits.mjs';
import { fixture } from './fixtures.mjs';
import { OPTIONAL } from './host-library.mjs';

const OPTIONAL_MODULES = new Set(['piscina', 'tree-sitter', 'tree-sitter-bash']);

export function createSandEvalLibraryRule({
  target = 'sand-eval-library.cjs',
  tailText,
  exportedNames = null,
  extraEdits = null,
  extraCheck = null,
} = {}) {
  return {
    source: 'sand-eval-runner.cjs',
    target,

    edits(s) {
      const edits = [];
      const add = (edit, verify) => { edit.verify = verify; edits.push(edit); return edit; };

      // 1. Optional native module requires -> __rokbotOptionalRequire.
      for (const name of OPTIONAL) {
        const { declarator } = variable(s, name);
        let call = declarator.init;
        if (call?.type === 'CallExpression' && call.callee?.name === '__toESM') call = call.arguments[0];
        if (call?.type !== 'CallExpression' || call.callee?.type !== 'Identifier' || call.callee.name !== 'require'
            || call.arguments.length !== 1 || call.arguments[0].type !== 'StringLiteral' || !OPTIONAL_MODULES.has(call.arguments[0].value)) {
          throw new Error(`${s.name}: ${name} is not require("piscina"|"tree-sitter"|"tree-sitter-bash")`);
        }
        const id = call.arguments[0].value;
        const { start, end } = call.callee;
        add(replace(start, end, '__rokbotOptionalRequire', `optional-require:${id}`, { module: id }),
          (text, _edit, producedAt) => text.startsWith(`__rokbotOptionalRequire("${id}")`, producedAt));
      }

      // 2. Drop "use strict"; so installRecovered* rebindings at script scope can reassign var/function declarations.
      const isStrict = node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict';
      const strict = topLevel(s).filter(isStrict);
      if (strict.length !== 1) throw new Error(`${s.name}: expected one "use strict" statement, found ${strict.length}`);
      add(remove(strict[0].start, strict[0].end + 1, 'drop-use-strict'), text => !/^["']use strict["'];?$/m.test(text));

      // 3. Drop the final main().catch(...) invocation (keep `async function main()`).
      const last = topLevel(s).at(-1);
      const entry = last?.type === 'ExpressionStatement' ? last.expression : null;
      const isMainEntry = entry?.type === 'CallExpression' && entry.callee?.type === 'MemberExpression'
        && entry.callee.property?.name === 'catch' && entry.callee.object?.type === 'CallExpression'
        && entry.callee.object.callee?.name === 'main';
      if (!isMainEntry) throw new Error(`${s.name}: the last top-level statement is not main().catch(...)`);
      add(remove(last.start, last.end + 1, 'drop-main-entry'), text => !/^main\(\)\.catch\(/m.test(text));

      // 4. Drop trailing license comment after main().catch(...).
      const trailers = s.ast.comments.filter(comment => comment.start >= last.end);
      for (const comment of trailers) {
        add(remove(comment.start, comment.end + 1, 'drop-license-trailer'),
          text => !text.includes(textOf(s, comment).slice(0, 40)));
      }

      // 5. Prepend __rokbotOptionalRequire helper at offset 0.
      const optHelper = fixture('host-main-library-optional-require.cjs');
      add(insert(0, optHelper, 'insert-optional-require'),
        (text, _edit, producedAt) => text.startsWith(optHelper, producedAt));

      if (extraEdits) {
        for (const e of extraEdits(s)) edits.push(e);
      }
      return { edits, pure: 0, requires: OPTIONAL.length };
    },

    tail() {
      return tailText;
    },

    check(targetAst) {
      const problems = [];
      for (const name of OPTIONAL) {
        const { declarator } = variable(targetAst, name);
        const init = declarator.init?.type === 'CallExpression' && declarator.init.callee?.name === '__toESM' ? declarator.init.arguments[0] : declarator.init;
        if (!(init?.type === 'CallExpression' && init.callee?.name === '__rokbotOptionalRequire')) problems.push(`${name} does not call __rokbotOptionalRequire`);
      }
      if (topLevel(targetAst).some(node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict')) {
        problems.push('a "use strict" statement survived');
      }
      if (/^main\(\)\.catch\(/m.test(targetAst.text)) problems.push('main().catch(...) survived');
      const names = topLevelNames(targetAst);
      for (const name of ['setSharedCoreBindings', 'getTurnSettleRecoveryBindings', 'getComputerRunnerRecoveryBindings']) {
        if (!names.has(name)) problems.push(`${name} is missing`);
      }
      const exported = /^module\.exports = \{([^}]*)\};$/m.exec(targetAst.text.slice(targetAst.text.lastIndexOf('\nmodule.exports = {')));
      if (!exported) problems.push('the exports block is missing');
      else {
        const list = exported[1].split(',').map(part => part.trim()).filter(Boolean);
        for (const name of list) if (!names.has(name)) problems.push(`exports ${name}, which the bundle does not bind`);
        if (exportedNames) {
          for (const name of exportedNames) if (!list.includes(name)) problems.push(`missing expected export ${name}`);
        }
      }
      if (extraCheck) extraCheck(targetAst, problems);
      if (problems.length) throw new Error(`${target}: ${problems.join('; ')}`);
    },
  };
}
