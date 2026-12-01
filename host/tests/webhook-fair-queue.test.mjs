import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AutomationWebhooks } from '../server/automation-webhooks.mjs';
import { Webhooks, webhookSignature } from '../server/webhooks.mjs';
import * as hostWebhooks from '../runtime/host-webhooks.mjs';

const ROUTINE = 'routine';
const WAIT_MS = 10000;
const serverDependencies = existsSync(new URL('../server/node_modules/ws/package.json', import.meta.url));

/** Fails with `message` when `promise` does not settle in time; the timer only bounds a broken run. */
async function within(promise, message, ms = WAIT_MS) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new assert.AssertionError({ message })), ms);
  });
  try { return await Promise.race([promise, expired]); } finally { clearTimeout(timer); }
}

function signals() {
  const pending = new Map();
  const get = key => {
    if (!pending.has(key)) pending.set(key, Promise.withResolvers());
    return pending.get(key);
  };
  return { wait: key => get(key).promise, fire: key => get(key).resolve() };
}

const payload = label => Buffer.from(JSON.stringify({ type: 'test', label }));
const delivery = (raw, headers) => Object.assign((async function* () { yield raw; })(), {
  socket: { remoteAddress: '127.0.0.1' },
  headers: { 'content-type': 'application/json', ...headers },
});

/** Both real webhook queues, with helpers that deliver labelled events for a Bot. */
async function makeQueues(t, existing) {
  const dir = existing?.dir ?? await mkdtemp(join(tmpdir(), 'rokbot-webhook-fairness-'));
  const cleanups = [];
  t.after(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    if (!existing) await rm(dir, { recursive: true, force: true });
  });
  const webhooks = existing?.webhooks ?? await new Webhooks(dir).load();
  const automationWebhooks = existing?.automationWebhooks ?? await new AutomationWebhooks(dir).load();
  const hooks = new Map(), credentials = new Map(), ids = new Map();
  let sequence = 0;
  return {
    dir, webhooks, automationWebhooks, cleanups,
    stores: { webhooks, 'automation-webhooks': automationWebhooks },
    /** A signed event on the Bot's admin webhook (/hooks/v1/:id). */
    async hook(agentId, label) {
      if (!hooks.has(agentId)) hooks.set(agentId, await webhooks.save({ name: `Hook ${agentId}`, agentId, prompt: 'Handle the event' }));
      const hook = hooks.get(agentId), raw = payload(label);
      const timestamp = String(Math.floor(Date.now() / 1000)), eventId = `event-${++sequence}`;
      const signature = webhookSignature(hook.key, hook.path, timestamp, eventId, raw);
      const queued = await webhooks.receive(delivery(raw, {
        'x-rokbot-timestamp': timestamp, 'x-rokbot-event-id': eventId, 'x-rokbot-signature': `sha256=${signature}`,
      }), hook.id, hook.path);
      ids.set(label, queued.id);
      return queued.id;
    },
    /** An event on the Bot's webhook-triggered routine (/automations/webhook/:id). */
    async routine(agentId, label) {
      if (!credentials.has(agentId)) {
        credentials.set(agentId, await automationWebhooks.ensureCredential({ agentId, localId: ROUTINE, createdAt: 1 }));
      }
      const credential = credentials.get(agentId);
      const queued = await automationWebhooks.receive(delivery(payload(label), { authorization: `Bearer ${credential.key}` }), credential.automationId, {
        verifyAutomation: async () => ({ exists: true, enabled: true, name: 'Routine', createdAt: 1 }),
      });
      ids.set(label, queued.id);
      return queued.id;
    },
    labelOf: id => [...ids].find(([, value]) => value === id)?.[0],
    stateOf(label) {
      const id = ids.get(label);
      return [...webhooks.store.value.events, ...automationWebhooks.store.value.events].find(event => event.id === id)?.state;
    },
  };
}

/**
 * The Host webhook worker against `q` with a scripted transcript. A run listed in `hold` waits for
 * release(label). `intercept(channel, method, body, next)` can fault or rewrite a service call.
 */
async function startWorker(q, { hold = [], ready = () => true, transport, intercept = (_channel, _method, body, next) => next(body) } = {}) {
  const gates = new Map(hold.map(label => [label, Promise.withResolvers()]));
  const started = signals(), finished = signals(), claimCount = signals();
  const record = { starts: [], claims: [], logs: [], overlaps: [], maxRunning: 0, overCap: 0 };
  const owned = new Set(), busy = new Map(), hookRoutines = new Map();
  let running = 0;
  const send = transport ?? ((channel, method, body) => (method === 'claim'
    ? q.stores[channel].claim(body.worker, body)
    : q.stores[channel].finish(body)));
  const call = (channel, method, body) => intercept(channel, method, body, async (forwarded = body) => {
    if (method === 'claim') {
      if (owned.size >= hostWebhooks.WEBHOOK_RUN_CONCURRENCY) record.overCap++;
      const claimed = await send(channel, method, forwarded);
      const label = claimed ? q.labelOf(claimed.event.id) : null;
      record.claims.push(label);
      if (label) owned.add(label);
      claimCount.fire(record.claims.length);
      return claimed;
    }
    const result = await send(channel, method, forwarded);
    const label = q.labelOf(forwarded.id);
    owned.delete(label);
    finished.fire(label);
    return result;
  });
  const transcript = {
    async getAgentAutomations(agentId) {
      return [...(hookRoutines.get(agentId) ?? []),
        { id: ROUTINE, name: 'Routine', prompt: 'Handle the event', trigger: { type: 'webhook' }, isEnabled: true, createdAt: 1 }];
    },
    async createAgentAutomation(agentId, spec) {
      hookRoutines.set(agentId, [{ ...spec, id: `hook-routine-${agentId}` }]);
      return transcript.getAgentAutomations(agentId);
    },
    async updateAgentAutomation(agentId, id, spec) {
      hookRoutines.set(agentId, [{ ...spec, id }]);
      return transcript.getAgentAutomations(agentId);
    },
    async runServerAutomationForEvent({ agentId, event }) {
      const { label } = JSON.parse(event.body);
      record.starts.push(label);
      if (busy.get(agentId)) record.overlaps.push(label);
      busy.set(agentId, (busy.get(agentId) ?? 0) + 1);
      record.maxRunning = Math.max(record.maxRunning, ++running);
      started.fire(label);
      try { await gates.get(label)?.promise; } finally {
        running--;
        busy.set(agentId, busy.get(agentId) - 1);
      }
      return 'ok';
    },
  };
  const runtime = await hostWebhooks.startLocalWebhooks({
    deps: { transcript }, host: { log: message => record.logs.push(message) }, onStop() {},
  }, { call, interval: 60000, directory: q.dir, turnExecution: { isRunReady: async () => ready() } });
  q.cleanups.push(async () => {
    for (const gate of gates.values()) gate.resolve();
    await runtime.close();
  });
  return {
    runtime, record,
    started: label => started.wait(label),
    finished: label => finished.wait(label),
    claims: count => claimCount.wait(count),
    release: label => gates.get(label).resolve(),
  };
}

test('a hung webhook run of one Bot does not hold back other Bots on either channel', async t => {
  const q = await makeQueues(t);
  await q.hook('bot-a', 'a1');
  await q.hook('bot-b', 'b1');
  await q.routine('bot-c', 'c1');
  const worker = await startWorker(q, { hold: ['a1'] });

  await within(worker.started('a1'), 'bot-a should start');
  await within(Promise.all([worker.finished('b1'), worker.finished('c1')]),
    'bot-b (admin webhook) and bot-c (routine webhook) should finish while bot-a is still running');
  assert.equal(q.stateOf('a1'), 'running');
  assert.deepEqual([q.stateOf('b1'), q.stateOf('c1')], ['completed', 'completed']);

  worker.release('a1');
  await within(worker.finished('a1'), 'bot-a should finish once released');
  assert.equal(q.stateOf('a1'), 'completed');
  assert.deepEqual(worker.record.overlaps, []);
});

test('the two webhook channels take turns, so a burst of admin webhooks cannot starve routine webhooks', async t => {
  const q = await makeQueues(t);
  const hooks = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'], routines = ['r1', 'r2'], labels = [...hooks, ...routines];
  for (const label of hooks) await q.hook(`bot-${label}`, label);
  for (const label of routines) await q.routine(`bot-${label}`, label);
  const worker = await startWorker(q);

  await within(Promise.all(labels.map(label => worker.finished(label))), 'every event should finish');
  assert.deepEqual(worker.record.claims.filter(Boolean).slice(0, 4), ['w1', 'r1', 'w2', 'r2']);
  assert.deepEqual(labels.map(label => q.stateOf(label)), labels.map(() => 'completed'));
});

test('one Bot runs its webhook events one at a time and in order, across both channels', async t => {
  const q = await makeQueues(t);
  await q.hook('bot-a', 'a1');
  await q.hook('bot-a', 'a2');
  await q.routine('bot-a', 'a3');
  await q.hook('bot-b', 'b1');
  const worker = await startWorker(q, { hold: ['a1'] });

  await within(worker.finished('b1'), 'bot-b should finish while bot-a is busy');
  // One more full claim round while a1 runs: bot-a's later events must stay queued, not be claimed.
  await within(worker.runtime.tick(), 'a claim round should settle');
  assert.deepEqual([q.stateOf('a2'), q.stateOf('a3')], ['queued', 'queued']);

  worker.release('a1');
  await within(Promise.all([worker.finished('a2'), worker.finished('a3')]), 'bot-a should continue with its queued events');
  const botA = worker.record.starts.filter(label => label.startsWith('a'));
  assert.equal(botA[0], 'a1');
  assert.ok(botA.indexOf('a2') > 0 && botA.indexOf('a3') > 0, `bot-a order: ${botA}`);
  assert.deepEqual(worker.record.overlaps, []);
});

test('webhook runs are bounded to WEBHOOK_RUN_CONCURRENCY Bots at a time', async t => {
  const limit = hostWebhooks.WEBHOOK_RUN_CONCURRENCY;
  assert.ok(Number.isInteger(limit) && limit > 1, 'host-webhooks.mjs exports its run limit');
  const q = await makeQueues(t);
  const labels = Array.from({ length: limit + 2 }, (_, index) => `x${index + 1}`);
  for (const [index, label] of labels.entries()) {
    await (index % 2 ? q.routine : q.hook)(`bot-${label}`, label);
  }
  const worker = await startWorker(q, { hold: labels });

  await within(Promise.all(labels.slice(0, limit).map(label => worker.started(label))), `${limit} Bots should run at once`);
  assert.deepEqual(labels.slice(limit).map(label => q.stateOf(label)), ['queued', 'queued']);
  for (const label of labels) worker.release(label);
  await within(Promise.all(labels.map(label => worker.finished(label))), 'the rest should run as slots free up');
  assert.equal(worker.record.maxRunning, limit);
  assert.equal(worker.record.overCap, 0, 'the worker claimed while it already held the maximum');
});

test('a lost claim response or a failed finish is recovered without running the event twice', async t => {
  const q = await makeQueues(t);
  await q.hook('bot-a', 'a1');
  await q.routine('bot-b', 'b1');
  let hookClaims = 0, routineFinishes = 0;
  const worker = await startWorker(q, {
    async intercept(channel, method, body, next) {
      if (channel === 'webhooks' && method === 'claim' && ++hookClaims === 1) {
        await next(body);
        throw new Error('claim response lost');
      }
      if (channel === 'automation-webhooks' && method === 'finish' && ++routineFinishes === 1) throw new Error('finish failed');
      return next(body);
    },
  });

  // The first round loses its claim response; later rounds run the held claim once and retry the finish.
  for (let round = 0; round < 3; round++) await within(worker.runtime.tick(), 'a claim round should settle');
  await within(Promise.all([worker.finished('a1'), worker.finished('b1')]), 'both events should be finished');
  assert.deepEqual([q.stateOf('a1'), q.stateOf('b1')], ['completed', 'completed']);
  assert.deepEqual(worker.record.starts.toSorted(), ['a1', 'b1']);
  assert.ok(worker.record.logs.some(line => line.includes('claim response lost')));
  assert.ok(worker.record.logs.some(line => line.includes('finish failed')));
});

test('the worker honours isRunReady, suspend and resume, and close waits for the run in flight', async t => {
  const q = await makeQueues(t);
  let ready = false;
  await q.hook('bot-a', 'a1');
  const worker = await startWorker(q, { hold: ['a1', 'c1'], ready: () => ready });

  await within(worker.runtime.tick(), 'a round that is not ready should settle');
  assert.deepEqual(worker.record.claims, []);
  ready = true;
  void worker.runtime.tick();
  await within(worker.started('a1'), 'bot-a should start once runs are ready');

  worker.runtime.suspend();
  await q.routine('bot-b', 'b1');
  worker.release('a1');
  await within(worker.finished('a1'), 'the run in flight should still finish while suspended');
  assert.equal(q.stateOf('b1'), 'queued');
  worker.runtime.resume();
  await within(worker.finished('b1'), 'resume should claim the queued event');

  await q.hook('bot-c', 'c1');
  void worker.runtime.tick();
  await within(worker.started('c1'), 'bot-c should start');
  const closing = worker.runtime.close();
  worker.release('c1');
  await within(closing, 'close should return after the run in flight');
  assert.equal(q.stateOf('c1'), 'completed');
});

test('with an admin service that ignores the new claim fields, one Bot still never runs twice at once', async t => {
  const q = await makeQueues(t);
  await q.hook('bot-a', 'a1');
  await q.routine('bot-a', 'a3');
  // An older service reads only the worker id and keeps returning the event already running for it.
  const worker = await startWorker(q, {
    hold: ['a1'],
    intercept: (_channel, method, body, next) => next(method === 'claim' ? { worker: body.worker } : body),
  });

  await within(worker.started('a1'), 'bot-a should start');
  await within(worker.claims(4), 'the worker should poll both channels');
  assert.deepEqual(worker.record.claims.slice(0, 4), ['a1', 'a3', 'a1', 'a3']);
  assert.ok(!worker.record.starts.includes('a3'), 'a3 must wait for a1 of the same Bot');

  worker.release('a1');
  await within(worker.finished('a3'), 'a3 should run after a1');
  assert.deepEqual(worker.record.starts, ['a1', 'a3']);
  assert.deepEqual(worker.record.overlaps, []);
});

test('the queue hands one Host events of several Bots, one running event per Bot, oldest first', async t => {
  const q = await makeQueues(t);
  const a1 = await q.hook('bot-a', 'a1');
  const a2 = await q.hook('bot-a', 'a2');
  const b1 = await q.hook('bot-b', 'b1');
  const worker = randomUUID();

  const first = await q.webhooks.claim(worker, { holding: [] });
  assert.equal(first.event.id, a1);
  assert.equal(first.hook.agentId, 'bot-a');
  const second = await q.webhooks.claim(worker, { holding: [a1] });
  assert.equal(second.event.id, b1, 'bot-a already runs a1, so bot-b goes next');
  assert.equal(await q.webhooks.claim(worker, { holding: [a1, b1] }), null);
  await q.webhooks.finish({ worker, id: a1, runUuid: first.event.runUuid, state: 'completed' });
  const third = await q.webhooks.claim(worker, { holding: [b1] });
  assert.equal(third.event.id, a2);

  // A Bot busy on the other channel waits here too.
  const r1 = await q.routine('bot-b', 'r1');
  const r2 = await q.routine('bot-c', 'r2');
  const routine = await q.automationWebhooks.claim(worker, { holding: [], busyAgents: ['bot-a', 'bot-b'] });
  assert.equal(routine.event.id, r2);
  assert.equal(await q.automationWebhooks.claim(worker, { holding: [r2], busyAgents: ['bot-a', 'bot-b'] }), null);
  await q.webhooks.finish({ worker, id: b1, runUuid: second.event.runUuid, state: 'completed' });
  const next = await q.automationWebhooks.claim(worker, { holding: [r2], busyAgents: ['bot-a'] });
  assert.equal(next.event.id, r1);
});

test('a claim whose response was lost is handed back, and a Host that sends only its worker id keeps one event at a time', async t => {
  const q = await makeQueues(t);
  const a1 = await q.hook('bot-a', 'a1');
  const b1 = await q.hook('bot-b', 'b1');
  const worker = randomUUID();

  const lost = await q.webhooks.claim(worker, { holding: [] });
  const again = await q.webhooks.claim(worker, { holding: [] });
  assert.equal(again.event.id, a1);
  assert.equal(again.event.runUuid, lost.event.runUuid, 'the same claim, not a second start');
  const next = await q.webhooks.claim(worker, { holding: [a1] });
  assert.equal(next.event.id, b1);

  // Older Hosts send { worker } only: they get the first event they hold back, as before.
  assert.equal((await q.webhooks.claim(worker)).event.id, a1);
  const r1 = await q.routine('bot-c', 'r1');
  await q.routine('bot-d', 'r2');
  const legacy = await q.automationWebhooks.claim(worker);
  assert.equal(legacy.event.id, r1);
  assert.equal((await q.automationWebhooks.claim(worker)).event.id, r1);
});

test('a new Host worker interrupts every event the previous one was running and never replays them', async t => {
  const q = await makeQueues(t);
  const a1 = await q.hook('bot-a', 'a1');
  const b1 = await q.hook('bot-b', 'b1');
  const c1 = await q.hook('bot-c', 'c1');
  const previous = randomUUID(), restarted = randomUUID();

  const first = await q.webhooks.claim(previous, { holding: [] });
  const second = await q.webhooks.claim(previous, { holding: [a1] });
  assert.deepEqual([first.event.id, second.event.id], [a1, b1]);

  const fresh = await q.webhooks.claim(restarted, { holding: [] });
  assert.equal(fresh.event.id, c1);
  for (const id of [a1, b1]) {
    const event = q.webhooks.store.value.events.find(item => item.id === id);
    assert.equal(event.state, 'interrupted');
    assert.equal(event.detail, 'Host restarted');
    assert.equal(event.body, undefined);
  }
  assert.equal(await q.webhooks.claim(restarted, { holding: [c1] }), null);
  // The old Host finishing late cannot revive an interrupted event.
  const late = await q.webhooks.finish({ worker: previous, id: a1, runUuid: first.event.runUuid, state: 'completed' });
  assert.equal(late.state, 'interrupted');
});

test('claim rejects malformed held-event and busy-Bot lists', async t => {
  const q = await makeQueues(t);
  await q.hook('bot-a', 'a1');
  const worker = randomUUID();
  await assert.rejects(q.webhooks.claim(worker, { holding: 'a1' }), { status: 400 });
  await assert.rejects(q.webhooks.claim(worker, { holding: Array.from({ length: 300 }, () => randomUUID()) }), { status: 400 });
  await assert.rejects(q.automationWebhooks.claim(worker, { busyAgents: [42] }), { status: 400 });
  await assert.rejects(q.automationWebhooks.claim(worker, { busyAgents: ['x'.repeat(200)] }), { status: 400 });
  assert.equal(q.stateOf('a1'), 'queued');
});

test('the admin service routes forward held events and busy Bots, so a hung Bot does not block the Host', {
  skip: !serverDependencies && 'run npm ci --prefix host/server',
}, async t => {
  const { createSelfHostServer } = await import('../server/index.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-webhook-fairness-http-'));
  const core = http.createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('null');
  });
  await new Promise(resolve => core.listen(0, '127.0.0.1', resolve));
  const coreUrl = `http://127.0.0.1:${core.address().port}`;
  const internalToken = 'w'.repeat(40);
  const host = await createSelfHostServer({ dataDir: dir, hostUrl: coreUrl, vncUrl: coreUrl, forkVncUrl: coreUrl, internalToken });
  await host.start(0, '127.0.0.1');
  const q = await makeQueues(t, { dir, webhooks: host.webhooks, automationWebhooks: host.automationWebhooks });
  q.cleanups.push(async () => {
    await host.close();
    await new Promise(resolve => core.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${host.server.address().port}`;
  // The same request the Host's built-in transport sends.
  const transport = async (channel, method, body) => {
    const response = await fetch(`${origin}/internal/${channel}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${internalToken}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`Webhook service (${channel}): ${response.status}`);
    return response.json();
  };

  await q.hook('bot-a', 'a1');
  await q.routine('bot-a', 'a3');
  await q.hook('bot-b', 'b1');
  await q.routine('bot-c', 'c1');
  const worker = await startWorker(q, { hold: ['a1'], transport });

  await within(Promise.all([worker.finished('b1'), worker.finished('c1')]), 'bot-b and bot-c should finish while bot-a is running');
  assert.equal(q.stateOf('a1'), 'running');
  assert.equal(q.stateOf('a3'), 'queued', 'bot-a is busy on the admin channel, so its routine event waits');
  worker.release('a1');
  await within(worker.finished('a3'), 'bot-a should run its routine event next');
  assert.deepEqual(worker.record.overlaps, []);
  assert.deepEqual(worker.record.logs, []);
});
