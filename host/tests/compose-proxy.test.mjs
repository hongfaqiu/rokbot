import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const releaseDir = join(resolve(__dirname, '..'), 'release');

// Every compose path the Host is deployed through must hand the operator's proxy to the containers.
// A Linux Docker container does not see the desktop's TUN, so without this an Instabox or model
// provider call from inside the Host resolves to a fake-ip address and fails with ECONNRESET.
const COMPOSE_FILES = ['compose.yaml', 'compose.host.yaml', 'docker-compose.images.yml'];

const PROXY_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'NODE_USE_ENV_PROXY'];

function hasDockerCompose() {
  return spawnSync('docker', ['compose', 'version'], { encoding: 'utf8', timeout: 10_000 }).status === 0;
}

for (const file of COMPOSE_FILES) {
  test(`${file} passes an operator proxy into the containers`, async () => {
    const source = await readFile(join(releaseDir, file), 'utf8');
    assert.match(source, /x-proxy-environment:\s*&proxy-environment/, `${file} must define the shared proxy block`);
    const anchors = source.match(/<<:\s*\*proxy-environment/g) ?? [];
    assert.ok(anchors.length >= 1, `${file} must merge the proxy block into a service`);
    if (file !== 'compose.host.yaml') {
      assert.ok(anchors.length >= 2, `${file} runs a box beside the Host, so both services need the proxy`);
    }
  });
}

test('the proxy block covers Node fetch and the host gateway alias', async () => {
  for (const file of ['compose.yaml', 'compose.host.yaml']) {
    const source = await readFile(join(releaseDir, file), 'utf8');
    const block = source.slice(source.indexOf('x-proxy-environment'), source.indexOf('services:'));
    for (const key of PROXY_KEYS) {
      assert.match(block, new RegExp(`${key}:\\s*\\$\\{`), `${file} proxy block must forward ${key}`);
    }
    // host.docker.internal is the only name that reaches a proxy listening on the operator's desktop.
    assert.match(source, /host\.docker\.internal:host-gateway/, `${file} must map host.docker.internal`);
  }
});

test('compose renders the proxy it is given', { skip: !hasDockerCompose() && 'docker compose is not installed' }, async () => {
  const env = { ...process.env, HTTP_PROXY: '', HTTPS_PROXY: 'http://host.docker.internal:7897', PATH: process.env.PATH };
  delete env.http_proxy; delete env.https_proxy;
  for (const file of ['compose.yaml', 'compose.host.yaml']) {
    const result = spawnSync('docker', ['compose', '-f', join(releaseDir, file), 'config'], { encoding: 'utf8', timeout: 60_000, env });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /HTTPS_PROXY: http:\/\/host\.docker\.internal:7897/);
    assert.match(result.stdout, /NODE_USE_ENV_PROXY: "1"/);
  }
});
