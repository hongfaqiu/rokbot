import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatUserFacingTurnError,
  isTransientStreamDisconnectError,
  STREAM_INTERRUPTION_CONTINUATION_PROMPT,
} from '../src/kernel/engine/turn-state.js';
import { ProviderError } from '../src/kernel/providers/types.js';
import { stripContinuationOverlap } from '../src/kernel/turn-stream.js';
import { createHostServer, type HostServer } from '../src/server/app.js';

function makeMidStreamEconnresetError(): TypeError {
  const err = new TypeError('terminated');
  (err as unknown as { cause: Error }).cause = new Error('read ECONNRESET');
  return err;
}

function makePartialThenErrorSseResponse(chunks: string[], err: Error): Response {
  const encoder = new TextEncoder();
  let idx = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx < chunks.length) {
        const line = `data: ${JSON.stringify({
          id: 'chatcmpl-mid',
          choices: [{ index: 0, delta: { content: chunks[idx]! } }],
        })}\n\n`;
        idx += 1;
        controller.enqueue(encoder.encode(line));
        return;
      }
      controller.error(err);
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function makeCompleteSseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const lines = chunks
    .map(
      (delta, i) =>
        `data: ${JSON.stringify({
          id: 'chatcmpl-ok',
          choices: [
            {
              index: 0,
              delta: { content: delta },
              ...(i === chunks.length - 1 ? { finish_reason: 'stop' } : {}),
            },
          ],
        })}\n\n`,
    )
    .join('') + 'data: [DONE]\n\n';
  return new Response(encoder.encode(lines), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function configureTestModel(server: HostServer): void {
  server.db.saveModelConfig(
    {
      version: 1,
      providers: [
        {
          id: 'p-test',
          name: 'TestProvider',
          apiFormat: 'openai',
          baseUrl: 'https://llm.example.test/v1',
          apiKey: 'sk-test-123',
        },
      ],
      profiles: [{ id: 'm-test', name: 'TestModel', providerId: 'p-test', model: 'gpt-test' }],
      defaultRoute: { profileId: 'm-test', effort: 'default', fallbacks: [] },
      botRoutes: {},
      scenarioRoutes: {},
    },
    'ok',
    null,
  );
  server.router.reloadFromDb();
}

describe('Mid-stream disconnect (ECONNRESET) detection, recovery, and humanization', () => {
  let tmpDir: string;
  let server: HostServer;
  let adminUserId: string;
  const capturedBodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  let fetchHandler: (url: string, init?: RequestInit) => Promise<Response>;

  beforeEach(async () => {
    capturedBodies.length = 0;
    fetchHandler = async () => makeCompleteSseResponse(['default ok']);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-midstream-'));
    server = createHostServer({
      dataDir: tmpDir,
      port: 0,
      forceDemoLlm: false,
      fetchImpl: (async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (init?.body && typeof init.body === 'string') {
          try {
            capturedBodies.push(JSON.parse(init.body) as { messages: Array<{ role: string; content: unknown }> });
          } catch {
            // ignore non-json body
          }
        }
        return fetchHandler(url, init);
      }) as typeof fetch,
    });
    const setup = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    adminUserId = setup.id;
    server.db.setHostSettings(adminUserId, 'admin', { streamingReplies: true });
    await server.start(false);
    configureTestModel(server);
    vi.spyOn(server.router, 'getTransientRetryDelaysMs').mockReturnValue([5, 5]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unit: classifies mid-stream errors, humanizes error strings, and deduplicates continuation overlaps', () => {
    const streamErr = new ProviderError('Stream error: terminated (read ECONNRESET)', null, true, 'p-test');
    const idleErr = new ProviderError('Stream idle timeout after 90000ms', 504, true, 'p-test');
    const authErr = new ProviderError('Invalid API key', 401, false, 'p-test');

    expect(isTransientStreamDisconnectError(streamErr)).toBe(true);
    expect(isTransientStreamDisconnectError(idleErr)).toBe(true);
    expect(isTransientStreamDisconnectError(authErr)).toBe(false);

    expect(formatUserFacingTurnError(streamErr, '帮我查一下')).toContain('网络连接中断');
    expect(formatUserFacingTurnError(streamErr, 'Check this')).toContain('Network connection was interrupted');
    expect(formatUserFacingTurnError(idleErr, '帮我查一下')).toContain('网络连接超时');
    expect(formatUserFacingTurnError(new Error('simulated upstream failure'), '帮我查一下')).toBe(
      'simulated upstream failure',
    );

    expect(stripContinuationOverlap('1. Check config\n2. Restart worker ', '2. Restart worker and verify.')).toBe(
      'and verify.',
    );
    expect(stripContinuationOverlap('Here is a complete sentence prefix: ', 'Here is a complete sentence prefix: and more.')).toBe(
      'and more.',
    );
    expect(stripContinuationOverlap('Part 1 ', 'Part 2')).toBe('Part 2');
  });

  it('recovers seamlessly when parseSse throws mid-stream ECONNRESET after partial visible output, keeping a single bubble', async () => {
    let calls = 0;
    fetchHandler = async () => {
      calls += 1;
      if (calls === 1) {
        return makePartialThenErrorSseResponse(['第一段输出，', '正在继续'], makeMidStreamEconnresetError());
      }
      return makeCompleteSseResponse(['正在继续', '后面的完整结果。']);
    };

    const transcriptEvents: Array<{ type?: string; entry?: { id?: string; kind?: string; streaming?: boolean } }> = [];
    const origPublish = server.bus.publish.bind(server.bus);
    server.bus.publish = ((event: string, payload: unknown, opts?: unknown) => {
      if (event === 'transcript') {
        transcriptEvents.push(payload as { type?: string; entry?: { id?: string; kind?: string; streaming?: boolean } });
      }
      return origPublish(event as never, payload as never, opts as never);
    }) as typeof server.bus.publish;

    await server.kernel.sendPrompt({
      agentId: 'main',
      userId: adminUserId,
      prompt: '请执行一个长任务并汇报结果',
      clientNonce: 'midstream-recover-1',
    });
    await server.kernel.drainAgent('main');

    expect(calls).toBe(2);
    expect(capturedBodies.length).toBe(2);
    const secondMsgs = capturedBodies[1]!.messages;
    expect(secondMsgs.some((m) => m.role === 'assistant' && m.content === '第一段输出，正在继续')).toBe(true);
    expect(
      secondMsgs.some(
        (m) => m.role === 'user' && String(m.content).includes(STREAM_INTERRUPTION_CONTINUATION_PROMPT),
      ),
    ).toBe(true);

    const tail = server.db.getTranscriptTail('main', undefined, 30).entries;
    const replies = tail.filter((e) => e.kind === 'send-message');
    expect(replies).toHaveLength(1);
    const reply = replies[0] as { streaming?: boolean; message?: { content?: string } };
    expect(reply.streaming).toBe(false);
    // Tail overlap ("正在继续" is 4 chars < min 12, or wait: let's verify exact deduplication with >=12 chars in next test!)
    expect(reply.message?.content).toContain('第一段输出，正在继续');
    expect(reply.message?.content).toContain('后面的完整结果。');

    const ended = tail.find((e) => e.kind === 'turn-ended') as { status?: string; error?: string } | undefined;
    expect(ended?.status).toBe('completed');
    expect(ended?.error).toBeUndefined();
    const runErrors = server.db.listActivityInbox(adminUserId, { limit: 20 }).filter((i) => i.kind === 'run-error');
    expect(runErrors).toHaveLength(0);
    // Only one reply bubble was ever appended
    const appendedReplies = transcriptEvents.filter(
      (ev) => ev.type === 'appended' && ev.entry?.kind === 'send-message',
    );
    expect(appendedReplies).toHaveLength(1);
  });

  it('deduplicates repeated tail overlap and full prefix restart on mid-stream continuation', async () => {
    let calls = 0;
    fetchHandler = async () => {
      calls += 1;
      if (calls === 1) {
        return makePartialThenErrorSseResponse(
          ['1. Checked nginx config.\n2. Inspecting upstream socket timeout '],
          makeMidStreamEconnresetError(),
        );
      }
      return makeCompleteSseResponse(['Inspecting upstream', ' socket timeout ', 'and verified fix.']);
    };

    await server.kernel.sendPrompt({
      agentId: 'main',
      userId: adminUserId,
      prompt: 'Check the issue',
      clientNonce: 'midstream-overlap-1',
    });
    await server.kernel.drainAgent('main');

    expect(calls).toBe(2);
    const tail = server.db.getTranscriptTail('main', undefined, 20).entries;
    const replies = tail.filter((e) => e.kind === 'send-message');
    expect(replies).toHaveLength(1);
    expect((replies[0] as { message?: { content?: string } }).message?.content).toBe(
      '1. Checked nginx config.\n2. Inspecting upstream socket timeout and verified fix.',
    );
  });

  it('retries cleanly without assistant prefill when ECONNRESET happens before visible text (e.g. inside <think>)', async () => {
    let calls = 0;
    fetchHandler = async () => {
      calls += 1;
      if (calls === 1) {
        return makePartialThenErrorSseResponse(['<think>let me check'], makeMidStreamEconnresetError());
      }
      return makeCompleteSseResponse(['Clean final reply.']);
    };

    await server.kernel.sendPrompt({
      agentId: 'main',
      userId: adminUserId,
      prompt: 'Quick question',
      clientNonce: 'midstream-think-only-1',
    });
    await server.kernel.drainAgent('main');

    expect(calls).toBe(2);
    const secondMsgs = capturedBodies[1]!.messages;
    expect(secondMsgs.some((m) => m.role === 'assistant')).toBe(false);

    const tail = server.db.getTranscriptTail('main', undefined, 20).entries;
    const replies = tail.filter((e) => e.kind === 'send-message');
    expect(replies).toHaveLength(1);
    expect((replies[0] as { message?: { content?: string } }).message?.content).toBe('Clean final reply.');
  });

  it('caps mid-stream retries, finalizes partial reply without leaving streaming=true, and surfaces human-readable error', async () => {
    let calls = 0;
    fetchHandler = async () => {
      calls += 1;
      return makePartialThenErrorSseResponse([`部分进度${calls}。`], makeMidStreamEconnresetError());
    };

    await server.kernel.sendPrompt({
      agentId: 'main',
      userId: adminUserId,
      prompt: '执行任务一直断线测试',
      clientNonce: 'midstream-exhaust-1',
    });
    await server.kernel.drainAgent('main');

    // 1 initial attempt + MAX_MID_STREAM_RETRIES_PER_STEP (2) retries = 3 total calls
    expect(calls).toBe(3);

    const tail = server.db.getTranscriptTail('main', undefined, 30).entries;
    const replies = tail.filter((e) => e.kind === 'send-message');
    expect(replies).toHaveLength(1);
    const partialReply = replies[0] as { streaming?: boolean; message?: { content?: string } };
    expect(partialReply.streaming).toBe(false);
    expect(partialReply.message?.content).toBe('部分进度1。部分进度2。部分进度3。');

    const ended = tail.find((e) => e.kind === 'turn-ended') as { status?: string; error?: string } | undefined;
    expect(ended?.status).toBe('error');
    expect(ended?.error).toContain('网络连接中断');
    expect(ended?.error).not.toContain('ECONNRESET');

    const runErrors = server.db.listActivityInbox(adminUserId, { limit: 20 }).filter((i) => i.kind === 'run-error');
    expect(runErrors).toHaveLength(1);
    expect(runErrors[0]!.body).toContain('网络连接中断');
  });

  it('recovers from mid-stream ECONNRESET inside WorkerLoop subagent execution', async () => {
    let calls = 0;
    fetchHandler = async () => {
      calls += 1;
      if (calls === 1) {
        return makePartialThenErrorSseResponse(['Worker analysis part 1, '], makeMidStreamEconnresetError());
      }
      return makeCompleteSseResponse(['and worker analysis part 2.']);
    };

    const outcome = await server.kernel.runSubagent({
      parentAgentId: 'main',
      conversationAgentId: 'main',
      userId: adminUserId,
      prompt: 'Analyze logs',
      subagentType: 'subagent',
    });

    expect(calls).toBe(2);
    expect(outcome.ok).toBe(true);
    expect(outcome.result).toBe('Worker analysis part 1, and worker analysis part 2.');
  });
});
