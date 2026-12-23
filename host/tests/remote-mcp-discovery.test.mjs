import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Connectors } from '../server/connectors.mjs';

const tool = name => ({ name, inputSchema: { type: 'object' } });
const timeout = () => Object.assign(new Error('Request timed out'), { code: -32001 });
const list = async host => (await host.internal('list-tools', { identifiers: ['host-example'] }))[0];

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'remote-mcp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const host = await new Connectors(dir).load();
  t.after(() => host.close());
  await host.store.save({ id: 'example', name: 'Example', url: 'https://example.test/mcp' });
  await host.authorize('example', {});
  const client = { listTools: async () => ({ tools: [tool('read'), tool('write')] }) };
  host.mcp.client = async () => client;
  return { host, client };
}

test('a slow remote tool listing can finish beyond the old 20s deadline', async t => {
  const { host, client } = await fixture(t);
  client.listTools = async (_, { timeout: budget }) => {
    if (budget < 30_000) throw timeout();
    return { tools: [tool('read')] };
  };
  assert.equal((await host.test('example')).toolCount, 1);
});

test('slow pages share a deadline and cannot publish a partial catalog', async t => {
  const { host, client } = await fixture(t);
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  client.listTools = async (params, { timeout: budget }) => {
    if (budget < 35_000) throw timeout();
    elapsed += 35_000;
    if (params?.cursor) return { tools: [tool('second')] };
    return { tools: [tool('first')], nextCursor: 'next' };
  };
  const result = await list(host);
  assert.equal(elapsed, 35_000);
  assert.equal(result.status, 'error');
  assert.deepEqual(result.tools, []);
  assert.deepEqual(host.store.find('example').tools, []);
});

test('a timed-out second page keeps the complete previous listing and respects disabled tools', async t => {
  const { host, client } = await fixture(t);
  await list(host);
  host.store.find('example').disabledTools = ['write'];
  client.listTools = async params => {
    if (params?.cursor) throw timeout();
    return { tools: [tool('partial')], nextCursor: 'next' };
  };
  assert.equal((await host.test('example')).ok, false);
  const stale = await list(host);
  assert.equal(stale.status, 'error');
  assert.deepEqual(stale.tools.map(t => t.toolName), ['read']);
  assert.deepEqual(host.store.find('example').tools.map(t => t.name), ['read', 'write']);
  client.listTools = async () => ({ tools: [] });
  assert.deepEqual((await list(host)).tools, []);
  assert.deepEqual(host.store.find('example').tools, []);
});

test('discovery does not serve cached tools on auth errors or after a connector is replaced', async t => {
  const { host, client } = await fixture(t);
  await list(host);
  client.listTools = async () => { throw Object.assign(new Error('Unauthorized'), { status: 401 }); };
  assert.deepEqual((await list(host)).tools, []);
  client.listTools = async () => {
    await host.store.save({ name: 'New server', url: 'https://new.example.test/mcp' }, 'example');
    throw timeout();
  };
  assert.deepEqual((await list(host)).tools, []);
});
