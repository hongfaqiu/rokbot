import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EventBus } from '../src/events/bus.js';
import {
  HybridMemoryEngine,
  MemoryExtractionController,
  type MemoryLlmStreamParams,
} from '../src/kernel/engine/index.js';
import { HostDatabase } from '../src/storage/db.js';

/**
 * Regression for #822.
 *
 * `extractIncrementalForAgent` and `noteWorkerSettled` used to register their in-flight slot
 * with `promise = run(); map.set(key, promise)`. `run()` has sync-returning gates before its
 * first `await` (`no_new_messages`, `noise_gate`, …). In that case `run()`'s own `finally`
 * saw `promise === undefined`, skipped the identity-guarded `map.delete(key)`, and the caller
 * then stored an already-settled promise that nobody removed. Consequences:
 *   1. the key looked `in_flight` for the rest of the process lifetime (extraction stopped);
 *   2. `awaitInFlightForOwner` / `noteWorkerSettled`'s wait loop awaited that settled promise,
 *      found it again on the next iteration, and spun the microtask queue until the host
 *      stopped responding (CPU 100%, HTTP timeout, SIGTERM ignored).
 */

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function makeTempDb(agentIds: string[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-mem-822-'));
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
  db.saveMemoryConfig({ enabled: true, minNewTurns: 1, idleSeconds: 10 });
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeController(db: HostDatabase, streamMemoryLlmFn: (p: MemoryLlmStreamParams) => Promise<string | null>) {
  return new MemoryExtractionController({
    db,
    bus: new EventBus(db),
    memoryEngine: new HybridMemoryEngine(db),
    isDemoLlmMode: () => false,
    getVaultPlaintexts: () => [],
    streamMemoryLlmFn,
  });
}

/**
 * Awaiting a settled promise in a `while` loop starves timers, so `setTimeout`-based timeouts
 * never fire while the spin is happening. We detect the spin by racing the awaited operation
 * against a macrotask tick: a healthy implementation reaches the tick; a spinning one does not.
 */
async function settlesWithinMacrotasks<T>(p: Promise<T>, ticks = 50): Promise<{ settled: boolean; value?: T }> {
  let ticksLeft = ticks;
  let done = false;
  let value: T | undefined;
  p.then(
    (v) => {
      done = true;
      value = v;
    },
    () => {
      done = true;
    },
  );
  while (ticksLeft-- > 0) {
    await new Promise<void>((r) => setImmediate(r));
    if (done) return { settled: true, value };
  }
  return { settled: done, value };
}

describe('Issue #822: in-flight tracking must not leak a settled promise when run() returns synchronously', () => {
  it('extractIncrementalForAgent: no_new_messages does not poison the key as permanently in_flight', async () => {
    const { db, cleanup } = makeTempDb(['bot-a']);
    cleanups.push(cleanup);
    const llmCalls: MemoryLlmStreamParams[] = [];
    const ctrl = makeController(db, async (p) => {
      llmCalls.push(p);
      return JSON.stringify({ operations: [] });
    });

    // Empty transcript -> `run()` returns `no_new_messages` before its first await.
    const first = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract' });
    expect(first.skippedReason).toBe('no_new_messages');

    // Before the fix this returned `in_flight` forever because the settled promise stayed in the map.
    const second = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract' });
    expect(second.skippedReason).not.toBe('in_flight');
    expect(second.skippedReason).toBe('no_new_messages');

    // Once there is something to extract, the LLM must actually be reached.
    db.appendTranscriptEntry('bot-a', {
      kind: 'message',
      id: 'u-1',
      role: 'user',
      content: 'Staging Redis is at redis-staging.internal:6380 and the password lives in vault redis/staging',
      timestampMs: Date.now(),
    });
    db.appendTranscriptEntry('bot-a', {
      kind: 'send-message',
      id: 'a-1',
      streaming: false,
      message: { type: 'text', content: 'Noted, I will use redis-staging.internal:6380 for staging.' },
      timestampMs: Date.now(),
    });
    const third = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract', force: true });
    expect(third.ok).toBe(true);
    expect(llmCalls.length).toBe(1);
  });

  it('noteWorkerSettled: noise_gate does not poison the agent as permanently in_flight', async () => {
    const { db, cleanup } = makeTempDb(['bot-a']);
    cleanups.push(cleanup);
    const llmCalls: MemoryLlmStreamParams[] = [];
    const ctrl = makeController(db, async (p) => {
      llmCalls.push(p);
      return JSON.stringify({ operations: [] });
    });

    // Summary below the noise threshold -> `run()` returns `noise_gate` before its first await.
    const gated = await ctrl.noteWorkerSettled({
      agentId: 'bot-a',
      userId: 'u1',
      subagentId: 'sub-gated',
      subagentType: 'generalPurpose',
      taskPrompt: 'noop',
      summary: 'ok',
    });
    expect(gated.skippedReason).toBe('noise_gate');

    // Before the fix a subsequent Plan B for the same agent queued behind the leaked promise and never ran.
    const substantive = await ctrl.noteWorkerSettled({
      agentId: 'bot-a',
      userId: 'u1',
      subagentId: 'sub-real',
      subagentType: 'generalPurpose',
      taskPrompt: 'verify the staging redis address',
      summary: 'Verified staging Redis is at redis-staging.internal:6380; password is in vault entry redis/staging.',
    });
    expect(substantive.ok).toBe(true);
    expect(substantive.skippedReason).toBeUndefined();
    expect(llmCalls.length).toBe(1);
  });

  it('a waiter on a key that just returned no_new_messages completes instead of spinning the microtask queue', async () => {
    const { db, cleanup } = makeTempDb(['bot-a']);
    cleanups.push(cleanup);
    let llmCalls = 0;
    const ctrl = makeController(db, async (p) => {
      llmCalls++;
      // Extraction of the (empty) transcript is not reached here; only Plan B's LLM call is.
      expect(p.userPrompt).toContain('Settled background worker summary');
      return JSON.stringify({
        operations: [
          { op: 'ADD', scope: 'agent', category: 'fact', content: 'Staging Redis is at redis-staging.internal:6380' },
        ],
      });
    });

    // 1. Sync-returning extraction leaves no settled promise behind…
    const primed = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract' });
    expect(primed.skippedReason).toBe('no_new_messages');

    // 2. …so Plan B's wait loop must fall through immediately and reach the LLM.
    const planB = ctrl.noteWorkerSettled({
      agentId: 'bot-a',
      userId: 'u1',
      subagentId: 'sub-wait',
      subagentType: 'generalPurpose',
      taskPrompt: 'verify the staging redis address',
      summary: 'Verified staging Redis is at redis-staging.internal:6380; password is in vault entry redis/staging.',
    });
    const outcome = await settlesWithinMacrotasks(planB, 200);
    expect(outcome.settled).toBe(true);
    expect(outcome.value?.ok).toBe(true);
    expect(llmCalls).toBe(1);
    expect(db.listMemoryItems({ owners: [{ scope: 'agent', ownerId: 'bot-a' }], status: 'active' }).length).toBe(1);
  });

  it('async completion still clears the slot; a rejecting LLM is reported, not swallowed, and leaves no in_flight behind', async () => {
    const { db, cleanup } = makeTempDb(['bot-a']);
    cleanups.push(cleanup);
    db.appendTranscriptEntry('bot-a', {
      kind: 'message',
      id: 'u-1',
      role: 'user',
      content: 'Staging Redis is at redis-staging.internal:6380 and the password lives in vault redis/staging',
      timestampMs: Date.now(),
    });
    db.appendTranscriptEntry('bot-a', {
      kind: 'send-message',
      id: 'a-1',
      streaming: false,
      message: { type: 'text', content: 'Noted, I will use redis-staging.internal:6380 for staging.' },
      timestampMs: Date.now(),
    });

    let release!: (v: string) => void;
    const gate = new Promise<string>((r) => {
      release = r;
    });
    let calls = 0;
    const ctrl = makeController(db, async () => {
      calls++;
      if (calls === 1) return gate; // real async path: in-flight while the LLM is pending
      throw new Error('llm exploded');
    });

    // 1. Genuine async in-flight window: a concurrent call for the same key is rejected as in_flight.
    const inflight = ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract', force: true });
    await new Promise((r) => setTimeout(r, 5));
    const concurrent = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract', force: true });
    expect(concurrent.skippedReason).toBe('in_flight');
    release(JSON.stringify({ operations: [] }));
    const done = await inflight;
    expect(done.ok).toBe(true);

    // 2. Slot is free again (not in_flight): nothing new to extract now that the cursor advanced.
    const after = await ctrl.extractIncrementalForAgent('bot-a', { source: 'manual_extract', force: true });
    expect(after.ok).toBe(true);
    expect(after.skippedReason).toBe('no_new_messages');

    // 3. Plan B has no cursor gate, so the LLM is reached; its rejection surfaces as ok:false with the message.
    const failed = await ctrl.noteWorkerSettled({
      agentId: 'bot-a',
      userId: 'u1',
      subagentId: 'sub-boom',
      subagentType: 'generalPurpose',
      taskPrompt: 'verify the staging redis address',
      summary: 'Verified staging Redis is at redis-staging.internal:6380; password is in vault entry redis/staging.',
    });
    expect(failed.ok).toBe(false);
    expect(failed.skippedReason).not.toBe('in_flight');
    expect(failed.skippedReason).toBeTruthy();
    expect(calls).toBe(2);

    // 4. The failure path also cleared the Plan B slot.
    const planBAgain = await ctrl.noteWorkerSettled({
      agentId: 'bot-a',
      userId: 'u1',
      subagentId: 'sub-boom-2',
      subagentType: 'generalPurpose',
      taskPrompt: 'verify the staging redis address',
      summary: 'Verified staging Redis is at redis-staging.internal:6380; password is in vault entry redis/staging.',
    });
    expect(planBAgain.ok).toBe(false);
    expect(planBAgain.skippedReason).not.toBe('in_flight');
  });
});
