#!/usr/bin/env node
// host-main.cjs -> host-library.cjs, regenerated against the pinned sources and proven.
//
//   node pipelines/host-library.mjs --source-root /tmp/seed-7891cb0/original [--out out] [--target out/host-library.cjs]
//
// parse once (rules read the AST) -> edits in ORIGINAL coordinates -> assemble with THE loop -> plan B
// rebuild, refuse on any difference -> plan C re-parse + per-edit checks -> write the recipe -> prove
// it with the production reader (bytepatch.py apply) -> replay its plan alone (bytepatch.py repin) ->
// region report next to the original.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble, describeDifference, firstDifference, rebuild } from '../lib/assemble.mjs';
import { verify } from '../lib/assemble.mjs';
import { HOST_LIBRARY } from '../lib/host-library.mjs';
import { compress, recipeFor } from '../lib/recipe.mjs';
import { loadSource, sha256 } from '../lib/source.mjs';
import { regionDiff } from '../lib/diff.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const generator = resolve(here, '..');               // host/recipes/generator
void generator;
const host = resolve(here, '../../..');               // host/recipes/generator/pipelines -> host
const repo = resolve(host, '../..');                 // the repository
const BYTEPATCH = join(host, 'release/bytepatch.py');
export const RECIPES = join(host, 'recipes/host');

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

/** Does a plain `require` of a produced file work? (The library must load, not just parse.) */
export function loadCard(sourceRoot, file) {
  const script = `const Module = require('node:module'); const m = new Module(${JSON.stringify(file)}, null); m.filename = ${JSON.stringify(file)}; m.paths = Module._nodeModulePaths(require('node:path').dirname(${JSON.stringify(file)})); try { m.load(${JSON.stringify(file)}); console.log(JSON.stringify({ exports: Object.keys(m.exports).length })); } catch (error) { console.log(JSON.stringify({ error: String(error && error.message) })); }`;
  const plain = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 300_000 });
  const deep = spawnSync(process.execPath, ['--stack-size=4000', '-e', script], { encoding: 'utf8', timeout: 300_000 });
  const read = run => { try { return JSON.parse(run.stdout.trim().split('\n').pop()); } catch { return { error: run.stderr.trim().split('\n').slice(-1)[0] || 'no output' }; } };
  return { default: read(plain), deepStack: read(deep) };
}

export function python(args) {
  const result = spawnSync('python3', ['-B', BYTEPATCH, ...args], { encoding: 'utf8', timeout: 600_000 });
  if (result.status !== 0) throw new Error(`bytepatch.py ${args.join(' ')}\n  ${result.stderr.trim().split('\n').slice(-1)}`);
  return result.stdout;
}

/** Generate one target: plans A, B and C all have to agree before a recipe exists. */
export function generate({ sourceRoot, rule = HOST_LIBRARY }) {
  const started = Date.now();
  const source = loadSource(join(sourceRoot, rule.source));
  const parseMs = Date.now() - started;
  const { edits, pure } = rule.edits(source);
  const tail = Buffer.from(rule.tail(source), 'latin1');
  const { ordered, target } = assemble(source, edits, tail);
  if (process.env.ROKBOT_DUMP_TARGET) {
    writeFileSync(process.env.ROKBOT_DUMP_TARGET, target);
    console.error('DUMP first pure', JSON.stringify(target.subarray(ordered[3].start, ordered[3].start + 8).toString('latin1')));
  }
  const rebuilt = rebuild(source, ordered, tail);
  const difference = firstDifference(target, rebuilt);
  if (difference >= 0) throw new Error(`plan A and plan B disagree: ${describeDifference(target, rebuilt, difference)}`);
  verify(source, ordered, target, { name: `${rule.target} (plans A/B agree)`, rules: [rule] });
  const recipe = recipeFor(source, ordered, tail, target);
  const grown = ordered.filter(edit => edit.end > edit.start && edit.payload.length !== edit.end - edit.start);
  return { source, recipe, target, report: {
    target: rule.target, sourceBytes: source.bytes.length, targetBytes: target.length, edits: ordered.length,
    pureNeutralised: pure, grownOrShrunk: grown.length, parseMs, totalMs: Date.now() - started,
    sourceSha256: source.sha256, targetSha256: sha256(target), regions: regionDiff(source, target),
  } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const sourceRoot = arg('--source-root');
  if (!sourceRoot) throw new Error('--source-root is required (an unpacked sand-host directory)');
  const out = arg('--out', RECIPES);
  const work = mkdtempSync(join(tmpdir(), 'rokbot-gen-'));
  try {
    const result = generate({ sourceRoot });
    mkdirSync(out, { recursive: true });
    const recipePath = join(out, `${HOST_LIBRARY.target}.gbp.gz`);
    writeFileSync(recipePath, compress(result.recipe));

    // The production reader replays the written recipe against the same original ...
    const applied = join(work, 'applied.cjs');
    python(['apply', '--source', join(sourceRoot, HOST_LIBRARY.source), '--patch', recipePath, '--output', applied]);
    result.report.apply = { matches: sha256(readFileSync(applied)) === result.report.targetSha256 };
    // ... and the plan alone rebuilds the same bytes (no ops, no target bytes in the input).
    const planPath = join(work, 'plan.json');
    writeFileSync(planPath, JSON.stringify({ schema: 'rokbot-bytepatch/v1', sourceSha256: result.report.sourceSha256, plan: result.recipe.plan }));
    const repinnedPath = join(work, 'repinned.gbp.gz');
    python(['repin', '--source', join(sourceRoot, HOST_LIBRARY.source), '--plan', planPath, '--output', repinnedPath]);
    const repinned = join(work, 'repinned.cjs');
    python(['apply', '--source', join(sourceRoot, HOST_LIBRARY.source), '--patch', repinnedPath, '--output', repinned]);
    result.report.repin = { matches: sha256(readFileSync(repinned)) === result.report.targetSha256 };
    // Load card: a produced library must `require` cleanly, not merely parse.
    result.report.load = loadCard(sourceRoot, applied);
    const targetPath = arg('--target', join(here, '../out', HOST_LIBRARY.target));
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, result.target);
    result.report.wrote = [recipePath, targetPath];
    writeFileSync(join(out, 'host-library-report.json'), JSON.stringify(result.report, null, 2) + '\n');
    console.log(JSON.stringify(result.report, null, 2));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
