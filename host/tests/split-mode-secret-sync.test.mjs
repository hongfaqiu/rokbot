import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { createExecutionGateway } from '../deploy/execution-gateway.mjs';
import { executionGatewayBaseUrl } from '../runtime/remote-box.mjs';

const HOST_DIR = resolve(import.meta.dirname, '..');
const token = 'g'.repeat(40);
const boxToken = 'b'.repeat(40);

test('executionGatewayBaseUrl keeps local mode on the daemon port', () => {
  assert.equal(
    executionGatewayBaseUrl({ host: '127.0.0.1', port: 1337 }, {}),
    'http://127.0.0.1:1337',
  );
  assert.equal(
    executionGatewayBaseUrl({ host: '127.0.0.1', port: 14003 }, {}),
    'http://127.0.0.1:14003',
  );
});

test('executionGatewayBaseUrl maps split-mode daemons onto gateway paths', () => {
  const env = { ROKBOT_EXECUTION_URL: 'https://gateway.example:18443/' };
  assert.equal(executionGatewayBaseUrl({ host: 'box', port: 1337 }, env), 'https://gateway.example:18443/exec');
  assert.equal(executionGatewayBaseUrl({ host: 'box', port: 1339 }, env), 'https://gateway.example:18443/windows');
  assert.equal(executionGatewayBaseUrl({ host: 'box', port: 14002 }, env), 'https://gateway.example:18443/exec-fork/2');
  assert.equal(executionGatewayBaseUrl({ host: 'box', port: 14017 }, env), 'https://gateway.example:18443/exec-fork/17');
});

test('executionGatewayBaseUrl accepts the GROKBOT_EXECUTION_URL fallback', () => {
  const env = { GROKBOT_EXECUTION_URL: 'http://gateway:8443' };
  assert.equal(executionGatewayBaseUrl({ host: 'box', port: 14000 }, env), 'http://gateway:8443/exec-fork/0');
});

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => resolve(server.address()));
    server.once('error', reject);
  });
}

test('the execution gateway proxies /exec-fork/<n> to the in-box fork daemon', async () => {
  const hits = [];
  const fork = http.createServer((request, response) => {
    hits.push([request.method, request.url, request.headers.authorization]);
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('fork-ok');
  });
  // The in-box path always targets 14000 + window index. Bind that port for this test, or skip if busy.
  const index = 2;
  const forkPort = 14000 + index;
  await new Promise((resolve, reject) => {
    fork.listen(forkPort, '127.0.0.1', resolve);
    fork.once('error', reject);
  }).catch((error) => {
    if (error && error.code === 'EADDRINUSE') {
      const skip = new Error(`port ${forkPort} already in use`);
      skip.code = 'EADDRINUSE';
      throw skip;
    }
    throw error;
  });
  const gateway = createExecutionGateway({ token, boxHost: '127.0.0.1', boxToken, ports: { exec: 1, windows: 1, desktop: 1, fork: 1 } });
  const address = await gateway.start(0, '127.0.0.1');
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/exec-fork/${index}/agent.v1.ControlService/Ping`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'fork-ok');
    assert.deepEqual(hits, [['GET', '/agent.v1.ControlService/Ping', `Bearer ${boxToken}`]]);
    const missing = await fetch(`http://127.0.0.1:${address.port}/exec-fork/999/health`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(missing.status, 404);
  } finally {
    await gateway.close();
    await new Promise((resolve) => fork.close(resolve));
  }
});

test('split-mode compose ships a fork-proxy sidecar on the box network namespace', async () => {
  const compose = await readFile(resolve(HOST_DIR, 'release/compose.execution.yaml'), 'utf8');
  assert.match(compose, /^  fork-proxy:\n/m);
  assert.match(compose, /network_mode: service:box/);
  assert.match(compose, /ROKBOT_NODE_PORT: "18450"/);
  assert.match(compose, /ROKBOT_BOX_HOST: 127\.0\.0\.1/);
  // ci/check-inputs.mjs splits on this heading to pin the box platform.
  assert.match(compose, /\n  box:\n/);
});

test('prepareHostReliability patches the secrets apply loop and fork-window transport, not migration allowlists', async () => {
  const source = await readFile(resolve(HOST_DIR, 'runtime/reliability/prepare.mjs'), 'utf8');
  assert.match(source, /patchBoxSecretsApplyLoop/);
  assert.match(source, /this\.needsReapply/);
  assert.match(source, /\/exec-fork\//);
  assert.match(source, /patchListBoundForkWindows/);
  assert.doesNotMatch(source, /importLocalMigrationBot/);
  assert.doesNotMatch(source, /allowLocalMigrationGatewayMethods/);
});
