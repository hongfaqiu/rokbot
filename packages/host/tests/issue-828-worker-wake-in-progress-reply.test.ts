import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHostServer } from '../src/server/app.js';

/**
 * `hasRecentSubstantiveBotReplyForWorker` (storage/repos/transcript.ts) is what suppresses the
 * parent wake when the parent has *already* written a substantive (>=160 chars) reply around the
 * time a background worker settled. Without `targetUserSeq` (the common case for a plain user
 * message) it queries `timestamp_ms >= startedAtMs`.
 *
 * A streaming reply keeps the timestamp of its FIRST visible token (`turn-reply-buffer.ts`:
 * `draft.timestampMs ??= Date.now()`, never updated on finalize). So when the parent starts
 * replying, dispatches a background worker mid-reply, and then continues to a >=160-char answer,
 * the reply's `timestamp_ms` is BEFORE the worker's `startedAtMs` and the query misses it:
 * `suppressedByRecentParentReply = false` → `willWakeParent = true` (requireParentReport) →
 * the parent is woken again after it already answered, producing a duplicate reply and an extra
 * hidden-turn extraction.
 */

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function startMockOpenAi() {
  return new Promise<{ url: string; close: () => Promise<void> }>((resolve) => {
    const srv = http.createServer(async (_req, res) => {
      res.setHeader('content-type', 'text/event-stream');
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: 'NO_REPLY' } }] })}\n\ndata: [DONE]\n\n`);
    });
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${port}/v1`, close: () => new Promise<void>((r) => srv.close(() => r())) });
    });
  });
}

const cleanups2: Array<() => Promise<void> | void> = [];

async function bootServer(opts: { mockUrl: string }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-wake-suppress-'));
  const server = createHostServer({
    dataDir: dir,
    port: 0,
    forceDemoLlm: false,
    boxMode: 'host',
    hostBoxWorkspaceDir: path.join(dir, 'workspace'),
  });
  cleanups.push(async () => {
    server.kernel.backgroundJobs.shutdownAll();
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
  server.db.saveModelConfig(
    {
      version: 1,
      providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: opts.mockUrl, apiKey: 'sk-mock-1234' }],
      profiles: [
        { id: 'prof-mock', name: 'MockM', providerId: 'p-mock', model: 'mock-model', contextWindowTokens: 200_000, summaryThresholdTokens: 150_000 },
      ],
      defaultRoute: { profileId: 'prof-mock', effort: 'default', fallbacks: [] },
      botRoutes: {},
      scenarioRoutes: {},
    },
    'ok',
    null,
  );
  await server.start(false);
  return server;
}

const LONG_REPLY = 'A'.repeat(220);
const SHORT_REPLY = 'ok, looking into it now';

describe('worker wake suppression vs. a parent reply that started before the worker was dispatched', () => {
  it('a >=160-char parent reply whose first token predates startedAtMs still suppresses the wake', async () => {
    const mock = await startMockOpenAi();
    cleanups.push(() => mock.close());
    const server = await bootServer({ mockUrl: mock.url });
    server.db.saveMemoryConfig({ enabled: true });

    const t0 = Date.now();
    // The user turn the worker is dispatched from (3 s before the worker starts).
    server.db.appendTranscriptEntry('main', {
      kind: 'message',
      id: 'user-mid',
      role: 'user',
      content: 'Please check the backup window and explain why it matters.',
      timestampMs: t0 - 3000,
    });
    // Parent reply: first visible token at t0-2000 (before the worker starts); by the time the
    // worker settles it is finalized (`streaming: false`) but keeps the first-token timestamp.
    server.db.appendTranscriptEntry('main', {
      kind: 'send-message',
      id: 'reply-mid',
      streaming: false,
      message: { type: 'text', content: LONG_REPLY },
      timestampMs: t0 - 2000,
    });
    // …worker dispatched at t0-1000 while the reply is still streaming…
    const startedAtMs = t0 - 1000;
    server.db.upsertSubagentSession({
      id: 'sub-mid-reply',
      parentAgentId: 'main',
      conversationAgentId: 'main',
      subagentType: 'generalPurpose',
      prompt: 'Check backup window',
      status: 'running',
      messagesJson: '[]',
      result: '',
      stepsCompleted: 0,
      tokensUsed: 0,
      background: true,
      startedAtMs,
      requireParentReport: true,
    } as never);
    // (reply is finalized after the dispatch; timestamp_ms stays at the first token)

    const wake = vi.fn();
    (server.kernel.workerCompletion as unknown as { deps: { runHiddenTurn: unknown } }).deps.runHiddenTurn = wake;
    const planB = vi.spyOn(server.kernel.memoryExtractor, 'noteWorkerSettled');
    const suppress = vi.spyOn(server.db, 'hasRecentSubstantiveBotReplyForWorker');

    server.kernel.workerCompletion.settle(
      {
        id: 'sub-mid-reply',
        parentAgentId: 'main',
        conversationAgentId: 'main',
        subagentType: 'generalPurpose',
        prompt: 'Check backup window',
        status: 'done',
        startedAtMs,
        endedAtMs: t0,
        stepsCompleted: 1,
        background: true,
        requireParentReport: true,
      } as never,
      { status: 'done', result: '<<STATUS: done>> backup window is 02:00-03:00 UTC, retention 14 days', stepsCompleted: 1 },
    );
    await server.kernel.drainAgent('main');
    await new Promise((r) => setTimeout(r, 300));

    // The parent already answered at length; it must not be woken again.
    expect(wake).not.toHaveBeenCalled();
    // Quiet done + suppressed wake -> Plan B records the worker summary instead.
    expect(planB).toHaveBeenCalledTimes(1);
  });

  it('a user message that arrives after the dispatch still triggers the wake (no over-suppression)', async () => {
    const mock = await startMockOpenAi();
    cleanups.push(() => mock.close());
    const server = await bootServer({ mockUrl: mock.url });
    server.db.saveMemoryConfig({ enabled: true });
    const t0 = Date.now();
    server.db.appendTranscriptEntry('main', { kind: 'message', id: 'user-a', role: 'user', content: 'first question', timestampMs: t0 - 3000 });
    server.db.appendTranscriptEntry('main', { kind: 'send-message', id: 'reply-long-a', streaming: false, message: { type: 'text', content: LONG_REPLY }, timestampMs: t0 - 2500 });
    const startedAtMs = t0 - 1000;
    // user speaks again after the worker was dispatched
    server.db.appendTranscriptEntry('main', { kind: 'message', id: 'user-b', role: 'user', content: 'and also tell me about retention', timestampMs: t0 - 500 });
    server.db.upsertSubagentSession({
      id: 'sub-after-user-b', parentAgentId: 'main', conversationAgentId: 'main', subagentType: 'generalPurpose',
      prompt: 'Check backup window', status: 'done', messagesJson: '[]', result: 'x', stepsCompleted: 1, tokensUsed: 0,
      background: true, startedAtMs, requireParentReport: true,
    } as never);
    const wake = vi.fn();
    (server.kernel.workerCompletion as unknown as { deps: { runHiddenTurn: unknown } }).deps.runHiddenTurn = wake;
    server.kernel.workerCompletion.settle(
      { id: 'sub-after-user-b', parentAgentId: 'main', conversationAgentId: 'main', subagentType: 'generalPurpose', prompt: 'Check backup window', status: 'done', startedAtMs, endedAtMs: t0, stepsCompleted: 1, background: true, requireParentReport: true } as never,
      { status: 'done', result: '<<STATUS: done>> backup window is 02:00-03:00 UTC, retention 14 days', stepsCompleted: 1 },
    );
    await server.kernel.drainAgent('main');
    await vi.waitFor(() => expect(wake).toHaveBeenCalled(), { timeout: 2000 });
  });

  it('control: a short (<160) reply before dispatch does NOT suppress (user still expects the report)', async () => {
    const mock = await startMockOpenAi();
    cleanups.push(() => mock.close());
    const server = await bootServer({ mockUrl: mock.url });
    server.db.saveMemoryConfig({ enabled: true });
    const t0 = Date.now();
    server.db.appendTranscriptEntry('main', {
      kind: 'message',
      id: 'user-short',
      role: 'user',
      content: 'Please check the backup window.',
      timestampMs: t0 - 3000,
    });
    server.db.appendTranscriptEntry('main', {
      kind: 'send-message',
      id: 'reply-short',
      streaming: false,
      message: { type: 'text', content: SHORT_REPLY },
      timestampMs: t0 - 2000,
    });
    const startedAtMs = t0 - 1000;
    server.db.upsertSubagentSession({
      id: 'sub-after-short',
      parentAgentId: 'main',
      conversationAgentId: 'main',
      subagentType: 'generalPurpose',
      prompt: 'Check backup window',
      status: 'done',
      messagesJson: '[]',
      result: 'x',
      stepsCompleted: 1,
      tokensUsed: 0,
      background: true,
      startedAtMs,
      requireParentReport: true,
    } as never);
    const wake = vi.fn();
    (server.kernel.workerCompletion as unknown as { deps: { runHiddenTurn: unknown } }).deps.runHiddenTurn = wake;
    server.kernel.workerCompletion.settle(
      {
        id: 'sub-after-short', parentAgentId: 'main', conversationAgentId: 'main', subagentType: 'generalPurpose',
        prompt: 'Check backup window', status: 'done', startedAtMs, endedAtMs: t0, stepsCompleted: 1, background: true, requireParentReport: true,
      } as never,
      { status: 'done', result: '<<STATUS: done>> backup window is 02:00-03:00 UTC, retention 14 days', stepsCompleted: 1 },
    );
    await server.kernel.drainAgent('main');
    await vi.waitFor(() => expect(wake).toHaveBeenCalled(), { timeout: 2000 });
  });
});
