// Region reports for the review: each key site of the target next to the original it came from.
import { parseText } from './source.mjs';

const REGIONS = [
  ['header', text => text.slice(0, 1), 1],
];

/** Where every anchor lives in both files: the six requires, the directive, the boot call, the trailer. */
export function regionDiff(source, targetBytes) {
  const text = targetBytes.toString('latin1');
  const report = {};
  const at = (haystack, needle) => (haystack.match(needle)?.index ?? -1);
  report.firstLine = text.slice(0, 64);
  report.optionalRequires = ['import_piscina', 'import_piscina2', 'import_tree_sitter', 'import_tree_sitter2', 'import_tree_sitter_bash', 'import_tree_sitter_bash2']
    .map(name => ({ name, original: source.text.match(new RegExp(`var ${name} = ([^;]+);`))?.[1] ?? null, produced: text.match(new RegExp(`var ${name} = ([^;]+);`))?.[1] ?? null }));
  report.useStrictProduced = /^["']use strict["'];?$/m.test(text);
  report.bootCallsProduced = (text.match(/\bbootSandHost\(runHostMain\)/g) ?? []).length;
  report.runHostMainProduced = /^function runHostMain\(/m.test(text);
  report.licenseProduced = at(text, /\/\*! Bundled license information:/);
  report.pureProduced = (text.match(/\/\* @__PURE__ \*\//g) ?? []).length;
  report.exportsAt = at(text, /^module\.exports = \{/m);
  const ast = parseText(text);
  report.statements = ast.program.body.length;
  report.trailingBytes = text.length - (ast.program.body.at(-1)?.end ?? 0);
  report.headerLines = text.split('\n', 42).join('\n');
  return report;
}
