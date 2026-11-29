import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { cp, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  createRunnerForSession,
  installLocalHarnessBridge,
  preserveGatewayReplyFields,
} from '../runtime/local-harness-bridge.mjs';
import { createExtensionStarter } from '../runtime/host-extensions.mjs';
import { defaultPolicy } from '../runtime/model-policy.mjs';
import { loadRecoveredHostCore } from '../runtime/recovered-host-core.mjs';

const BOT_A = '487ddb8b-a062-4bc0-b9b6-814f301db95f';
const BOT_B = 'b530eb46-a456-4279-9504-5407fd0f3c8c';

class FakeDb {
  constructor(entries = []) {
    this.entries = entries.map((e) => ({ ...e }));
  }
  getTranscriptEntries() { return this.entries.map((e) => ({ ...e })); }
  getTranscriptEntryIds() { return new Set(this.entries.map((e) => e.id)); }
  getEntryById(id) {
    const found = this.entries.find((e) => e.id === id);
    return found ? { ...found } : null;
  }
  appendTranscriptEntry(e) { this.entries.push({ ...e }); }
  updateTranscriptEntry(id, fn) {
    this.entries = this.entries.map((e) => (e.id === id ? fn({ ...e }) : e));
  }
  writeKv() {}
}

function sendBridgeHarness(entries = []) {
  class MockSendPipeline {}
  const runnerCalls = [];
  const fakeLibrary = {
    getHostFlowRecoveryBindings: () => ({ SendPipeline: MockSendPipeline }),
    getHostExecutionRecoveryBindings: () => ({}),
    getHostSessionRecoveryBindings: () => ({}),
    getHostKernelRecoveryBindings: () => ({}),
    getPromptToolsRecoveryBindings: () => ({}),
  };
  installLocalHarnessBridge(fakeLibrary, {});
  const db = new FakeDb(entries);
  const runner = {
    run: async (prompt, options) => {
      runnerCalls.push({ prompt, options });
      return { aborted: false, sentMessageCount: 1, text: '' };
    },
  };
  const sp = new MockSendPipeline();
  sp.nextTurnEpoch = () => 1;
  sp.tm = {
    sessions: {
      ensureActionTarget: async () => {},
      isAgentGone: () => false,
      isServerHostedAgent: () => false,
      resolveBackgroundSession: async (id) => ({ id, db }),
    },
    sessionStore: { markSessionActivity() {} },
    roster: { emit() {}, emitAgentUpdate: async () => {} },
    ensureRunnerRegistry: () => ({ getRunner: () => runner }),
  };
  return { sp, db, runnerCalls };
}

test('sendPrompt forwards the persisted user entry id as runner messageId for text, reply, attachment-only, and silent turns', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'rokbot-react-unit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const attachmentFile = join(dir, 'sample.txt');
  await writeFile(attachmentFile, 'hello');

  const { sp, runnerCalls } = sendBridgeHarness([
    { kind: 'message', id: 't0u', role: 'user', content: 'earlier', timestampMs: 1 },
    { kind: 'send-message', id: 't0s0', message: { type: 'text', content: 'previous reply' }, timestampMs: 2 },
  ]);

  // 1) Normal user text turn gets the new user-message id (`t1u`).
  await sp.sendPrompt('hello again', { agentId: BOT_A, clientNonce: 'n-text-1' });
  assert.equal(runnerCalls[0].options.messageId, 't1u');

  // 2) Reply-to turn keeps both replyContext and its own user messageId (`t2u`).
  await sp.sendPrompt('check this reply', {
    agentId: BOT_A,
    clientNonce: 'n-reply-2',
    replyToId: 't0s0',
    replyQuote: 'previous reply',
  });
  assert.equal(runnerCalls[1].options.messageId, 't2u');
  assert.deepEqual(runnerCalls[1].options.replyContext, { targetId: 't0s0', quote: 'previous reply' });

  // 3) Silent widget turn (appendUserMessage: false, no attachment) does not fabricate a messageId.
  await sp.sendPrompt('[Answering your question t0s0: "Q"]\nYes', {
    agentId: BOT_A,
    appendUserMessage: false,
  });
  assert.equal(runnerCalls[2].options.messageId, undefined);

  // 4) Attachment-only turn falls back to the persisted user-attachment id (`t0ua0`).
  await sp.sendPrompt('', {
    agentId: BOT_A,
    clientNonce: 'n-att-only',
    attachmentPaths: [attachmentFile],
  });
  assert.equal(runnerCalls[3].options.messageId, 't0ua0');

  // 5) Text + attachment turn prefers the user-message id (`t3u`).
  await sp.sendPrompt('with file', {
    agentId: BOT_A,
    clientNonce: 'n-text-att',
    attachmentPaths: [attachmentFile],
  });
  assert.equal(runnerCalls[4].options.messageId, 't3u');
});

test('transport.onUpdate(react-to-message) passes single-object args to applyReaction, emits updates for background sessions, and blocks group turns', () => {
  const session = {
    id: BOT_A,
    db: new FakeDb([{ kind: 'message', id: 't0u', role: 'user', content: 'hi', timestampMs: 1 }]),
  };
  let activeSessionId = BOT_A;
  const applyCalls = [];
  const emittedRoster = [];
  const emittedGateway = [];
  let applyResult = { before: { id: 't0u' }, isAdding: true };
  let shouldThrow = false;
  let runnerOptions;

  const library = {
    SandAgentRunner: class { constructor(options) { runnerOptions = options; } },
    getPromptToolsRecoveryBindings: () => ({}),
    getHostFlowRecoveryBindings: () => ({}),
    ConversationStateStructure: class {},
  };
  const tm = {
    sessions: {
      get activeSession() {
        return activeSessionId ? { id: activeSessionId } : null;
      },
    },
    sessionStore: { getAgentDir: () => '' },
    roster: {
      listAgentsSync: () => [{ id: BOT_A, name: 'Bot A', description: '' }],
      emit: (event, agentId) => { emittedRoster.push({ event, agentId }); },
    },
    widgetResponses: {
      applyReaction: (args) => {
        applyCalls.push(args);
        if (shouldThrow) throw new Error('db failure');
        if (args && typeof args === 'object' && args.entryId) {
          session.db.updateTranscriptEntry(args.entryId, (prev) => ({
            ...prev,
            reactions: [{ emoji: args.emoji, by: args.by }],
          }));
        }
        return applyResult;
      },
    },
  };

  const runner = createRunnerForSession(library, tm, session, {
    extensions: (id) => ({
      memory: { createAgentStore: () => ({}) },
    })[id],
    emitGatewayEvent: (evt) => { emittedGateway.push(evt); },
  });
  const { transport } = runnerOptions;

  // Active session: passes single object `{ session, entryId, emoji, by: agentId }`, no duplicate roster emit.
  transport.onUpdate({ type: 'react-to-message', messageAddress: 't0u', emoji: '👍' });
  assert.equal(applyCalls.length, 1);
  assert.deepEqual(applyCalls[0], { session, entryId: 't0u', emoji: '👍', by: BOT_A });
  assert.equal(transport.lastReactionApplied(), true);
  assert.equal(emittedRoster.length, 0);
  assert.equal(emittedGateway.at(-1)?.update?.type, 'react-to-message');

  // Failed / null applyReaction resets lastReactionApplied to false.
  applyResult = null;
  transport.onUpdate({ type: 'react-to-message', messageAddress: 't99u', emoji: '👍' });
  assert.equal(transport.lastReactionApplied(), false);

  // Exception resets lastReactionApplied to false even after an earlier success.
  applyResult = { before: { id: 't0u' }, isAdding: true };
  transport.onUpdate({ type: 'react-to-message', messageAddress: 't0u', emoji: '🎉' });
  assert.equal(transport.lastReactionApplied(), true);
  shouldThrow = true;
  transport.onUpdate({ type: 'react-to-message', messageAddress: 't0u', emoji: '🎉' });
  assert.equal(transport.lastReactionApplied(), false);
  shouldThrow = false;

  // Non-active (background) session: bridge emits updated roster entry so clients receive live reactions.
  activeSessionId = BOT_B;
  applyResult = { before: { id: 't0u' }, isAdding: true };
  transport.onUpdate({ type: 'react-to-message', messageAddress: 't0u', emoji: '🔥' });
  assert.equal(transport.lastReactionApplied(), true);
  assert.equal(emittedRoster.length, 1);
  assert.equal(emittedRoster[0].agentId, BOT_A);
  assert.equal(emittedRoster[0].event.type, 'updated');
  assert.equal(emittedRoster[0].event.entry.id, 't0u');
  assert.deepEqual(emittedRoster[0].event.entry.reactions, [{ emoji: '🔥', by: BOT_A }]);

  // Group turn: reactionBlockReason is non-empty and onUpdate ignores react-to-message.
  const endGroupTurn = runner.rokbotBeginGroupTurn({ onRoomPost() {}, onApproval() {} });
  try {
    assert.ok(transport.reactionBlockReason());
    const callsBefore = applyCalls.length;
    transport.onUpdate({ type: 'react-to-message', messageAddress: 't0u', emoji: '❤️' });
    assert.equal(applyCalls.length, callsBefore);
    assert.equal(transport.lastReactionApplied(), false);
  } finally {
    endGroupTurn();
  }
  assert.equal(transport.reactionBlockReason(), undefined);
});

const configuredSeed = process.env.ROKBOT_TEST_HOST_SEED || process.env.PROKBOT_TEST_HOST_SEED;

if (configuredSeed) {
  test('real 2bb5e41 Host exposes [tNu] tags on user messages, validates ReactToMessage addresses, and persists reactions end-to-end', async (t) => {
    const stateDir = await realpath(await mkdtemp(join(tmpdir(), 'rokbot-2bb5e41-react-')));
    t.after(() => rm(stateDir, { recursive: true, force: true }));
    const workSeed = join(stateDir, 'seed');
    await cp(configuredSeed, workSeed, { recursive: true });
    const reliableDir = join(workSeed, 'reliable-core', 'v1');
    await cp(join(workSeed, 'release-reliability'), reliableDir, { recursive: true });
    await cp(join(workSeed, 'release-reliability/host-library-reliable.cjs'), join(workSeed, 'host-library-reliable.cjs'));
    await cp(join(workSeed, 'release-reliability/sand-eval-library-reliable.cjs'), join(workSeed, 'sand-eval-library-reliable.cjs'));

    const userPromptsSeen = [];
    const toolResultsSeen = [];
    const sse = (res, delta, finish) => res.write(`data: ${JSON.stringify({ id: 'c', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    const textOf = (message) => (Array.isArray(message?.content)
      ? message.content.filter((p) => p?.type === 'text').map((p) => p.text).join('\n')
      : String(message?.content ?? ''));
    const toolCall = (res, id, name, args) => {
      sse(res, { role: 'assistant', tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, null);
      sse(res, {}, 'tool_calls');
      res.end('data: [DONE]\n\n');
    };
    const say = (res, text) => {
      sse(res, { role: 'assistant', content: text }, 'stop');
      res.end('data: [DONE]\n\n');
    };

    let callCounter = 0;
    const llm = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
        res.writeHead(req.url?.startsWith('/internal/') ? 200 : 404, { 'content-type': 'application/json' });
        res.end('null');
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const system = messages.filter((m) => m?.role === 'system').map(textOf).join('\n');
      res.writeHead(200, { 'content-type': 'text/event-stream' });

      if (system.includes('GROK_BOT_MEMORY_EXTRACTION') || system.includes('Auto-review security classifier')) {
        say(res, 'ok');
        return;
      }

      const lastUser = [...messages].reverse().find((m) => m?.role === 'user');
      const userText = textOf(lastUser);
      const afterUser = messages.slice(messages.lastIndexOf(lastUser) + 1);
      const toolsAfterUser = afterUser.filter((m) => m?.role === 'tool').map(textOf);
      for (const tr of toolsAfterUser) {
        if (!toolResultsSeen.includes(tr)) toolResultsSeen.push(tr);
      }

      if (toolsAfterUser.length === 0) {
        userPromptsSeen.push(userText);
      }

      const addressMatch = userText.match(/^\[(t\d+u(?:a\d+)?)\]\r?\n/m);
      const addressTag = addressMatch?.[1];
      callCounter += 1;

      if (/^CASE_INVALID_THEN_REACT$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: 't630u0', emoji: '👍' });
          return;
        }
        if (toolsAfterUser.length === 1) {
          assert.ok(addressTag, `expected [tNu] address tag in user prompt, got: ${JSON.stringify(userText)}`);
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: addressTag, emoji: '👍', end_turn: true });
          return;
        }
        say(res, 'should not reach after end_turn');
        return;
      }

      if (/^CASE_TOGGLE_T0U$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: 't0u', emoji: '👍', end_turn: true });
          return;
        }
        say(res, 'done');
        return;
      }

      if (/^CASE_ADD_CELEBRATE_T0U$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: 't0u', emoji: '🎉', end_turn: true });
          return;
        }
        say(res, 'done');
        return;
      }

      if (/^CASE_REPLY_REACT$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          assert.ok(addressTag, `expected [tNu] address tag on reply turn, got: ${JSON.stringify(userText)}`);
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: addressTag, emoji: '❤️', end_turn: true });
          return;
        }
        say(res, 'done');
        return;
      }

      if (userText.includes('ROUTINE_WAKE_CHECK')) {
        say(res, 'routine ok');
        return;
      }

      if (/^CASE_POST_ROUTINE_REACT$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          assert.ok(addressTag, `expected [tNu] address tag after routine wake, got: ${JSON.stringify(userText)}`);
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: addressTag, emoji: '✅', end_turn: true });
          return;
        }
        say(res, 'done');
        return;
      }

      if (/^CASE_BG_REACT$/m.test(userText)) {
        if (toolsAfterUser.length === 0) {
          assert.ok(addressTag, `expected [tNu] address tag on background session, got: ${JSON.stringify(userText)}`);
          toolCall(res, `call_${callCounter}`, 'ReactToMessage', { message_address: addressTag, emoji: '🔥', end_turn: true });
          return;
        }
        say(res, 'done');
        return;
      }

      say(res, 'ack');
    });
    await new Promise((r) => llm.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => { llm.closeAllConnections?.(); llm.close(r); }));
    const base = `http://127.0.0.1:${llm.address().port}`;

    const exec = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    await new Promise((r) => exec.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => { exec.closeAllConnections?.(); exec.close(r); }));

    const tokenFile = join(stateDir, 'internal-host-token');
    await writeFile(tokenFile, '0123456789abcdef0123456789abcdef0123456789abcdef\n', { mode: 0o600 });

    const env = {
      ROKBOT_RUNTIME_DIR: join(resolve(import.meta.dirname, '..'), 'runtime'),
      ROKBOT_STATE_DIR: stateDir,
      ROKBOT_DATA_DIR: stateDir,
      ROKBOT_INTERNAL_HOST_TOKEN_FILE: tokenFile,
      ROKBOT_INTERNAL_HOST_URL: base,
      ROKBOT_NOTIFICATION_URL: base,
      ROKBOT_CONNECTORS_URL: `${base}/internal/connectors`,
      ROKBOT_SHARING_URL: `${base}/internal/sharing`,
      ROKBOT_EXECUTION_URL: `http://127.0.0.1:${exec.address().port}`,
      ROKBOT_BOX_TOKEN: 'test-box-token',
      SAND_DATA_ROOT: join(stateDir, 'host-data'),
      SAND_BACKEND_URL: 'http://127.0.0.1:9',
      SAND_DISABLE_TELEMETRY: '1',
      SAND_DISABLE_ANALYTICS: '1',
      SAND_HOST_IN_BOX: '1',
      SAND_PACKAGED: '1',
      SAND_BOX_MAX_WINDOWS: '1',
    };
    const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    t.after(() => {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    });

    const library = createRequire(import.meta.url)(join(workSeed, 'host-library-reliable.cjs'));
    await loadRecoveredHostCore(library, reliableDir);
    const host = new library.SandHost({
      environment: library.readSandHostEnvironment(process.env),
      startExtensions: createExtensionStarter(library, {
        apiFormat: 'openai',
        baseUrl: `${base}/v1`,
        apiKey: 'test-key',
        model: 'gpt-4o-mini',
        policy: defaultPolicy('gpt-4o-mini'),
        usageDirectory: join(stateDir, 'usage'),
        routingDirectory: join(stateDir, 'routing'),
      }),
    });

    const rosterEvents = [];
    let unsubRoster;
    try {
      await host.start();
      unsubRoster = host.transcript.roster.subscribe((event) => {
        rosterEvents.push(event);
      });
      const api = preserveGatewayReplyFields(host.getApi());
      const botA = (await api.createAgent({ name: 'react-bot-a', description: 'primary' })).agent.id;
      const botB = (await api.createAgent({ name: 'react-bot-b', description: 'secondary' })).agent.id;
      await api.openAgent({ id: botA });

      // Case 1: Invalid guessed address produces upstream error, valid [t0u] succeeds, persists reaction, and ends turn.
      await api.sendPrompt({ agentId: botA, prompt: 'CASE_INVALID_THEN_REACT', clientNonce: 'c1' });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);

      assert.match(userPromptsSeen[0], /<user_query>\r?\n\[t0u\]\r?\nCASE_INVALID_THEN_REACT\r?\n<\/user_query>/);
      assert.ok(
        toolResultsSeen.some((text) => text.includes('"t630u0" isn\'t a valid message address. React with the [t3u]-style tag shown on the user\'s message.')),
        `expected invalid address error, got: ${JSON.stringify(toolResultsSeen)}`,
      );
      let transcriptA = await api.getAgentTranscript({ id: botA });
      const entryT0u = transcriptA.find((e) => e.id === 't0u');
      assert.deepEqual(entryT0u?.reactions, [{ emoji: '👍', by: botA }]);
      assert.equal(
        transcriptA.filter((e) => e.kind === 'send-message').length,
        0,
        'end_turn reaction must not emit extra fallback text messages',
      );
      assert.ok(
        rosterEvents.some((ev) => ev.type === 'updated' && ev.agentId === botA && ev.entry?.id === 't0u'
          && ev.entry.reactions?.some((r) => r.emoji === '👍' && r.by === botA)),
        'expected real-time updated roster event for reaction on active session',
      );

      // Case 2: User reaction ('me') coexists with Bot reaction and Bot toggle-off leaves user reaction intact.
      await api.reactToMessage({ agentId: botA, entryId: 't0u', emoji: '❤️' });
      await api.sendPrompt({ agentId: botA, prompt: 'CASE_TOGGLE_T0U', clientNonce: 'c2-toggle' });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      transcriptA = await api.getAgentTranscript({ id: botA });
      assert.deepEqual(transcriptA.find((e) => e.id === 't0u')?.reactions, [{ emoji: '❤️', by: 'me' }]);

      await api.sendPrompt({ agentId: botA, prompt: 'CASE_ADD_CELEBRATE_T0U', clientNonce: 'c2-add' });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      transcriptA = await api.getAgentTranscript({ id: botA });
      assert.deepEqual(
        transcriptA.find((e) => e.id === 't0u')?.reactions,
        [{ emoji: '❤️', by: 'me' }, { emoji: '🎉', by: botA }],
      );

      // Case 3: Reply-quoted turn and normal turn after a hidden scheduled routine wake both keep [tNu] and react.
      await api.sendPrompt({
        agentId: botA,
        prompt: 'CASE_REPLY_REACT',
        clientNonce: 'c3-reply',
        replyToId: 't0u',
        replyQuote: 'CASE_INVALID_THEN_REACT',
      });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      const replyPrompt = userPromptsSeen.find((p) => p.includes('CASE_REPLY_REACT'));
      assert.match(replyPrompt, /<user_query>\r?\n\[t3u\]\r?\n\[In reply to t0u: "CASE_INVALID_THEN_REACT"\]\r?\nCASE_REPLY_REACT\r?\n<\/user_query>/);
      transcriptA = await api.getAgentTranscript({ id: botA });
      assert.deepEqual(transcriptA.find((e) => e.id === 't3u')?.reactions, [{ emoji: '❤️', by: botA }]);

      await host.transcript.runServerScheduledAutomation({
        agentId: botA,
        automation: { id: 'routine-1', prompt: 'ROUTINE_WAKE_CHECK' },
        runUuid: 'run-uuid-1',
      });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      const routinePrompt = userPromptsSeen.find((p) => p.includes('ROUTINE_WAKE_CHECK'));
      assert.ok(routinePrompt, 'routine wake should have run');
      assert.doesNotMatch(routinePrompt, /^\[t\d+u\]/m, 'hidden routine wake must not carry a [tNu] address tag');

      await api.sendPrompt({ agentId: botA, prompt: 'CASE_POST_ROUTINE_REACT', clientNonce: 'c3-post-routine' });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      const postRoutinePrompt = userPromptsSeen.find((p) => p.includes('CASE_POST_ROUTINE_REACT'));
      assert.match(postRoutinePrompt, /<user_query>\r?\n\[t4u\]\r?\nCASE_POST_ROUTINE_REACT\r?\n<\/user_query>/);
      transcriptA = await api.getAgentTranscript({ id: botA });
      assert.deepEqual(transcriptA.find((e) => e.id === 't4u')?.reactions, [{ emoji: '✅', by: botA }]);

      // Case 4: Background (non-active) session persists reaction and emits live roster updated event.
      await api.openAgent({ id: botB });
      const rosterCountBeforeBg = rosterEvents.length;
      await api.sendPrompt({ agentId: botA, prompt: 'CASE_BG_REACT', clientNonce: 'c4-bg' });
      await host.transcript.runLifecycle.drainExclusiveRuns(botA);
      transcriptA = await api.getAgentTranscript({ id: botA });
      assert.deepEqual(transcriptA.find((e) => e.id === 't5u')?.reactions, [{ emoji: '🔥', by: botA }]);
      assert.ok(
        rosterEvents.slice(rosterCountBeforeBg).some(
          (ev) => ev.type === 'updated' && ev.agentId === botA && ev.entry?.id === 't5u'
            && ev.entry.reactions?.some((r) => r.emoji === '🔥' && r.by === botA),
        ),
        'expected real-time updated roster event for reaction on background session',
      );
    } finally {
      unsubRoster?.();
      await host.dispose();
    }
  });
}
