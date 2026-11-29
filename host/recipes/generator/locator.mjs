// Quote -> offset in the pinned original, checked against a real parser (no hand-written lexing).
//
// A quote is a contiguous excerpt of the original source. It must occur exactly once in the original
// and exactly once in the new source; both occurrences must sit in the same enclosing statement (same
// unit `// src/<module>`, same statement type, same statement text) and the parsed AST around the
// quote must have the same shape. Zero hits, several hits or a different place are errors that list
// every candidate. There is no fallback: the locator either finds exactly one place or fails.
import { parse } from '@babel/parser';

const statementsCache = new WeakMap();
const textCache = new WeakMap();

export function parseSource(source) {
  const parsed = parse(source.text, { sourceType: 'script', errorRecovery: false, plugins: [] });
  const units = [];
  for (const match of source.text.matchAll(/^\/\/ src\/(\S+)$/gm)) units.push({ offset: match.index, module: match[1] });
  Object.defineProperty(parsed, UNIT_KEY, { value: units });
  Object.defineProperty(parsed, END_OFFSET, { value: source.text.length });
  return parsed;
}

const UNIT_KEY = Symbol('units');
const END_OFFSET = Symbol('end');
const STATEMENT = Symbol('statements');

const isStatement = node => typeof node.type === 'string' && (node.type.endsWith('Statement') || node.type.endsWith('Declaration'));

/** Top-level entries of a statement container, whoever owns it (program body, module body). */
function entriesOf(node) {
  if (Array.isArray(node)) return node;
  if (node.type === 'ModuleExpression') return entriesOf(node.body);
  return node.body;
}

/**
 * Classify the program's top-level chain.
 *
 * The bundle is a sequence of top-level statements. A few of them are containers (`if (cond) { ... }`,
 * `for (...) body`, an ESM export) whose bodies are themselves built from top-level statements; a
 * statement is only ever "entered" through such a container, never through an arbitrary node's body.
 * This returns every statement with the container path that reaches it, so each statement's text is
 * exactly the source range between its start and end.
 */
function statements(parsed) {
  if (statementsCache.has(parsed)) return statementsCache.get(parsed);
  const found = [];
  const visit = (container, path) => {
    for (const statement of entriesOf(container) ?? []) {
      if (!statement || typeof statement.start !== 'number') continue;
      found.push({ statement, container: path });
      if (statement.type === 'ModuleExpression' || statement.type === 'ExportNamedDeclaration'
          || statement.type === 'ExportDefaultDeclaration' || statement.type === 'ExportAllDeclaration') {
        visit(statement, [...path, `${statement.type}@${statement.start}`]);
      } else if (statement.type === 'IfStatement' && statement.consequent) {
        visit(statement.consequent, [...path, `IfStatement@${statement.start}`]);
        if (statement.alternate) visit(statement.alternate, [...path, `IfStatement@${statement.start}.else`]);
      } else if (/^(For|ForIn|ForOf|While|DoWhile|With|Labeled)Statement$/.test(statement.type) && statement.body) {
        visit(statement.body, [...path, `${statement.type}@${statement.start}`]);
      }
    }
  };
  visit(parsed.program, []);
  found.sort((a, b) => a.statement.start - b.statement.start);
  statementsCache.set(parsed, found);
  return found;
}

export function unitOf(parsed, offset) {
  let found = { offset: 0, module: null };
  for (const unit of parsed[UNIT_KEY]) {
    if (unit.offset > offset) break;
    found = unit;
  }
  return found;
}

/** The innermost statement containing [start, end): found by walking the chain, no sorting tricks. */
export function statementAt(parsed, start, end) {
  let best = null;
  for (const entry of statements(parsed)) {
    if (entry.statement.start > start) break;
    if (entry.statement.end >= end) best = entry;
  }
  return best;
}

/** The path of node types from the statement down to the smallest node covering [start, end). */
export function nodePath(parsed, statement, start, end) {
  const path = [];
  let node = statement;
  for (;;) {
    let next = null;
    for (const key of Object.keys(node)) {
      const value = node[key];
      const candidates = Array.isArray(value) ? value : [value];
      for (const candidate of candidates) {
        if (!candidate || typeof candidate.start !== 'number') continue;
        if (candidate.start <= start && candidate.end >= end && candidate !== node) {
          if (!next || (candidate.start > next.start) || (candidate.start === next.start && candidate.end < next.end)) next = candidate;
        }
      }
    }
    if (!next) return path;
    path.push(next.type);
    node = next;
  }
}

function occurrences(text, needle) {
  if (!needle) throw new Error('empty quote');
  const found = [];
  for (let offset = text.indexOf(needle); offset >= 0; offset = text.indexOf(needle, offset + 1)) found.push(offset);
  return found;
}

function describe(parsed, offsets) {
  return offsets.slice(0, 8).map(offset => {
    const entry = statementAt(parsed, offset, offset + 1);
    return `${offset}@${unitOf(parsed, offset).module ?? '<preamble>'}:${entry?.statement.type ?? '?'}`;
  }).join(', ');
}

/**
 * A quote that starts inside one statement and runs to the start of the next (an insertion point at
 * a statement boundary) is anchored on the statement it starts in.
 */
function boundaryAt(parsed, start, end) {
  const entries = statements(parsed);
  const inside = entries.filter(entry => entry.statement.start <= start && start <= entry.statement.end);
  if (!inside.length) return null;
  return inside[inside.length - 1];
}

/** A file trailer: everything after the last statement (the bundler's license banner). */
function trailerAt(parsed, offset) {
  const entries = statements(parsed);
  const last = entries[entries.length - 1];
  if (!last || offset < last.statement.end) return null;
  return { statement: { type: 'Trailer', start: last.statement.end, end: parsed[END_OFFSET] } };
}

/** The smallest statement whose range [start, end) contains the offset (top-level chain). */
export function statementContaining(parsed, offset) {
  // The same statement may be reachable twice (inside a container and through the chain); the
  // chain visits a container's body before the container's own statement, so the last match wins.
  const matches = statements(parsed).filter(entry => entry.statement.start <= offset && entry.statement.end >= offset);
  const outer = matches.filter(entry => !matches.some(other => other !== entry && other.container.length < entry.container.length))
    .concat(matches);
  return outer.length ? outer[outer.length - 1].statement : null;
}

export function locate(oldSource, newSource, quote) {
  const oldParsed = oldSource.parsed ?? (oldSource.parsed = parseSource(oldSource));
  const newParsed = newSource.parsed ?? (newSource.parsed = parseSource(newSource));
  const oldHits = occurrences(oldSource.text, quote);
  if (oldHits.length !== 1) {
    throw new Error(`quote must occur exactly once in ${oldSource.name}: ${oldHits.length} candidates [${describe(oldParsed, oldHits)}]`);
  }
  const origin = oldHits[0];
  const end = origin + quote.length;
  const oldEntry = statementAt(oldParsed, origin, end) ?? boundaryAt(oldParsed, origin, end) ?? trailerAt(oldParsed, origin);
  if (!oldEntry) throw new Error(`quote is not inside a statement in ${oldSource.name}: ${JSON.stringify(quote.slice(0, 80))}`);
  const oldModule = unitOf(oldParsed, origin).module;
  const oldText = oldSource.text.slice(oldEntry.statement.start, oldEntry.statement.end);
  const oldPath = nodePath(oldParsed, oldEntry.statement, origin, end);
  const newHits = occurrences(newSource.text, quote);
  const same = newHits.filter(offset => {
    if (unitOf(newParsed, offset).module !== oldModule) return false;
    const entry = statementAt(newParsed, offset, offset + quote.length) ?? boundaryAt(newParsed, offset, offset + quote.length)
      ?? trailerAt(newParsed, offset);
    if (!entry || entry.statement.type !== oldEntry.statement.type) return false;
    if (newSource.text.slice(entry.statement.start, entry.statement.end) !== oldText) return false;
    return nodePath(newParsed, entry.statement, offset, offset + quote.length).join('>') === oldPath.join('>');
  });
  if (same.length !== 1) {
    const candidates = same.length ? same : newHits;
    throw new Error(`quote is ${same.length ? 'ambiguous' : 'not found'} in ${newSource.name} (${oldModule ?? '<preamble>'}): ` +
      `${candidates.length} candidates [${describe(newParsed, candidates)}]`);
  }
  return { offset: same[0], origin, quote };
}
