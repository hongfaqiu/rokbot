import assert from 'node:assert/strict';
import test from 'node:test';
import { installLocalHarnessBridge } from '../runtime/local-harness-bridge.mjs';

const agentId = '487ddb8b-a062-4bc0-b9b6-814f301db95f';

function setup(error, errorCode, notify) {
  class MockSendPipeline {}
  installLocalHarnessBridge({
    getHostFlowRecoveryBindings: () => ({ SendPipeline: MockSendPipeline }),
    getHostExecutionRecoveryBindings: () => ({ classifyAgentError: () => ({ code: errorCode }) }),
  });
  const entries = [];
  const kv = new Map();
  const notices = [];
  const summaries = [];
  const logs = [];
  const db = {
    appendTranscriptEntry: entry => entries.push(entry),
    getTranscriptEntries: () => entries,
    writeKv: (key, value) => kv.set(key, JSON.parse(value)),
  };
  let running = false;
  let turnEpoch = 0;
  let queuedRun;
  let failTurn;
  const runner = {
    run: () => new Promise((_, reject) => { failTurn = () => reject(error); }),
  };
  const pipeline = new MockSendPipeline();
  pipeline.nextTurnEpoch = () => ++turnEpoch;
  pipeline.currentTurnEpoch = () => turnEpoch;
  pipeline.tm = {
    sessions: {
      ensureActionTarget: async () => {},
      resolveBackgroundSession: async id => ({ id, db }),
    },
    ensureRunnerRegistry: () => ({ getRunner: () => runner }),
    runLifecycle: {
      enqueueExclusiveRun: (_id, run) => (queuedRun = run()),
      beginSessionRun: () => { running = true; },
      endSessionRun: () => { running = false; },
    },
    roster: {
      emitAgentUpdate: async id => summaries.push({ id, running, settlement: kv.get('lastTurnSettlement') }),
    },
    trayErrors: { pushError: notify ?? (notice => notices.push(notice)) },
    hostLog: message => logs.push(message),
  };
  return {
    send: options => pipeline.sendPrompt('What is the status?', { agentId, clientNonce: 'status-1', ...options }),
    fail: () => { failTurn(); return queuedRun; },
    supersede: () => { turnEpoch++; },
    notices,
    summaries,
    logs,
  };
}

const timeout = new Error('The model provider did not start responding within 600s.');

test('an accepted async turn publishes one timeout notice and settles as idle', async () => {
  const turn = setup(timeout, 'SAND-E0402');
  await turn.send({ awaitTurn: false });
  assert.deepEqual(turn.notices, []);
  await assert.rejects(turn.fail(), timeout);
  assert.equal(turn.notices.length, 1);
  assert.equal(turn.notices[0].agentId, agentId);
  assert.equal(turn.notices[0].errorKind, 'first_token_stall');
  assert.equal(turn.notices[0].detail, 'The model did not start responding in time.');
  const final = turn.summaries.at(-1);
  assert.equal(final.id, agentId);
  assert.equal(final.running, false);
  assert.equal(final.settlement.clientNonce, 'status-1');
  assert.equal(final.settlement.outcome, 'error');
  assert.equal(final.settlement.errorCode, 'SAND-E0402');
});

test('async failure notifications keep raw provider errors out of the client', async () => {
  const error = new Error('Provider returned private diagnostic text');
  const turn = setup(error, 'SAND-E0499');
  await turn.send({ awaitTurn: false });
  await assert.rejects(turn.fail(), error);
  assert.equal(turn.notices.length, 1);
  assert.equal(turn.notices[0].titleKind, 'bot_failed_to_respond');
  assert.doesNotMatch(JSON.stringify(turn.notices), /private diagnostic text/);
});

test('hidden, cancelled, and superseded async turns do not publish error notices', async () => {
  const hidden = setup(timeout, 'SAND-E0402');
  await hidden.send({ awaitTurn: false, hidden: true });
  await assert.rejects(hidden.fail(), timeout);
  assert.deepEqual(hidden.notices, []);

  const cancelled = new DOMException('Aborted', 'AbortError');
  const cancellation = setup(cancelled);
  await cancellation.send({ awaitTurn: false });
  await assert.rejects(cancellation.fail(), cancelled);
  assert.deepEqual(cancellation.notices, []);

  const stale = setup(timeout, 'SAND-E0402');
  await stale.send({ awaitTurn: false });
  stale.supersede();
  await assert.rejects(stale.fail(), timeout);
  assert.deepEqual(stale.notices, []);
});

test('an awaited turn returns the original error through the RPC', async () => {
  const turn = setup(timeout, 'SAND-E0402');
  const pending = turn.send({ awaitTurn: true });
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(turn.fail(), timeout);
  await assert.rejects(pending, timeout);
  assert.deepEqual(turn.notices, []);
});

test('a throwing tray subscriber does not replace the original turn error', async () => {
  const turn = setup(timeout, 'SAND-E0402', () => { throw new Error('Subscriber failed'); });
  await turn.send({ awaitTurn: false });
  await assert.rejects(turn.fail(), error => error === timeout);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(turn.logs.includes(`async turn failed: ${timeout.message}`));
  assert.equal(turn.summaries.at(-1).settlement.errorCode, 'SAND-E0402');
  assert.equal(turn.summaries.at(-1).running, false);
});
