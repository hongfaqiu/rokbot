import test from 'node:test';
import assert from 'node:assert/strict';

import { computerSandBoxBindings, createSandBoxForConnection, installRemoteBoxAdapter } from '../runtime/remote-box.mjs';

class RecoveredLoopbackSandBox { constructor(options) { this.options = options; } }
class BundledLoopbackSandBox { constructor(options) { this.options = options; } }
const buildHostShellArgs = () => [];
const local = { boxId: 'local', kind: 'local', host: 'box' };

test('with the recovered core a per-box SandBox is built from the constructed Computer/Box classes', () => {
  // What installRecoveredComputer returns: `bindings` is the library's report (no class), `classes` the constructed ones.
  const computer = { bindings: ['LoopbackSandBox', 'SharedDesktopSandBox'],
    classes: { LoopbackSandBox: RecoveredLoopbackSandBox, buildHostShellArgs } };
  assert.throws(() => createSandBoxForConnection(local, computer.bindings, {}), /LoopbackSandBox binding is required/,
    'the library report alone cannot build a box: every Bot was left without a runner');
  const bindings = computerSandBoxBindings(computer, { LoopbackSandBox: BundledLoopbackSandBox }, {});
  assert.equal(bindings.LoopbackSandBox, RecoveredLoopbackSandBox);
  const box = createSandBoxForConnection(local, bindings, {});
  assert.ok(box instanceof RecoveredLoopbackSandBox);
  assert.deepEqual(box.describe(), { backend: 'local-box', boxId: 'local', kind: 'local', host: 'box', execPort: 1337 });
});

test('without the recovered core the bundled class and the original shell helpers are used', () => {
  const bindings = computerSandBoxBindings(undefined, { LoopbackSandBox: BundledLoopbackSandBox }, { buildHostShellArgs });
  assert.deepEqual(bindings, { LoopbackSandBox: BundledLoopbackSandBox, buildHostShellArgs });
  assert.ok(createSandBoxForConnection(local, bindings, {}) instanceof BundledLoopbackSandBox);
  assert.equal(computerSandBoxBindings({ bindings: [] }, {}, { LoopbackSandBox: RecoveredLoopbackSandBox }).LoopbackSandBox,
    RecoveredLoopbackSandBox, 'the original binding is the last resort');
});

class PollingBox {
  constructor({ watchdogIntervalMs = 30_000 }) { this.watchdogIntervalMs = watchdogIntervalMs; }
  readDesktopActivity() { return 'active'; }
  ensureReady() { return 'ready'; }
}

test('the Host default skips idle probes for Instabox but still checks readiness on demand', async () => {
  const bindings = { LoopbackSandBox: PollingBox, buildHostShellArgs };
  const original = { shellExecutorResource: Symbol('shell') };
  installRemoteBoxAdapter(bindings, original, { ROKBOT_BOX_HOST: '18443-demo.instabox.tech' });
  const box = bindings.createSandBox({});
  assert.equal(box.watchdogIntervalMs, 0);
  assert.equal(box.readDesktopActivity, undefined);
  assert.equal(await box.ensureReady(), 'ready');

  installRemoteBoxAdapter(bindings, original, { ROKBOT_BOX_HOST: 'notinstabox.tech' });
  const other = bindings.createSandBox({ watchdogIntervalMs: 5000 });
  assert.equal(other.watchdogIntervalMs, 5000);
  assert.equal(other.readDesktopActivity(), 'active');
});

test('per-Bot Instabox routing skips idle probes even on a custom gateway', () => {
  const bindings = { LoopbackSandBox: PollingBox, buildHostShellArgs };
  const box = createSandBoxForConnection({ kind: 'instabox', host: 'gateway.example' }, bindings, {});
  const other = createSandBoxForConnection(local, bindings, {});
  assert.equal(box.watchdogIntervalMs, 0);
  assert.equal(box.readDesktopActivity, undefined);
  assert.equal(other.watchdogIntervalMs, 30_000);
  assert.equal(other.readDesktopActivity(), 'active');
});
