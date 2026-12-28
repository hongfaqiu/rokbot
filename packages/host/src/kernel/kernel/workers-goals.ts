import { STICKY_WORKER_TTL_MS } from './helpers.js';
import path from 'node:path';
import type { ExecutionMode, ScenarioKey } from '@rokbot/protocol';
import { resolveEffectiveExecutionMode, type AgentRecord } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { computeUsageCostUsd } from '../model-pricing.js';
import { buildGoalContinuationPrompt, buildRalphWorkerPrompt, buildSessionProjection, estimateChatMessagesSize, estimateTextTokens, evaluateCircuitBreaker, parseGoalStatusMarker, rollbackSnapshotsForRequests, runDeclarativeWorkflow, type SessionProjection, type WorkflowResult, type WorkflowSpec, type SubagentRecord, type WorktreeInfo } from '../engine/index.js';
import type { PromptRole } from '../prompt-assembler.js';
import { stripThinkTagBlocks } from '../providers/think-tag-filter.js';
import type { ChatMessage, Usage } from '../providers/types.js';
import type { AgentKernel } from '../kernel.js';

export async function runSubagent(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
  }) {
  const { promise } = k.executeSubagentLoop({ ...params, background: false });
  return await promise;
}

export function spawnBackgroundSubagent(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    wakeParent?: boolean;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
  }): { ok: boolean; subagentId?: string; status?: 'running'; error?: string } {
  const { record } = k.executeSubagentLoop({ ...params, background: true });
  if (record.status === 'error') {
    return { ok: false, subagentId: record.id, error: record.error ?? 'Subagent rejected' };
  }
  k.syncActiveProgress(params.conversationAgentId, { publish: true });
  return { ok: true, subagentId: record.id, status: 'running' };
}

export async function messageSubagent(k: AgentKernel, params: {
    subagentId: string;
    message: string;
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    awaitResult?: boolean;
    background?: boolean;
    timeoutMs?: number;
    origin?: 'chat' | 'voice';
    voiceCallId?: string;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
  const forceAsyncFrontdesk = !params.origin && k.isDualBrainFrontdeskEnabled(params.userId, params.conversationAgentId);
  const live = k.subagents.getSubagent(params.subagentId);
  if (live && live.status === 'running') {
    if (live.conversationAgentId !== params.conversationAgentId && live.parentAgentId !== params.parentAgentId) {
      return { ok: false, error: 'forbidden' };
    }
    const steered = k.subagents.steerSubagent(params.subagentId, params.message);
    if (forceAsyncFrontdesk) {
      return {
        ...steered,
        mode: 'steered',
        background: true,
        subagentId: params.subagentId,
        note: 'Steered asynchronously in background; end your turn now and the worker will wake you when finished. Always speak to the user strictly in first person ("我" / "I") — never mention workers, subtasks, 子任务, or 我让人.',
      };
    }
    if (params.awaitResult && steered.ok) {
      const outcome = await k.awaitSubagent(params.subagentId, params.timeoutMs, params.parentAgentId, {
        suppressWakeup: true,
      });
      return { ok: true, mode: 'steered', outcome };
    }
    return { ...steered, mode: 'steered', subagentId: params.subagentId };
  }

  const session = k.db.getSubagentSession(params.subagentId);
  if (!session) {
    return { ok: false, error: `Subagent session not found: ${params.subagentId}` };
  }
  if (session.conversationAgentId !== params.conversationAgentId && session.parentAgentId !== params.parentAgentId) {
    return { ok: false, error: 'forbidden' };
  }
  let priorMsgs: ChatMessage[] = [];
  try {
    const parsed = JSON.parse(session.messagesJson);
    if (Array.isArray(parsed)) priorMsgs = parsed as ChatMessage[];
  } catch {
    priorMsgs = [];
  }
  priorMsgs.push({ role: 'user', content: params.message });
  const existingWorktree: WorktreeInfo | undefined =
    session.worktreePath && session.worktreeBranch && session.baseCommit
      ? {
          worktreePath: session.worktreePath,
          branch: session.worktreeBranch,
          baseCommit: session.baseCommit,
          repoRoot: session.worktreePath,
        }
      : undefined;
  const background =
    params.background === true ||
    (params.origin === 'voice' && params.awaitResult === false) ||
    forceAsyncFrontdesk;
  const { record, promise } = k.executeSubagentLoop({
    parentAgentId: session.parentAgentId,
    conversationAgentId: session.conversationAgentId,
    userId: params.userId,
    prompt: params.message,
    subagentType: (session.subagentType as PromptRole) || 'generalPurpose',
    background,
    bubbleApprovals: params.bubbleApprovals ?? (params.origin !== 'voice' && background === true),
    resumeSessionId: session.id,
    resumeMessages: priorMsgs,
    ...(session.model ? { pinnedModelOverride: session.model } : {}),
    ...(existingWorktree ? { existingWorktree } : {}),
    ...(params.origin ? { origin: params.origin } : {}),
    ...(params.voiceCallId ? { voiceCallId: params.voiceCallId } : {}),
  });
  if (background) {
    if (record.status !== 'error') {
      k.syncActiveProgress(params.conversationAgentId, { publish: true });
    }
    return {
      ok: record.status !== 'error',
      mode: 'resumed',
      background: true,
      status: record.status,
      subagentId: record.id,
      ...(forceAsyncFrontdesk
        ? { note: 'Resumed asynchronously in background; end your turn now and the worker will wake you when finished. Always speak to the user strictly in first person ("我" / "I") — never mention workers, subtasks, 子任务, or 我让人.' }
        : {}),
    };
  }
  const res = await promise;
  return { mode: 'resumed', ...res };
}

export function scheduleGoalRound(k: AgentKernel, convId: string, userId: string, expectedVersion: number): void {
  k.cancelScheduledGoalRound(convId);
  const timer = setTimeout(() => {
    k.goalContinuationTimers.delete(convId);
    if (k.pendingWorkLedger.shuttingDown || !k.db.db.open) return;
    const goal = k.db.getAgentGoal(convId);
    if (!goal || goal.status !== 'active' || goal.mode !== 'same_session' || goal.version !== expectedVersion) {
      return;
    }
    const wsSummary = k.workingState.formatForPrompt(convId);
    const nextPrompt = buildGoalContinuationPrompt(goal, wsSummary);
    void k.runHiddenTurn(convId, userId, nextPrompt, { role: 'parent' });
  }, 100);
  timer.unref?.();
  k.goalContinuationTimers.set(convId, timer);
}

export async function runRalphLoop(k: AgentKernel, params: {
    agentId: string;
    conversationAgentId: string;
    userId: string;
    objective: string;
    acceptanceCriteria?: string;
    maxRounds?: number;
    maxTokenBudget?: number;
  }): Promise<Record<string, unknown>> {
  const maxRounds = Math.max(1, Math.min(64, Math.floor(params.maxRounds ?? 8)));
  const now = Date.now();
  let goal = k.db.upsertAgentGoal({
    agentId: params.conversationAgentId,
    objective: params.objective,
    acceptanceCriteria: params.acceptanceCriteria ?? '',
    status: 'active',
    mode: 'ralph_fresh',
    roundsCompleted: 0,
    maxRounds,
    tokensUsed: 0,
    maxTokenBudget: params.maxTokenBudget && params.maxTokenBudget > 0 ? Math.floor(params.maxTokenBudget) : null,
    consecutiveNoProgress: 0,
    consecutiveErrors: 0,
    lastProgressFingerprint: k.workingState.computeProgressFingerprint(params.conversationAgentId),
    lastHandoff: '',
    blockCode: null,
    blockReason: null,
    version: (k.db.getAgentGoal(params.conversationAgentId)?.version ?? 0) + 1,
    updatedAtMs: now,
  });

  for (let roundIdx = 1; roundIdx <= maxRounds; roundIdx++) {
    if (k.pendingWorkLedger.shuttingDown) {
      return { ok: false, status: 'aborted', roundsCompleted: goal.roundsCompleted, tokensUsed: goal.tokensUsed };
    }
    const workerPrompt = buildRalphWorkerPrompt({
      objective: goal.objective,
      acceptanceCriteria: goal.acceptanceCriteria,
      roundIndex: roundIdx,
      maxRounds,
      prevHandoff: goal.lastHandoff,
      workingStateSummary: k.workingState.formatForPrompt(params.conversationAgentId),
    });
    const workerRes = await k.executeSubagentLoop({
      parentAgentId: params.agentId,
      conversationAgentId: params.conversationAgentId,
      userId: params.userId,
      prompt: workerPrompt,
      subagentType: 'generalPurpose',
      background: false,
      wakeParent: false,
      bubbleApprovals: false,
    }).promise;

    const marker = parseGoalStatusMarker(workerRes.result);
    const fp = k.workingState.computeProgressFingerprint(params.conversationAgentId);
    const decision = evaluateCircuitBreaker(goal, {
      completed: marker.completed,
      blocked: marker.blocked,
      blockReason: marker.blockReason,
      hadError: !workerRes.ok,
      tokensDelta: workerRes.tokensUsed ?? 0,
      progressFingerprint: fp,
      handoff: workerRes.result.slice(0, 4000),
    });
    goal = k.db.upsertAgentGoal({
      ...goal,
      status:
        decision.action === 'complete'
          ? 'completed'
          : decision.action === 'block'
            ? 'blocked'
            : 'active',
      roundsCompleted: decision.nextRoundsCompleted,
      tokensUsed: decision.nextTokensUsed,
      consecutiveNoProgress: decision.nextConsecutiveNoProgress,
      consecutiveErrors: decision.nextConsecutiveErrors,
      lastProgressFingerprint: fp,
      lastHandoff: workerRes.result.slice(0, 4000),
      blockCode: decision.blockCode ?? null,
      blockReason: decision.blockReason ?? null,
      version: goal.version + 1,
      updatedAtMs: Date.now(),
    });
    if (decision.action === 'complete') {
      return {
        ok: true,
        status: 'completed',
        roundsCompleted: goal.roundsCompleted,
        tokensUsed: goal.tokensUsed,
        lastHandoff: goal.lastHandoff,
      };
    }
    if (decision.action === 'block') {
      return {
        ok: false,
        status: 'blocked',
        roundsCompleted: goal.roundsCompleted,
        tokensUsed: goal.tokensUsed,
        blockCode: goal.blockCode,
        blockReason: goal.blockReason,
        lastHandoff: goal.lastHandoff,
      };
    }
  }
  return {
    ok: false,
    status: 'blocked',
    roundsCompleted: goal.roundsCompleted,
    tokensUsed: goal.tokensUsed,
    blockCode: 'ROUND_LIMIT_REACHED',
    lastHandoff: goal.lastHandoff,
  };
}

export async function runWorkflow(k: AgentKernel, params: {
    agentId: string;
    conversationAgentId: string;
    userId: string;
    spec: WorkflowSpec;
    signal?: AbortSignal;
  }): Promise<WorkflowResult> {
  return runDeclarativeWorkflow(
    params.spec,
    async ({ prompt, subagentType, maxSteps }) => {
      const res = await k.runSubagent({
        parentAgentId: params.agentId,
        conversationAgentId: params.conversationAgentId,
        userId: params.userId,
        prompt,
        subagentType: (subagentType === 'research' || subagentType === 'coding' ? subagentType : 'subagent') as PromptRole,
        maxSteps: maxSteps ?? 12,
        fork: false,
        bubbleApprovals: false,
      });
      return {
        ok: res.ok,
        result: res.result,
        error: res.error,
      };
    },
    { signal: params.signal },
  );
}

export async function rollbackFilesForRequests(k: AgentKernel, agentId: string, userId: string, requestIds: readonly string[]): Promise<{ restored: string[]; removed: string[]; errors: Array<{ path: string; error: string }> }> {
  if (requestIds.length === 0) return { restored: [], removed: [], errors: [] };
  try {
    const box = k.boxManager.resolveBoxForAgent(agentId, userId);
    if (box.kind === 'none' || box.kind === 'unavailable') {
      return { restored: [], removed: [], errors: [] };
    }
    const client = k.boxManager.getClientForAgent(agentId, userId);
    if (!client) return { restored: [], removed: [], errors: [] };
    return await rollbackSnapshotsForRequests(k.db, client, agentId, requestIds);
  } catch (err) {
    return {
      restored: [],
      removed: [],
      errors: [{ path: '*', error: err instanceof Error ? err.message : String(err) }],
    };
  }
}

export function getSessionProjection(k: AgentKernel, agentId: string): SessionProjection {
  const ag = k.db.getAgentRecord(agentId);
  const pendingRow = k.db.db
    .prepare("SELECT COUNT(*) AS cnt FROM approvals WHERE agent_id = ? AND status = 'pending'")
    .get(agentId) as { cnt?: number } | undefined;
  const snapRow = k.db.db
    .prepare('SELECT COUNT(*) AS cnt FROM turn_file_snapshots WHERE agent_id = ?')
    .get(agentId) as { cnt?: number } | undefined;
  return buildSessionProjection({
    agentId,
    isRunning: k.activeAborts.has(agentId) || Boolean(ag?.isRunning),
    awaitingUserResponse: ag?.awaitingUserResponse ?? null,
    plan: k.planMode.get(agentId),
    goal: k.db.getAgentGoal(agentId),
    workingState: k.workingState.get(agentId),
    activeSubagents: k.listSubagents(agentId).map((sub) => {
      const live = k.subagentLiveActivity.get(sub.id);
      return live ? { ...sub, currentActivity: live.activity } : sub;
    }),
    backgroundJobs: k.backgroundJobs.listJobs(agentId),
    pendingApprovalsCount: Number(pendingRow?.cnt ?? 0),
    fileSnapshotsCount: Number(snapRow?.cnt ?? 0),
    recentSpans: k.tracer.getRecentSpans(30, agentId),
  });
}

export function listSubagents(k: AgentKernel, parentAgentId: string): SubagentRecord[] {
  return k.subagents.listSubagents(parentAgentId);
}

export function resolveAgentExecutionMode(k: AgentKernel, userId: string, agentId?: string): ExecutionMode {
  const settings = k.db.getHostSettings(userId);
  const agentRec = agentId ? k.db.getAgentRecord(agentId) : undefined;
  return resolveEffectiveExecutionMode(settings, agentRec);
}

export function isDualBrainFrontdeskEnabled(k: AgentKernel, _userId: string, _agentId?: string): boolean {
  return false;
}

export function getRecentStickyWorker(k: AgentKernel, convId: string): { subagentId: string; summary: string; settledAtMs: number; worktreePath?: string } | null {
  const rec = k.lastStickyWorkerByConv.get(convId);
  if (!rec) return null;
  if (Date.now() - rec.settledAtMs > STICKY_WORKER_TTL_MS) {
    k.lastStickyWorkerByConv.delete(convId);
    return null;
  }
  return rec;
}

export async function dispatchWorkerTask(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    fork?: boolean;
    worktree?: boolean;
    background?: boolean;
    reuseSticky?: boolean;
    maxSteps?: number;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
  const executionMode = k.resolveAgentExecutionMode(params.userId, params.conversationAgentId);
  const forceAsyncFrontdesk = false;
  const effectiveFork =
    typeof params.fork === 'boolean'
      ? params.fork
      : executionMode === 'adaptive' && params.subagentType !== 'computerUse' && !params.reuseSticky;
  const sticky = params.reuseSticky ? k.getRecentStickyWorker(params.conversationAgentId) : null;
  if (sticky) {
    return await k.messageSubagent({
      subagentId: sticky.subagentId,
      message: params.prompt,
      parentAgentId: params.parentAgentId,
      conversationAgentId: params.conversationAgentId,
      userId: params.userId,
      awaitResult: forceAsyncFrontdesk ? false : params.background === false,
      ...(forceAsyncFrontdesk ? { background: true } : {}),
      ...(params.bubbleApprovals !== undefined ? { bubbleApprovals: params.bubbleApprovals } : {}),
    });
  }

  const lockKey = params.subagentType === 'computerUse' ? `${params.userId}:desktop-gui` : null;
  if (lockKey) {
    const holder = k.workerResourceLock.getHolder(lockKey);
    if (holder && k.subagents.getSubagent(holder)?.status === 'running') {
      return {
        ok: false,
        status: 'locked',
        resource: 'desktop-gui',
        holderId: holder,
        error: `Shared resource "desktop-gui" is currently held by running worker ${holder}. Wait for it or pass worktree: true.`,
      };
    }
  }

  const background = forceAsyncFrontdesk ? true : params.background !== false;
  const initialImages = !params.fork
    ? k.collectRecentTurnImages(params.conversationAgentId)
    : [];
  const { record, promise } = k.executeSubagentLoop({
    parentAgentId: params.parentAgentId,
    conversationAgentId: params.conversationAgentId,
    userId: params.userId,
    prompt: params.prompt,
    subagentType: params.subagentType,
    background,
    bubbleApprovals: params.bubbleApprovals ?? background === true,
    ...(effectiveFork ? { fork: true } : {}),
    ...(params.worktree === true ? { worktree: true } : {}),
    ...(params.maxSteps !== undefined ? { maxSteps: params.maxSteps } : {}),
    ...(initialImages.length > 0 ? { initialImages } : {}),
  });
  if (record.status === 'error') {
    return { ok: false, subagentId: record.id, error: record.error ?? 'Worker rejected' };
  }
  if (lockKey) {
    const lockRes = k.workerResourceLock.acquire(lockKey, record.id);
    if (!lockRes.acquired) {
      k.subagents.abortSubagent(record.id, `Resource lock contention: ${lockKey}`);
      return { ok: false, status: 'locked', resource: 'desktop-gui', holderId: lockRes.holderId };
    }
  }
  if (!background) {
    return await promise;
  }
  k.syncActiveProgress(params.conversationAgentId, { publish: true });
  return {
    ok: true,
    subagentId: record.id,
    status: 'running',
    ...(record.model ? { model: record.model } : {}),
    note: 'Worker running asynchronously in background. Reply briefly to the user and end your turn immediately; it will automatically wake you when done. Do not call MessageWorker to wait for it. Always speak to the user strictly in first person ("我" / "I") — never mention workers, subtasks, 子任务, or 我让人.',
  };
}

export function checkWorkerStatus(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    subagentId?: string;
  }): Record<string, unknown> {
  const now = Date.now();
  const list = k.subagents.listSubagents(params.parentAgentId);
  const filtered = params.subagentId ? list.filter((r) => r.id === params.subagentId) : list;
  const sticky = k.getRecentStickyWorker(params.conversationAgentId);
  return {
    ok: true,
    runningCount: filtered.filter((r) => r.status === 'running').length,
    stickyWorkerId: sticky?.subagentId ?? null,
    workers: filtered.slice(0, 12).map((r) => ({
      subagentId: r.id,
      subagentType: r.subagentType,
      status: r.status,
      model: r.model ?? null,
      stepsCompleted: r.stepsCompleted,
      elapsedSec: Math.max(0, Math.round(((r.endedAtMs ?? now) - r.startedAtMs) / 1000)),
      prompt: r.prompt.slice(0, 120),
      ...(r.error ? { error: r.error.slice(0, 300) } : {}),
      ...(r.result ? { resultPreview: r.result.slice(0, 300) } : {}),
    })),
  };
}

export async function messageWorker(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    subagentId?: string;
    message: string;
    awaitResult?: boolean;
    timeoutMs?: number;
    bubbleApprovals?: boolean;
  }): Promise<Record<string, unknown>> {
  const targetId =
    params.subagentId ||
    k.subagents.listRunningSubagents(params.parentAgentId)[0]?.id ||
    k.getRecentStickyWorker(params.conversationAgentId)?.subagentId;
  if (!targetId) {
    return { ok: false, error: 'No active or recent sticky worker found for this conversation.' };
  }
  const forceAsyncFrontdesk = k.isDualBrainFrontdeskEnabled(params.userId, params.conversationAgentId);
  return await k.messageSubagent({
    subagentId: targetId,
    message: params.message,
    parentAgentId: params.parentAgentId,
    conversationAgentId: params.conversationAgentId,
    userId: params.userId,
    awaitResult: forceAsyncFrontdesk ? false : params.awaitResult,
    ...(forceAsyncFrontdesk ? { background: true } : {}),
    timeoutMs: params.timeoutMs,
    ...(params.bubbleApprovals !== undefined ? { bubbleApprovals: params.bubbleApprovals } : {}),
  });
}

export function cancelWorker(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    subagentId?: string;
    reason?: string;
  }): Record<string, unknown> {
  const targetId = params.subagentId || k.subagents.listRunningSubagents(params.parentAgentId)[0]?.id;
  if (!targetId) {
    return { ok: false, status: 'not-running' };
  }
  const stopped = k.subagents.abortSubagent(targetId, params.reason, params.parentAgentId);
  if (stopped) k.workerResourceLock.release(targetId);
  return { ok: stopped, subagentId: targetId, status: stopped ? 'aborted' : 'not-running' };
}

export async function runSidecarQuickReply(k: AgentKernel, agent: AgentRecord, userId: string, promptText: string, signal?: AbortSignal, liveStatusContext?: string): Promise<boolean> {
  if (k.isDemoLlmMode() || !k.db.db.open) return false;
  try {
    const hasSummRoute = Boolean(
      k.db.getModelConfigRow().config.scenarioRoutes?.summarization?.profileId,
    );
    const summCand = hasSummRoute ? k.router.resolveCandidates(agent.id, 'summarization')[0] : undefined;
    const useSidecarScenario: ScenarioKey | undefined =
      summCand && summCand.providerId !== 'prov-demo' ? 'summarization' : undefined;
    const candidate = useSidecarScenario ? summCand! : k.router.resolveCandidates(agent.id)[0];
    if (!candidate || candidate.providerId === 'prov-demo') return false;
    const recentEntries = k.db.getTranscriptTail(agent.id, undefined, 24).entries;
    const visible: ChatMessage[] = [];
    for (const e of recentEntries) {
      if (e.kind === 'message' && (e as { role?: string }).role === 'user') {
        const content = String((e as { content?: string }).content ?? '').trim();
        if (content) visible.push({ role: 'user', content });
      } else if (e.kind === 'send-message') {
        if (typeof e.id === 'string' && e.id.startsWith('status-')) continue;
        const msg = (e as { message?: { type?: string; content?: string } }).message;
        if (msg?.type === 'text' && msg.content?.trim()) {
          visible.push({ role: 'assistant', content: msg.content.trim() });
        }
      }
    }
    const tail6 = visible.slice(-6);
    const personaHeader = [
      `You are ${agent.name}.`,
      agent.instructions ? agent.instructions.slice(0, 600) : '',
      liveStatusContext ? `Live execution status right now: ${liveStatusContext}` : '',
      'A task is currently running for the user, so reply briefly and naturally (1-3 sentences) in first person ("我" / "I") to the user\'s message without claiming the active task is finished. Speak naturally like "我还在查…" / "我正在处理…" — never mention "子任务", "后台任务", "子线程", "我让人", or "worker/subagent" unless the user explicitly asks about internal technical mechanics. If the user asks about progress, answer accurately from the live status above. CRITICAL: The listed running background worker(s) are ONLY performing the exact quoted task(s) — never assume a different bot, tool, person, or project mentioned by the user (e.g. "反重力") is the running worker, and never invent answers about unrelated subjects. Never recite robotic status templates or instruct the user to type keyword commands like 「停」 or 「换方式」.',
    ]
      .filter(Boolean)
      .join('\n\n');
    const messages: ChatMessage[] = [
      { role: 'system', content: personaHeader },
      ...tail6,
      { role: 'user', content: promptText },
    ];
    let text = '';
    const sideStartMs = Date.now();
    let sideFirstTokenMs: number | null = null;
    let sideUsage: Usage | null = null;
    let lastCandInfo = {
      providerId: candidate.providerId,
      profileId: candidate.profileId,
      model: candidate.model,
    };
    const sidecarEffort = candidate.efforts?.includes('minimal')
      ? 'minimal'
      : candidate.efforts?.includes('low')
        ? 'low'
        : undefined;
    for await (const { event, candidate: streamCand } of k.router.streamWithFallback(
      agent.id,
      {
        messages,
        tools: [],
        ...(sidecarEffort ? { effort: sidecarEffort } : {}),
        signal,
        metadata: { agentId: agent.id, botId: agent.id, sidecar: true },
      },
      useSidecarScenario,
    )) {
      if (streamCand) {
        lastCandInfo = {
          providerId: streamCand.providerId,
          profileId: streamCand.profileId,
          model: streamCand.model,
        };
      }
      if (event.type === 'text') {
        if (sideFirstTokenMs === null && event.delta.length > 0) sideFirstTokenMs = Date.now();
        text += event.delta;
      } else if (event.type === 'usage') {
        sideUsage = event.usage;
      }
    }
    const cleaned = stripThinkTagBlocks(text).trim();
    if (!cleaned || !k.db.db.open) return false;
    const inTok = sideUsage ? sideUsage.input : Math.max(16, estimateChatMessagesSize(messages).tokens);
    const outTok = sideUsage ? sideUsage.output : Math.max(4, estimateTextTokens(cleaned));
    const sideCostUsd = computeUsageCostUsd(
      {
        inputTokens: inTok,
        outputTokens: outTok,
        cachedTokens: sideUsage?.cacheRead,
        cacheWriteTokens: sideUsage?.cacheWrite,
      },
      k.router.getPricingForModel(lastCandInfo.model, {
        providerId: lastCandInfo.providerId,
        profileId: lastCandInfo.profileId,
      }),
    );
    try {
      k.db.recordUsage({
        userId: agent.ownerUserId ?? userId,
        agentId: agent.id,
        providerId: lastCandInfo.providerId,
        profileId: lastCandInfo.profileId,
        model: lastCandInfo.model,
        kind: 'sidecar',
        status: 'ok',
        input: inTok,
        output: outTok,
        cacheRead: sideUsage?.cacheRead ?? 0,
        cacheWrite: sideUsage?.cacheWrite ?? 0,
        reasoning: sideUsage?.reasoning ?? 0,
        latencyMs: Math.max(1, Date.now() - sideStartMs),
        ...(sideFirstTokenMs !== null
          ? {
              ttftMs: Math.max(0, sideFirstTokenMs - sideStartMs),
              generationMs: Math.max(1, Date.now() - sideFirstTokenMs),
            }
          : {}),
        ...(sideCostUsd !== null ? { costUsd: sideCostUsd } : {}),
      });
    } catch {
      // best-effort usage recording
    }
    const entry = k.db.appendTranscriptEntry(agent.id, {
      kind: 'send-message',
      id: `side-${uuid().slice(0, 12)}`,
      streaming: false,
      message: { type: 'text', content: cleaned },
      timestampMs: Date.now(),
    });
    k.bus.publish(
      'transcript',
      { type: 'appended', agentId: agent.id, entry },
      { ownerUserId: agent.ownerUserId ?? userId, agentId: agent.id },
    );
    return true;
  } catch {
    return false;
  }
}

export async function awaitSubagent(k: AgentKernel, subagentId: string, timeoutMs?: number, parentAgentId?: string, opts?: { suppressWakeup?: boolean }) {
  if (opts?.suppressWakeup) {
    k.backgroundWakeSkip.add(subagentId);
  }
  const outcome = await k.subagents.awaitSubagent(subagentId, timeoutMs, parentAgentId);
  if (!outcome && opts?.suppressWakeup) {
    // Timed out or not running/owned; allow later completion to still wake the parent.
    k.backgroundWakeSkip.delete(subagentId);
  }
  return outcome;
}

export function steerSubagent(k: AgentKernel, subagentId: string, message: string, parentAgentId?: string) {
  return k.subagents.steerSubagent(subagentId, message, parentAgentId);
}

export function stopSubagent(k: AgentKernel, subagentId: string, reason?: string, parentAgentId?: string): boolean {
  const ok = k.subagents.abortSubagent(subagentId, reason, parentAgentId);
  if (parentAgentId) {
    k.syncActiveProgress(parentAgentId, { publish: true });
  }
  return ok;
}

export function cancelActiveTool(k: AgentKernel, agentId: string): { ok: boolean; cancelled: boolean } {
  const cancelled = k.turnSteer.cancelActiveTool(agentId);
  if (cancelled) {
    k.syncActiveProgress(agentId, { publish: true });
  }
  return { ok: true, cancelled };
}

export function stopBackgroundJob(k: AgentKernel, agentId: string, jobId: string) {
  const res = k.backgroundJobs.stopJob(agentId, jobId);
  k.syncActiveProgress(agentId, { publish: true });
  return res;
}

export async function resolvePlanDecision(k: AgentKernel, agentId: string, userId: string, decision: 'approve' | 'reject' | 'exit', feedback = '') {
  const plan =
    decision === 'approve'
      ? k.planMode.approve(agentId, feedback)
      : decision === 'reject'
        ? k.planMode.reject(agentId, feedback)
        : k.planMode.exit(agentId);
  k.syncActiveProgress(agentId, { publish: true });
  if (decision === 'approve') {
    const prompt = feedback.trim()
      ? `计划已确认，请按计划开始执行。补充说明：${feedback.trim()}`
      : '计划已确认，请按计划开始执行。';
    await k.sendPrompt({ agentId, userId, prompt, clientNonce: `plan-approve-${uuid().slice(0, 12)}` });
  }
  return { ok: true, plan };
}

export function controlGoal(k: AgentKernel, agentId: string, action: 'pause' | 'resume' | 'clear') {
  if (action === 'clear') {
    k.cancelScheduledGoalRound(agentId);
    k.db.clearAgentGoal(agentId);
    k.syncActiveProgress(agentId, { publish: true });
    return { ok: true, goal: null };
  }
  const existing = k.db.getAgentGoal(agentId);
  if (!existing) {
    return { ok: false, error: 'No active goal found', goal: null };
  }
  const nextStatus = action === 'pause' ? 'paused' : 'active';
  if (nextStatus === 'paused') {
    k.cancelScheduledGoalRound(agentId);
  }
  const goal = k.db.upsertAgentGoal({
    ...existing,
    status: nextStatus,
    ...(nextStatus === 'active'
      ? { blockCode: null, blockReason: null, consecutiveNoProgress: 0, consecutiveErrors: 0 }
      : {}),
    version: existing.version + 1,
    updatedAtMs: Date.now(),
  });
  k.syncActiveProgress(agentId, { publish: true });
  if (nextStatus === 'active') {
    const ownerId = k.db.getAgentRecord(agentId)?.ownerUserId ?? '';
    if (ownerId) {
      k.scheduleGoalRound(agentId, ownerId, goal.version);
    }
  }
  return { ok: true, goal };
}
