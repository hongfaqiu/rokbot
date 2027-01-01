import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/events/bus.js';
import { IdleCompactionScheduler, ToolSpillStore, WorkerResourceLock } from '../src/kernel/engine/index.js';
import { execWebMediaCommsTool } from '../src/kernel/tools/exec-web-media-comms.js';
import { SUBSTANTIVE_REPLY_MIN_CHARS, TurnDelivery } from '../src/kernel/turn-delivery.js';
import { WorkerCompletion } from '../src/kernel/worker-completion.js';
import type { WorkerLoop } from '../src/kernel/worker-loop.js';
import type { WorkerContext } from '../src/kernel/worker/context.js';
import { createWorkerToolStep, WORKER_BOOKKEEPING_TOOLS } from '../src/kernel/worker/execution.js';
import { WorkerSession } from '../src/kernel/worker/lifecycle.js';
import type { WorkerLoopDeps } from '../src/kernel/worker/types.js';
import { createHostServer, type HostServer } from '../src/server/app.js';
import { HostDatabase } from '../src/storage/db.js';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

function makeTempHostDb(agentId = 'bot-1') {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-issue811-'));
  const db = new HostDatabase(tmpDir);
  const now = Date.now();
  db.insertUser({
    id: 'user-1',
    username: 'admin',
    displayName: 'Admin',
    role: 'admin',
    passwordHash: 'hash',
    avatarDataUrl: null,
    createdAtMs: now,
    updatedAtMs: now,
  });
  db.insertAgent({
    id: agentId,
    ownerUserId: 'user-1',
    name: 'TestBot',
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
    isGroup: false,
    voice: {},
    createdAtMs: now,
    updatedAtMs: now,
  });
  cleanups.push(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  return { db, tmpDir };
}

function makeWorkerToolDeps(db: HostDatabase, executeImpl: (name: string, args: Record<string, unknown>) => Promise<{ output: unknown; isError?: boolean }>) {
  return {
    db,
    workerActivity: {
      subagentLiveActivity: new Map(),
      workerChangedFiles: new Map(),
      backgroundWakeSkip: new Set<string>(),
    },
    pendingWorkLedger: {
      updateSubagentProgress: vi.fn(),
    },
    workingState: {
      observeToolOutcome: vi.fn(),
    },
    syncActiveProgress: vi.fn(),
    toolSpills: undefined,
    toolJournal: {
      run: async ({ execute }: { execute: () => Promise<unknown> }) => ({
        status: 'executed',
        value: await execute(),
      }),
    },
    tools: {
      isReadOnlyTool: () => false,
      checkAutoReview: () => ({ required: false, blocked: false, approvalType: 'none', actionSignature: '' }),
      execute: vi.fn(async (_a: string, _u: string, name: string, args: Record<string, unknown>) => executeImpl(name, args)),
    },
    turnAttachments: {
      collectVisionFrames: () => [],
      buildVisionObservationMessage: () => null,
    },
    results: {
      publishToolArtifacts: vi.fn(),
    },
  } as unknown as WorkerLoopDeps;
}

describe('Issue #811: prevent duplicate replies after auto-handoff and send_file captions', () => {
  it('keeps deliveredToUser and skips parent wakeup when subagent emits closing summary text after non-terminal SendToUser', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokbot-issue811-srv-'));
    const server: HostServer = createHostServer({ dataDir: tmpDir, port: 0, forceDemoLlm: true });
    server.auth.setupFirstRun({ username: 'admin', password: 'admin-password-123' });
    await server.start(false);
    cleanups.push(async () => {
      await server.stop();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const bot = server.db.listAllAgentRecords()[0]!;
    const admin = server.db.getUserByUsername('admin')!;
    const runHiddenSpy = vi.spyOn(server.kernel, 'runHiddenTurn').mockResolvedValue(undefined);
    const workerActivity = (server.kernel as unknown as { workerActivity: { backgroundWakeSkip: Set<string> } }).workerActivity;
    const skipAddSpy = vi.spyOn(workerActivity.backgroundWakeSkip, 'add');
    vi.spyOn(server.kernel.tools, 'execute').mockResolvedValue({ output: { ok: true }, isError: false });

    const streamSpy = vi.spyOn(server.kernel.router, 'streamWithFallback');
    let step = 0;
    const candidate = { providerId: 'demo', profileId: 'demo', model: 'demo-model', apiKey: '' };
    streamSpy.mockImplementation(async function* () {
      step += 1;
      if (step === 1) {
        yield {
          event: {
            type: 'tool-call',
            call: {
              id: 'tc-send-1',
              name: 'SendToUser',
              arguments: { content: 'Here is the complete final answer delivered directly to you.' },
            },
          },
          candidate,
        } as never;
      } else {
        yield {
          event: { type: 'text', delta: 'Internal closing summary: already sent the final answer.' },
          candidate,
        } as never;
      }
    });

    const executeSubagentLoop = (
      server.kernel as unknown as { executeSubagentLoop: WorkerLoop['executeSubagentLoop'] }
    ).executeSubagentLoop.bind(server.kernel);
    const handle = executeSubagentLoop({
      parentAgentId: bot.id,
      conversationAgentId: bot.id,
      userId: admin.id,
      prompt: 'Send the result',
      subagentType: 'generalPurpose',
      background: true,
      requireParentReport: true,
    });
    const outcome = await handle.promise;
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(outcome.ok).toBe(true);
    expect(skipAddSpy).toHaveBeenCalledWith(handle.record.id);
    expect(runHiddenSpy).not.toHaveBeenCalled();
  });

  it('preserves deliveredToUser across bookkeeping tools and resets only on substantive follow-up tools', async () => {
    const { db } = makeTempHostDb();
    const bot = db.getAgentRecord('bot-1')!;
    const deps = makeWorkerToolDeps(db, async () => ({ output: { ok: true } }));
    const ctx = {
      subagentId: 'sub-bookkeep',
      parentAgentId: bot.id,
      conversationAgentId: bot.id,
      signal: new AbortController().signal,
      drainSteers: () => [],
      recordStep: () => {},
    };
    const session = new WorkerSession(
      deps,
      {
        parentAgentId: bot.id,
        conversationAgentId: bot.id,
        userId: 'user-1',
        prompt: 'deliver and save memory',
        subagentType: 'generalPurpose',
        background: true,
      },
      bot,
      bot,
      'demo',
    );
    const context = {
      excludedTools: new Set<string>(),
      messages: [],
      modelSupportsVision: false,
      refreshTools: () => [],
      discover: vi.fn(),
    } as unknown as WorkerContext;

    const step = createWorkerToolStep(session, ctx, context, 0);
    await step.execute([{ id: 'tc-1', name: 'SendToUser', arguments: { content: 'All done.' } }], []);
    expect(session.deliveredToUser).toBe(true);

    for (const toolName of ['ManageMemory', 'send_file', 'box_send_file']) {
      expect(WORKER_BOOKKEEPING_TOOLS.has(toolName)).toBe(true);
      await step.execute([{ id: `tc-${toolName}`, name: toolName, arguments: {} }], []);
      expect(session.deliveredToUser).toBe(true);
    }

    await step.execute([{ id: 'tc-exec', name: 'box_exec', arguments: { command: 'echo more work' } }], []);
    expect(session.deliveredToUser).toBe(false);
    expect(session.endAfterSendToUser).toBe(false);
  });

  it('ignores reason=progress for deliveredToUser and accepts camelCase endTurn in SendToUser', async () => {
    const { db } = makeTempHostDb();
    const bot = db.getAgentRecord('bot-1')!;
    const sendRes = await execWebMediaCommsTool(
      { db, getHooks: () => ({ sendToUserFn: () => ({ ok: true }) }) } as never,
      bot.id,
      'user-1',
      bot.id,
      'SendToUser',
      { content: 'Final message', endTurn: true },
    );
    expect(sendRes?.isError).toBe(false);
    expect((sendRes?.output as Record<string, unknown>)?.endTurn).toBe(true);

    const deps = makeWorkerToolDeps(db, async (_name, args) => ({
      output: { ok: true, ...(args.reason ? { reason: args.reason } : {}) },
    }));
    const ctx = {
      subagentId: 'sub-progress',
      parentAgentId: bot.id,
      conversationAgentId: bot.id,
      signal: new AbortController().signal,
      drainSteers: () => [],
      recordStep: () => {},
    };
    const session = new WorkerSession(
      deps,
      {
        parentAgentId: bot.id,
        conversationAgentId: bot.id,
        userId: 'user-1',
        prompt: 'check progress',
        subagentType: 'generalPurpose',
        background: true,
      },
      bot,
      bot,
      'demo',
    );
    const context = {
      excludedTools: new Set<string>(),
      messages: [],
      modelSupportsVision: false,
      refreshTools: () => [],
      discover: vi.fn(),
    } as unknown as WorkerContext;

    const step = createWorkerToolStep(session, ctx, context, 0);
    await step.execute(
      [{ id: 'tc-prog', name: 'SendToUser', arguments: { content: 'Still working...', reason: 'progress' } }],
      [],
    );
    expect(session.deliveredToUser).toBe(false);
    expect(session.endAfterSendToUser).toBe(false);

    await step.execute(
      [{ id: 'tc-end', name: 'SendToUser', arguments: { content: 'Finished.', endTurn: true } }],
      [],
    );
    expect(session.deliveredToUser).toBe(true);
    expect(session.endAfterSendToUser).toBe(true);
  });

  it('tracks substantive non-progress replies and deduplicates send_file/box_send_file captions in TurnDelivery', () => {
    const longReply = 'A'.repeat(SUBSTANTIVE_REPLY_MIN_CHARS);
    const delivery = new TurnDelivery({} as never, 'bot-1', false);
    expect(delivery.hasSubstantiveNonProgressReply()).toBe(false);

    delivery.recordBatch(
      [{ id: 'tc-p', name: 'SendToUser', arguments: { content: longReply, reason: 'progress' } }],
      {
        toolOutcomeOkById: new Map([['tc-p', true]]),
        toolOutcomeRawById: new Map([['tc-p', { ok: true, reason: 'progress' }]]),
      },
      0,
    );
    expect(delivery.hasSubstantiveNonProgressReply()).toBe(false);

    delivery.recordBatch(
      [{ id: 'tc-s', name: 'SendToUser', arguments: { content: 'short reply', reason: 'done' } }],
      {
        toolOutcomeOkById: new Map([['tc-s', true]]),
        toolOutcomeRawById: new Map([['tc-s', { ok: true, reason: 'done' }]]),
      },
      1,
    );
    expect(delivery.hasSubstantiveNonProgressReply()).toBe(false);

    delivery.recordBatch(
      [{ id: 'tc-f', name: 'SendToUser', arguments: { content: longReply, reason: 'done', endTurn: true } }],
      {
        toolOutcomeOkById: new Map([['tc-f', true]]),
        toolOutcomeRawById: new Map([['tc-f', { ok: true, reason: 'done' }]]),
      },
      2,
    );
    expect(delivery.hasSubstantiveNonProgressReply()).toBe(true);
    expect(delivery.shouldEndTurn).toBe(true);

    const fileDelivery = new TurnDelivery({} as never, 'bot-1', false);
    fileDelivery.recordBatch(
      [
        { id: 'tc-sf', name: 'send_file', arguments: { path: '/tmp/a.png', caption: 'Rendered architecture diagram' } },
        { id: 'tc-bsf', name: 'box_send_file', arguments: { path: '/tmp/b.pdf', caption: 'Quarterly summary PDF' } },
      ],
      {
        toolOutcomeOkById: new Map([
          ['tc-sf', true],
          ['tc-bsf', true],
        ]),
        toolOutcomeRawById: new Map([
          ['tc-sf', { ok: true }],
          ['tc-bsf', { ok: true }],
        ]),
      },
      0,
    );
    expect(fileDelivery.alreadyDelivered('Rendered architecture diagram')).toBe(true);
    expect(fileDelivery.alreadyDelivered('Quarterly summary PDF')).toBe(true);
  });

  it('suppresses redundant requireParentReport only for parallel substantive non-progress replies without newer user messages', () => {
    const longReply = 'Detailed answer '.repeat(14);
    const makeHarness = () => {
      const { db, tmpDir } = makeTempHostDb('conv-811');
      const bus = new EventBus(db);
      const runHiddenTurn = vi.fn(async () => {});
      let runningIds: string[] = [];
      const completion = new WorkerCompletion(
        {
          db,
          bus,
          observations: {
            lastObservedContext: new Map(),
            lastObservedWorkerContext: new Map(),
          } as never,
          workerActivity: {
            workerChangedFiles: new Map(),
            lastStickyWorkerByConv: new Map(),
            backgroundWakeSkip: new Set(),
            subagentLiveActivity: new Map(),
          } as never,
          voiceActivity: {
            lastStickyVoiceWorkerByConv: new Map(),
            recentVoiceWorkerOutcomesByAgent: new Map(),
          } as never,
          workerResourceLock: new WorkerResourceLock(),
          idleCompaction: new IdleCompactionScheduler({
            isRunning: () => false,
            getContextWindowTokens: () => null,
            compactAgent: async () => false,
          }),
          subagents: {
            listRunningSubagents: () =>
              runningIds.map((id) => ({ id, conversationAgentId: 'conv-811', background: true })),
          } as never,
          pendingWorkLedger: { shuttingDown: false, disarmSubagent: () => {} } as never,
          toolSpills: new ToolSpillStore(path.join(tmpDir, 'spills')),
          syncActiveProgress: () => {},
          runHiddenTurn,
        },
        { coalesceMs: 50 },
      );
      return {
        db,
        completion,
        runHiddenTurn,
        setRunningIds: (ids: string[]) => {
          runningIds = ids;
        },
      };
    };

    // Case A: parallel substantive reply + coalesced sibling worker buffered -> suppresses redundant wakeup but flushes sibling
    {
      const h = makeHarness();
      const baseTs = Date.now() - 10_000;
      const u1 = h.db.appendTranscriptEntry('conv-811', {
        kind: 'message',
        id: 'u-1',
        role: 'user',
        content: 'Check status',
        timestampMs: baseTs,
      });
      // Sibling worker finishes while second worker still running -> buffered
      h.setRunningIds(['w-2']);
      h.completion.settle(
        {
          id: 'w-1',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'sibling work',
          status: 'done',
          startedAtMs: baseTs + 100,
          stepsCompleted: 1,
          background: true,
          requireParentReport: true,
          targetUserSeq: u1.seq,
        },
        { id: 'w-1', status: 'done', result: 'Sibling findings without marker', stepsCompleted: 1, durationMs: 100 },
      );
      expect(h.runHiddenTurn).not.toHaveBeenCalled();

      // Parallel parent reply arrives
      h.db.appendTranscriptEntry('conv-811', {
        kind: 'send-message',
        id: 'p-1',
        requestId: 'req-parallel',
        streaming: false,
        message: { type: 'text', content: longReply },
        timestampMs: baseTs + 500,
      });

      // Second worker finishes with <<STATUS: done>> -> suppressed, yet flushes buffered sibling w-1
      h.setRunningIds([]);
      h.completion.settle(
        {
          id: 'w-2',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'handed off work',
          status: 'done',
          startedAtMs: baseTs + 100,
          stepsCompleted: 2,
          background: true,
          requireParentReport: true,
          targetUserSeq: u1.seq,
          originRequestIds: ['req-origin'],
        },
        { id: 'w-2', status: 'done', result: 'Done <<STATUS: done>>', stepsCompleted: 2, durationMs: 200 },
      );
      expect(h.runHiddenTurn).toHaveBeenCalledTimes(1);
      expect(String(h.runHiddenTurn.mock.calls[0]?.[2])).toContain('w-1');
      expect(String(h.runHiddenTurn.mock.calls[0]?.[2])).not.toContain('w-2');
    }

    // Case B: newer user message arrived before parallel reply -> do NOT suppress
    {
      const h = makeHarness();
      const baseTs = Date.now() - 10_000;
      const u1 = h.db.appendTranscriptEntry('conv-811', {
        kind: 'message',
        id: 'u-1',
        role: 'user',
        content: 'First question',
        timestampMs: baseTs,
      });
      h.db.appendTranscriptEntry('conv-811', {
        kind: 'message',
        id: 'u-2',
        role: 'user',
        content: 'Second question',
        timestampMs: baseTs + 300,
      });
      h.db.appendTranscriptEntry('conv-811', {
        kind: 'send-message',
        id: 'p-2',
        requestId: 'req-second',
        streaming: false,
        message: { type: 'text', content: longReply },
        timestampMs: baseTs + 600,
      });
      h.completion.settle(
        {
          id: 'w-new-user',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'first work',
          status: 'done',
          startedAtMs: baseTs + 100,
          stepsCompleted: 1,
          background: true,
          requireParentReport: true,
          targetUserSeq: u1.seq,
        },
        { id: 'w-new-user', status: 'done', result: 'Done <<STATUS: done>>', stepsCompleted: 1, durationMs: 100 },
      );
      expect(h.runHiddenTurn).toHaveBeenCalledTimes(1);
    }

    // Case C: progress-only or short reply, notifyOnComplete=true, or status=error -> do NOT suppress
    {
      const h = makeHarness();
      const baseTs = Date.now() - 10_000;
      const u1 = h.db.appendTranscriptEntry('conv-811', {
        kind: 'message',
        id: 'u-1',
        role: 'user',
        content: 'Do work',
        timestampMs: baseTs,
      });
      h.db.appendTranscriptEntry('conv-811', {
        kind: 'send-message',
        id: 'p-prog',
        requestId: 'req-prog',
        streaming: false,
        reason: 'progress',
        message: { type: 'text', content: longReply },
        timestampMs: baseTs + 200,
      });
      h.db.appendTranscriptEntry('conv-811', {
        kind: 'send-message',
        id: 'p-short',
        requestId: 'req-short',
        streaming: false,
        message: { type: 'text', content: 'Got it, looking.' },
        timestampMs: baseTs + 250,
      });
      h.completion.settle(
        {
          id: 'w-prog',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'work',
          status: 'done',
          startedAtMs: baseTs + 100,
          stepsCompleted: 1,
          background: true,
          requireParentReport: true,
          targetUserSeq: u1.seq,
        },
        { id: 'w-prog', status: 'done', result: 'Done <<STATUS: done>>', stepsCompleted: 1, durationMs: 100 },
      );
      expect(h.runHiddenTurn).toHaveBeenCalledTimes(1);

      h.db.appendTranscriptEntry('conv-811', {
        kind: 'send-message',
        id: 'p-subst',
        requestId: 'req-subst',
        streaming: false,
        message: { type: 'text', content: longReply },
        timestampMs: baseTs + 400,
      });
      h.completion.settle(
        {
          id: 'w-notify',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'notify work',
          status: 'done',
          startedAtMs: baseTs + 100,
          stepsCompleted: 1,
          background: true,
          requireParentReport: true,
          notifyOnComplete: true,
          targetUserSeq: u1.seq,
        },
        { id: 'w-notify', status: 'done', result: 'Done <<STATUS: done>>', stepsCompleted: 1, durationMs: 100 },
      );
      h.completion.settle(
        {
          id: 'w-err',
          parentAgentId: 'conv-811',
          conversationAgentId: 'conv-811',
          subagentType: 'generalPurpose',
          prompt: 'error work',
          status: 'error',
          startedAtMs: baseTs + 100,
          stepsCompleted: 1,
          background: true,
          requireParentReport: true,
          targetUserSeq: u1.seq,
        },
        { id: 'w-err', status: 'error', result: '', error: 'boom', stepsCompleted: 1, durationMs: 100 },
      );
      expect(h.runHiddenTurn).toHaveBeenCalledTimes(3);
    }
  });
});
