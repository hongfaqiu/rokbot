// agent-isolation/agent-store-worker.cjs -> blob-worker-library.cjs.
import { topLevel, topLevelNames } from './ast.mjs';
import { remove } from './edits.mjs';

export function createBlobWorkerLibraryRule({ tailText }) {
  return {
    source: 'agent-isolation/agent-store-worker.cjs',
    target: 'blob-worker-library.cjs',

    edits(s) {
      const edits = [];
      const add = (edit, verify) => { edit.verify = verify; edits.push(edit); return edit; };

      const isStrict = node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict';
      const strict = topLevel(s).filter(isStrict);
      if (strict.length !== 1) throw new Error(`${s.name}: expected one "use strict" statement, found ${strict.length}`);
      add(remove(strict[0].start, strict[0].end + 1, 'drop-use-strict'), text => !/^["']use strict["'];?$/m.test(text));

      // Drop the trailing `main();` call (keep `function main()` so getBlobWorkerRecoveryBindings().main() works).
      const last = topLevel(s).at(-1);
      const isMainCall = last?.type === 'ExpressionStatement'
        && last.expression?.type === 'CallExpression'
        && last.expression.callee?.type === 'Identifier'
        && last.expression.callee.name === 'main'
        && last.expression.arguments.length === 0;
      if (!isMainCall) throw new Error(`${s.name}: the last top-level statement is not main();`);
      add(remove(last.start, last.end + 1, 'drop-main-call'), text => !/^main\(\);?$/m.test(text));

      return { edits, pure: 0, requires: 0 };
    },

    tail() {
      return tailText;
    },

    check(targetAst) {
      const problems = [];
      if (topLevel(targetAst).some(node => node.type === 'ExpressionStatement' && node.expression?.type === 'StringLiteral' && node.expression.value === 'use strict')) {
        problems.push('a "use strict" statement survived');
      }
      if (/^main\(\);?$/m.test(targetAst.text)) problems.push('main(); call survived');
      const names = topLevelNames(targetAst);
      for (const name of ['main', 'blobWorkerRecoveryPlan', 'getBlobWorkerRecoveryBindings', 'installRecoveredBlobWorker']) {
        if (!names.has(name)) problems.push(`${name} is missing`);
      }
      const exported = /^module\.exports = \{([^}]*)\};$/m.exec(targetAst.text.slice(targetAst.text.lastIndexOf('\nmodule.exports = {')));
      if (!exported) problems.push('the exports block is missing');
      else {
        for (const name of exported[1].split(',').map(part => part.trim()).filter(Boolean)) {
          if (!names.has(name)) problems.push(`exports ${name}, which the bundle does not bind`);
        }
      }
      if (problems.length) throw new Error(`blob-worker-library.cjs: ${problems.join('; ')}`);
    },
  };
}
