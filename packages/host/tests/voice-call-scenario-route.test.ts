import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ScenarioKeySchema } from '@rokbot/protocol';
import { createHostServer, type HostServer } from '../src/server/app.js';

const servers: HostServer[] = [];
const mockServers: Array<{ close: () => Promise<void> }> = [];
const tmpDirs: string[] = [];

afterEach(async () => {
  await Promise.allSettled(servers.splice(0).map((s) => s.stop()));
  await Promise.allSettled(mockServers.splice(0).map((m) => m.close()));
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface RecordedCall {
  model: string;
  messages: Array<{ role: string; content: unknown; tool_calls?: unknown[] }>;
  tools?: unknown[];
}

function startMockOpenAi() {
  return new Promise<{ url: string; calls: RecordedCall[]; close: () => Promise<void> }>((resolve) => {
    const calls: RecordedCall[] = [];
    const srv = http.createServer(async (req, res) => {
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RecordedCall;
        calls.push(body);
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        const reply = `Reply from ${body.model}`;
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-voice-test',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            id: 'chatcmpl-voice-test',
            object: 'chat.completion.chunk',
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 120, completion_tokens: 12, total_tokens: 132 },
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      const close = () => new Promise<void>((r) => srv.close(() => r()));
      mockServers.push({ close });
      resolve({ url: `http://127.0.0.1:${addr.port}/v1`, calls, close });
    });
  });
}

describe('voiceCall scenario route (lightweight voice sidecar)', () => {
  it('routes streamVoiceTurn to scenarioRoutes.voiceCall with sanitized history and no tools when configured', async () => {
    expect(ScenarioKeySchema.safeParse('voiceCall').success).toBe(true);

    const mock = await startMockOpenAi();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-voice-route-'));
    tmpDirs.push(dataDir);
    const server = createHostServer({ dataDir, port: 0, forceDemoLlm: false });
    servers.push(server);
    const admin = server.auth.setupFirstRun({
      username: 'admin',
      displayName: 'Admin',
      password: 'password123',
    });

    server.db.saveModelConfig(
      {
        version: 1,
        providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: mock.url, apiKey: 'sk-test' }],
        profiles: [
          { id: 'prof-primary', name: 'Primary', providerId: 'p-mock', model: 'primary-heavy-model' },
          { id: 'prof-voice', name: 'VoiceFast', providerId: 'p-mock', model: 'voice-fast-chat' },
        ],
        defaultRoute: { profileId: 'prof-primary', effort: 'medium', fallbacks: [] },
        botRoutes: {},
        scenarioRoutes: {
          voiceCall: { profileId: 'prof-voice', effort: 'default' },
        },
      },
      'ok',
      null,
    );

    // Seed main transcript with text + tool-call/tool-result entries
    server.db.appendTranscriptEntry('main', {
      id: 'u-1',
      kind: 'send-message',
      message: { id: 'u-1', sender: 'user', content: 'Remember my favorite tea is oolong.' },
    } as never);
    server.db.appendTranscriptEntry('main', {
      id: 'tc-1',
      kind: 'tool-call',
      toolCallId: 'call_1',
      toolName: 'HostSystemInfo',
      arguments: {},
    } as never);
    server.db.appendTranscriptEntry('main', {
      id: 'tr-1',
      kind: 'tool-result',
      toolCallId: 'call_1',
      toolName: 'HostSystemInfo',
      output: { platform: 'linux' },
      isError: false,
    } as never);
    server.db.appendTranscriptEntry('main', {
      id: 'a-1',
      kind: 'send-message',
      message: { id: 'a-1', sender: 'assistant', content: 'Got it, I will remember oolong tea.' },
    } as never);

    const deltas: string[] = [];
    const res = await server.kernel.streamVoiceTurn(
      'main',
      admin.id,
      'What tea do I like?',
      (d) => deltas.push(d),
      undefined,
      [{ speaker: 'user', text: 'Hey there' }, { speaker: 'assistant', text: 'Hi, how can I help?' }],
    );

    expect(res.ok).toBe(true);
    expect(res.text).toBe('Reply from voice-fast-chat');
    expect(deltas.join('')).toBe('Reply from voice-fast-chat');

    expect(mock.calls).toHaveLength(1);
    const call = mock.calls[0]!;
    expect(call.model).toBe('voice-fast-chat');
    expect(!call.tools || call.tools.length === 0).toBe(true);
    // Tool history must be stripped in voice sidecar mode
    expect(call.messages.some((m) => m.role === 'tool')).toBe(false);
    expect(call.messages.some((m) => Array.isArray(m.tool_calls) && m.tool_calls.length > 0)).toBe(false);
    // Prior text conversation + prior call turns are preserved
    const serialized = JSON.stringify(call.messages);
    expect(serialized).toContain('oolong');
    expect(serialized).toContain('Hi, how can I help?');

    // Usage recorded under kind='voice' with the voiceCall model
    const usageRows = server.db.db
      .prepare("SELECT model, kind FROM token_usage_events WHERE kind = 'voice'")
      .all() as Array<{ model: string; kind: string }>;
    expect(usageRows).toHaveLength(1);
    expect(usageRows[0]?.model).toBe('voice-fast-chat');
  });

  it('keeps default behavior (primary model + tools) when scenarioRoutes.voiceCall is unset', async () => {
    const mock = await startMockOpenAi();
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-voice-default-'));
    tmpDirs.push(dataDir);
    const server = createHostServer({ dataDir, port: 0, forceDemoLlm: false });
    servers.push(server);
    const admin = server.auth.setupFirstRun({
      username: 'admin',
      displayName: 'Admin',
      password: 'password123',
    });

    server.db.saveModelConfig(
      {
        version: 1,
        providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: mock.url, apiKey: 'sk-test' }],
        profiles: [
          { id: 'prof-primary', name: 'Primary', providerId: 'p-mock', model: 'primary-heavy-model' },
          { id: 'prof-voice', name: 'VoiceFast', providerId: 'p-mock', model: 'voice-fast-chat' },
        ],
        defaultRoute: { profileId: 'prof-primary', effort: 'medium', fallbacks: [] },
        botRoutes: {},
        scenarioRoutes: {},
      },
      'ok',
      null,
    );

    const res = await server.kernel.streamVoiceTurn('main', admin.id, 'Hello', () => {});
    expect(res.ok).toBe(true);
    expect(res.text).toBe('Reply from primary-heavy-model');
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]!.model).toBe('primary-heavy-model');
    expect(Array.isArray(mock.calls[0]!.tools) && mock.calls[0]!.tools!.length > 0).toBe(true);
  });
});
