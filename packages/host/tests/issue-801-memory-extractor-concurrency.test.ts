import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/events/bus.js';
import { HybridMemoryEngine, MemoryExtractionController } from '../src/kernel/engine/index.js';
import { HostDatabase } from '../src/storage/db.js';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeAgent(id: string, ownerUserId: string, name: string, isGroup = false) {
  const now = Date.now();
  return {
    id,
    ownerUserId,
    name,
    title: 'Test',
    description: '',
    role: 'assistant',
    avatarPath: null,
    avatarVersion: 1,
    avatarShape: 'circle',
    avatarColor: '#000',
    isActive: true,
    isRunning: false,
    isComposingMessage: false,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAtMs: 0,
    lastActivityAtMs: 0,
    awaitingUserResponse: null,
    activeProgress: null,
    notificationsEnabled: true,
    notifyOnUpdatesEnabled: true,
    isHiddenFromSidebar: false,
    origin: 'user',
    isGroup,
    voice: {},
    createdAtMs: now,
    updatedAtMs: now,
  };
}

describe('Issue #801: serialize worker, transcript, flush, and dream memory extraction per agent', () => {
  const cleanups: Array<() => Promise<void> | void> = [];

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  function setup(streamMemoryLlmFn: (p: { systemPrompt: string; userPrompt: string }) => Promise<string | null>) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-issue801-'));
    const db = new HostDatabase(tmpDir);
    const now = Date.now();
    const user = {
      id: 'user-1',
      username: 'admin',
      displayName: 'Admin',
      role: 'admin' as const,
      passwordHash: 'hash',
      avatarDataUrl: null,
      createdAtMs: now,
      updatedAtMs: now,
    };
    db.insertUser(user);
    const memberA = makeAgent('agent-a', user.id, 'AlphaBot', false);
    const memberB = makeAgent('agent-b', user.id, 'BetaBot', false);
    const group = makeAgent('group-1', user.id, 'OpsGroup', true);
    db.insertAgent(memberA);
    db.insertAgent(memberB);
    db.insertAgent(group, [memberA.id, memberB.id]);
    db.saveMemoryConfig({
      enabled: true,
      minNewTurns: 1,
      idleSeconds: 10,
      preCompactionFlush: true,
      extractFromGroupChat: true,
      autoDreamEnabled: true,
    });

    const bus = new EventBus(db);
    const memoryEngine = new HybridMemoryEngine(db);
    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine,
      getVaultPlaintexts: () => [],
      isDemoLlmMode: () => false,
      streamMemoryLlmFn: streamMemoryLlmFn as never,
    });

    cleanups.push(() => {
      ctrl.stop();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    return { db, user, memberA, memberB, group, ctrl };
  }

  it('returns in_flight for direct and group extractIncrementalForAgent while noteWorkerSettled is running', async () => {
    const workerStarted = createDeferred<void>();
    const workerGate = createDeferred<string | null>();
    let calls = 0;

    const { db, user, memberA, group, ctrl } = setup(async () => {
      calls += 1;
      workerStarted.resolve();
      return workerGate.promise;
    });

    db.appendTranscriptEntry(memberA.id, {
      kind: 'message',
      id: 'm-direct-1',
      role: 'user',
      content: 'Staging Redis runs on redis-staging.internal:6380 for QA deploys.',
      timestampMs: Date.now(),
    });
    db.appendTranscriptEntry(group.id, {
      kind: 'message',
      id: 'm-group-1',
      role: 'user',
      content: 'Please remember staging Redis host is redis-staging.internal:6380.',
      timestampMs: Date.now(),
    });

    const workerPromise = ctrl.noteWorkerSettled({
      agentId: memberA.id,
      userId: user.id,
      subagentId: 'sub-1',
      subagentType: 'research',
      taskPrompt: 'Locate staging Redis endpoint',
      summary: 'Confirmed staging Redis endpoint is redis-staging.internal:6380 for all QA services.',
    });

    await workerStarted.promise;

    const directRes = await ctrl.extractIncrementalForAgent(memberA.id, { force: true, source: 'auto_extract' });
    const groupRes = await ctrl.extractIncrementalForAgent(memberA.id, {
      force: true,
      source: 'auto_extract',
      transcriptAgentId: group.id,
    });
    expect(directRes.skippedReason).toBe('in_flight');
    expect(groupRes.skippedReason).toBe('in_flight');
    expect(calls).toBe(1);

    workerGate.resolve(
      JSON.stringify({
        operations: [
          {
            op: 'ADD',
            scope: 'agent',
            category: 'fact',
            content: 'Staging Redis runs on redis-staging.internal:6380',
          },
        ],
      }),
    );

    const workerRes = await workerPromise;
    expect(workerRes).toMatchObject({ ok: true, added: 1 });
    expect(db.listMemoryItems({ owners: [{ scope: 'agent', ownerId: memberA.id }], status: 'active' })).toHaveLength(1);
  });

  it('waits for scoped GROUP::MEMBER extraction before noteWorkerSettled snapshots existing memories', async () => {
    const groupStarted = createDeferred<void>();
    const groupGate = createDeferred<string | null>();
    const workerStarted = createDeferred<void>();
    let workerPrompt = '';
    let callIdx = 0;

    const { db, user, memberA, group, ctrl } = setup(async ({ userPrompt }) => {
      callIdx += 1;
      if (callIdx === 1) {
        groupStarted.resolve();
        return groupGate.promise;
      }
      workerPrompt = userPrompt;
      workerStarted.resolve();
      return JSON.stringify({ operations: [] });
    });

    db.appendTranscriptEntry(group.id, {
      kind: 'message',
      id: 'g-1',
      role: 'user',
      content: 'Record that staging Redis runs on redis-staging.internal:6380.',
      timestampMs: Date.now(),
    });

    const groupPromise = ctrl.extractIncrementalForAgent(memberA.id, {
      force: true,
      source: 'auto_extract',
      transcriptAgentId: group.id,
    });
    await groupStarted.promise;

    const workerPromise = ctrl.noteWorkerSettled({
      agentId: memberA.id,
      userId: user.id,
      subagentId: 'sub-2',
      subagentType: 'research',
      taskPrompt: 'Verify staging Redis',
      summary: 'Staging Redis is definitely at redis-staging.internal:6380.',
    });

    // Give microtasks a chance to run; worker must NOT call LLM while GROUP::MEMBER extract is in flight.
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 25));
    expect(callIdx).toBe(1);

    groupGate.resolve(
      JSON.stringify({
        operations: [
          {
            op: 'ADD',
            scope: 'agent',
            category: 'fact',
            content: 'Staging Redis host is redis-staging.internal:6380',
          },
        ],
      }),
    );

    const [groupRes, workerRes] = await Promise.all([groupPromise, workerPromise]);
    await workerStarted.promise;

    expect(groupRes).toMatchObject({ ok: true, added: 1 });
    expect(workerRes).toMatchObject({ ok: true, added: 0 });
    expect(workerPrompt).toContain('redis-staging.internal:6380');
    expect(db.listMemoryItems({ owners: [{ scope: 'agent', ownerId: memberA.id }], status: 'active' })).toHaveLength(1);
  });

  it('does not block different group members from extracting concurrently', async () => {
    const aStarted = createDeferred<void>();
    const bStarted = createDeferred<void>();
    const release = createDeferred<string | null>();

    const { db, memberA, memberB, group, ctrl } = setup(async ({ userPrompt }) => {
      if (userPrompt.includes('AlphaFact')) aStarted.resolve();
      if (userPrompt.includes('BetaFact')) bStarted.resolve();
      return release.promise;
    });

    db.appendTranscriptEntry(group.id, {
      kind: 'message',
      id: 'gm-1',
      role: 'user',
      content: 'AlphaFact and BetaFact are both ready for review.',
      timestampMs: Date.now(),
    });

    const pA = ctrl.extractIncrementalForAgent(memberA.id, {
      force: true,
      source: 'auto_extract',
      transcriptAgentId: group.id,
    });
    const pB = ctrl.extractIncrementalForAgent(memberB.id, {
      force: true,
      source: 'auto_extract',
      transcriptAgentId: group.id,
    });

    await Promise.all([aStarted.promise, bStarted.promise]);
    release.resolve(JSON.stringify({ operations: [] }));
    const [resA, resB] = await Promise.all([pA, pB]);
    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);
  });

  it('flushBeforeCompaction waits for in-flight noteWorkerSettled before extracting', async () => {
    const workerStarted = createDeferred<void>();
    const workerGate = createDeferred<string | null>();
    let callIdx = 0;
    let flushPrompt = '';

    const { db, user, memberA, ctrl } = setup(async ({ userPrompt }) => {
      callIdx += 1;
      if (callIdx === 1) {
        workerStarted.resolve();
        return workerGate.promise;
      }
      flushPrompt = userPrompt;
      return JSON.stringify({ operations: [] });
    });

    db.appendTranscriptEntry(memberA.id, {
      kind: 'message',
      id: 'fc-1',
      role: 'user',
      content: 'Please keep track of the staging Redis address for future deploys.',
      timestampMs: Date.now(),
    });

    const workerPromise = ctrl.noteWorkerSettled({
      agentId: memberA.id,
      userId: user.id,
      subagentId: 'sub-3',
      subagentType: 'research',
      taskPrompt: 'Find Redis address',
      summary: 'Staging Redis address is redis-staging.internal:6380.',
    });
    await workerStarted.promise;

    const flushPromise = ctrl.flushBeforeCompaction(memberA.id);
    await new Promise((r) => setTimeout(r, 25));
    expect(callIdx).toBe(1);

    workerGate.resolve(
      JSON.stringify({
        operations: [
          {
            op: 'ADD',
            scope: 'agent',
            category: 'fact',
            content: 'Staging Redis address is redis-staging.internal:6380',
          },
        ],
      }),
    );

    await Promise.all([workerPromise, flushPromise]);
    expect(callIdx).toBe(2);
    expect(flushPrompt).toContain('redis-staging.internal:6380');
  });

  it('runDreamConsolidation skips or waits while noteWorkerSettled or scoped extraction is in flight', async () => {
    const workerStarted = createDeferred<void>();
    const workerGate = createDeferred<string | null>();
    const events: string[] = [];

    const { db, user, memberA, ctrl } = setup(async ({ systemPrompt }) => {
      if (systemPrompt.includes('settled background worker') || systemPrompt.includes('background worker summary')) {
        events.push('worker-start');
        workerStarted.resolve();
        const out = await workerGate.promise;
        events.push('worker-end');
        return out;
      }
      events.push('dream-start');
      return JSON.stringify({ operations: [] });
    });

    // Seed two active memories so dream has items to inspect.
    db.upsertMemoryItem({
      scope: 'agent',
      ownerId: memberA.id,
      category: 'fact',
      title: 'Primary database',
      content: 'Primary database is PostgreSQL 16 in us-east-1',
      tags: ['db'],
      importance: 1,
      pinned: false,
      source: 'manual',
      contentHash: 'hash-db-1',
    });
    db.upsertMemoryItem({
      scope: 'agent',
      ownerId: memberA.id,
      category: 'fact',
      title: 'Cache tier',
      content: 'Cache tier runs Valkey 8 in us-east-1',
      tags: ['cache'],
      importance: 1,
      pinned: false,
      source: 'manual',
      contentHash: 'hash-cache-1',
    });

    const workerPromise = ctrl.noteWorkerSettled({
      agentId: memberA.id,
      userId: user.id,
      subagentId: 'sub-4',
      subagentType: 'research',
      taskPrompt: 'Check staging cache',
      summary: 'Staging cache runs Valkey 8 on cache-staging.internal:6379.',
    });
    await workerStarted.promise;

    // Non-forced dream run must skip while worker extraction is in flight.
    const skipped = await ctrl.runDreamConsolidation({ agentId: memberA.id, force: false });
    expect(skipped.scannedAgents).toBe(0);

    // Forced dream run must wait until worker extraction completes before invoking the dream LLM.
    const dreamPromise = ctrl.runDreamConsolidation({ agentId: memberA.id, force: true });
    await new Promise((r) => setTimeout(r, 25));
    expect(events).toEqual(['worker-start']);

    workerGate.resolve(JSON.stringify({ operations: [] }));
    await Promise.all([workerPromise, dreamPromise]);
    expect(events).toEqual(['worker-start', 'worker-end', 'dream-start']);
  });
});
