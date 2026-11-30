import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { proxyHttp } from '../server/proxy.mjs';

// Issue #84: a desktop with 25+ bots times out on `rokbot-local:group-list-agents` because
// listAgents inlines each bot's avatarDataUrl (~500KB, ~17MB for 37 bots). The Host answers the
// slim shape (~90KB) to a request carrying x-sand-slim-avatars: 1. The self-hosted proxy now asks
// for that shape on /api/listAgents only. These tests pin the proxy half of that contract.

function listen(server) {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    resolve(new URL(`http://127.0.0.1:${server.address().port}`));
  }));
}
const closeServer = server => new Promise(resolve => server.close(() => resolve()));

// A proxy in front of a canned upstream that records the headers it actually received.
async function fakeUpstream(t) {
  const seen = [];
  const upstream = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('[]');
  });
  const url = await listen(upstream);
  t.after(() => closeServer(upstream));
  return { url, seen };
}

async function runProxy(t, upstreamUrl, { path, extraHeaders, requestHeaders = {} }) {
  const proxy = http.createServer((req, res) => {
    proxyHttp(req, res, { target: upstreamUrl, path, token: 'internal-token', extraHeaders });
  });
  const url = await listen(proxy);
  t.after(() => closeServer(proxy));
  const response = await fetch(new URL(path, url), { method: 'POST', headers: requestHeaders, body: '{}' });
  await response.arrayBuffer();
  return response;
}

test('proxyHttp forwards extraHeaders to the upstream request', async t => {
  const { url, seen } = await fakeUpstream(t);
  await runProxy(t, url, { path: '/api/listAgents', extraHeaders: { 'x-sand-slim-avatars': '1' } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers['x-sand-slim-avatars'], '1');
});

test('proxyHttp adds no slim header without extraHeaders (other /api/* paths stay full)', async t => {
  const { url, seen } = await fakeUpstream(t);
  await runProxy(t, url, { path: '/api/getAgents' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers['x-sand-slim-avatars'], undefined);
});

test('extraHeaders cannot override the proxy-owned host/encoding/authorization headers', async t => {
  const { url, seen } = await fakeUpstream(t);
  await runProxy(t, url, {
    path: '/api/listAgents',
    extraHeaders: {
      'x-sand-slim-avatars': '1',
      host: 'evil.example',
      'accept-encoding': 'gzip, br',
      authorization: 'Bearer device-supplied',
      'content-type': 'text/plain',
    },
  });
  const headers = seen[0].headers;
  // The slim hint lands.
  assert.equal(headers['x-sand-slim-avatars'], '1');
  // The upstream host is the target, not what the extra header asked for.
  assert.equal(headers.host, `127.0.0.1:${url.port}`);
  // The proxy keeps accept-encoding: identity (gzip is still off upstream; a conservative choice
  // documented in the PR) rather than letting the caller re-enable it.
  assert.equal(headers['accept-encoding'], 'identity');
  // The internal token wins over a device-supplied Authorization.
  assert.equal(headers.authorization, 'Bearer internal-token');
  // Non-reserved headers are passed through untouched.
  assert.equal(headers['content-type'], 'text/plain');
});

test('proxyHttp does not forward a caller x-sand-slim-avatars to paths that are not listAgents', async t => {
  // A client cannot smuggle the slim header into another path: only the route passes it.
  const { url, seen } = await fakeUpstream(t);
  await runProxy(t, url, { path: '/api/getAgent' });
  assert.equal(seen[0].headers['x-sand-slim-avatars'], undefined);
});

const dependencies = existsSync(new URL('../server/node_modules/ws/package.json', import.meta.url));

test('self-host server: /api/listAgents asks upstream for slim avatars, other /api/* does not', { skip: !dependencies && 'run npm ci --prefix host/server' }, async t => {
  const { createSelfHostServer } = await import('../server/index.mjs');
  const coreCalls = [];
  const core = http.createServer((req, res) => {
    coreCalls.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('[]');
  });
  await new Promise(resolve => core.listen(0, '127.0.0.1', resolve));
  const coreUrl = `http://127.0.0.1:${core.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-slim-avatars-'));
  const host = await createSelfHostServer({ dataDir: dir, hostUrl: coreUrl, vncUrl: coreUrl, forkVncUrl: coreUrl,
    internalToken: 'c'.repeat(40) });
  await host.start(0, '127.0.0.1');
  t.after(async () => {
    await host.close();
    await new Promise(resolve => core.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${host.server.address().port}`;
  await host.auth.setup(host.auth.setupKey, 'AdminPass123');
  const { token } = await host.auth.pair({ password: 'AdminPass123', deviceName: 'Desktop', platform: 'desktop', clientKind: 'mac' });
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };

  const list = await fetch(`${origin}/api/listAgents`, { method: 'POST', headers, body: '{}' });
  assert.equal(list.status, 200);
  await list.arrayBuffer();

  const other = await fetch(`${origin}/api/getAgents`, { method: 'POST', headers, body: '{}' });
  assert.equal(other.status, 200);
  await other.arrayBuffer();

  const listCall = coreCalls.find(call => call.url === '/api/listAgents');
  const otherCall = coreCalls.find(call => call.url === '/api/getAgents');
  assert.ok(listCall, 'listAgents reached upstream');
  assert.ok(otherCall, 'getAgents reached upstream');
  assert.equal(listCall.headers['x-sand-slim-avatars'], '1', 'listAgents asks for slim avatars');
  assert.equal(otherCall.headers['x-sand-slim-avatars'], undefined, 'other methods stay full');
  // The device's own token never leaks upstream; the internal token is used.
  assert.equal(listCall.headers.authorization, `Bearer ${'c'.repeat(40)}`);
});
