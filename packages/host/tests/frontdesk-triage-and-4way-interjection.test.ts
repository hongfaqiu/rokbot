import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyRunningTurnInterjection,
  classifyTurnDispatchLane,
  classifyWorkerToolDomain,
  filterToolsForWorkerDomain,
  formatPersonaStatusReply,
  isUnrelatedChatMessage,
} from '../src/kernel/engine/index.js';
import type { DecisionProvider } from '../src/kernel/providers/decision.js';
import type { ToolSpec } from '../src/kernel/providers/types.js';
import { HostServer } from '../src/server/app.js';

const cleanupPaths: string[] = [];
const servers: HostServer[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  cleanupPaths.push(dir);
  return dir;
}

afterEach(async () => {
  for (const s of servers.splice(0)) {
    await s.stop().catch(() => undefined);
  }
  for (const p of cleanupPaths.splice(0)) {
    fs.rmSync(p, { recursive: true, force: true });
  }
});

function makeMockDecision(fn: (input: string) => Promise<string | null> | string | null): DecisionProvider {
  return {
    id: 'mock-jev',
    kind: 'systemone-decision',
    model: 'jev-test',
    async decide(req) {
      const label = await fn(req.input);
      return {
        label,
        providerKind: 'systemone-decision',
        model: 'jev-test',
        latencyMs: 12,
      };
    },
  };
}

describe('Frontdesk triage, optional JEV routing, and 4-way interjection', () => {
  it('classifies running-turn messages deterministically at 0ms without any decision provider', async () => {
    expect((await classifyRunningTurnInterjection({ incomingText: '进展如何' })).kind).toBe('STATUS_CHECK');
    expect((await classifyRunningTurnInterjection({ incomingText: '停一下，换个方式' })).kind).toBe('ABORT_AND_PIVOT');
    expect((await classifyRunningTurnInterjection({ incomingText: '今晚吃啥' })).kind).toBe('UNRELATED_CHAT');
    expect(isUnrelatedChatMessage('晚安')).toBe(true);
    expect(isUnrelatedChatMessage('另外顺便加上日志')).toBe(false);
    expect((await classifyRunningTurnInterjection({ incomingText: '顺便把超时改到30秒' })).kind).toBe('APPEND_CONTEXT');
  });

  it('uses optional DecisionProvider for ambiguous messages and fails safely on error/timeout', async () => {
    let seenTimeout: number | undefined;
    const provider: DecisionProvider = {
      id: 'jev',
      kind: 'systemone-decision',
      model: 'jev',
      async decide(req) {
        seenTimeout = req.timeoutMs;
        return { label: 'UNRELATED_CHAT', providerKind: 'systemone-decision', model: 'jev', latencyMs: 18 };
      },
    };
    const res = await classifyRunningTurnInterjection({
      incomingText: '对了明天会议是几点来着',
      activeTaskSummary: 'Run TTS benchmark',
      decisionProvider: provider,
      timeoutMs: 450,
    });
    expect(res).toEqual({ kind: 'UNRELATED_CHAT', source: 'decision', latencyMs: 18 });
    expect(seenTimeout).toBe(450);

    const errProvider = makeMockDecision(() => {
      throw new Error('timeout');
    });
    const fallback = await classifyRunningTurnInterjection({
      incomingText: '对了明天会议是几点来着',
      decisionProvider: errProvider,
    });
    expect(fallback.kind).toBe('APPEND_CONTEXT');
    expect(fallback.source).toBe('fallback');
  });

  it('classifies turn dispatch lanes and filters worker tools by domain safely', async () => {
    expect(
      (await classifyTurnDispatchLane({ promptText: '晚安', hasRecentStickyWorker: false })).lane,
    ).toBe('DIRECT_CHAT');
    expect(
      (await classifyTurnDispatchLane({ promptText: '帮我查一下最新天气', hasRecentStickyWorker: false })).lane,
    ).toBe('FAST_READ');
    expect(
      (await classifyTurnDispatchLane({ promptText: '帮我重构 auth 模块并跑测试', hasRecentStickyWorker: false })).lane,
    ).toBe('WORKER_EXEC');
    expect(
      (await classifyTurnDispatchLane({ promptText: '继续把刚才那个测试也补上', hasRecentStickyWorker: true })).lane,
    ).toBe('CONTINUE_WORKER');

    expect(await classifyWorkerToolDomain({ promptText: '打开桌面应用并截屏点击按钮' })).toBe('DESKTOP_CUA');
    expect(await classifyWorkerToolDomain({ promptText: '修复 TypeScript 编译报错并运行 vitest' })).toBe('CODE_WORKSPACE');

    const sampleTools: ToolSpec[] = [
      { name: 'SendToUser', description: '', parameters: {} },
      { name: 'RecallMemory', description: '', parameters: {} },
      { name: 'box_exec', description: '', parameters: {} },
      { name: 'computer_act', description: '', parameters: {} },
      { name: 'WebSearch', description: '', parameters: {} },
    ];
    const codeTools = filterToolsForWorkerDomain(sampleTools, 'CODE_WORKSPACE').map((t) => t.name);
    expect(codeTools).toContain('box_exec');
    expect(codeTools).toContain('RecallMemory');
    expect(codeTools).not.toContain('computer_act');
    expect(filterToolsForWorkerDomain(sampleTools, 'GENERAL')).toHaveLength(sampleTools.length);
  });

  it('formats persona-aware live status replies reporting main tool and running workers', () => {
    const snap = {
      stepIndex: 3,
      turnElapsedMs: 28_000,
      activeTool: {
        toolCallId: 'c1',
        toolName: 'box_exec',
        detail: 'ssh mbp ls',
        startedAtMs: Date.now() - 16_000,
        elapsedMs: 16_000,
        stepIndex: 3,
      },
    };
    const workers = [{ id: 'sub-abcdef1234', title: 'Run TTS test', elapsedMs: 12_000, lastActivity: 'step 2' }];
    const companion = formatPersonaStatusReply({
      snapshot: snap,
      runningWorkers: workers,
      incomingText: '进展如何',
      archetype: 'companion',
    });
    expect(companion).toContain('在忙着呢');
    expect(companion).toContain('box_exec');
    expect(companion).toContain('1234');

    const concise = formatPersonaStatusReply({
      snapshot: snap,
      runningWorkers: [],
      incomingText: 'status',
      archetype: 'concise',
    });
    expect(concise).toContain('Main step 3');
    expect(concise).toContain('box_exec');
  });

  it('handles instant status reply, tool cancel + steer-ack, and worker tool lifecycle on AgentKernel', async () => {
    const server = new HostServer({ dataDir: makeTempDir('rokbot-4way-live-'), forceDemo: true });
    servers.push(server);
    const admin = server.auth.setupFirstRun({ username: 'admin', password: 'password123' });
    const bot =
      server.db.listAllAgentRecords()[0] ??
      server.db.createAgent({ ownerUserId: admin.id, name: 'Test Bot' });
    const steerAcks: Array<{ kind?: string; text?: string }> = [];
    const origPublish = server.bus.publish.bind(server.bus);
    vi.spyOn(server.bus, 'publish').mockImplementation((channel, payload, opts) => {
      if (channel === 'steer-ack') {
        steerAcks.push(payload as { kind?: string; text?: string });
      }
      return origPublish(channel, payload, opts);
    });

    const handle = server.kernel.turnSteer.registerTurn(bot.id);
    let cancelled = false;
    server.kernel.turnSteer.setStepIndex(bot.id, handle, 2);
    server.kernel.turnSteer.setActiveTool(bot.id, handle, {
      toolCallId: 'tc-1',
      toolName: 'box_exec',
      detail: 'ssh mbp grep test',
      startedAtMs: Date.now() - 18_000,
      stepIndex: 2,
      cancel: () => {
        cancelled = true;
        return true;
      },
    });

    // 1. STATUS_CHECK emits instant reply without cancelling tool
    server.kernel.sendPrompt({
      agentId: bot.id,
      userId: bot.ownerUserId,
      clientNonce: 'n-status',
      prompt: '进展如何',
    });
    expect(cancelled).toBe(false);
    const afterStatus = server.db.getTranscriptTail(bot.id, undefined, 10).entries;
    expect(afterStatus.some((e) => e.id.startsWith('status-'))).toBe(true);

    // 2. APPEND_CONTEXT steers without cancelling and emits steer-ack
    server.kernel.sendPrompt({
      agentId: bot.id,
      userId: bot.ownerUserId,
      clientNonce: 'n-append',
      prompt: '顺便记录耗时均值',
    });
    expect(cancelled).toBe(false);
    expect(steerAcks.some((a) => a.kind === 'append')).toBe(true);

    // 3. ABORT_AND_PIVOT cancels active tool and emits steer-ack
    server.kernel.sendPrompt({
      agentId: bot.id,
      userId: bot.ownerUserId,
      clientNonce: 'n-abort',
      prompt: '停下，直接测',
    });
    expect(cancelled).toBe(true);
    expect(steerAcks.some((a) => a.kind === 'abort-pivot')).toBe(true);

    server.kernel.turnSteer.unregisterTurn(bot.id, handle);

    // 4. DispatchWorkerTask / CheckWorkerStatus / CancelWorker lifecycle
    const dispatched = await server.kernel.dispatchWorkerTask({
      parentAgentId: bot.id,
      conversationAgentId: bot.id,
      userId: bot.ownerUserId,
      prompt: 'Echo quick worker test',
      subagentType: 'generalPurpose',
      background: true,
    });
    expect(dispatched.ok).toBe(true);
    const workerId = String(dispatched.subagentId);
    const status = server.kernel.checkWorkerStatus({
      parentAgentId: bot.id,
      conversationAgentId: bot.id,
      subagentId: workerId,
    });
    expect(status.ok).toBe(true);
    expect((status.workers as Array<{ subagentId: string }>).some((w) => w.subagentId === workerId)).toBe(true);
    await server.kernel.awaitSubagent(workerId, 5000, bot.id);
    await server.kernel.drainAgent(bot.id);
  });
});
