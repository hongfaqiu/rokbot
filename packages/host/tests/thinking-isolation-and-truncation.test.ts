import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HostHttpClient } from '@rokbot/protocol';
import { LENGTH_REASONING_TRUNCATION_PROMPT } from '../src/kernel/engine/turn-state.js';
import { stripThinkTagBlocks, ThinkTagSplitter } from '../src/kernel/providers/think-tag-filter.js';
import { createHostServer, type HostServer } from '../src/server/app.js';
import { uuid } from '../src/util/ids.js';

describe('Thinking isolation, length truncation continuation, and hidden-turn silence', () => {
  const cleanups: Array<{ server?: HostServer; httpServer?: http.Server; dir?: string }> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const c = cleanups.pop()!;
      if (c.server) await c.server.stop();
      if (c.httpServer) await new Promise<void>((r) => c.httpServer!.close(() => r()));
      if (c.dir) fs.rmSync(c.dir, { recursive: true, force: true });
    }
  });

  async function setupMockServer(
    handler: (body: { messages: Array<{ role: string; content: unknown }> }, callIndex: number) => Array<Record<string, unknown>>,
  ) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-think-iso-'));
    cleanups.push({ dir });

    let calls = 0;
    const recordedBodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
    const mockUpstream = http.createServer((req, res) => {
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          calls += 1;
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            messages: Array<{ role: string; content: unknown }>;
          };
          recordedBodies.push(body);
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          const frames = handler(body, calls);
          for (const frame of frames) {
            res.write(`data: ${JSON.stringify(frame)}\n\n`);
          }
          res.write('data: [DONE]\n\n');
          res.end();
        });
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((r) => mockUpstream.listen(0, '127.0.0.1', r));
    cleanups.push({ httpServer: mockUpstream });
    const port = (mockUpstream.address() as { port: number }).port;

    const server = createHostServer({ dataDir: dir, port: 0, forceDemoLlm: false });
    server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    await server.start(false);
    cleanups.push({ server });

    const paired = server.auth.pair(
      { deviceName: 'Desktop', platform: 'desktop', clientDeviceId: 'ti-1', password: 'password123' },
      server.url,
    );
    const client = new HostHttpClient({ baseUrl: server.url, token: paired.token });

    await fetch(`${server.url}/local/model`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${paired.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: 1,
        providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-test' }],
        profiles: [{ id: 'prof-mock', name: 'Mock', providerId: 'p-mock', model: 'deepseek-v4.1-flash' }],
        defaultRoute: { profileId: 'prof-mock', effort: 'default', fallbacks: [] },
        botRoutes: {},
        scenarioRoutes: {},
      }),
    });

    return { server, client, token: paired.token, getCalls: () => calls, recordedBodies };
  }

  it('ThinkTagSplitter isolates <think>/<thinking>/<thought>/<reasoning> everywhere while preserving code blocks', () => {
    const splitter = new ThinkTagSplitter();
    const chunks = [
      '  \n<think',
      'ing>first internal note</thinking>\n\n',
      'Hello user.\n',
      '<thought>mid-stream deliberation</thought>\n',
      '```xml\n<think>keep inside fence</think>\n```\n',
      'Also use `<reasoning>inline</reasoning>` carefully.\n',
      '<reasoning>hidden tail</rea',
      'soning>\nFinal line.',
    ];
    const events = [...chunks.flatMap((c) => splitter.push(c)), ...splitter.finish()];
    const reasoning = events.filter((e) => e.type === 'reasoning').map((e) => e.delta).join('');
    const text = events.filter((e) => e.type === 'text').map((e) => e.delta).join('');

    expect(reasoning).toContain('first internal note');
    expect(reasoning).toContain('mid-stream deliberation');
    expect(reasoning).toContain('hidden tail');
    expect(text).toContain('Hello user.');
    expect(text).toContain('```xml\n<think>keep inside fence</think>\n```');
    expect(text).toContain('`<reasoning>inline</reasoning>`');
    expect(text).toContain('Final line.');
    expect(text).not.toContain('first internal note');
    expect(text).not.toContain('mid-stream deliberation');
    expect(text).not.toContain('hidden tail');

    expect(stripThinkTagBlocks('<thought>secret</thought>\nVisible answer')).toBe('Visible answer');
    expect(stripThinkTagBlocks('Visible</think>\nMore')).toBe('Visible\nMore');
  });

  it('handles OpenAI-compat thinking/thought/reasoning_details and array content without leaking to transcript', async () => {
    const { server, client } = await setupMockServer(() => [
      { choices: [{ delta: { thinking: 'Hidden thinking field. ' }, finish_reason: null }] },
      { choices: [{ delta: { thought: 'Hidden thought field. ' }, finish_reason: null }] },
      { choices: [{ delta: { reasoning_details: [{ text: 'Hidden details.' }] }, finish_reason: null }] },
      {
        choices: [
          {
            delta: {
              content: [
                { type: 'thinking', thinking: 'Array thinking block.' },
                { type: 'text', text: '<reasoning>Inline tag.</reasoning>\nClean final reply.' },
              ],
            },
            finish_reason: null,
          },
        ],
      },
      { choices: [{ delta: {}, finish_reason: 'stop' }] },
    ]);

    await client.sendPrompt({ agentId: 'main', clientNonce: uuid(), prompt: 'Test fields' });
    await server.kernel.drainAgent('main');

    const tail = (await client.getAgentTranscriptTail({ id: 'main' })).entries;
    const replies = tail
      .filter((e) => e.kind === 'send-message')
      .map((e) => String((e as { message?: { content?: string } }).message?.content ?? ''));
    expect(replies).toEqual(['Clean final reply.']);
    expect(tail.some((e) => e.kind === 'reasoning' || e.kind === 'thinking')).toBe(false);
  });

  it('stitches mid-word length truncation into a single bubble and uses reasoning-safe prompt when reasoning truncated', async () => {
    // 1. Mid-word text truncation should stitch cleanly into ONE bubble ("Use triplets.").
    const h1 = await setupMockServer((body, callIdx) => {
      if (callIdx === 1) {
        return [
          { choices: [{ delta: { reasoning_content: 'Think...' }, finish_reason: null }] },
          { choices: [{ delta: { content: 'Use tri' }, finish_reason: 'length' }] },
        ];
      }
      expect(body.messages.at(-1)?.role).toBe('user');
      expect(String(body.messages.at(-1)?.content ?? '')).toContain('exceeded the output token limit');
      return [
        { choices: [{ delta: { content: 'plets.' }, finish_reason: 'stop' }] },
      ];
    });

    await h1.client.sendPrompt({ agentId: 'main', clientNonce: uuid(), prompt: 'Say triplets' });
    await h1.server.kernel.drainAgent('main');

    const tail1 = h1.server.db.getTranscriptTail('main', undefined, 20).entries;
    const replies1 = tail1
      .filter((e) => e.kind === 'send-message')
      .map((e) => String((e as { message?: { content?: string } }).message?.content ?? ''));
    expect(replies1).toEqual(['Use triplets.']);

    // 2. Reasoning-only truncation (empty textAccum) must NOT ask to "Continue from where you left off"
    const h2 = await setupMockServer((body, callIdx) => {
      if (callIdx === 1) {
        return [
          { choices: [{ delta: { reasoning_content: 'Long unfinished thought ending mid' }, finish_reason: 'length' }] },
        ];
      }
      expect(String(body.messages.at(-1)?.content ?? '')).toBe(LENGTH_REASONING_TRUNCATION_PROMPT);
      return [
        { choices: [{ delta: { content: 'Here is the direct concise answer.' }, finish_reason: 'stop' }] },
      ];
    });

    await h2.client.sendPrompt({ agentId: 'main', clientNonce: uuid(), prompt: 'Give concise answer' });
    await h2.server.kernel.drainAgent('main');

    const tail2 = h2.server.db.getTranscriptTail('main', undefined, 20).entries;
    const replies2 = tail2
      .filter((e) => e.kind === 'send-message')
      .map((e) => String((e as { message?: { content?: string } }).message?.content ?? ''));
    expect(replies2).toEqual(['Here is the direct concise answer.']);
  });

  it('does not nudge silence-allowed hidden turns with empty-response or promise retries', async () => {
    const h = await setupMockServer((_body, callIdx) => {
      if (callIdx === 1) {
        return [
          { choices: [{ delta: { reasoning_content: 'Nothing worth reporting to user.' }, finish_reason: null }] },
          { choices: [{ delta: { content: '**NO_REPLY**' }, finish_reason: 'stop' }] },
        ];
      }
      return [{ choices: [{ delta: { content: 'SHOULD_NOT_BE_CALLED' }, finish_reason: 'stop' }] }];
    });

    await h.server.kernel.runHiddenTurn('main', 'admin', 'Background event notification', { role: 'parent' });
    await h.server.kernel.drainAgent('main');

    expect(h.getCalls()).toBe(1);
    const tail = h.server.db.getTranscriptTail('main', undefined, 20).entries;
    expect(tail.filter((e) => e.kind === 'send-message')).toHaveLength(0);
  });

  it('strips legacy <think> blocks from buildChatHistory and avoids trailing assistant prefill on follow-up turns', async () => {
    const h = await setupMockServer(() => [
      { choices: [{ delta: { content: 'Follow-up completed.' }, finish_reason: 'stop' }] },
    ]);

    h.server.db.appendTranscriptEntry('main', {
      kind: 'message',
      id: 'u-hist-1',
      role: 'user',
      content: 'Initial question',
      timestampMs: Date.now() - 2000,
    });
    h.server.db.appendTranscriptEntry('main', {
      kind: 'send-message',
      id: 'r-hist-1',
      message: { type: 'text', content: '<think>legacy leaked thought</think>\nInitial answer.' },
      timestampMs: Date.now() - 1000,
    });

    h.server.kernel.runFollowUpTurn('main', 'admin', '');
    await h.server.kernel.drainAgent('main');

    expect(h.recordedBodies).toHaveLength(1);
    const sentMessages = h.recordedBodies[0]!.messages;
    const prevAssistant = sentMessages.find((m) => m.role === 'assistant');
    expect(prevAssistant?.content).toBe('Initial answer.');
    expect(String(prevAssistant?.content ?? '')).not.toContain('legacy leaked thought');
    expect(sentMessages.at(-1)?.role).toBe('user');
  });
});
