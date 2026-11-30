// Issue #100 shipped while its runtime half never reached the recipes: `PATCHERS` already carried
// `engine-generate-image.mjs`, `engine-generate-image-limiter.mjs` and `engine-runner-host.mjs`, but
// the recovered-core module spec had no such modules, so `buildReleaseReliability` never matched
// them and the generated recipes were byte-identical to the unpatched modules. The tests above only
// exercise the patch functions in isolation, so they passed while the Host shipped nothing.
//
// This reads the actual committed recipes under recipes/host/ and fails if a module whose patch
// exists is missing, or sits in the recipe without the patch applied.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';

import { PATCHERS } from '../recipes/generator/lib/reliability.mjs';

const HOST = resolve(import.meta.dirname, '..');
const RECIPES = join(HOST, 'recipes/host');
// The pinned 7891cb0 bundles every recipe is expressed against.
const SEED = process.env.ROKBOT_RECIPE_SEED || '/tmp/seed-7891cb0/original';
const SOURCE_BY_RECIPE = new Map([
  ['engine-generate-image.mjs.gbp.gz', 'sand-eval-runner.cjs'],
  ['engine-runner-host.mjs.gbp.gz', 'sand-eval-runner.cjs'],
  ['engine-generate-image-limiter.mjs.gbp.gz', 'sand-eval-runner.cjs'],
]);

/** Filename used by recipes/host/ for a `<dir>/<name>` target. */
const recipeName = target => `${target.replaceAll('/', '__')}.gbp.gz`;

/**
 * The recipe's own bytes for one target, rebuilt from its `ops` (`copy` = byte range of the pinned
 * source, `add` = literal bytes), which is the same walk `host/release/bytepatch.py` does.
 */
function recipeBytes(recipeFile) {
  let raw;
  try {
    raw = readFileSync(join(RECIPES, recipeFile));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    // Recipes first added for this fix are named without the `release-reliability__` prefix.
    raw = readFileSync(join(RECIPES, recipeFile.replace('release-reliability__', '')));
  }
  const recipe = JSON.parse(gunzipSync(raw));
  assert.equal(recipe.schema, 'rokbot-bytepatch/v1', `${recipeFile}: unexpected recipe schema`);
  const source = readFileSync(join(SEED, SOURCE_BY_RECIPE.get(recipeFile.replace('release-reliability__', '')) ?? 'sand-eval-runner.cjs'));
  const chunks = [];
  for (const op of recipe.ops) {
    if (op[0] === 'copy') chunks.push(source.subarray(op[1], op[1] + op[2]));
    else chunks.push(Buffer.from(op[1], 'base64'));
  }
  const target = Buffer.concat(chunks);
  assert.equal(createHash('sha256').update(target).digest('hex'), recipe.targetSha256, `${recipeFile}: recipe does not rebuild its own target`);
  assert.equal(target.length, recipe.targetBytes, `${recipeFile}: rebuilt length differs from targetBytes`);
  return target.toString('utf8');
}

// Every patch that has to be visible in a shipped recipe: the recovered module it edits, the text
// the patch must produce, and the text that proves it was NOT applied.
const SHIPPED = [
  {
    target: 'release-reliability/engine-generate-image.mjs',
    expect: [
      'const delivered = options2?.renderImageResult?.(result2.result.value);',
      'return delivered;',
      // The upstream artifacts-folder fallback must survive: a Host that cannot hand back the bytes
      // still writes the file the old way.
      'const artifactsFolder = requestContext?.env?.artifactsFolder;',
      'case ".avif":',
    ],
    forbid: [],
  },
  {
    target: 'release-reliability/engine-runner-host.mjs',
    expect: ['this.renderImageResult = options2.renderImageResult;', 'this.ingestGeneratedImage = options2.ingestGeneratedImage;'],
    forbid: [],
  },
  {
    target: 'release-reliability/engine-generate-image-limiter.mjs',
    expect: ['waitQueue.push(() => '],
    forbid: ['waitQueue.push(resolve19);'],
  },
];

for (const { target, expect, forbid } of SHIPPED) {
  test(`${target} carries its patch in the committed recipe`, () => {
    const text = recipeBytes(recipeName(target));
    for (const needle of expect) assert.ok(text.includes(needle), `${target}: missing patched text ${JSON.stringify(needle)}; regenerate the recipes`);
    for (const needle of forbid) assert.ok(!text.includes(needle), `${target}: still carries unpatched text ${JSON.stringify(needle)}`);
  });
}

test('the patch functions and their recipes agree', () => {
  // The recipes above were produced by buildReleaseReliability over the same PATCHERS, so a patch
  // that changes shape without a regeneration shows up as a mismatch in the tests above. This one
  // additionally guards that the patch keys themselves still exist.
  for (const { target } of SHIPPED) assert.equal(typeof PATCHERS[target.slice('release-reliability/'.length)], 'function', `${target} lost its patcher`);
});
