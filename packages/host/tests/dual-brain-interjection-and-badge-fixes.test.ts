import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyRunningTurnInterjection,
  classifyTurnDispatchLane,
  formatPersonaStatusReply,
  FRONTDESK_SLIM_TOOLS,
} from '../src/kernel/engine/frontdesk-triage.js';
import type { DecisionProvider } from '../src/kernel/providers/decision.js';
import { createHostServer, type HostServer } from '../src/server/app.js';

const servers: HostServer[] = [];
const mockServers: Array<{ close: () => Promise<void> }> = [];
const tmpDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.allSettled(servers.splice(0).map((s) => s.stop()));
  await Promise.allSettled(mockServers.splice(0).map((m) => m.close()));
  for (const dir of tmpDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface RecordedChatBody {
  model: string;
  messages: Array<{ role: string; content: unknown; tool_calls?: unknown[] }>;
  tools?: Array<{ type: string; function?: { name: string } }>;
}

function startMockOpenAi(
  handler: (body: RecordedChatBody, callIndex: number, res: http.ServerResponse) => void,
) {
  return new Promise<{ url: string; calls: RecordedChatBody[]; close: () => Promise<void> }>((resolve) => {
    const calls: RecordedChatBody[] = [];
    const srv = http.createServer(async (req, res) => {
      if (req.url === '/v1/chat/completions' && req.method === 'POST') {
        const chunks: Buffer[] = [];
        for await (const ch of req) chunks.push(ch as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as RecordedChatBody;
        const idx = calls.length;
        calls.push(body);
        handler(body, idx, res);
        return;
      }
      res.writeHead(404).end();
    });
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      const close = () => new Promise<void>((r) => srv.close(() => r()));
      mockServers.push({ close });
      resolve({ url: `http://127.0.0.1:${addr.port}/v1`, calls, close });
    });
  });
}

function writeSseText(res: http.ServerResponse, text: string) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(
    `data: ${JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }],
    })}\n\n`,
  );
  res.write(
    `data: ${JSON.stringify({
      id: 'chatcmpl-test',
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 100, completion_tokens: 16, total_tokens: 116 },
    })}\n\n`,
  );
  res.write('data: [DONE]\n\n');
  res.end();
}

function createServerAndAdmin() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-ux-badge-'));
  tmpDirs.push(dataDir);
  const server = createHostServer({ dataDir, port: 0, forceDemoLlm: false });
  servers.push(server);
  const admin = server.auth.setupFirstRun({
    username: 'admin',
    displayName: 'Admin',
    password: 'password123',
  });
  return { server, admin, dataDir };
}

describe('Dual-brain frontdesk UX, interjection replies, awaitSubagent wakeup, and activity_inbox badges', () => {
  it('excludes await_subagent from FRONTDESK_SLIM_TOOLS and routes repo/changelog queries to WORKER_EXEC', async () => {
    expect(FRONTDESK_SLIM_TOOLS.has('await_subagent')).toBe(false);
    expect(FRONTDESK_SLIM_TOOLS.has('DispatchWorkerTask')).toBe(true);

    const repoLane = await classifyTurnDispatchLane({
      promptText: '查一下上个版本以来rokbot的更新内容',
      hasRecentStickyWorker: false,
    });
    expect(repoLane.lane).toBe('WORKER_EXEC');

    const weatherLane = await classifyTurnDispatchLane({
      promptText: '帮我查一下最新天气',
      hasRecentStickyWorker: false,
    });
    expect(weatherLane.lane).toBe('FAST_READ');
  });

  it('removes robotic keyword command boilerplate from formatPersonaStatusReply and prioritizes non-STATUS_CHECK candidates', async () => {
    const snap = {
      stepIndex: 4,
      turnElapsedMs: 14_000,
    };
    for (const archetype of ['executive', 'companion', 'coach', 'researcher', 'concise'] as const) {
      const zh = formatPersonaStatusReply({ snapshot: snap, incomingText: '进展如何', archetype });
      expect(zh).not.toContain('换方式');
      expect(zh).not.toContain('说「停」');
      const en = formatPersonaStatusReply({ snapshot: snap, incomingText: 'status', archetype });
      expect(en).not.toContain('try another way');
    }

    let seenCandidates: readonly string[] | undefined;
    const mockProvider: DecisionProvider = {
      id: 'jev',
      kind: 'systemone-decision',
      model: 'jev-latest',
      async decide(req) {
        seenCandidates = req.candidates;
        return { label: 'UNRELATED_CHAT', providerKind: 'systemone-decision', model: 'jev-latest', latencyMs: 12 };
      },
    };
    const cls = await classifyRunningTurnInterjection({
      incomingText: 'tts已经好了',
      activeTaskSummary: '查一下上个版本以来rokbot的更新内容',
      decisionProvider: mockProvider,
    });
    expect(cls.kind).toBe('UNRELATED_CHAT');
    expect(seenCandidates?.[0]).not.toBe('STATUS_CHECK');
  });

  it('keeps messages[0] byte-identical across turns with different dual-brain lanes and places laneHint on the user message', async () => {
    const mock = await startMockOpenAi((_body, idx, res) => {
      writeSseText(res, idx === 0 ? '好的，我马上答复你。' : '好，我去安排查仓库更新。');
    });
    const { server, admin } = createServerAndAdmin();
    server.db.setHostSettings(admin.id, 'admin', { dualBrainFrontdesk: true });
    server.db.saveModelConfig(
      {
        version: 1,
        providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: mock.url, apiKey: 'sk-test' }],
        profiles: [{ id: 'prof-1', name: 'Fast', providerId: 'p-mock', model: 'test-model' }],
        defaultRoute: { profileId: 'prof-1', effort: 'default', fallbacks: [] },
        botRoutes: {},
        botVoiceRoutes: {},
        scenarioRoutes: {},
      },
      'ok',
      null,
    );

    const bot = server.db.listAllAgentRecords()[0]!;
    server.kernel.sendPrompt({ agentId: bot.id, userId: admin.id, clientNonce: 'lane-test-1', prompt: '你好' });
    await server.kernel.drainAgent(bot.id);
    server.kernel.sendPrompt({
      agentId: bot.id,
      userId: admin.id,
      clientNonce: 'lane-test-2',
      prompt: '查一下上个版本以来rokbot的更新内容',
    });
    await server.kernel.drainAgent(bot.id);

    expect(mock.calls).toHaveLength(2);
    expect(mock.calls[0]!.messages[0]!.role).toBe('system');
    expect(mock.calls[1]!.messages[0]!.content).toBe(mock.calls[0]!.messages[0]!.content);

    const turn0LastUser = [...mock.calls[0]!.messages].reverse().find((m) => m.role === 'user');
    const turn1LastUser = [...mock.calls[1]!.messages].reverse().find((m) => m.role === 'user');
    expect(String(turn0LastUser?.content ?? '')).toContain('Suggested lane: DIRECT_CHAT');
    expect(String(turn1LastUser?.content ?? '')).toContain('Suggested lane: WORKER_EXEC');
  });

  it('suppresses duplicate background wakeup and marks activity item read when awaitSubagent consumes a worker', async () => {
    const { server, admin } = createServerAndAdmin();
    const bot = server.db.listAllAgentRecords()[0]!;
    const hiddenTurnSpy = vi.spyOn(server.kernel, 'runHiddenTurn');

    const spawned = server.kernel.subagents.registerAndRun(
      {
        parentAgentId: bot.id,
        conversationAgentId: bot.id,
        subagentType: 'generalPurpose',
        prompt: 'Check git changelog',
        background: true,
      },
      async (ctx) => {
        await new Promise((r) => setTimeout(r, 30));
        ctx.recordStep();
        return { ok: true, result: 'All changes summarized.' };
      },
    );

    const outcome = await server.kernel.awaitSubagent(spawned.record.id, 5_000, bot.id, { suppressWakeup: true });
    expect(outcome?.status).toBe('done');
    await new Promise((r) => setTimeout(r, 60));

    // Must NOT trigger a duplicate hidden wakeup turn after awaitSubagent already received the result
    expect(hiddenTurnSpy).not.toHaveBeenCalled();

    // Activity item is recorded for history, but already marked read so taskbar badge stays clean
    const unread = server.db.listActivityInbox(admin.id, { status: 'unread', agentId: bot.id });
    expect(unread.filter((i) => i.kind === 'subagent-completed')).toHaveLength(0);
    const all = server.db.listActivityInbox(admin.id, { status: 'all', agentId: bot.id });
    expect(all.some((i) => i.kind === 'subagent-completed' && i.status === 'read')).toBe(true);
  });

  it('filters status-* entries out of runSidecarQuickReply history and injects liveStatusContext', async () => {
    const mock = await startMockOpenAi((_body, _idx, res) => {
      writeSseText(res, '目前是在主线直接查的，还没另开子任务。');
    });
    const { server, admin } = createServerAndAdmin();
    server.db.saveModelConfig(
      {
        version: 1,
        providers: [{ id: 'p-mock', name: 'Mock', apiFormat: 'openai', baseUrl: mock.url, apiKey: 'sk-test' }],
        profiles: [{ id: 'prof-1', name: 'Fast', providerId: 'p-mock', model: 'test-model' }],
        defaultRoute: { profileId: 'prof-1', effort: 'default', fallbacks: [] },
        botRoutes: {},
        botVoiceRoutes: {},
        scenarioRoutes: {},
      },
      'ok',
      null,
    );
    const bot = server.db.listAllAgentRecords()[0]!;
    server.db.appendTranscriptEntry(bot.id, {
      kind: 'send-message',
      id: 'status-robotic-old',
      streaming: false,
      message: { type: 'text', content: '正在执行中：主线第 4 步。如需打断当前步骤可说「停」或「换方式」。' },
      timestampMs: Date.now() - 1000,
    });

    const ok = await server.kernel.runSidecarQuickReply(
      bot,
      admin.id,
      '现在是开子任务做的吗',
      undefined,
      'Main thread is actively running step 4. Active background worker sub-tasks: none.',
    );
    expect(ok).toBe(true);
    expect(mock.calls).toHaveLength(1);
    const serialized = JSON.stringify(mock.calls[0]!.messages);
    expect(serialized).not.toContain('主线第 4 步');
    expect(String(mock.calls[0]!.messages[0]!.content)).toContain('Active background worker sub-tasks: none.');
  });

  it('resolves approval-needed inbox items on approval expiry/resolution and clears agent inbox on markAgentViewed', async () => {
    const { server, admin } = createServerAndAdmin();
    await server.start(false);
    const bot = server.db.listAllAgentRecords()[0]!;

    // 1. Seed a stale approval-needed activity item whose approval row is already expired (or missing)
    server.db.createActivityItem({
      userId: admin.id,
      agentId: bot.id,
      kind: 'approval-needed',
      title: 'Approval needed: box_exec',
      body: 'stale approval',
      payload: { entryId: 'appr-stale-1' },
    });
    const reconciled = server.db.reconcileStaleApprovalActivities();
    expect(reconciled).toBe(1);
    expect(server.db.listActivityInbox(admin.id, { status: 'unread' })).toHaveLength(0);

    // 2. Seed a live pending approval + approval-needed activity item -> resolveApproval resolves the inbox item
    const cardId = 'appr-live-1';
    server.db.appendTranscriptEntry(bot.id, {
      kind: 'send-message',
      id: cardId,
      streaming: false,
      message: {
        type: 'auto-review-approval',
        approval: {
          toolName: 'box_exec',
          status: 'pending',
          expiresAtMs: Date.now() + 60_000,
        },
      },
      timestampMs: Date.now(),
    });
    server.db.db
      .prepare(
        "INSERT INTO approvals (id, agent_id, entry_id, approval_type, tool_name, tool_args_json, action_signature, status, expires_at_ms, created_at_ms) VALUES (?, ?, ?, 'auto-review-approval', ?, ?, ?, 'pending', ?, ?)",
      )
      .run('appr-row-live-1', bot.id, cardId, 'box_exec', '{}', 'box_exec:ls', Date.now() + 60_000, Date.now());
    server.db.createActivityItem({
      userId: admin.id,
      agentId: bot.id,
      kind: 'approval-needed',
      title: 'Approval needed: box_exec',
      payload: { entryId: cardId },
    });
    expect(server.db.listActivityInbox(admin.id, { status: 'unread' })).toHaveLength(1);

    await server.kernel.resolveApproval({ agentId: bot.id, entryId: cardId, decision: 'deny' });
    expect(server.db.listActivityInbox(admin.id, { status: 'unread' })).toHaveLength(0);

    // 3. Seed subagent-completed + pending approval-needed -> markAgentViewed clears non-approval item while keeping live approval
    server.db.createActivityItem({
      userId: admin.id,
      agentId: bot.id,
      kind: 'subagent-completed',
      title: 'Subagent completed',
    });
    server.db.createActivityItem({
      userId: admin.id,
      agentId: bot.id,
      kind: 'approval-needed',
      title: 'Live approval',
      payload: { entryId: 'appr-still-open' },
    });

    const clearedByView = server.db.markAgentActivityRead(admin.id, bot.id);
    expect(clearedByView).toBe(1);
    const remainingUnread = server.db.listActivityInbox(admin.id, { status: 'unread', agentId: bot.id });
    expect(remainingUnread).toHaveLength(1);
    expect(remainingUnread[0]!.kind).toBe('approval-needed');
  });
});
