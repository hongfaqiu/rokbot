// Web client integration checks for shared conversation deletion (mac/clients/desktop/conversation-delete.cjs).
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { bundleFiles, readWebIcons, webIndexHtml } from '../patchers/patch.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');

test('web bridge imports desktop/conversation-delete.js and installs RokBotConversationDelete', async () => {
  const bridge = await readFile(path.join(REPO, 'web/client/bridge.js'), 'utf8');
  assert.ok(bridge.includes("import './desktop/conversation-delete.js';"), 'bridge.js imports desktop/conversation-delete.js');
  assert.match(bridge, /RokBotConversationDelete\?\.installConversationDelete\?\.\(/, 'bridge.js installs RokBotConversationDelete');
  assert.ok(bridge.includes("gateway.command('deleteAgents', { ids }"), 'bridge.js wires deleteAgents');
});

test('web layout.js delegates mobileBack and guards sidebar clicks & long-press for conversation-delete', async () => {
  const layout = await readFile(path.join(REPO, 'web/client/layout.js'), 'utf8');
  assert.ok(layout.includes('__rokbotConversationDelete?.handleBack?.()'), 'mobileBack delegates to conversation-delete');
  assert.ok(layout.includes('rokbot-conv-select-mode'), 'layout.js guards setScreen during select mode');
  assert.ok(layout.includes('data-rokbot-conv-longpress'), 'layout.js guards setScreen after long-press');
  assert.doesNotMatch(
    layout.slice(layout.indexOf('function installLongPressContextMenu'), layout.indexOf('function installImageViewerGestures')),
    /\.sand-agents-sidebar\s+\.sand-agent-item/,
    'installLongPressContextMenu must not hijack sidebar rows owned by conversation-delete.cjs',
  );
});

test('web patcher ships conversation-delete.cjs as client/desktop/conversation-delete.js in bundleFiles', async t => {
  const patchSrc = await readFile(path.join(REPO, 'web/patchers/patch.mjs'), 'utf8');
  assert.match(patchSrc, /sharedAssets = \[[^\]]*'conversation-delete\.cjs'/, 'sharedAssets includes conversation-delete.cjs');

  const dist = await mkdtemp(path.join(tmpdir(), 'rokbot-web-conv-delete-'));
  t.after(() => rm(dist, { recursive: true, force: true }));
  await mkdir(path.join(dist, 'renderer/assets'), { recursive: true });
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; connect-src \'self\' ws: sand-media:; frame-src sand-html-preview: sand-canvas: sand-mcp-app:;" />';
  await writeFile(path.join(dist, 'renderer/index.html'), webIndexHtml(
    `<!doctype html><html><head>${csp}</head><body><div id="root"></div><script type="module" crossorigin src="./assets/index-Demo.js"></script></body></html>`,
  ));
  await writeFile(path.join(dist, 'renderer/assets/index-Demo.js'), 'export {};\n');

  const { icon, icon512 } = await readWebIcons(REPO);
  const build = { rendererVersion: '1.3.0', recommended: true, sourceAsarSha256: 'a'.repeat(64), builtAt: '2026-01-01T00:00:00.000Z' };
  const files = await bundleFiles({ dist, preload: 'module.exports = {};', vncPreload: 'module.exports = {};', icon, icon512, build });

  assert.equal(files.has('client/desktop/conversation-delete.js'), true, 'bundle includes client/desktop/conversation-delete.js');
  const expected = await readFile(path.join(REPO, 'mac/clients/desktop/conversation-delete.cjs'));
  assert.deepEqual(files.get('client/desktop/conversation-delete.js'), expected);
});

test('conversation-delete.cjs exposes globalThis.RokBotConversationDelete in browser script context', async () => {
  const src = await readFile(path.join(REPO, 'mac/clients/desktop/conversation-delete.cjs'), 'utf8');
  const sandbox = {};
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);

  assert.ok(sandbox.RokBotConversationDelete, 'globalThis.RokBotConversationDelete is defined');
  assert.equal(typeof sandbox.RokBotConversationDelete.installConversationDelete, 'function');
  assert.deepEqual(JSON.parse(JSON.stringify(sandbox.RokBotConversationDelete.normalizeIds(['a', 'b', 'a']))), ['a', 'b']);
});
