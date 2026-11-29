// AST helpers: every "delete this", "replace this name" or "find this declaration" is anchored on a
// node range from @babel/parser, never on text found by a regex. Regexes may only *pick* among nodes
// (e.g. "the variable declarator whose id is import_tree_sitter"); they never yield an offset.
import { unitAt } from './source.mjs';

/**
 * Walk every node of a parsed program once. `visit(node, parent)` sees nodes depth-first; `scopes` are
 * the function/class/program bodies whose bindings a replacement may rename (`var`/`function` at the
 * top level of the bundle share one script scope).
 */
export function walk(root, visit) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    visit(node);
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (let index = value.length - 1; index >= 0; index -= 1) {
          const child = value[index];
          if (child && typeof child.type === 'string') stack.push(child);
        }
      } else if (value && typeof value.type === 'string') {
        stack.push(value);
      }
    }
  }
}

/** Every identifier reference to `name` (binding positions included; the caller decides). */
export function references(source, name) {
  const found = [];
  walk(source.ast.program, node => {
    if (node.type === 'Identifier' && node.name === name) found.push(node);
    else if (node.type === 'JSXIdentifier' && node.name === name) found.push(node);
  });
  return found;
}

/** The unit (`// src/<module>`) a node sits in, or null for the bundle preamble. */
export const unitOf = (source, node) => unitAt(source.units, node.start);

/** The smallest statement-like ancestor is not tracked by `walk`; use the enclosing function instead. */
export function enclosingFunctions(source) {
  const byRange = [];
  walk(source.ast.program, node => {
    if (/Function/.test(node.type) && typeof node.start === 'number') byRange.push(node);
  });
  byRange.sort((a, b) => a.start - b.start || b.end - a.end);
  return offset => {
    let found = source.ast.program;
    for (const node of byRange) {
      if (node.start > offset) break;
      if (node.start <= offset && offset < node.end) found = node;
    }
    return found;
  };
}

/** Top-level statements of the bundle (program body), in order. */
export const topLevel = source => source.ast.program.body;

/**
 * A top-level `function` / `var` / `class` declaration by name, optionally confined to one unit. Zero
 * or several matches is an error listing every candidate, with its unit.
 */
export function declaration(source, name, { unit } = {}) {
  const found = [];
  for (const statement of topLevel(source)) {
    if (unit !== undefined && unitOf(source, statement)?.module !== unit) continue;
    if (statement.type === 'FunctionDeclaration' && statement.id?.name === name) found.push({ statement, kind: 'function' });
    if (statement.type === 'ClassDeclaration' && statement.id?.name === name) found.push({ statement, kind: 'class' });
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        if (declarator.id?.type === 'Identifier' && declarator.id.name === name) found.push({ statement, declarator, kind: 'variable' });
      }
    }
  }
  if (found.length !== 1) {
    const candidates = found.map(({ statement }) => `${statement.start}@${unitOf(source, statement)?.module ?? '<preamble>'}`).join(', ');
    throw new Error(`${source.name}: expected exactly one top-level declaration of ${name}${unit ? ` in ${unit}` : ''}, found ${found.length} [${candidates}]`);
  }
  return found[0];
}

/** A top-level variable declarator by name (zero or several is an error). */
export function variable(source, name, options) {
  const found = declaration(source, name, options);
  if (found.kind !== 'variable') throw new Error(`${source.name}: ${name} is a ${found.kind}, not a variable`);
  return found;
}

/** Names bound at the top level of the bundle's program scope. */
export function topLevelNames(source) {
  const names = new Set();
  for (const statement of topLevel(source)) {
    if ((statement.type === 'FunctionDeclaration' || statement.type === 'ClassDeclaration') && statement.id) names.add(statement.id.name);
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) patterns(declarator.id).forEach(name => names.add(name));
    }
  }
  return names;
}

/** Every identifier bound by a binding pattern (`{a, b: {c}}`, `[x]`). */
export function patterns(node, names = []) {
  if (!node) return names;
  if (node.type === 'Identifier') names.push(node.name);
  else if (node.type === 'ObjectPattern') { for (const property of node.properties) patterns(property.value ?? property.argument, names); }
  else if (node.type === 'ArrayPattern') { for (const element of node.elements) patterns(element, names); }
  else if (node.type === 'AssignmentPattern') patterns(node.left, names);
  else if (node.type === 'RestElement') patterns(node.argument, names);
  return names;
}

/** Source text of a node, as latin1. */
export const textOf = (source, node) => source.text.slice(node.start, node.end);
