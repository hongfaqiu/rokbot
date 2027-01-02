import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/events/bus.js';
import { HybridMemoryEngine, MemoryExtractionController } from '../src/kernel/engine/index.js';
import { HostDatabase } from '../src/storage/db.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTempDb(agentIds: string[], opts?: { group?: { id: string; memberIds: string[] } }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-issue-822-'));
  const db = new HostDatabase(dir);
  const now = Date.now();
  db.db
    .prepare(
      "INSERT INTO users (id, username, display_name, password_hash, role, created_at_ms, updated_at_ms) VALUES ('u1', 'u1', 'U1', 'h', 'admin', ?, ?)",
    )
    .run(now, now);
  for (const id of agentIds) {
    db.db
      .prepare(
        "INSERT INTO agents (id, name, owner_user_id, is_group, created_at_ms, updated_at_ms) VALUES (?, ?, 'u1', 0, ?, ?)",
      )
      .run(id, id, now, now);
  }
  if (opts?.group) {
    db.db
      .prepare(
        "INSERT INTO agents (id, name, owner_user_id, is_group, created_at_ms, updated_at_ms) VALUES (?, ?, 'u1', 1, ?, ?)",
      )
      .run(opts.group.id, opts.group.id, now, now);
    const ins = db.db.prepare('INSERT INTO group_members (group_id, member_agent_id, position) VALUES (?, ?, ?)');
    opts.group.memberIds.forEach((m, idx) => ins.run(opts.group!.id, m, idx));
  }
  cleanups.push(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, bus: new EventBus(db), engine: new HybridMemoryEngine(db) };
}

function seedDreamItems(db: HostDatabase, agentId: string) {
  db.upsertMemoryItem({
    scope: 'agent',
    ownerId: agentId,
    category: 'fact',
    title: 'Fact 1',
    content: 'Production queue uses Valkey 8 in us-west-2',
    tags: ['infra'],
    importance: 1,
    pinned: false,
    source: 'manual',
    contentHash: `hash-${agentId}-1`,
  });
  db.upsertMemoryItem({
    scope: 'agent',
    ownerId: agentId,
    category: 'fact',
    title: 'Fact 2',
    content: 'Primary deployment window is Tuesdays 02:00 UTC',
    tags: ['ops'],
    importance: 1,
    pinned: false,
    source: 'manual',
    contentHash: `hash-${agentId}-2`,
  });
}

describe('Issue #822: prevent memory-extractor in-flight promise leaks and wait-loop spin', () => {
  it('cleans up inFlightExtract on synchronous no_new_messages return so subsequent extracts and waiters never hang', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1']);
    db.saveMemoryConfig({ enabled: true, preCompactionFlush: true, extractFromGroupChat: true });

    const llmCalls: string[] = [];
    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => false,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async (p) => {
        llmCalls.push(p.userPrompt);
        return JSON.stringify({ operations: [] });
      },
    });
    const internal = ctrl as unknown as {
      inFlightExtract: Map<string, Promise<unknown>>;
      inFlightWorkerExtract: Map<string, Promise<unknown>>;
      inFlightDream: Map<string, Promise<unknown>>;
    };

    // Repro step 1 & 2: cursor already at end -> synchronous no_new_messages return
    const firstPromise = ctrl.extractIncrementalForAgent('bot-1', { source: 'manual_extract' });
    expect(internal.inFlightExtract.size).toBe(0);
    expect(await firstPromise).toMatchObject({ ok: true, skippedReason: 'no_new_messages' });

    // Repro step 3: calling again (immediately and after await) must NOT report in_flight
    const secondRes = await ctrl.extractIncrementalForAgent('bot-1', { source: 'manual_extract' });
    expect(secondRes).toMatchObject({ ok: true, skippedReason: 'no_new_messages' });
    expect(internal.inFlightExtract.size).toBe(0);

    // Repro step 4: noteWorkerSettled, flushBeforeCompaction, and flushArchivedTopic must finish cleanly
    const workerRes = await ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-822-1',
      subagentType: 'generalPurpose',
      taskPrompt: 'Inspect metrics service',
      summary: 'Confirmed production metrics service listens on internal port 9090 across staging and prod.',
    });
    expect(workerRes.ok).toBe(true);
    expect(llmCalls.length).toBe(1);
    expect(internal.inFlightWorkerExtract.size).toBe(0);

    await ctrl.flushBeforeCompaction('bot-1');
    await ctrl.flushArchivedTopic('bot-1', 0);
    expect(internal.inFlightExtract.size).toBe(0);
    expect(internal.inFlightWorkerExtract.size).toBe(0);
    expect(internal.inFlightDream.size).toBe(0);
  });

  it('cleans up inFlightExtract on synchronous noise_gate return for both single-agent and group-scoped keys', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1'], { group: { id: 'grp-1', memberIds: ['bot-1'] } });
    db.saveMemoryConfig({ enabled: true, extractFromGroupChat: true });

    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => false,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async () => JSON.stringify({ operations: [] }),
    });
    const internal = ctrl as unknown as { inFlightExtract: Map<string, Promise<unknown>> };

    db.appendTranscriptEntry('bot-1', {
      kind: 'message',
      id: 'm-short-1',
      role: 'user',
      content: 'ok thanks',
      timestampMs: Date.now(),
    });
    const single = await ctrl.extractIncrementalForAgent('bot-1', { source: 'auto_extract' });
    expect(single).toMatchObject({ ok: true, skippedReason: 'noise_gate' });
    expect(internal.inFlightExtract.size).toBe(0);

    const singleAgain = await ctrl.extractIncrementalForAgent('bot-1', { source: 'auto_extract' });
    expect(singleAgain.skippedReason).toBe('no_new_messages');
    expect(internal.inFlightExtract.size).toBe(0);

    db.appendTranscriptEntry('grp-1', {
      kind: 'message',
      id: 'm-grp-short-1',
      role: 'user',
      content: 'hi',
      timestampMs: Date.now(),
    });
    const grp = await ctrl.extractIncrementalForAgent('bot-1', {
      source: 'auto_extract',
      transcriptAgentId: 'grp-1',
    });
    expect(grp).toMatchObject({ ok: true, skippedReason: 'noise_gate' });
    expect(internal.inFlightExtract.has('grp-1::bot-1')).toBe(false);
    expect(internal.inFlightExtract.size).toBe(0);

    const grpAgain = await ctrl.extractIncrementalForAgent('bot-1', {
      source: 'auto_extract',
      transcriptAgentId: 'grp-1',
    });
    expect(grpAgain.skippedReason).toBe('no_new_messages');
    expect(internal.inFlightExtract.size).toBe(0);
  });

  it('cleans up inFlightWorkerExtract on synchronous early return and warns on llm_unavailable_fallback', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1']);
    db.saveMemoryConfig({ enabled: true });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => false,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async () => null,
    });
    const internal = ctrl as unknown as { inFlightWorkerExtract: Map<string, Promise<unknown>> };

    // Return agent record on the initial check, then null inside trackInFlight to trigger synchronous agent_not_found
    const origGetAgent = db.getAgentRecord.bind(db);
    let getCalls = 0;
    const agentSpy = vi.spyOn(db, 'getAgentRecord').mockImplementation((id: string) => {
      getCalls += 1;
      if (id === 'bot-1' && getCalls === 2) return undefined;
      return origGetAgent(id);
    });

    const syncMiss = await ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-miss',
      subagentType: 'generalPurpose',
      taskPrompt: 'Check config',
      summary: 'Confirmed deployment config uses read-only volume mounts for secrets.',
    });
    agentSpy.mockRestore();
    expect(syncMiss).toMatchObject({ ok: false, skippedReason: 'agent_not_found' });
    expect(internal.inFlightWorkerExtract.size).toBe(0);

    const fallbackRes = await ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-fallback',
      subagentType: 'generalPurpose',
      taskPrompt: 'Check metrics',
      summary: 'Confirmed alertmanager routes Sev1 incidents to the primary on-call rotation.',
    });
    expect(fallbackRes).toMatchObject({ ok: true, skippedReason: 'llm_unavailable_fallback' });
    expect(internal.inFlightWorkerExtract.size).toBe(0);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('llm_unavailable_fallback'));
  });

  it('cleans up inFlightDream on synchronous early return', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1']);
    db.saveMemoryConfig({ enabled: true, autoDreamEnabled: true });
    seedDreamItems(db, 'bot-1');

    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => true,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async () => null,
    });
    const internal = ctrl as unknown as { inFlightDream: Map<string, Promise<unknown>> };

    const res = await ctrl.runDreamConsolidation({ agentId: 'bot-1', userId: 'u1', force: true });
    expect(res.ok).toBe(true);
    expect(internal.inFlightDream.size).toBe(0);

    const res2 = await ctrl.runDreamConsolidation({ agentId: 'bot-1', userId: 'u1', force: true });
    expect(res2.ok).toBe(true);
    expect(internal.inFlightDream.size).toBe(0);
  });

  it('preserves prevQueue ordering for concurrent noteWorkerSettled calls without deleting the newer entry', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1']);
    db.saveMemoryConfig({ enabled: true });

    const gate1 = deferred<string | null>();
    const gate2 = deferred<string | null>();
    const order: string[] = [];
    let callIdx = 0;

    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => false,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async (p) => {
        callIdx += 1;
        const label = p.userPrompt.includes('FIRST_SUMMARY') ? 'first' : 'second';
        order.push(`start:${label}`);
        const res = await (callIdx === 1 ? gate1.promise : gate2.promise);
        order.push(`end:${label}`);
        return res;
      },
    });
    const internal = ctrl as unknown as { inFlightWorkerExtract: Map<string, Promise<unknown>> };

    const p1 = ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-q-1',
      subagentType: 'generalPurpose',
      taskPrompt: 'First task',
      summary: 'FIRST_SUMMARY: confirmed database pool size defaults to 16 connections.',
    });
    const entryAfter1 = internal.inFlightWorkerExtract.get('bot-1');
    expect(entryAfter1).toBeDefined();

    const p2 = ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-q-2',
      subagentType: 'generalPurpose',
      taskPrompt: 'Second task',
      summary: 'SECOND_SUMMARY: confirmed read replica lags under 20ms in peak hours.',
    });
    const entryAfter2 = internal.inFlightWorkerExtract.get('bot-1');
    expect(entryAfter2).toBeDefined();
    expect(entryAfter2).not.toBe(entryAfter1);

    gate1.resolve(JSON.stringify({ operations: [] }));
    await p1;
    // Finishing p1 MUST NOT remove p2's active entry
    expect(internal.inFlightWorkerExtract.get('bot-1')).toBe(entryAfter2);

    gate2.resolve(JSON.stringify({ operations: [] }));
    await p2;
    expect(internal.inFlightWorkerExtract.size).toBe(0);
    expect(order).toEqual(['start:first', 'end:first', 'start:second', 'end:second']);
  });

  it('evicts a pre-existing stuck settled promise from wait loops instead of spinning forever', async () => {
    const { db, bus, engine } = makeTempDb(['bot-1']);
    db.saveMemoryConfig({ enabled: true, preCompactionFlush: true, autoDreamEnabled: true });
    seedDreamItems(db, 'bot-1');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ctrl = new MemoryExtractionController({
      db,
      bus,
      memoryEngine: engine,
      isDemoLlmMode: () => false,
      getVaultPlaintexts: () => [],
      streamMemoryLlmFn: async () => JSON.stringify({ operations: [] }),
    });
    const internal = ctrl as unknown as { inFlightExtract: Map<string, Promise<unknown>> };

    // 1. awaitInFlightForOwner (via flushBeforeCompaction)
    internal.inFlightExtract.set('bot-1', Promise.resolve({ ok: true }));
    await ctrl.flushBeforeCompaction('bot-1');
    expect(internal.inFlightExtract.size).toBe(0);

    // 2. noteWorkerSettled wait loop
    internal.inFlightExtract.set('bot-1', Promise.resolve({ ok: true }));
    const wRes = await ctrl.noteWorkerSettled({
      agentId: 'bot-1',
      userId: 'u1',
      subagentId: 'sub-evict',
      subagentType: 'generalPurpose',
      taskPrompt: 'Evict check',
      summary: 'Confirmed cache eviction completes cleanly when a stale settled promise is encountered.',
    });
    expect(wRes.ok).toBe(true);
    expect(internal.inFlightExtract.size).toBe(0);

    // 3. runDreamConsolidation wait loop
    internal.inFlightExtract.set('bot-1', Promise.resolve({ ok: true }));
    const dRes = await ctrl.runDreamConsolidation({ agentId: 'bot-1', userId: 'u1', force: true });
    expect(dRes.ok).toBe(true);
    expect(internal.inFlightExtract.size).toBe(0);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Evicted stuck settled in-flight promise'));
  });
});
