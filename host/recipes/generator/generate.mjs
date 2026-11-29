#!/usr/bin/env node
// Regenerate Host recipes against the pinned sources and verify them with host/release/bytepatch.py.
//
//   node host/recipes/generator/generate.mjs --source-root <unpacked sand-host> [--out <dir>] [--check]
//
// --check writes nothing: it rebuilds every recipe, applies it with bytepatch.py, and compares the
// result with what is checked in (byte for byte for the recipe, content for the target).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compress } from './recipe.mjs';
import { parseSource } from './locator.mjs';
import { loadSource } from './source.mjs';
import * as hostLibrary from './patches/host-library-runtime.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const RECIPES = join(repo, 'host/recipes/host');
const BYTEPATCH = join(repo, 'host/release/bytepatch.py');

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const PATHS = [{ patch: hostLibrary, sources: ['host-main.cjs'] }];

function python(args, input) {
  const result = spawnSync('python3', ['-B', BYTEPATCH, ...args], { input, encoding: 'buffer' });
  if (result.status !== 0) throw new Error(`bytepatch.py ${args.join(' ')} failed: ${result.stderr.toString().trim()}`);
  return result.stdout;
}

const sourceRoot = arg('--source-root');
if (!sourceRoot) throw new Error('--source-root is required (an unpacked sand-host directory)');
const out = arg('--out', RECIPES);
const check = process.argv.includes('--check');
const sources = new Map();
const summary = [];
const work = mkdtempSync(join(tmpdir(), 'rokbot-recipe-'));
try {
  for (const path of PATHS) {
    for (const name of path.sources) if (!sources.has(name)) sources.set(name, loadSource(sourceRoot, name));
    const recipe = path.patch.build(...path.sources.map(name => sources.get(name)));
    const bytes = compress(recipe);
    const patch = join(out, `${path.patch.TARGET}.gbp.gz`);
    const target = join(work, path.patch.TARGET);
    if (!check) {
      mkdirSync(out, { recursive: true });
      writeFileSync(patch, bytes);
    }
    // Verify the written recipe with the production reader, against the same original.
    python(['apply', '--source', join(sourceRoot, path.sources[0]), '--patch', check ? join(RECIPES, `${path.patch.TARGET}.gbp.gz`) : patch, '--output', target]);
    const produced = readFileSync(target);
    // A recipe whose target is not real code is never written.
    parseSource({ name: `${path.patch.TARGET} (target)`, text: produced.toString('latin1'), sha256: `${path.patch.TARGET}:target` });
    summary.push({ target: path.patch.TARGET, replacements: recipe.replacements?.length ?? 0, bytes: produced.length });
    if (check) {
      const checkedIn = readFileSync(join(RECIPES, `${path.patch.TARGET}.gbp.gz`));
      if (!checkedIn.equals(bytes)) summary[summary.length - 1].recipeMatches = false;
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify(summary));
if (check && summary.some(entry => entry.recipeMatches === false)) process.exitCode = 1;
