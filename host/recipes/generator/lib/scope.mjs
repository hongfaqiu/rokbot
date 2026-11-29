// AST scope & free-identifier analyzer for Rollup/esbuild CommonJS bundles.
// Used solely to derive real dependencies, globals, exports, and class-method splits
// from the pinned 7891cb0 sources without hardcoding stale identifiers.
import { patterns, topLevel } from './ast.mjs';

export const JS_BUILTINS = new Set([
  'Array', 'ArrayBuffer', 'Atomics', 'BigInt', 'BigInt64Array', 'BigUint64Array',
  'Boolean', 'Buffer', 'DataView', 'Date', 'Error', 'EvalError', 'Float32Array',
  'Float64Array', 'Function', 'Infinity', 'Int16Array', 'Int32Array', 'Int8Array',
  'Intl', 'JSON', 'Map', 'Math', 'NaN', 'Number', 'Object', 'Promise', 'Proxy',
  'RangeError', 'ReferenceError', 'Reflect', 'RegExp', 'Set', 'SharedArrayBuffer',
  'String', 'SuppressedError', 'Symbol', 'SyntaxError', 'TextDecoder', 'TextEncoder',
  'TypeError', 'URIError', 'Uint16Array', 'Uint32Array', 'Uint8Array', 'Uint8ClampedArray',
  'URL', 'URLSearchParams', 'WeakMap', 'WeakRef', 'WeakSet', 'WebAssembly',
  'AbortController', 'AbortSignal', 'Blob', 'BroadcastChannel', 'CompressionStream',
  'DecompressionStream', 'Event', 'EventTarget', 'File', 'FormData', 'Headers',
  'MessageChannel', 'MessagePort', 'ReadableStream', 'Request', 'Response',
  'StructuredSerializeOptions', 'TransformStream', 'WritableStream',
  'atob', 'btoa', 'clearImmediate', 'clearInterval', 'clearTimeout', 'console',
  'crypto', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
  'eval', 'fetch', 'global', 'globalThis', 'isFinite', 'isNaN', 'parseFloat',
  'parseInt', 'performance', 'process', 'queueMicrotask', 'require',
  'setImmediate', 'setInterval', 'setTimeout', 'structuredClone', 'undefined',
]);

/** Collect all identifier bindings declared by a top-level statement. */
export function statementBindings(statement) {
  const out = [];
  if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id) {
    out.push({ name: statement.id.name, kind: statement.type === 'FunctionDeclaration' ? 'function' : 'class' });
  } else if (statement.type === 'VariableDeclaration') {
    for (const declarator of statement.declarations) {
      const names = patterns(declarator.id);
      const init = declarator.init;
      const isCallable = Boolean(
        init && (
          init.type === 'FunctionExpression'
          || init.type === 'ArrowFunctionExpression'
          || init.type === 'ClassExpression'
        ),
      );
      for (const name of names) {
        out.push({ name, kind: isCallable ? 'callable' : 'value' });
      }
    }
  }
  return out;
}

function bindPatternNames(node, targetSet) {
  for (const name of patterns(node)) targetSet.add(name);
}

function collectHoistedVars(statements, targetSet) {
  if (!Array.isArray(statements)) return;
  const stack = [...statements];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      for (const d of node.declarations) bindPatternNames(d.id, targetSet);
    } else if (node.type === 'FunctionDeclaration' && node.id) {
      targetSet.add(node.id.name);
    }
    if (
      node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression'
      || node.type === 'ArrowFunctionExpression' || node.type === 'ClassMethod'
      || node.type === 'ObjectMethod' || node.type === 'ClassDeclaration'
      || node.type === 'ClassExpression'
    ) {
      continue;
    }
    for (const key of Object.keys(node)) {
      if (key === 'type' || key === 'start' || key === 'end' || key === 'loc' || key === 'extra') continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i += 1) {
          const item = val[i];
          if (item && typeof item.type === 'string') stack.push(item);
        }
      } else if (val && typeof val.type === 'string') {
        stack.push(val);
      }
    }
  }
}

function collectLexicalDecls(statements, targetSet) {
  if (!Array.isArray(statements)) return;
  for (const st of statements) {
    if (!st || typeof st !== 'object') continue;
    if (st.type === 'VariableDeclaration' && st.kind !== 'var') {
      for (const d of st.declarations) bindPatternNames(d.id, targetSet);
    } else if (st.type === 'ClassDeclaration' && st.id) {
      targetSet.add(st.id.name);
    } else if (st.type === 'FunctionDeclaration' && st.id) {
      targetSet.add(st.id.name);
    }
  }
}

/**
 * Return the Set of free identifier references within `rootNode` (not bound by any local scope
 * inside `rootNode`). For top-level module extraction, pass each top-level statement or class method.
 */
export function freeIdentifiers(rootNode, initialBound = null) {
  const refs = new Set();
  const stack = [initialBound ? new Set(initialBound) : new Set()];

  const isBound = name => {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].has(name)) return true;
    }
    return false;
  };

  const visitChildren = node => {
    for (const key of Object.keys(node)) {
      if (
        key === 'type' || key === 'start' || key === 'end' || key === 'loc'
        || key === 'extra' || key === 'leadingComments' || key === 'trailingComments'
        || key === 'innerComments'
      ) continue;
      const val = node[key];
      if (Array.isArray(val)) {
        for (let i = 0; i < val.length; i += 1) {
          const item = val[i];
          if (item && typeof item.type === 'string') visit(item, node, key);
        }
      } else if (val && typeof val.type === 'string') {
        visit(val, node, key);
      }
    }
  };

  function visitPatternDefaults(pat) {
    if (!pat || typeof pat !== 'object') return;
    if (pat.type === 'Identifier') return;
    if (pat.type === 'AssignmentPattern') {
      visitPatternDefaults(pat.left);
      if (pat.right) visit(pat.right, pat, 'right');
      return;
    }
    if (pat.type === 'ObjectPattern') {
      for (const prop of pat.properties) {
        if (prop.type === 'RestElement') visitPatternDefaults(prop.argument);
        else {
          if (prop.computed && prop.key) visit(prop.key, prop, 'key');
          visitPatternDefaults(prop.value);
        }
      }
      return;
    }
    if (pat.type === 'ArrayPattern') {
      for (const el of pat.elements) if (el) visitPatternDefaults(el);
      return;
    }
    if (pat.type === 'RestElement') {
      visitPatternDefaults(pat.argument);
    }
  }

  function visit(node, parent, prop) {
    if (!node || typeof node !== 'object') return;

    if (node.type === 'Identifier') {
      if (parent) {
        if ((parent.type === 'MemberExpression' || parent.type === 'OptionalMemberExpression')
            && !parent.computed && prop === 'property') return;
        if ((parent.type === 'ObjectProperty' || parent.type === 'Property')
            && !parent.computed && prop === 'key' && !parent.shorthand) return;
        if ((parent.type === 'ClassMethod' || parent.type === 'ObjectMethod' || parent.type === 'MethodDefinition'
            || parent.type === 'ClassProperty' || parent.type === 'PropertyDefinition' || parent.type === 'ClassAccessorProperty')
            && !parent.computed && prop === 'key') return;
        if ((parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement')
            && prop === 'label') return;
      }
      if (node.name !== 'arguments' && !isBound(node.name)) refs.add(node.name);
      return;
    }

    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression'
        || node.type === 'ArrowFunctionExpression' || node.type === 'ClassMethod'
        || node.type === 'ObjectMethod') {
      if ((node.type === 'ClassMethod' || node.type === 'ObjectMethod') && node.computed && node.key) {
        visit(node.key, node, 'key');
      }
      const fnScope = new Set();
      if (node.id && (node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration')) {
        fnScope.add(node.id.name);
      }
      for (const param of node.params) bindPatternNames(param, fnScope);
      if (node.body?.type === 'BlockStatement') collectHoistedVars(node.body.body, fnScope);
      stack.push(fnScope);
      for (const param of node.params) visitPatternDefaults(param);
      if (node.body) visit(node.body, node, 'body');
      stack.pop();
      return;
    }

    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      if (node.superClass) visit(node.superClass, node, 'superClass');
      const clsScope = new Set();
      if (node.id) clsScope.add(node.id.name);
      stack.push(clsScope);
      if (node.body) visit(node.body, node, 'body');
      stack.pop();
      return;
    }

    if (node.type === 'BlockStatement') {
      const bScope = new Set();
      collectLexicalDecls(node.body, bScope);
      stack.push(bScope);
      for (const st of node.body) visit(st, node, 'body');
      stack.pop();
      return;
    }

    if (node.type === 'SwitchStatement') {
      if (node.discriminant) visit(node.discriminant, node, 'discriminant');
      const sScope = new Set();
      for (const c of node.cases) collectLexicalDecls(c.consequent, sScope);
      stack.push(sScope);
      for (const c of node.cases) visit(c, node, 'cases');
      stack.pop();
      return;
    }

    if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
      const fScope = new Set();
      const init = node.init || node.left;
      if (init && init.type === 'VariableDeclaration' && init.kind !== 'var') {
        for (const d of init.declarations) bindPatternNames(d.id, fScope);
      }
      stack.push(fScope);
      visitChildren(node);
      stack.pop();
      return;
    }

    if (node.type === 'CatchClause') {
      const cScope = new Set();
      if (node.param) bindPatternNames(node.param, cScope);
      stack.push(cScope);
      if (node.param) visitPatternDefaults(node.param);
      if (node.body) visit(node.body, node, 'body');
      stack.pop();
      return;
    }

    if (node.type === 'VariableDeclarator') {
      visitPatternDefaults(node.id);
      if (node.init) visit(node.init, node, 'init');
      return;
    }

    if (node.type === 'ObjectProperty' || node.type === 'Property') {
      if (node.computed && node.key) visit(node.key, node, 'key');
      if (node.value) visit(node.value, node, 'value');
      return;
    }

    if (node.type === 'ClassProperty' || node.type === 'PropertyDefinition' || node.type === 'ClassAccessorProperty') {
      if (node.computed && node.key) visit(node.key, node, 'key');
      if (node.value) visit(node.value, node, 'value');
      return;
    }

    if (node.type === 'AssignmentExpression' && parent?.type !== 'ExpressionStatement') {
      visitChildren(node);
      return;
    }

    visitChildren(node);
  }

  visit(rootNode, null, null);
  return refs;
}

/**
 * Build a whole-bundle index once per source:
 *  - `statements`: program.body
 *  - `declIndex`: Map<name, { stmtIndex, kind }>
 *  - `stmtFreeRefs`: Array<Set<string>>
 *  - `usedBy`: Map<name, Set<stmtIndex>>
 */
export function analyzeBundle(source) {
  if (source._bundleAnalysis) return source._bundleAnalysis;
  const statements = topLevel(source);
  const declIndex = new Map();
  const stmtDecls = new Array(statements.length);
  const stmtFreeRefs = new Array(statements.length);
  const usedBy = new Map();

  for (let i = 0; i < statements.length; i += 1) {
    const bindings = statementBindings(statements[i]);
    stmtDecls[i] = bindings;
    for (const b of bindings) {
      // Preserve first declaration if esbuild re-declares (unlikely at top level).
      if (!declIndex.has(b.name)) declIndex.set(b.name, { stmtIndex: i, kind: b.kind });
    }
  }

  for (let i = 0; i < statements.length; i += 1) {
    const refs = freeIdentifiers(statements[i]);
    stmtFreeRefs[i] = refs;
    for (const ref of refs) {
      let set = usedBy.get(ref);
      if (!set) { set = new Set(); usedBy.set(ref, set); }
      set.add(i);
    }
  }

  source._bundleAnalysis = { statements, declIndex, stmtDecls, stmtFreeRefs, usedBy };
  return source._bundleAnalysis;
}
