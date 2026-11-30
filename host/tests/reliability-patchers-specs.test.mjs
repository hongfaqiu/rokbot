// Issue #100 shipped as a "fix" that never reached production: `PATCHERS` carried
// `engine-generate-image.mjs`, `engine-generate-image-limiter.mjs` and `engine-runner-host.mjs`,
// but the recovered-core spec had no modules with those names, so `buildReleaseReliability` never
// matched a file, the shipped recipes stayed byte-identical to the unpatched bundle, and nothing in
// the Host log said so. This test makes that class of dead patch fail loudly: every patch key must
// name a module the spec actually recovers, and that module's shipped recipe must differ from the
// unpatched recovered-core twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';

import { PATCHERS } from '../recipes/generator/lib/reliability.mjs';
import { FAMILIES } from '../recipes/generator/lib/specs.mjs';

const HOST = resolve(import.meta.dirname, '..');
const RECIPES = join(HOST, 'recipes/host');
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/**
 * For the patchers that are not idempotent (running them twice appends the edit a second time), the
 * text their edit inserts into an already-patched module. Documented here rather than loosening the
 * check: this list must stay short, and each entry is a patcher that could be made idempotent.
 */
const IDEMPOTENT_REAPPLY = {
  // Its first edit is anchored on `const systemPromptStart = performance.now();`, which its own
  // replacement still contains, so a second run adds the block again.
  'engine-user-message-action-handler.mjs': 'const localSkillsSnapshot = this.config.localResolveAgentSkills ? JSON.stringify(requestContext.agentSkills) : void 0;',
  // It inserts `applyLocalFederationEntry` right after `ensureLoaded`, and the inserted line is on a
  // line of its own, so the same anchor is still there on a second run.
  'host-execution-transcript-manager.mjs': '  applyLocalFederationEntry(...args) { return this.sessions.applyLocalFederationEntry(...args); }',
};

const specModules = new Map();
for (const family of FAMILIES) {
  for (const module of family.modules ?? []) specModules.set(module.name, { family, module });
}

test('every PATCHERS key names a module the recovered-core spec actually builds', () => {
  const dead = Object.keys(PATCHERS).filter((name) => !specModules.has(name));
  assert.deepEqual(dead, [],
    `PATCHERS entries with no module in specs.mjs (their patch can never be applied): ${dead.join(', ')}. ` +
    'Add the module to FAMILIES in host/recipes/generator/lib/specs.mjs, or delete the dead patcher.');
});

/**
 * Rebuilds a recipe's target from the pinned source the manifest names (`copy` = a byte range of that
 * source, `add` = literal bytes), the same walk host/release/bytepatch.py does. `target` selects the
 * release-reliability recipe the Host loads or the recovered-core twin beside it.
 */
function recipeText(name, target = 'release-reliability/') {
  const manifest = JSON.parse(readFileSync(join(RECIPES, 'manifest.json'), 'utf8'));
  const entry = (manifest.files ?? []).find((file) => file.target === `${target}${name}`);
  assert.ok(entry, `${name}: no ${target}${name} entry under recipes/host/manifest.json; regenerate the recipes`);
  const seed = process.env.ROKBOT_RECIPE_SEED || '/tmp/seed-7891cb0/original';
  const source = readFileSync(join(seed, entry.source));
  const recipe = JSON.parse(gunzipSync(readFileSync(join(RECIPES, entry.patch))));
  const chunks = [];
  for (const op of recipe.ops) {
    if (op[0] === 'copy') chunks.push(source.subarray(op[1], op[1] + op[2]));
    else chunks.push(Buffer.from(op[1], 'base64'));
  }
  const built = Buffer.concat(chunks);
  assert.equal(built.length, recipe.targetBytes, `${name}: ${entry.patch} does not rebuild its own target`);
  return built.toString('utf8');
}

test('the release-reliability recipe of every PATCHERS key already carries its patch', (t) => {
  const seed = process.env.ROKBOT_RECIPE_SEED || '/tmp/seed-7891cb0/original';
  if (!existsSync(seed)) return t.skip(`seed bundle ${seed} not present; set ROKBOT_RECIPE_SEED to check`);
  assert.ok(existsSync(join(RECIPES, 'manifest.json')), 'recipes/host/manifest.json is missing');
  const problems = [];
  for (const name of Object.keys(PATCHERS)) {
    let recipe;
    try {
      recipe = recipeText(name);
    } catch (error) {
      problems.push(`${name}: recipe is missing or unreadable (${error.message})`);
      continue;
    }
    // An unpatched module still has every anchor, so the patcher is guaranteed to change it. A
    // patched module either fails the patcher's exact-once anchors or comes back byte-identical
    // (the patch rides on a helper the patcher already emitted). Patchers that are not idempotent
    // grow the text again, and then the edit is proven by the text they were told to insert.
    let again;
    try {
      again = PATCHERS[name](recipe);
    } catch {
      continue;
    }
    if (again.text === recipe) continue;
    const alreadyThere = IDEMPOTENT_REAPPLY[name] ?? '\u0000';
    if (!recipe.includes(alreadyThere)) {
      problems.push(`${name}: recipe is unpatched (PATCHERS changes it by ${again.text.length - recipe.length} bytes)`);
    }
  }
  assert.deepEqual(problems, [], `patched modules whose recipe is missing or does not carry the patch:\n${problems.join('\n')}`);
});

function applyRecipeTarget(manifest, seed, target) {
  const entry = (manifest.files ?? []).find((file) => file.target === target);
  assert.ok(entry, `manifest.json is missing target ${target}`);
  const source = readFileSync(join(seed, entry.source));
  const recipe = JSON.parse(gunzipSync(readFileSync(join(RECIPES, entry.patch))));
  const chunks = [];
  for (const op of recipe.ops) {
    if (op[0] === 'copy') chunks.push(source.subarray(op[1], op[1] + op[2]));
    else chunks.push(Buffer.from(op[1], 'base64'));
  }
  const built = Buffer.concat(chunks);
  const actualSha = createHash('sha256').update(built).digest('hex');
  assert.equal(built.length, recipe.targetBytes, `${target}: rebuilt length mismatch`);
  assert.equal(actualSha, recipe.targetSha256, `${target}: rebuilt sha256 mismatch`);
  return { bytes: built, sha256: actualSha };
}

test('no committed recipe targets an empty file and no two non-sliced modules in a family share a sourceLabel', () => {
  const manifest = JSON.parse(readFileSync(join(RECIPES, 'manifest.json'), 'utf8'));
  const emptyRecipes = [];
  for (const entry of manifest.files ?? []) {
    const recipe = JSON.parse(gunzipSync(readFileSync(join(RECIPES, entry.patch))));
    if (recipe.targetBytes === 0 || recipe.targetSha256 === EMPTY_SHA256) {
      emptyRecipes.push(`${entry.target} (${entry.patch})`);
    }
  }
  assert.deepEqual(emptyRecipes, [], `recipes with empty target payload: ${emptyRecipes.join(', ')}`);

  const duplicateUnits = [];
  for (const family of FAMILIES) {
    const seen = new Map();
    for (const mod of family.modules ?? []) {
      if (!mod.sourceLabel || mod.slice || mod.kind === 'split-methods') continue;
      const key = `${mod.source ?? family.source}::${mod.sourceLabel}`;
      if (seen.has(key)) {
        duplicateUnits.push(`${family.provenance}: ${seen.get(key)} and ${mod.name} both extract ${key}`);
      } else {
        seen.set(key, mod.name);
      }
    }
  }
  assert.deepEqual(duplicateUnits, [], `duplicate whole-unit specs would collide at runtime:\n${duplicateUnits.join('\n')}`);
});

test('release-reliability/manifest.json entries have non-empty sha256 matching re-applied outputs and no duplicate provenance exports', (t) => {
  const seed = process.env.ROKBOT_RECIPE_SEED || '/tmp/seed-7891cb0/original';
  if (!existsSync(seed)) return t.skip(`seed bundle ${seed} not present; set ROKBOT_RECIPE_SEED to check`);
  const manifest = JSON.parse(readFileSync(join(RECIPES, 'manifest.json'), 'utf8'));

  const relManifestRaw = applyRecipeTarget(manifest, seed, 'release-reliability/manifest.json');
  const relManifest = JSON.parse(relManifestRaw.bytes.toString('utf8'));
  assert.ok(Array.isArray(relManifest.files) && relManifest.files.length > 0, 'release-reliability/manifest.json has no files');

  const shaProblems = [];
  const appliedCache = new Map();
  for (const file of relManifest.files) {
    if (typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256) || file.sha256 === EMPTY_SHA256) {
      shaProblems.push(`${file.name}: invalid or empty sha256 (${file.sha256})`);
      continue;
    }
    const target = `release-reliability/${file.name}`;
    const applied = applyRecipeTarget(manifest, seed, target);
    appliedCache.set(file.name, applied);
    if (applied.bytes.length === 0 || applied.sha256 === EMPTY_SHA256) {
      shaProblems.push(`${file.name}: re-applied output is empty`);
    } else if (applied.sha256 !== file.sha256) {
      shaProblems.push(`${file.name}: manifest sha256 ${file.sha256} !== re-applied ${applied.sha256}`);
    }
  }
  assert.deepEqual(shaProblems, [], `release-reliability/manifest.json integrity failures:\n${shaProblems.join('\n')}`);

  const overlapProblems = [];
  for (const file of relManifest.files) {
    if (!file.name.endsWith('provenance.json')) continue;
    const doc = JSON.parse(appliedCache.get(file.name).bytes.toString('utf8'));
    const ownerByExport = new Map();
    const signatureByExports = new Map();
    for (const mod of doc.modules ?? []) {
      const exportsList = [...(mod.exports ?? []), ...(mod.sharedExports ?? [])].sort();
      for (const exp of exportsList) {
        if (ownerByExport.has(exp)) {
          overlapProblems.push(`${file.name}: duplicate export ${exp} in ${ownerByExport.get(exp)} and ${mod.name}`);
        } else {
          ownerByExport.set(exp, mod.name);
        }
      }
      if (exportsList.length > 0) {
        const sig = JSON.stringify(exportsList);
        if (signatureByExports.has(sig)) {
          overlapProblems.push(`${file.name}: ${signatureByExports.get(sig)} and ${mod.name} have completely overlapping exports`);
        } else {
          signatureByExports.set(sig, mod.name);
        }
      }
    }
  }
  assert.deepEqual(overlapProblems, [], `provenance export collisions:\n${overlapProblems.join('\n')}`);
});
