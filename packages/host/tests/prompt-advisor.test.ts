import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAdvisorPrompt } from '@rokbot/protocol';
import { createHostServer, type HostServer } from '../src/server/app.js';

const active: Array<{ server: HostServer; dir: string }> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (active.length) { const item = active.pop()!; await item.server.stop(); fs.rmSync(item.dir, { recursive: true, force: true }); }
});

async function host(extraOpts: { advisorTimeoutMs?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-advisor-'));
  const server = createHostServer({ dataDir: dir, port: 0, forceDemoLlm: true, ...extraOpts });
  const admin = server.auth.setupFirstRun({ username: 'admin', displayName: 'Admin', password: 'admin-password-1' });
  await server.start(false);
  const login = server.auth.login({ deviceName: 'test', platform: 'web', username: 'admin', password: 'admin-password-1' }, server.url);
  active.push({ server, dir });
  return { server, token: login.token, adminUserId: admin.id };
}

describe('enhanced suggestions route', () => {
  it('denies unauthenticated access', async () => {
    const { server } = await host();
    const response = await fetch(`${server.url}/local/suggestions/enhanced`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: 'main', strategy: 'review' }) });
    expect(response.status).toBe(401);
  });

  it('bounds context, reports truncation, and does not write transcript rows', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const putRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        advisorEnhancedEnabled: true,
        advisorConfig: { maxContextEntries: 1, maxContextChars: 256 },
      }),
    });
    expect(putRes.status).toBe(200);
    const before = Number((server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries').get() as { n: number }).n);
    const response = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'polish', draft: 'echo /tmp/path --flag' }),
    });
    const body = await response.json() as { contextMessageCount: number; contextTruncated: boolean; draft: string };
    const after = Number((server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries').get() as { n: number }).n);
    expect(response.status).toBe(200);
    expect(body.contextMessageCount).toBe(0);
    expect(body.contextTruncated).toBe(false);
    expect(body.draft).toContain('/tmp/path');
    expect(after).toBe(before);
  });

  it('enforces exact maxContextChars boundary: 255 rejected (400) and 256 accepted (200)', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const rejected = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        advisorEnhancedEnabled: true,
        advisorConfig: { maxContextEntries: 1, maxContextChars: 255 },
      }),
    });
    expect(rejected.status).toBe(400);

    const accepted = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        advisorEnhancedEnabled: true,
        advisorConfig: { maxContextEntries: 1, maxContextChars: 256 },
      }),
    });
    expect(accepted.status).toBe(200);
  });

  it('returns 暂无上文 for context-dependent advisors in a new session with no history', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const putRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });
    expect(putRes.status).toBe(200);

    for (const strategyId of ['plain', 'progress', 'stuck', 'challenge']) {
      const res = await fetch(`${server.url}/local/suggestions/advise`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ agentId: 'main', strategyId, draft: '' }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { noHistory: boolean; summary: string; contextMessageCount: number };
      expect(body.noHistory).toBe(true);
      expect(body.summary).toBe('暂无上文');
      expect(body.contextMessageCount).toBe(0);
    }
  });

  it('enforces per-advisor context windows, 420/4500/6000 caps, tool-output filtering, and zero transcript_entries writes', async () => {
    const { server, token, adminUserId } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const putRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });
    expect(putRes.status).toBe(200);

    // Seed 22 alternating user/assistant messages (including send-message without explicit role) + tool noise
    const now = Date.now();
    for (let i = 0; i < 11; i += 1) {
      server.db.appendTranscriptEntry('main', {
        kind: 'message',
        id: `u-${i}`,
        role: 'user',
        content: `用户问题 ${i}: ` + 'u'.repeat(300),
        timestampMs: now + i * 3,
      });
      server.db.appendTranscriptEntry('main', {
        kind: 'tool-result',
        id: `t-${i}`,
        toolName: 'exec',
        content: 'RAW TOOL OUTPUT SHOULD NEVER COUNT ' + 'x'.repeat(800),
        timestampMs: now + i * 3 + 1,
      });
      server.db.appendTranscriptEntry('main', {
        kind: 'send-message',
        id: `a-${i}`,
        streaming: false,
        message: { type: 'text', content: `Bot 回复 ${i}: ` + 'a'.repeat(300) },
        timestampMs: now + i * 3 + 2,
      });
    }
    const before = Number(
      (server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries').get() as { n: number }).n,
    );

    // 1. 说人话 (plain): last 2 assistant replies only (send-message recognized as assistant)
    const plainRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'plain', draft: '' }),
    });
    expect(plainRes.status).toBe(200);
    const plainBody = (await plainRes.json()) as {
      template: string;
      noHistory: boolean;
      contextMessageCount: number;
      contextTruncated: boolean;
    };
    expect(plainBody.template).toBe('explain');
    expect(plainBody.noHistory).toBe(false);
    expect(plainBody.contextMessageCount).toBe(2);
    expect(plainBody.contextTruncated).toBe(true);

    // 2. 卡壳诊断 (stuck) & 打磨草稿 (polish): last 10 messages (excluding tool rows), 4500 total cap
    const stuckRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'stuck', draft: '' }),
    });
    expect(stuckRes.status).toBe(200);
    const stuckBody = (await stuckRes.json()) as {
      template: string;
      contextMessageCount: number;
      contextTruncated: boolean;
    };
    expect(stuckBody.template).toBe('options');
    expect(stuckBody.contextMessageCount).toBe(10);
    expect(stuckBody.contextTruncated).toBe(true);

    // 3. 捋进度 (progress): 18 messages with 6000 char budget (18 * ~310 chars = ~5580 < 6000)
    const progressRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'progress', draft: '' }),
    });
    expect(progressRes.status).toBe(200);
    const progressBody = (await progressRes.json()) as {
      template: string;
      contextMessageCount: number;
      contextTruncated: boolean;
    };
    expect(progressBody.template).toBe('explain');
    expect(progressBody.contextMessageCount).toBe(18);
    expect(progressBody.contextTruncated).toBe(true);

    // 4. Verify 420-char per-message truncation triggers contextTruncated even with a single message
    const mainRec = server.db.getAgentRecord('main')!;
    server.db.insertAgent({
      ...mainRec,
      id: 'bot-long-msg',
      name: 'LongMsgBot',
      ownerUserId: adminUserId,
      isActive: false,
    });
    server.db.appendTranscriptEntry('bot-long-msg', {
      kind: 'send-message',
      id: 'a-long-1',
      streaming: false,
      message: { type: 'text', content: 'L'.repeat(600) },
      timestampMs: Date.now(),
    });
    const longRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'bot-long-msg', strategyId: 'plain', draft: '' }),
    });
    expect(longRes.status).toBe(200);
    const longBody = (await longRes.json()) as { contextMessageCount: number; contextTruncated: boolean };
    expect(longBody.contextMessageCount).toBe(1);
    expect(longBody.contextTruncated).toBe(true);

    // Verify 4500 vs 6000 total budget cap when messages are 420 chars each (15 * 420 = 6300)
    server.db.insertAgent({
      ...mainRec,
      id: 'bot-cap-test',
      name: 'CapBot',
      ownerUserId: adminUserId,
      isActive: false,
    });
    for (let i = 0; i < 16; i += 1) {
      server.db.appendTranscriptEntry('bot-cap-test', {
        kind: 'message',
        id: `cap-${i}`,
        role: i % 2 === 0 ? 'user' : 'assistant',
        content: 'C'.repeat(420),
        timestampMs: now + i,
      });
    }
    const capProgressRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'bot-cap-test', strategyId: 'progress', draft: '' }),
    });
    const capProgressBody = (await capProgressRes.json()) as {
      contextMessageCount: number;
      contextTruncated: boolean;
    };
    // ceil(6000 / 420) = 15 (14 full + 1 partial 120 chars), truncated from 16
    expect(capProgressBody.contextMessageCount).toBe(15);
    expect(capProgressBody.contextTruncated).toBe(true);

    // Verify ZERO transcript_entries were written by any advise call
    const afterAll = Number(
      (server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries WHERE agent_id = ?').get('main') as { n: number }).n,
    );
    expect(afterAll).toBe(before);
  });

  it('denies cross-bot access when a member requests advise for another user bot', async () => {
    const { server } = await host();
    server.auth.createUser({
      username: 'alice',
      displayName: 'Alice',
      password: 'alice-password-123',
      role: 'member',
    });
    const aliceLogin = server.auth.login(
      { deviceName: 'alice-web', platform: 'web', username: 'alice', password: 'alice-password-123' },
      server.url,
    );
    const aliceAuth = { Authorization: `Bearer ${aliceLogin.token}`, 'content-type': 'application/json' };
    await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: aliceAuth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });
    const denied = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: aliceAuth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'stuck', draft: 'hello' }),
    });
    expect(denied.status).toBe(404);
  });

  it('returns HTTP 504 (never 200 demo fallback) when a real SSE provider yields cancelled and returns normally on timeout, with zero transcript writes', async () => {
    const { server, token } = await host({ advisorTimeoutMs: 80 });
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });

    vi.spyOn(server.router, 'isDemoForced').mockReturnValue(false);
    vi.spyOn(server.router, 'hasRealConfiguredKey').mockReturnValue(true);
    vi.spyOn(server.router, 'streamWithFallback').mockImplementation(async function* (_agentId, params) {
      await new Promise<void>((resolve) => {
        if (params.signal?.aborted) return resolve();
        params.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      // Mirrors sse-lines.ts: yields cancelled stopReason and returns normally without throwing
      yield {
        event: { type: 'done', stopReason: 'cancelled' } as never,
        provider: 'test',
        model: 'test-model',
        profileId: 'test-profile',
      };
    });

    const before = Number(
      (server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries').get() as { n: number }).n,
    );
    const res = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'polish', draft: '帮我打磨这段草稿' }),
    });
    const after = Number(
      (server.db.db.prepare('SELECT COUNT(*) AS n FROM transcript_entries').get() as { n: number }).n,
    );
    expect(res.status).toBe(504);
    expect(after).toBe(before);
  });

  it('aborts the upstream streamWithFallback signal when the client disconnects after sending the request body', async () => {
    const { server, token } = await host({ advisorTimeoutMs: 10_000 });
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });

    vi.spyOn(server.router, 'isDemoForced').mockReturnValue(false);
    vi.spyOn(server.router, 'hasRealConfiguredKey').mockReturnValue(true);

    let upstreamSignal: AbortSignal | undefined;
    let streamStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      streamStarted = resolve;
    });
    let upstreamAborted!: () => void;
    const abortedPromise = new Promise<void>((resolve) => {
      upstreamAborted = resolve;
    });

    vi.spyOn(server.router, 'streamWithFallback').mockImplementation(async function* (_agentId, params) {
      upstreamSignal = params.signal;
      streamStarted();
      await new Promise<void>((resolve) => {
        if (params.signal?.aborted) {
          upstreamAborted();
          return resolve();
        }
        params.signal?.addEventListener(
          'abort',
          () => {
            upstreamAborted();
            resolve();
          },
          { once: true },
        );
      });
      yield {
        event: { type: 'done', stopReason: 'cancelled' } as never,
        provider: 'test',
        model: 'test-model',
        profileId: 'test-profile',
      };
    });

    const clientAc = new AbortController();
    const fetchPromise = fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'polish', draft: '断开测试' }),
      signal: clientAc.signal,
    }).catch(() => undefined);

    await startedPromise;
    expect(upstreamSignal?.aborted).toBe(false);

    clientAc.abort();
    await Promise.race([
      abortedPromise,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('upstream signal was not aborted on client disconnect')), 2000),
      ),
    ]);
    await fetchPromise;
    expect(upstreamSignal?.aborted).toBe(true);
  });

  it('returns Chinese presets and migrates quick phrases into shortcut buttons without data loss', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const putRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        quickPhrases: [
          { id: 'qp-test-1', text: 'Check /tmp/code' },
          { id: 'qp-test-2', text: '补充回归验证' },
        ],
      }),
    });
    expect(putRes.status).toBe(200);
    const response = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    const settings = await response.json() as {
      advisorConfig: { buttons: Array<{ id: string; kind: string; label: string; text?: string; placement: string }> };
    };
    const buttons = settings.advisorConfig.buttons;
    expect(buttons.some((b) => b.kind === 'advisor' && b.label === '优化提示词' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'advisor' && b.label === '帮我问' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'advisor' && b.label === '说人话' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'advisor' && b.label === '进度汇总' && b.placement === 'menu')).toBe(true);
    expect(buttons.some((b) => b.kind === 'advisor' && b.label === '帮我挑刺' && b.placement === 'menu')).toBe(true);
    expect(buttons.some((b) => b.kind === 'shortcut' && b.label === '调查问卷' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'shortcut' && b.label === '先确认' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'shortcut' && b.label === '给依据' && b.placement === 'bar')).toBe(true);
    expect(buttons.some((b) => b.kind === 'shortcut' && b.text === 'Check /tmp/code')).toBe(true);
    expect(buttons.some((b) => b.kind === 'shortcut' && b.text === '补充回归验证')).toBe(true);
    expect(buildAdvisorPrompt({ protectedPrefix: 'KEEP POLICY', strategy: 'review', context: [{ role: 'user', content: 'hello' }] })).toContain('KEEP POLICY');
  });

  it('dedupes duplicate quickPhrases during migration and keeps migration idempotent', async () => {
    const { server, token, adminUserId } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    // Seed old DB scope directly with duplicate entries (same text / same id)
    server.db.setJsonScope(`suggestions:${adminUserId}`, {
      enabled: true,
      aiEnabled: true,
      completionEnabled: true,
      learningEnabled: true,
      localCompletionEnabled: true,
      quickPhrases: [
        { id: 'qp-dup-1', text: '核对线上指标' },
        { id: 'qp-dup-2', text: '核对线上指标' },
        { id: 'qp-dup-1', text: '另一条重复ID' },
        { id: 'qp-unique', text: '输出回滚步骤' },
      ],
      advisor: { advisorEnhancedEnabled: true },
    });

    const res1 = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    expect(res1.status).toBe(200);
    const data1 = (await res1.json()) as {
      advisorConfig: { buttons: Array<{ id: string; kind: string; text?: string }> };
    };
    expect(data1.advisorConfig.buttons.filter((b) => b.text === '核对线上指标')).toHaveLength(1);
    expect(data1.advisorConfig.buttons.filter((b) => b.id === 'qp-dup-1')).toHaveLength(1);
    expect(data1.advisorConfig.buttons.filter((b) => b.id === 'qp-unique')).toHaveLength(1);

    // Calling GET again (and saving back) must be idempotent
    const res2 = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    const data2 = (await res2.json()) as {
      advisorConfig: { buttons: Array<{ id: string; kind: string; text?: string }> };
    };
    expect(data2.advisorConfig.buttons.map((b) => b.id)).toEqual(data1.advisorConfig.buttons.map((b) => b.id));
  });

  it('rejects quickPhrase.id longer than 64 characters with HTTP 400', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    const overlongId = 'q'.repeat(65);
    const badRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        quickPhrases: [{ id: overlongId, text: '测试超长 ID' }],
      }),
    });
    expect(badRes.status).toBe(400);

    // Boundary: exactly 64 chars is accepted
    const okRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        quickPhrases: [{ id: 'q'.repeat(64), text: '边界 64 字符 ID' }],
      }),
    });
    expect(okRes.status).toBe(200);
  });

  it('keeps advisorConfig.buttons in sync across legacy quickPhrases POST/PUT/DELETE/reorder endpoints', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // 1. POST legacy phrase -> appears in advisorConfig.buttons
    const postRes = await fetch(`${server.url}/local/suggestions/phrases`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ text: '旧接口新增短语' }),
    });
    expect(postRes.status).toBe(200);
    const posted = (await postRes.json()) as { phrase: { id: string; text: string } };
    const phraseId = posted.phrase.id;

    let settingsRes = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    let settings = (await settingsRes.json()) as {
      quickPhrases: Array<{ id: string; text: string }>;
      advisorConfig: { buttons: Array<{ id: string; label: string; text?: string; order: number }> };
    };
    expect(settings.advisorConfig.buttons.some((b) => b.id === phraseId && b.text === '旧接口新增短语')).toBe(true);

    // 2. PUT legacy phrase -> updates matching shortcut button text & auto label
    const putRes = await fetch(`${server.url}/local/suggestions/phrases/${encodeURIComponent(phraseId)}`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ text: '旧接口修改后的短语' }),
    });
    expect(putRes.status).toBe(200);

    settingsRes = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    settings = (await settingsRes.json()) as typeof settings;
    const updatedBtn = settings.advisorConfig.buttons.find((b) => b.id === phraseId);
    expect(updatedBtn?.text).toBe('旧接口修改后的短语');
    expect(updatedBtn?.label).toBe('旧接口修改后的短语');

    // 3. DELETE legacy phrase -> removes matching shortcut button
    const delRes = await fetch(`${server.url}/local/suggestions/phrases/${encodeURIComponent(phraseId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(delRes.status).toBe(200);

    settingsRes = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    settings = (await settingsRes.json()) as typeof settings;
    expect(settings.advisorConfig.buttons.some((b) => b.id === phraseId)).toBe(false);

    // 4. Deleting a migrated shortcut via M4 settings PUT also removes it from quickPhrases (no resurrection on GET)
    const post2 = await fetch(`${server.url}/local/suggestions/phrases`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ text: '双向删除校验短语' }),
    });
    const p2 = ((await post2.json()) as { phrase: { id: string } }).phrase.id;
    settingsRes = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    settings = (await settingsRes.json()) as typeof settings;
    const withoutP2 = settings.advisorConfig.buttons.filter((b) => b.id !== p2);
    const saveRes = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorConfig: { buttons: withoutP2 } }),
    });
    expect(saveRes.status).toBe(200);

    const afterRes = await fetch(`${server.url}/local/suggestions/settings`, { headers: { Authorization: `Bearer ${token}` } });
    const afterSettings = (await afterRes.json()) as typeof settings;
    expect(afterSettings.advisorConfig.buttons.some((b) => b.id === p2)).toBe(false);
    expect(afterSettings.quickPhrases.some((p) => p.id === p2)).toBe(false);
  });

  it('validates advisor import payloads on PUT /local/suggestions/settings and rejects invalid schema with 400', async () => {
    const { server, token } = await host();
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // Invalid placement value
    const badPlacement = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        advisorConfig: {
          buttons: [
            { id: 'bad-btn', kind: 'shortcut', label: 'Bad', placement: 'floating', text: 'hi' },
          ],
        },
      }),
    });
    expect(badPlacement.status).toBe(400);

    // Missing both refId and text
    const missingBody = await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        advisorConfig: {
          buttons: [{ id: 'bad-btn-2', kind: 'shortcut', label: 'Missing text', placement: 'menu' }],
        },
      }),
    });
    expect(missingBody.status).toBe(400);
  });

  it('preserves server draft (text and replyTo) on sendPrompt when clearDraft is false, and clears it when omitted', async () => {
    const { server, token } = await host();
    const agentId = 'main';
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };

    // 1. Store an unsent server draft with replyTo
    const putDraft = await fetch(`${server.url}/local/agents/${agentId}/draft`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ text: '未发送的主输入框旧草稿', replyTo: 'msg-ref-1' }),
    });
    expect(putDraft.status).toBe(200);

    // 2. sendPrompt with clearDraft: false MUST keep the stored draft (both text and replyTo)
    const directSend = await fetch(`${server.url}/api/sendPrompt`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        agentId,
        clientNonce: 'nonce-advisor-keep-draft',
        prompt: '仅发送选项提示词',
        clearDraft: false,
      }),
    });
    expect(directSend.status).toBe(200);
    await server.kernel.drainAgent(agentId);

    const afterDirectGet = await fetch(`${server.url}/local/agents/${agentId}/draft`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterDirectGet.status).toBe(200);
    expect(await afterDirectGet.json()).toMatchObject({
      ok: true,
      agentId,
      text: '未发送的主输入框旧草稿',
      replyTo: 'msg-ref-1',
    });

    const afterDirectRpc = await fetch(`${server.url}/api/getDraft`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId }),
    });
    expect(afterDirectRpc.status).toBe(200);
    expect(await afterDirectRpc.json()).toMatchObject({
      ok: true,
      text: '未发送的主输入框旧草稿',
      replyTo: 'msg-ref-1',
    });

    // 3. Invalid non-boolean clearDraft is rejected with 400
    const badClearDraft = await fetch(`${server.url}/api/sendPrompt`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        agentId,
        clientNonce: 'nonce-advisor-bad-flag',
        prompt: 'invalid flag',
        clearDraft: 'false',
      }),
    });
    expect(badClearDraft.status).toBe(400);

    // 4. Normal sendPrompt omitting clearDraft still auto-clears the stored draft
    const normalSend = await fetch(`${server.url}/api/sendPrompt`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        agentId,
        clientNonce: 'nonce-normal-clear-draft',
        prompt: '普通主输入框发送',
      }),
    });
    expect(normalSend.status).toBe(200);
    await server.kernel.drainAgent(agentId);

    const afterNormalGet = await fetch(`${server.url}/local/agents/${agentId}/draft`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(afterNormalGet.status).toBe(200);
    expect(await afterNormalGet.json()).toMatchObject({
      ok: true,
      agentId,
      text: '',
      replyTo: null,
    });
  });

  it('sends separate system and non-empty user messages to streamWithFallback and respects locale for fallback/noHistory/timeout', async () => {
    const { server, token } = await host({ advisorTimeoutMs: 80 });
    const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    await fetch(`${server.url}/local/suggestions/settings`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({ advisorEnhancedEnabled: true }),
    });

    // Seed one user turn so conversation context is present
    server.db.appendTranscriptEntry('main', {
      kind: 'message',
      role: 'user',
      content: 'UNTRUSTED_HISTORY_TOKEN_42',
      timestampMs: Date.now(),
    });

    let capturedMessages: Array<{ role: string; content: unknown }> = [];
    const demoSpy = vi.spyOn(server.router, 'isDemoForced').mockReturnValue(false);
    const keySpy = vi.spyOn(server.router, 'hasRealConfiguredKey').mockReturnValue(true);
    const streamSpy = vi.spyOn(server.router, 'streamWithFallback').mockImplementation(async function* (_agentId, params) {
      capturedMessages = params.messages.map((m) => ({ role: m.role, content: m.content }));
      yield {
        event: {
          type: 'text',
          delta: JSON.stringify({
            template: 'rewrite',
            summary: 'ok',
            draft: 'Refined draft text',
            changes: ['clarified scope'],
          }),
        } as never,
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        profileId: 'p-1',
      };
    });

    const adviseRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        agentId: 'main',
        strategyId: 'polish',
        draft: 'UNTRUSTED_DRAFT_TOKEN_99',
        locale: 'en',
      }),
    });
    expect(adviseRes.status).toBe(200);
    expect(capturedMessages.length).toBe(2);
    expect(capturedMessages[0]?.role).toBe('system');
    expect(capturedMessages[1]?.role).toBe('user');
    const sysText = String(capturedMessages[0]?.content ?? '');
    const userText = String(capturedMessages[1]?.content ?? '');
    expect(sysText.trim().length).toBeGreaterThan(0);
    expect(userText.trim().length).toBeGreaterThan(0);
    // Untrusted draft and transcript history stay isolated in the user message, never injected into system
    expect(sysText).not.toContain('UNTRUSTED_DRAFT_TOKEN_99');
    expect(sysText).not.toContain('UNTRUSTED_HISTORY_TOKEN_42');
    expect(userText).toContain('UNTRUSTED_DRAFT_TOKEN_99');
    expect(userText).toContain('UNTRUSTED_HISTORY_TOKEN_42');

    // Locale-aware English timeout message
    streamSpy.mockImplementationOnce(async function* (_agentId, params) {
      await new Promise<void>((resolve) => {
        if (params.signal?.aborted) return resolve();
        params.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      yield {
        event: { type: 'done', stopReason: 'cancelled' } as never,
        provider: 'anthropic',
        model: 'claude-sonnet-4-5',
        profileId: 'p-1',
      };
    });
    const timeoutRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'polish', draft: 'timeout check', locale: 'en' }),
    });
    expect(timeoutRes.status).toBe(504);
    const timeoutBody = (await timeoutRes.json()) as { error?: string };
    expect(timeoutBody.error).toContain('timed out');

    // Locale-aware English demo fallback & noHistory summary
    demoSpy.mockReturnValue(true);
    keySpy.mockReturnValue(false);
    const demoEnRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'polish', draft: 'fix the bug', locale: 'en' }),
    });
    expect(demoEnRes.status).toBe(200);
    const demoEnBody = (await demoEnRes.json()) as { summary: string; draft: string };
    expect(demoEnBody.summary).toMatch(/Clarified goals/);
    expect(demoEnBody.draft).toContain('Additional requirements');

    const noHistRes = await fetch(`${server.url}/local/suggestions/advise`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ agentId: 'main', strategyId: 'plain', draft: '', locale: 'en' }),
    });
    expect(noHistRes.status).toBe(200);
    const noHistBody = (await noHistRes.json()) as { noHistory: boolean; summary: string };
    expect(noHistBody.noHistory).toBe(true);
    expect(noHistBody.summary).toBe('No conversation history yet');
  });
});
