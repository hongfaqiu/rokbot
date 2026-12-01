import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createModelSession } from '../runtime/model-session.mjs';

const history = [{ role: 'user', content: 'Route check.' }];
const primary = { profileId: 'primary', providerId: 'primary-provider', baseUrl: 'https://primary.example/v1', apiKey: 'primary-key',
  apiFormat: 'openai', model: 'primary-model' };
const backup = { profileId: 'backup', providerId: 'backup-provider', baseUrl: 'https://backup.example/v1', apiKey: 'backup-key',
  apiFormat: 'openai', model: 'backup-model' };
const answer = text => new Response(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
const limited = retryAfter => new Response(JSON.stringify({ error: { message: 'Rate limited' } }),
  { status: 429, headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter } });

function routes({ primaryReply, fallbacks = [backup] }) {
  const calls = { primary: 0, backup: 0 }, events = [], routeCooldowns = new Map();
  const session = () => createModelSession({ ...primary, routeCooldowns, idleTimeoutMs: 5_000,
    selectRequest: async () => ({ ...primary, fallbacks }),
    onFallback: event => { events.push(event); },
    fetchImpl: async url => {
      if (String(url).startsWith(primary.baseUrl)) { calls.primary++; return primaryReply(); }
      calls.backup++;
      return answer('backup');
    } });
  // One model request; requests on the same session are the steps of one turn's tool loop.
  const request = async (model = session()) => {
    const parts = await Array.fromAsync(model.getExecutor(history).stream({}, 'cooldown-turn', []).fullStream);
    return { text: parts.filter(part => part.type === 'text-delta').map(part => part.textDelta).join(''), served: model.getServedModel() };
  };
  return { calls, events, session, request };
}

test('later turns skip a route that answered 429 with Retry-After while it cools down', async () => {
  const { calls, events, request } = routes({ primaryReply: () => limited('30') });
  const first = await Promise.all(Array.from({ length: 8 }, () => request()));
  assert.deepEqual(calls, { primary: 8, backup: 8 });
  const second = await Promise.all(Array.from({ length: 8 }, () => request()));
  assert.deepEqual(calls, { primary: 8, backup: 16 });
  assert.ok([...first, ...second].every(result => result.text === 'backup' && result.served.fallback && result.served.profileId === 'backup'));
  assert.deepEqual(events.slice(0, 8).map(event => event.reason), Array(8).fill('HTTP 429'));
  assert.deepEqual(events.slice(8).map(event => [event.reason, event.from.profileId, event.to.profileId]),
    Array(8).fill(['cooldown', 'primary', 'backup']));
});

test('a cooled-down route is asked again, and a turn that started on the backup keeps it', async () => {
  const { calls, session, request } = routes({ primaryReply: () => limited('0.3') });
  await request();
  assert.deepEqual(calls, { primary: 1, backup: 1 });
  const turn = session();
  await request(turn);
  assert.deepEqual(calls, { primary: 1, backup: 2 });
  await delay(400);
  // The next step of the same tool loop stays on the model that started it.
  await request(turn);
  assert.deepEqual(calls, { primary: 1, backup: 3 });
  // A new turn tries the primary again once Retry-After has passed.
  await request();
  assert.deepEqual(calls, { primary: 2, backup: 4 });
});

test('without Retry-After a rate-limited route is still tried first by the next turn', async () => {
  const { calls, request } = routes({ primaryReply: () => limited() });
  await request();
  await request();
  assert.deepEqual(calls, { primary: 2, backup: 2 });
});

test('a cooling route is still used when it is the only one', async () => {
  let rejected = false;
  const { calls, request } = routes({ fallbacks: [], primaryReply: () => rejected ? answer('primary') : (rejected = true, limited('30')) });
  await assert.rejects(request(), /Rate limited/);
  assert.equal((await request()).text, 'primary');
  assert.deepEqual(calls, { primary: 2, backup: 0 });
});
