import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSystemOneDecisionProvider } from '../src/kernel/providers/decision.js';
import { HostServer } from '../src/server/app.js';

const cleanupPaths: string[] = [];
const servers: HostServer[] = [];
const mockHttpServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanupPaths.push(dir);
  return dir;
}

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.stop().catch(() => undefined);
  }
  for (const hs of mockHttpServers.splice(0)) {
    await new Promise<void>((resolve) => hs.close(() => resolve()));
  }
  for (const p of cleanupPaths.splice(0)) {
    fs.rmSync(p, { recursive: true, force: true });
  }
});

describe('Usage accounting for decision & sidecar + mobile promptCache compat', () => {
  it('extracts token usage from System-One (JEV) responses', async () => {
    const provider = createSystemOneDecisionProvider(
      {
        id: 'default',
        model: 'jev-latest',
        baseUrl: 'https://code.cosfoc.com/v1/systemone',
        apiKey: 'k-test',
      },
      async () =>
        new Response(
          JSON.stringify({
            model: 'jev-1.14.0',
            answers: {
              decision: { type: 'choice', choice: 'complex', confidence: 0.94 },
            },
            usage: { input_tokens: 333, output_tokens: 38 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const res = await provider.decide({
      instruction: 'Classify',
      input: 'Refactor auth',
      candidates: ['simple', 'medium', 'complex'],
    });
    expect(res.label).toBe('complex');
    expect(res.usage).toEqual({ input: 333, output: 38 });
  });

  it('records decision (JEV) and sidecar usage into usage_ledger and exposes mobile-friendly promptCache fields', async () => {
    const mock = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '今晚可以吃拉面～' } }] })}\n\n`);
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 120, completion_tokens: 14, prompt_tokens_details: { cached_tokens: 40 } },
          })}\n\n`,
        );
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    mockHttpServers.push(mock);
    await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', () => resolve()));
    const addr = mock.address() as { port: number };

    const server = new HostServer({
      dataDir: makeTempDir('rokbot-usage-dec-'),
      host: '127.0.0.1',
      port: 0,
      forceDemoLlm: false,
    });
    servers.push(server);
    await server.start();
    const admin = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    const bot =
      server.db.listAllAgentRecords()[0] ??
      server.db.createAgent({ ownerUserId: admin.id, name: 'Usage Bot' });
    server.db.saveModelConfig({
      version: 1,
      providers: [
        {
          id: 'p-mock',
          name: 'Mock',
          apiFormat: 'openai',
          baseUrl: `http://127.0.0.1:${addr.port}/v1`,
          apiKey: 'k-mock',
        },
      ],
      profiles: [{ id: 'prof-mock', name: 'Mock', providerId: 'p-mock', model: 'mock-gpt', contextWindowTokens: 128_000 }],
      defaultRoute: { profileId: 'prof-mock', effort: 'default', fallbacks: [] },
      botRoutes: {},
      scenarioRoutes: {},
    });
    server.router.reloadFromDb();

    // 1. Decision usage recorded as kind = 'decision'
    server.router.recordDecisionLog({
      agentId: bot.id,
      userId: admin.id,
      scenario: 'runningInterjection',
      providerId: 'p-mock',
      model: 'jev-latest',
      ok: true,
      label: 'STATUS_CHECK',
      latencyMs: 191,
      usage: { input: 210, output: 18 },
    });

    // 2. Sidecar quick reply recorded as kind = 'sidecar'
    const ok = await server.kernel.runSidecarQuickReply(bot, admin.id, '今晚吃啥');
    expect(ok).toBe(true);

    const ledgerRows = server.db.db
      .prepare('SELECT kind, model, input_tokens, output_tokens FROM usage_ledger WHERE agent_id = ? ORDER BY created_at_ms ASC')
      .all(bot.id) as Array<{ kind: string; model: string; input_tokens: number; output_tokens: number }>;

    const decRow = ledgerRows.find((r) => r.kind === 'decision');
    expect(decRow).toMatchObject({ kind: 'decision', model: 'jev-latest', input_tokens: 210, output_tokens: 18 });

    const sideRow = ledgerRows.find((r) => r.kind === 'sidecar');
    expect(sideRow).toBeTruthy();
    expect(sideRow!.input_tokens).toBeGreaterThan(0);
    expect(sideRow!.output_tokens).toBeGreaterThan(0);

    // 3. inspectContext includes mobile-compatible promptCache fields
    const snap = server.kernel.inspectContext(bot.id, false);
    expect(snap.promptCache).toHaveProperty('supported');
    expect(snap.promptCache).toHaveProperty('hitRatePercent');
    expect(snap.promptCache).toHaveProperty('uncachedInputTokens');
    expect(snap.promptCache).toHaveProperty('hitRatio');
  });
});
