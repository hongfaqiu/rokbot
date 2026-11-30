// Issue #83: "Migrate from Grok Bot" import failed at the Host gateway with
// `unknown gateway method: importLocalMigrationBot`.
//
// The recovered host bundle registers the migration methods in
// host/runtime/migrate-import.mjs and host/server/migrate.mjs calls them, but they are not part of
// the upstream pinned 7891cb0 `GATEWAY_METHOD_DECLARATIONS`. The reliable overlay
// (host/recipes/generator/lib/reliability.mjs, label `reliable:gateway-methods`) is what adds extra
// gateway methods, and `isSandGatewayMethod(name) === isKeyOf(GATEWAY_METHOD_DECLARATIONS, name)`
// decides whether routeCommand answers or 404s. So the allowlist has to carry both migration
// methods, in the generator payload AND in the regenerated recipe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';

const HOST = resolve(import.meta.dirname, '..');
const RECIPE = join(HOST, 'recipes/host/release-reliability__host-library-reliable.cjs.gbp.gz');
const GENERATOR = join(HOST, 'recipes/generator/lib/reliability.mjs');

const MIGRATION_METHODS = ['importLocalMigrationBot', 'importLocalMigrationUserMemory'];

/** Every payload text the recipe appends to the original bundle, in op order. */
function addedTexts() {
  const recipe = JSON.parse(gunzipSync(readFileSync(RECIPE)));
  assert.equal(recipe.schema, 'rokbot-bytepatch/v1', 'unexpected recipe schema');
  return recipe.ops
    .filter(op => op[0] === 'add')
    .map(op => Buffer.from(op[1], 'base64').toString('latin1'));
}

/** The `, ... newName: { schema: ... }` text the overlay appends to GATEWAY_METHOD_DECLARATIONS. */
function gatewayPayload() {
  const found = addedTexts().filter(text => text.includes('reliable') === false && text.includes('importLocalSharedBot') && text.includes('localApplicationRpc'));
  assert.equal(found.length, 1, 'expected exactly one gateway-methods payload in the reliable recipe');
  return found[0];
}

/** The method names the payload adds to the declarations object. */
function declaredMethods(payload) {
  return [...payload.matchAll(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:\s*\{\s*schema:/g)].map(m => m[2]);
}

// A faithful reduction of the bundle: an object literal whose keys are the gateway methods, the
// same `isKeyOf` (own-enumerable lookup) and the same routeCommand decision (404 vs. dispatch).
function gatewayHarness(payload) {
  const declarations = { ...{ localApplicationRpc: {}, importLocalSharedBot: {} } };
  for (const name of declaredMethods(payload)) declarations[name] = { schema: {} };
  const isSandGatewayMethod = name => Object.prototype.hasOwnProperty.call(declarations, name);
  const route = method => isSandGatewayMethod(method) ? { status: 200 } : { status: 404, message: `unknown gateway method: ${method}` };
  return { declarations, isSandGatewayMethod, route };
}

test('reliable recipe allowlists both migration gateway methods', () => {
  const methods = declaredMethods(gatewayPayload());
  for (const name of MIGRATION_METHODS) assert.ok(methods.includes(name), `${name} missing from GATEWAY_METHOD_DECLARATIONS overlay`);
  // The pre-existing overlay entries must not be dropped by accident.
  assert.ok(methods.includes('localApplicationRpc'));
  assert.ok(methods.includes('importLocalSharedBot'));
});

test('generator payload and regenerated recipe agree', () => {
  const source = readFileSync(GENERATOR, 'utf8');
  for (const name of MIGRATION_METHODS) {
    assert.ok(source.includes(`${name}: { schema:`), `generator payload is missing ${name}; regenerate the recipe after adding it`);
  }
  const payload = gatewayPayload();
  for (const name of MIGRATION_METHODS) assert.ok(payload.includes(`${name}: { schema:`), `recipe is stale: regenerate host-library-reliable.cjs.gbp.gz`);
});

test('migration imports no longer 404 at the gateway', () => {
  const { route } = gatewayHarness(gatewayPayload());
  for (const name of MIGRATION_METHODS) {
    assert.deepEqual(route(name), { status: 200 }, `${name} still routes to unknown gateway method`);
  }
  // Regression guard: an undeclared method must still be rejected, so the harness proves the 404
  // path is real and not just "everything returns 200".
  assert.equal(route('notARealGatewayMethod').status, 404);
});

test('the migration methods the host actually registers are the ones allowlisted', () => {
  // Keep the allowlist honest: whatever migrate-import.mjs exports must be declared above.
  const registered = readFileSync(join(HOST, 'runtime/migrate-import.mjs'), 'utf8');
  const exported = [...registered.matchAll(/^\s{4}(import[A-Za-z]+):\s*args\s*=>/gm)].map(m => m[1]);
  assert.deepEqual(exported.sort(), [...MIGRATION_METHODS].sort(), 'migrate-import.mjs registered method set drifted from the allowlist');
});
