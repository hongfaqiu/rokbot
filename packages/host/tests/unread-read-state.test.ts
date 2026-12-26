import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostHttpClient } from '@rokbot/protocol';
import { createHostServer, type HostServer } from '../src/server/app.js';

describe('Unread & Read State Accuracy', () => {
  let tmpDir: string;
  let server: HostServer;
  let token: string;
  let client: HostHttpClient;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-unread-'));
    server = createHostServer({ dataDir: tmpDir, port: 0, forceDemoLlm: true });
    server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    await server.start(false);
    token = server.auth.pair(
      { deviceName: 'Mobile', platform: 'android', clientDeviceId: 'unread-mobile', password: 'password123' },
      server.url,
    ).token;
    client = new HostHttpClient({ baseUrl: server.url, token });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('does not mark an agent unread when a turn completes without any visible bot message', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'SilentBot' },
    })) as { agent: { id: string } };

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'tool-call',
        id: 'tc-silent-1',
        name: 'noop',
        status: 'done',
        timestampMs: Date.now(),
      });
      return { input: 10, output: 5 };
    });

    server.db.updateAgentFields(agent.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    await server.kernel.runHiddenTurn(agent.id, server.db.listUsers()[0]!.id, 'background check');
    await server.kernel.drainAgent(agent.id);

    const rec = server.db.getAgentRecord(agent.id)!;
    expect(rec.hasUnread).toBe(false);
    expect(rec.unreadCount).toBe(0);
  });

  it('keeps an agent read if the user read its visible reply while the turn continued running', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'SlowFinishBot' },
    })) as { agent: { id: string } };

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      const replyTs = Date.now();
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'send-message',
        id: 'sm-read-midturn',
        message: { type: 'text', content: 'Already seen!' },
        timestampMs: replyTs,
      });
      // User marks the chat read after the visible reply appeared, before turn-ended fires.
      server.db.updateAgentFields(rec.id, {
        hasUnread: false,
        unreadCount: 0,
        lastViewedAtMs: replyTs + 100,
      });
      await new Promise((r) => setTimeout(r, 20));
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'tool-call',
        id: 'tc-cleanup-1',
        name: 'cleanup',
        status: 'done',
        timestampMs: replyTs + 200,
      });
      return { input: 10, output: 5 };
    });

    await server.kernel.runHiddenTurn(agent.id, server.db.listUsers()[0]!.id, 'run task');
    await server.kernel.drainAgent(agent.id);

    const rec = server.db.getAgentRecord(agent.id)!;
    expect(rec.hasUnread).toBe(false);
    expect(rec.unreadCount).toBe(0);
  });

  it('marks an agent unread when a visible bot reply is emitted without foreground view', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'ReplyBot' },
    })) as { agent: { id: string } };

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'send-message',
        id: 'sm-new-reply',
        message: { type: 'text', content: 'Here is your answer' },
        timestampMs: Date.now(),
      });
      return { input: 10, output: 5 };
    });

    server.db.updateAgentFields(agent.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    await server.kernel.runHiddenTurn(agent.id, server.db.listUsers()[0]!.id, 'notify user');
    await server.kernel.drainAgent(agent.id);

    const rec = server.db.getAgentRecord(agent.id)!;
    expect(rec.hasUnread).toBe(true);
    expect(rec.unreadCount).toBeGreaterThanOrEqual(1);
  });

  it('marks an agent unread when a non-onboarding turn fails with error without foreground view', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'ErrorBot' },
    })) as { agent: { id: string } };

    vi.spyOn(server.kernel as any, 'runBotLoop').mockRejectedValue(new Error('boom'));
    server.db.updateAgentFields(agent.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    await server.kernel.runHiddenTurn(agent.id, server.db.listUsers()[0]!.id, 'trigger error');
    await server.kernel.drainAgent(agent.id);

    const rec = server.db.getAgentRecord(agent.id)!;
    expect(rec.hasUnread).toBe(true);
    expect(rec.unreadCount).toBeGreaterThanOrEqual(1);
  });

  it('sets lastMessageAuthorId and lastMessagePreviewSource for user vs assistant entries', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'AuthorBot' },
    })) as { agent: { id: string } };

    server.db.appendTranscriptEntry(agent.id, {
      kind: 'message',
      id: 'u-msg-1',
      role: 'user',
      content: 'Hello bot',
      timestampMs: Date.now(),
    });
    const afterUserMsg = server.db.toAgentSummary(server.db.getAgentRecord(agent.id)!, true);
    expect(afterUserMsg.lastMessageAuthorId).toBe('user');
    expect(afterUserMsg.lastMessagePreviewSource).toBe('user');

    server.db.appendTranscriptEntry(agent.id, {
      kind: 'user-attachment',
      id: 'u-att-1',
      file_name: 'photo.png',
      file_path: '/tmp/photo.png',
      timestampMs: Date.now() + 10,
    });
    const afterUserAtt = server.db.toAgentSummary(server.db.getAgentRecord(agent.id)!, true);
    expect(afterUserAtt.lastMessageAuthorId).toBe('user');
    expect(afterUserAtt.lastMessagePreviewSource).toBe('user');

    server.db.appendTranscriptEntry(agent.id, {
      kind: 'send-message',
      id: 'a-msg-1',
      message: { type: 'text', content: 'Hi human' },
      timestampMs: Date.now() + 20,
    });
    const afterAssistant = server.db.toAgentSummary(server.db.getAgentRecord(agent.id)!, true);
    expect(afterAssistant.lastMessagePreviewSource).toBe('assistant');
  });

  it('sendAgentMessage with dispatchTurn=true defers unread until turn emits user-visible output (silent turn stays read)', async () => {
    const { agent: target } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'TargetSilent' },
    })) as { agent: { id: string } };
    const ownerUserId = server.db.listUsers()[0]!.id;
    let sawUnreadWhileRunning: boolean | null = null;

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      const mid = server.db.getAgentRecord(rec.id)!;
      sawUnreadWhileRunning = mid.hasUnread;
      const baseTs = Date.now() - 10;
      // Silent turn: only emits a tool-call and an outbound inter-bot message (no user-visible reply)
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'tool-call',
        id: 'tc-peer-1',
        name: 'noop',
        status: 'done',
        timestampMs: baseTs,
      });
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'message',
        id: 'out-peer-1',
        role: 'assistant',
        content: 'ack back to sender',
        toAgent: { id: 'main', name: 'Main', kind: 'agent' },
        timestampMs: baseTs + 5,
      });
      return { input: 10, output: 5 };
    });

    server.db.updateAgentFields(target.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    const res = server.kernel.sendAgentMessage({
      fromAgentId: 'main',
      userId: ownerUserId,
      toAgentId: target.id,
      message: 'Please handle quietly',
      dispatchTurn: true,
    });
    expect(res.ok).toBe(true);
    await server.kernel.drainAgent(target.id);

    expect(sawUnreadWhileRunning).toBe(false);
    const rec = server.db.getAgentRecord(target.id)!;
    expect(rec.hasUnread).toBe(false);
    expect(rec.unreadCount).toBe(0);
    const summary = server.db.toAgentSummary(rec, true);
    expect(summary.lastViewedAt).toBeGreaterThanOrEqual(summary.lastMessageAt ?? 0);
  });

  it('sendAgentMessage with dispatchTurn=true marks target unread at turn end when visible reply is emitted', async () => {
    const { agent: target } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'TargetVisible' },
    })) as { agent: { id: string } };
    const ownerUserId = server.db.listUsers()[0]!.id;
    let sawUnreadWhileRunning: boolean | null = null;

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      sawUnreadWhileRunning = server.db.getAgentRecord(rec.id)!.hasUnread;
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'send-message',
        id: 'sm-target-reply',
        message: { type: 'text', content: 'Done and reporting to user!' },
        timestampMs: Date.now(),
      });
      return { input: 10, output: 5 };
    });

    server.db.updateAgentFields(target.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    const res = server.kernel.sendAgentMessage({
      fromAgentId: 'main',
      userId: ownerUserId,
      toAgentId: target.id,
      message: 'Report back to user',
      dispatchTurn: true,
    });
    expect(res.ok).toBe(true);
    await server.kernel.drainAgent(target.id);

    expect(sawUnreadWhileRunning).toBe(false);
    const rec = server.db.getAgentRecord(target.id)!;
    expect(rec.hasUnread).toBe(true);
    expect(rec.unreadCount).toBeGreaterThanOrEqual(1);
  });

  it('sendAgentMessage with dispatchTurn=false marks target unread when not actively viewed in foreground', async () => {
    const { agent: target } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'TargetNoDispatch' },
    })) as { agent: { id: string } };
    const ownerUserId = server.db.listUsers()[0]!.id;

    server.db.updateAgentFields(target.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    const res = server.kernel.sendAgentMessage({
      fromAgentId: 'main',
      userId: ownerUserId,
      toAgentId: target.id,
      message: 'FYI note',
      dispatchTurn: false,
    });
    expect(res.ok).toBe(true);

    const rec = server.db.getAgentRecord(target.id)!;
    expect(rec.hasUnread).toBe(true);
    expect(rec.unreadCount).toBe(1);
  });

  it('does not mark an agent unread when only a fromAgent message is appended mid-turn', async () => {
    const { agent } = (await client.request('POST', '/api/createAgent', {
      body: { name: 'MidTurnPeerBot' },
    })) as { agent: { id: string } };

    vi.spyOn(server.kernel as any, 'runBotLoop').mockImplementation(async (rec: { id: string }) => {
      server.db.appendTranscriptEntry(rec.id, {
        kind: 'message',
        id: 'peer-mid-1',
        role: 'assistant',
        content: 'ping from another bot',
        fromAgent: { id: 'main', name: 'Main', kind: 'agent' },
        timestampMs: Date.now(),
      });
      return { input: 10, output: 5 };
    });

    server.db.updateAgentFields(agent.id, { hasUnread: false, unreadCount: 0, lastViewedAtMs: Date.now() - 10_000 });
    await server.kernel.runHiddenTurn(agent.id, server.db.listUsers()[0]!.id, 'check peer');
    await server.kernel.drainAgent(agent.id);

    const rec = server.db.getAgentRecord(agent.id)!;
    expect(rec.hasUnread).toBe(false);
    expect(rec.unreadCount).toBe(0);
  });
});
