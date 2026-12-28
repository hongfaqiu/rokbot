import path from 'node:path';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AgentRecord } from '../../storage/db.js';
import { HttpError } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import { classifyRunningTurnInterjection, drainPendingWrites, formatPersonaStatusReply, isCancelOrRedirectToolMessage, isIndependentNewTaskHeuristic, isPureStopOnlyMessage, isStatusCheckMessage, isUnrelatedChatMessage } from '../engine/index.js';
import { inferBotProactivePersona } from '../proactive.js';
import type { PromptRole } from '../prompt-assembler.js';
import type { AgentKernel } from '../kernel.js';
import { type WebhookEventName, deliverOutboundWebhook, type SendPromptInput, isUserVoiceHabitCandidate, LOCAL_ONBOARDING_KICKSTART_PROMPT } from './helpers.js';

export async function stopAll(k: AgentKernel): Promise<void> {
  k.tools.abortAllVoiceSyntheses();
  k.approvalExpiry.stop();
  k.backgroundWatchdog.stop();
  k.idleCompaction.stop();
  k.memoryScheduler.stop();
  k.memoryExtractor.stop();
  k.pendingWorkLedger.shuttingDown = true;
  for (const timer of k.goalContinuationTimers.values()) {
    clearTimeout(timer);
  }
  k.goalContinuationTimers.clear();
  for (const pending of k.pendingWorkerWakeups.values()) {
    clearTimeout(pending.timer);
  }
  k.pendingWorkerWakeups.clear();
  k.backgroundJobs.shutdownAll();
  k.subagents.abortAll('Host shutting down');
  for (const ac of k.activeAborts.values()) {
    ac.abort();
  }
  k.activeAborts.clear();
  if (k.pendingSidecars.size > 0) {
    await Promise.race([
      Promise.allSettled([...k.pendingSidecars]),
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2000);
        t.unref?.();
      }),
    ]);
  }
  if (k.queues.size > 0) {
    await Promise.race([
      Promise.allSettled([...k.queues.values()]),
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 5000);
        t.unref?.();
      }),
    ]);
  }
  await k.drainWebhooks();
}

export function setAutoOnboardingEnabled(k: AgentKernel, enabled: boolean): void {
  k.autoOnboardingEnabled = enabled;
}

export function suppressOnboarding(k: AgentKernel, agentId: string): void {
  k.onboardingSuppressed.add(agentId);
  k.cancelOnboarding(agentId);
}

export function cancelOnboarding(k: AgentKernel, agentId: string): boolean {
  if (!k.onboardingInFlight.has(agentId)) return false;
  k.onboardingInFlight.delete(agentId);
  const ac = k.activeAborts.get(agentId);
  if (ac) {
    ac.abort(new DOMException('Onboarding superseded', 'AbortError'));
  }
  return true;
}

export function forgetOnboarding(k: AgentKernel, agentId: string): void {
  k.cancelOnboarding(agentId);
  k.onboardingSuppressed.delete(agentId);
  k.onboardingScheduledOnce.delete(agentId);
}

export function scheduleOnboarding(k: AgentKernel, agentId: string, userId: string, opts?: { force?: boolean; prompt?: string }): { isIntroductionInFlight: boolean } {
  if (!opts?.force && !k.autoOnboardingEnabled) return { isIntroductionInFlight: false };
  if (k.onboardingInFlight.has(agentId)) return { isIntroductionInFlight: true };
  if (k.onboardingSuppressed.has(agentId)) return { isIntroductionInFlight: false };
  if (!opts?.force && k.onboardingScheduledOnce.has(agentId)) return { isIntroductionInFlight: false };
  const agent = k.db.getAgentRecord(agentId);
  if (!agent || agent.isGroup) return { isIntroductionInFlight: false };
  if (k.db.getTranscriptTail(agentId, undefined, 1).entries.length > 0) {
    return { isIntroductionInFlight: false };
  }
  k.onboardingScheduledOnce.add(agentId);
  k.onboardingInFlight.add(agentId);
  void k.runHiddenTurn(agentId, userId, opts?.prompt ?? LOCAL_ONBOARDING_KICKSTART_PROMPT, {
    isOnboarding: true,
  });
  return { isIntroductionInFlight: true };
}

export function steerActiveTurn(k: AgentKernel, agentId: string, prompt: string): { steered: boolean; preemptedIdleSample: boolean } {
  return k.turnSteer.trySteer(agentId, { text: prompt });
}

export function appendGroupPost(k: AgentKernel, group: AgentRecord, author: { id: string; name: string }, content: string, replyTo?: string): TolerantTranscriptEntry {
  const entry = k.db.appendTranscriptEntry(group.id, {
    kind: 'send-message',
    id: `send-${uuid().slice(0, 12)}`,
    streaming: false,
    author: { id: author.id, name: author.name, kind: 'agent' },
    ...(replyTo ? { replyTo } : {}),
    message: { type: 'text', content },
    timestampMs: Date.now(),
  });
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId: group.id, entry },
    { ownerUserId: group.ownerUserId, agentId: group.id },
  );
  return entry;
}

export function sendAgentMessage(k: AgentKernel, params: {
    fromAgentId: string;
    userId: string;
    toAgentId?: string;
    toAgentName?: string;
    message: string;
    fallbackContent?: string;
    dispatchTurn?: boolean;
    /** Where the sender is working; a group when it takes its turn there. */
    conversationAgentId?: string;
  }): {
    ok: boolean;
    error?: string;
    fromAgentId?: string;
    toAgentId?: string;
    senderEntryId?: string;
    recipientEntryId?: string;
    dispatched?: boolean;
  } {
  const sender = k.db.getAgentRecord(params.fromAgentId);
  if (!sender) return { ok: false, error: `unknown sender agent: ${params.fromAgentId}` };

  let target: AgentRecord | null = null;
  if (params.toAgentId) {
    target = k.db.getAgentRecord(params.toAgentId);
  } else if (params.toAgentName) {
    const needle = params.toAgentName.trim().toLowerCase();
    const candidates = k.db.listAgentRecordsForUser(sender.ownerUserId, 'member');
    target = candidates.find((a) => a.name.toLowerCase() === needle) ?? null;
  }

  if (!target || (target.ownerUserId !== sender.ownerUserId && target.ownerUserId !== params.userId)) {
    return { ok: false, error: 'Target agent not found' };
  }
  if (target.id === sender.id) {
    return { ok: false, error: 'Cannot send message to self' };
  }

  let text = params.message.trim();
  if (!text) return { ok: false, error: 'message is required' };

  const now = Date.now();
  const recentEntries = k.db.getTranscriptTail(sender.id, undefined, 24).entries;
  let checkedIncoming = false;
  let checkedOutbound = false;
  for (let i = recentEntries.length - 1; i >= 0 && (!checkedIncoming || !checkedOutbound); i--) {
    const entry = recentEntries[i];
    if (!entry || entry.kind !== 'message') continue;
    const entryTs = typeof entry.timestampMs === 'number' ? entry.timestampMs : 0;
    const entryContent =
      typeof (entry as { content?: unknown }).content === 'string'
        ? (entry as { content: string }).content.trim()
        : '';
    const fromId = (entry as { fromAgent?: { id?: string } }).fromAgent?.id;
    const toId = (entry as { toAgent?: { id?: string } }).toAgent?.id;
    if (!checkedIncoming && fromId === target.id) {
      checkedIncoming = true;
      if (entryTs > 0 && now - entryTs < 10 * 60_000 && text === entryContent) {
        const fallback = params.fallbackContent?.trim();
        if (fallback && fallback !== entryContent) {
          text = fallback;
        } else {
          return {
            ok: false,
            error: 'Refused to echo back the exact incoming message verbatim to its sender. Send your actual response or result instead.',
          };
        }
      }
    }
    if (!checkedOutbound && toId === target.id) {
      checkedOutbound = true;
      if (entryTs > 0 && now - entryTs < 10_000 && text === entryContent) {
        return {
          ok: false,
          error: 'Duplicate message to the same agent suppressed within 10s window.',
        };
      }
    }
  }

  // Work between members of a group happens in the group, where the user can follow it: from a group
  // turn, a message to another member is posted there as an @mention instead of to its 1:1 chat.
  const room = params.conversationAgentId ? k.db.getAgentRecord(params.conversationAgentId) : null;
  if (room?.isGroup && params.dispatchTurn !== false) {
    const memberIds = k.db.getGroupMemberIds(room.id);
    if (memberIds.includes(sender.id) && memberIds.includes(target.id)) {
      const entry = k.appendGroupPost(room, sender, `@${target.name} ${text}`);
      // The running group turn hands over to the members its posts mention. Without one, start it.
      if (!k.activeAborts.has(room.id)) {
        void k.runHiddenTurn(room.id, params.userId, `[Message from ${sender.name}]: ${text}`, {
          groupSpeakerIds: [target.id],
        });
      }
      return { ok: true, fromAgentId: sender.id, toAgentId: target.id, senderEntryId: entry.id, dispatched: true };
    }
  }

  const fromAgent = { id: sender.id, name: sender.name, kind: 'agent' as const };
  const toAgent = { id: target.id, name: target.name, kind: 'agent' as const };

  const senderEntry = k.db.appendTranscriptEntry(sender.id, {
    kind: 'message',
    id: `msg-${uuid().slice(0, 12)}`,
    role: 'assistant',
    content: text,
    toAgent,
    isStreaming: false,
    timestampMs: now,
  });
  const updatedSender = k.db.updateAgentFields(sender.id, { lastActivityAtMs: now });
  k.bus.publish('transcript', { type: 'appended', agentId: sender.id, entry: senderEntry }, { ownerUserId: sender.ownerUserId, agentId: sender.id });
  if (updatedSender) {
    k.bus.publish('agent-upserted', { activeAgentId: sender.id, agent: k.db.toAgentSummary(updatedSender, false) }, { ownerUserId: updatedSender.ownerUserId, agentId: sender.id });
  }

  const recipientEntry = k.db.appendTranscriptEntry(target.id, {
    kind: 'message',
    id: `msg-${uuid().slice(0, 12)}`,
    role: 'assistant',
    content: text,
    fromAgent,
    isStreaming: false,
    timestampMs: now,
  });
  const shouldDispatch = params.dispatchTurn !== false;
  const activeForegroundView = Boolean(target.isActive && k.bus.hasForegroundClient(target.ownerUserId));
  const markTargetUnreadNow = !shouldDispatch && !activeForegroundView;
  const updatedTarget = k.db.updateAgentFields(target.id, {
    lastActivityAtMs: now,
    ...(markTargetUnreadNow ? { hasUnread: true, unreadCount: target.unreadCount + 1 } : {}),
  });
  k.bus.publish('transcript', { type: 'appended', agentId: target.id, entry: recipientEntry }, { ownerUserId: target.ownerUserId, agentId: target.id });
  if (updatedTarget) {
    k.bus.publish('agent-upserted', { activeAgentId: target.id, agent: k.db.toAgentSummary(updatedTarget, false) }, { ownerUserId: updatedTarget.ownerUserId, agentId: target.id });
  }

  if (shouldDispatch) {
    k.runFollowUpTurn(target.id, target.ownerUserId, text, { preserveUnread: true });
  }

  return {
    ok: true,
    fromAgentId: sender.id,
    toAgentId: target.id,
    senderEntryId: senderEntry.id,
    recipientEntryId: recipientEntry.id,
    dispatched: shouldDispatch,
  };
}

export function emitWebhookEvent(k: AgentKernel, agentId: string | null, eventName: WebhookEventName, payload: Record<string, unknown>): void {
  if (!k.db.db.open) return;
  let rows: Record<string, unknown>[] = [];
  try {
    rows = agentId
      ? (k.db.db
          .prepare(
            `SELECT id, agent_id, owner_user_id, automation_id, target_url, secret, direction, events_json
             FROM webhooks
             WHERE enabled = 1
               AND target_url != ''
               AND (direction IS NULL OR direction IN ('outbound', 'both'))
               AND (agent_id IS NULL OR agent_id = ?)`,
          )
          .all(agentId) as Record<string, unknown>[])
      : (k.db.db
          .prepare(
            `SELECT id, agent_id, owner_user_id, automation_id, target_url, secret, direction, events_json
             FROM webhooks
             WHERE enabled = 1
               AND target_url != ''
               AND (direction IS NULL OR direction IN ('outbound', 'both'))
               AND agent_id IS NULL`,
          )
          .all() as Record<string, unknown>[]);
  } catch {
    return;
  }

  for (const row of rows) {
    let subscribed: string[] = [];
    try {
      const parsed = JSON.parse(String(row.events_json ?? '["*"]'));
      if (Array.isArray(parsed)) subscribed = parsed.map(String);
    } catch {
      subscribed = ['*'];
    }
    if (subscribed.length > 0 && !subscribed.includes('*') && !subscribed.includes(eventName)) {
      continue;
    }

    const hookOwnerId = row.owner_user_id
      ? String(row.owner_user_id)
      : row.agent_id
        ? k.db.getAgentRecord(String(row.agent_id))?.ownerUserId
        : undefined;
    const allowLocalhost = hookOwnerId ? k.db.getUserById(hookOwnerId)?.role === 'admin' : false;
    const p = deliverOutboundWebhook(
      k.db,
      {
        id: String(row.id),
        automation_id: row.automation_id,
        target_url: String(row.target_url),
        secret: String(row.secret),
      },
      eventName,
      payload,
      k.webhookFetchImpl,
      { allowLocalhost },
    )
      .then(() => undefined, () => undefined)
      .finally(() => {
        k.pendingWebhooks.delete(p);
      });
    k.pendingWebhooks.add(p);
  }
}

export async function drainWebhooks(k: AgentKernel): Promise<void> {
  while (k.pendingWebhooks.size > 0) {
    await Promise.allSettled([...k.pendingWebhooks]);
  }
}

export function sendPrompt(k: AgentKernel, input: SendPromptInput): { accepted: true } {
  const existing = k.db.db
    .prepare('SELECT response_json FROM send_nonces WHERE client_nonce = ?')
    .get(input.clientNonce) as { response_json: string } | undefined;
  if (existing) {
    return JSON.parse(existing.response_json) as { accepted: true };
  }

  const agent = k.db.getAgentRecord(input.agentId);
  if (!agent) throw new HttpError(404, 'agent not found');
  if (agent.ownerUserId !== input.userId) {
    throw new HttpError(403, 'cannot send prompt to another user bot');
  }

  const responsePayload = { accepted: true as const };
  const now = Date.now();
  const paths = Array.isArray(input.attachmentPaths) ? input.attachmentPaths : [];
  const names = Array.isArray(input.attachmentNames) ? input.attachmentNames : [];
  const promptText = input.prompt ?? '';

  k.db.db
    .prepare('INSERT INTO send_nonces (client_nonce, agent_id, user_id, response_json, created_at_ms) VALUES (?, ?, ?, ?, ?)')
    .run(input.clientNonce, input.agentId, input.userId, JSON.stringify(responsePayload), now);

  if (promptText.trim().length === 0 && paths.length === 0) {
    return responsePayload;
  }

  const batchId = uuid();
  const appended: TolerantTranscriptEntry[] = [];

  for (let i = 0; i < paths.length; i++) {
    const filePath = paths[i]!;
    const fileName = names[i] || path.basename(filePath) || 'attachment.bin';
    const entry = k.db.appendTranscriptEntry(input.agentId, {
      kind: 'user-attachment',
      id: `att-${uuid().slice(0, 12)}`,
      file_path: filePath,
      file_name: fileName,
      batchId,
      clientNonce: input.clientNonce,
      timestampMs: now + i,
    });
    appended.push(entry);
  }

  let createdUserEntry: TolerantTranscriptEntry | null = null;
  if (promptText.length > 0 || paths.length === 0) {
    const userEntry = k.db.appendTranscriptEntry(input.agentId, {
      kind: 'message',
      id: `user-${uuid().slice(0, 12)}`,
      role: 'user',
      content: promptText,
      isStreaming: false,
      batchId,
      clientNonce: input.clientNonce,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      timestampMs: now + paths.length,
    });
    createdUserEntry = userEntry;
    appended.push(userEntry);
  }

  const updated = k.db.updateAgentFields(input.agentId, {
    isRunning: true,
    hasUnread: false,
    unreadCount: 0,
    lastViewedAtMs: Math.max(agent.lastViewedAtMs ?? 0, now + paths.length),
    lastActivityAtMs: now + paths.length,
  });

  if (updated) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: input.agentId, agent: k.db.toAgentSummary(updated, false) },
      { ownerUserId: updated.ownerUserId, agentId: updated.id },
    );
  }

  for (const entry of appended) {
    k.bus.publish(
      'transcript',
      { type: 'appended', agentId: input.agentId, entry },
      { ownerUserId: agent.ownerUserId, agentId: agent.id },
    );
  }

  if (createdUserEntry) {
    k.emitWebhookEvent(input.agentId, 'message.created', {
      agentId: input.agentId,
      userId: input.userId,
      entryId: createdUserEntry.id,
      role: 'user',
      content: promptText.slice(0, 2000),
      timestampMs: createdUserEntry.timestampMs ?? now,
    });
  }

  if (input.recordHabit !== false && isUserVoiceHabitCandidate(promptText)) {
    const sugCfg = k.db.getJsonScope<{ learningEnabled?: boolean }>(`suggestions:${input.userId}`, {
      learningEnabled: true,
    });
    if (sugCfg.learningEnabled !== false) {
      k.db.recordSuggestionHabit(input.userId, input.agentId, promptText, 'send');
    }
  }

  if (k.onboardingInFlight.has(input.agentId)) {
    k.cancelOnboarding(input.agentId);
  } else if (
    !agent.isGroup &&
    paths.length === 0 &&
    promptText.trim().length > 0 &&
    (k.turnSteer.isActive(input.agentId) || k.subagents.hasRunningSubagents(input.agentId))
  ) {
    const mainActive = k.turnSteer.isActive(input.agentId);
    const runningWorkers = k.subagents.listRunningSubagents(input.agentId);
    const isZhPrompt = /[\u4e00-\u9fff]/.test(promptText);

    const emitStatusReply = () => {
      if (!k.db.db.open) return;
      const snap = k.turnSteer.getTurnSnapshot(input.agentId, Date.now());
      const persona = inferBotProactivePersona({
        name: agent.name,
        title: agent.title,
        description: agent.description,
        instructions: agent.instructions,
        memoryProfile: k.db.getAgentMemory(agent.id).content,
      });
      const statusText = formatPersonaStatusReply({
        snapshot: snap,
        runningWorkers: k.subagents.listRunningSubagents(input.agentId).map((w) => ({
          id: w.id,
          title: w.prompt.slice(0, 80) || w.subagentType,
          elapsedMs: Math.max(0, Date.now() - w.startedAtMs),
          lastActivity: w.stepsCompleted > 0 ? `step ${w.stepsCompleted}` : w.subagentType,
        })),
        incomingText: promptText,
        archetype: persona.archetype,
      });
      const statusEntry = k.db.appendTranscriptEntry(input.agentId, {
        kind: 'send-message',
        id: `status-${uuid().slice(0, 12)}`,
        streaming: false,
        message: { type: 'text', content: statusText },
        timestampMs: Date.now(),
      });
      k.bus.publish(
        'transcript',
        { type: 'appended', agentId: input.agentId, entry: statusEntry },
        { ownerUserId: agent.ownerUserId, agentId: input.agentId },
      );
    };

    const emitSteerAck = (kind: 'append' | 'abort-pivot', text: string) => {
      k.bus.publish(
        'steer-ack',
        {
          agentId: input.agentId,
          ...(createdUserEntry?.id ? { entryId: createdUserEntry.id } : {}),
          kind,
          text,
          timestampMs: Date.now(),
        },
        { ownerUserId: agent.ownerUserId, agentId: input.agentId },
      );
    };

    const applyAbortAndPivot = () => {
      if (k.turnSteer.isActive(input.agentId)) {
        k.turnSteer.trySteer(input.agentId, { text: promptText, entryId: createdUserEntry?.id });
        k.turnSteer.cancelActiveTool(input.agentId);
        emitSteerAck(
          'abort-pivot',
          isZhPrompt ? '好的，正在中止当前步骤并切换…' : 'Got it — stopping the current step and pivoting…',
        );
        return true;
      }
      const liveNonVoiceWorkers = k.subagents.listRunningForConversation(input.agentId, { excludeOrigin: 'voice' });
      if (liveNonVoiceWorkers.length > 0) {
        for (const w of liveNonVoiceWorkers) {
          k.subagents.abortSubagent(w.id, 'user abort-and-pivot');
        }
        emitSteerAck(
          'abort-pivot',
          isZhPrompt ? '好的，我先停掉手头这步…' : 'Got it — stopping this step now…',
        );
        if (isPureStopOnlyMessage(promptText)) {
          k.syncActiveProgress(input.agentId, { publish: true });
          if (!k.subagents.hasRunningForConversation(input.agentId, { excludeOrigin: 'voice' })) {
            const settledRec = k.db.updateAgentFields(input.agentId, { isRunning: false });
            if (settledRec) {
              k.bus.publish(
                'agent-upserted',
                { activeAgentId: input.agentId, agent: k.db.toAgentSummary(settledRec, false) },
                { ownerUserId: settledRec.ownerUserId, agentId: input.agentId },
              );
            }
          }
          return true;
        }
        // User included a pivot/new instruction (e.g. "停一下，改成查 B") — fall through to enqueue a new turn.
        return false;
      }
      return false;
    };

    // 0ms deterministic fast paths
    if (isStatusCheckMessage(promptText)) {
      emitStatusReply();
      return responsePayload;
    }
    if (isCancelOrRedirectToolMessage(promptText)) {
      if (applyAbortAndPivot()) return responsePayload;
    }

    if (mainActive) {
      const activeMode = k.resolveAgentExecutionMode(input.userId, input.agentId);
      const spawnParallelNewTask = () => {
        if (!k.db.db.open) return;
        if (activeMode === 'single') {
          const queuedWorkKey = k.pendingWorkLedger.beginTurn(
            input.agentId,
            `queued-${uuid().slice(0, 12)}`,
            promptText,
            Date.now(),
            { userId: input.userId, role: 'parent', resumeAttempts: 0 },
          );
          k.enqueueTurn(input.agentId, () =>
            k.executeTurn(input.agentId, input.userId, promptText, undefined, { pendingWorkKey: queuedWorkKey }),
          );
          emitSteerAck(
            'append',
            isZhPrompt ? '收到，我这就顺手帮你处理' : 'Got it — taking care of this right away',
          );
          return;
        }
        void k.dispatchWorkerTask({
          parentAgentId: input.agentId,
          conversationAgentId: input.agentId,
          userId: input.userId,
          prompt: promptText,
          subagentType: 'generalPurpose',
          fork: activeMode === 'adaptive',
          background: true,
        }).catch(() => undefined);
        emitSteerAck(
          'append',
          isZhPrompt ? '已并行开始处理，完成后自动汇报' : 'Started in parallel — I will report back once finished',
        );
      };

      const hasDecisionGate =
        !k.isDemoLlmMode() &&
        Boolean(k.db.getModelConfigRow().config.scenarioRoutes?.decisionGate?.profileId);

      if (!hasDecisionGate) {
        if (activeMode !== 'single' && isIndependentNewTaskHeuristic(promptText)) {
          spawnParallelNewTask();
          return responsePayload;
        }
        if (!k.isDemoLlmMode() && isUnrelatedChatMessage(promptText)) {
          const sidePromise = (async () => {
            let ok = false;
            try {
              ok = await k.runSidecarQuickReply(agent, input.userId, promptText);
            } catch {
              ok = false;
            }
            if (ok) return;
            if (k.turnSteer.isActive(input.agentId)) {
              k.turnSteer.trySteer(input.agentId, { text: promptText, entryId: createdUserEntry?.id });
              emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
            } else {
              k.enqueueTurn(input.agentId, () =>
                k.executeTurn(input.agentId, input.userId, promptText, createdUserEntry?.id),
              );
            }
          })();
          k.pendingSidecars.add(sidePromise);
          void sidePromise.finally(() => k.pendingSidecars.delete(sidePromise));
          return responsePayload;
        }
        const steerRes = k.turnSteer.trySteer(input.agentId, {
          text: promptText,
          entryId: createdUserEntry?.id,
        });
        if (steerRes.steered) {
          emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
          return responsePayload;
        }
      } else {
        const snap = k.turnSteer.getTurnSnapshot(input.agentId, Date.now());
        const buildLiveStatusContext = (): string => {
          const curSnap = k.turnSteer.getTurnSnapshot(input.agentId, Date.now()) ?? snap;
          const curWorkers = k.subagents.listRunningSubagents(input.agentId);
          const parts: string[] = [];
          if (curSnap) {
            const step = Math.max(1, curSnap.stepIndex);
            const sec = Math.max(1, Math.round(curSnap.turnElapsedMs / 1000));
            parts.push(
              curSnap.activeTool
                ? `Main thread is actively running step ${step} (${sec}s elapsed, tool: ${curSnap.activeTool.toolName}).`
                : `Main thread is actively running step ${step} (${sec}s elapsed, waiting for model response).`,
            );
          } else {
            parts.push('Main thread is idle.');
          }
          if (curWorkers.length > 0) {
            parts.push(
              `Active background worker sub-tasks (${curWorkers.length}): ${curWorkers
                .slice(0, 3)
                .map((w) => `${w.id} (${w.subagentType}, step ${w.stepsCompleted}, "${w.prompt.slice(0, 60)}")`)
                .join('; ')}.`,
            );
          } else {
            parts.push('Active background worker sub-tasks: none.');
          }
          return parts.join(' ');
        };
        const activeTaskSummary = (() => {
          if (runningWorkers.length > 0 && runningWorkers[0]?.prompt) {
            return runningWorkers[0].prompt.slice(0, 300);
          }
          const recent = k.db.getTranscriptTail(input.agentId, undefined, 16).entries;
          for (let ri = recent.length - 1; ri >= 0; ri--) {
            const e = recent[ri]!;
            if (
              e.kind === 'message' &&
              (e as { role?: string }).role === 'user' &&
              e.id !== createdUserEntry?.id
            ) {
              const c = String((e as { content?: string }).content ?? '').trim();
              if (c) return c.slice(0, 300);
            }
          }
          return undefined;
        })();
        const sidePromise = (async () => {
          try {
            const gate = await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
            const cls = await classifyRunningTurnInterjection({
              incomingText: promptText,
              ...(activeTaskSummary ? { activeTaskSummary } : {}),
              activeToolName: snap?.activeTool?.toolName,
              decisionProvider: gate?.provider ?? null,
              timeoutMs: 1200,
            });
            if (gate && cls.source === 'decision') {
              k.router.recordDecisionLog({
                agentId: input.agentId,
                userId: input.userId,
                scenario: 'runningInterjection',
                providerId: gate.providerId,
                model: gate.model,
                ok: true,
                label: cls.kind,
                ...(cls.latencyMs !== undefined ? { latencyMs: cls.latencyMs } : {}),
                ...(cls.usage ? { usage: cls.usage } : {}),
              });
            }
            if (cls.kind === 'NEW_TASK') {
              spawnParallelNewTask();
              return;
            }
            if (cls.kind === 'STATUS_CHECK') {
              const ok = await k.runSidecarQuickReply(
                agent,
                input.userId,
                promptText,
                undefined,
                buildLiveStatusContext(),
              );
              if (!ok) emitStatusReply();
              return;
            }
            if (cls.kind === 'ABORT_AND_PIVOT') {
              if (applyAbortAndPivot()) return;
            }
            if (cls.kind === 'UNRELATED_CHAT') {
              const ok = await k.runSidecarQuickReply(
                agent,
                input.userId,
                promptText,
                undefined,
                buildLiveStatusContext(),
              );
              if (ok) return;
            }
            if (k.turnSteer.isActive(input.agentId)) {
              k.turnSteer.trySteer(input.agentId, { text: promptText, entryId: createdUserEntry?.id });
              emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
              return;
            }
            if (!k.db.db.open) return;
            const fallbackWorkKey = k.pendingWorkLedger.beginTurn(
              input.agentId,
              `queued-${uuid().slice(0, 12)}`,
              promptText,
              Date.now(),
              { userId: input.userId, role: 'parent', resumeAttempts: 0 },
            );
            k.enqueueTurn(input.agentId, () =>
              k.executeTurn(input.agentId, input.userId, promptText, undefined, { pendingWorkKey: fallbackWorkKey }),
            );
          } catch {
            if (k.turnSteer.isActive(input.agentId)) {
              k.turnSteer.trySteer(input.agentId, { text: promptText, entryId: createdUserEntry?.id });
              emitSteerAck('append', isZhPrompt ? '已收到，将在下一步处理' : 'Received — applying next step');
            }
          }
        })();
        k.pendingSidecars.add(sidePromise);
        void sidePromise.finally(() => k.pendingSidecars.delete(sidePromise));
        return responsePayload;
      }
    }
  }

  const queuedWorkKey = k.pendingWorkLedger.beginTurn(
    input.agentId,
    `queued-${uuid().slice(0, 12)}`,
    promptText,
    Date.now(),
    { userId: input.userId, role: 'parent', resumeAttempts: 0 },
  );
  k.enqueueTurn(input.agentId, () =>
    k.executeTurn(input.agentId, input.userId, promptText, undefined, { pendingWorkKey: queuedWorkKey }),
  );
  return responsePayload;
}

export function runFollowUpTurn(k: AgentKernel, agentId: string, userId: string, promptText: string, opts: { regeneratedFromEntryId?: string; preserveUnread?: boolean; groupSpeakerIds?: string[] } = {}): void {
  const pendingApprovalEntryId = k.latestPendingApprovalEntryId(agentId);
  const updated = k.db.updateAgentFields(agentId, {
    isRunning: true,
    ...(opts.preserveUnread ? {} : { hasUnread: false, unreadCount: 0 }),
    awaitingUserResponse: pendingApprovalEntryId
      ? { kind: 'approval', entryId: pendingApprovalEntryId }
      : null,
  });
  if (updated) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: k.db.toAgentSummary(updated, false) },
      { ownerUserId: updated.ownerUserId, agentId },
    );
  }
  const queuedWorkKey = k.pendingWorkLedger.beginTurn(
    agentId,
    `queued-${uuid().slice(0, 12)}`,
    promptText,
    Date.now(),
    { userId, role: 'parent', resumeAttempts: 0 },
  );
  k.enqueueTurn(agentId, () =>
    k.executeTurn(agentId, userId, promptText, opts.regeneratedFromEntryId, {
      pendingWorkKey: queuedWorkKey,
      groupSpeakerIds: opts.groupSpeakerIds,
    }),
  );
}

export function runGroupRoutine(k: AgentKernel, groupId: string, userId: string, promptText: string, name = 'Routine'): void {
  const group = k.db.getAgentRecord(groupId);
  if (!group) return;
  const entry = k.db.appendTranscriptEntry(groupId, {
    kind: 'message',
    id: `routine-${uuid().slice(0, 12)}`,
    role: 'user',
    content: `Routine · ${name}\n\n${promptText}`,
    isStreaming: false,
    timestampMs: Date.now(),
  });
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId: groupId, entry },
    { ownerUserId: group.ownerUserId, agentId: groupId },
  );
  const pendingWorkKey = k.pendingWorkLedger.beginTurn(
    groupId,
    `queued-${uuid().slice(0, 12)}`,
    promptText,
    Date.now(),
    { userId, role: 'automation' },
  );
  k.enqueueTurn(groupId, () =>
    k.executeTurn(groupId, userId, promptText, undefined, { role: 'automation', pendingWorkKey }),
  );
}

export async function runHiddenTurn(k: AgentKernel, agentId: string, userId: string, promptText: string, opts: { role?: PromptRole; isOnboarding?: boolean; resumeAttempts?: number; groupSpeakerIds?: string[] } = {}): Promise<void> {
  if (!k.db.db.open || k.pendingWorkLedger.shuttingDown) {
    if (opts.isOnboarding) k.onboardingInFlight.delete(agentId);
    return;
  }
  const beforeRun = k.db.getAgentRecord(agentId);
  const updated = k.db.updateAgentFields(agentId, {
    isRunning: true,
    ...(beforeRun ? { updatedAtMs: beforeRun.updatedAtMs } : {}),
  });
  if (updated) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: k.db.toAgentSummary(updated, false) },
      { ownerUserId: updated.ownerUserId, agentId },
    );
  }
  const queuedWorkKey = opts.isOnboarding
    ? undefined
    : k.pendingWorkLedger.beginTurn(
        agentId,
        `queued-${uuid().slice(0, 12)}`,
        promptText,
        Date.now(),
        {
          userId,
          role: opts.role === 'automation' ? 'automation' : 'parent',
          resumeAttempts: opts.resumeAttempts ?? 0,
          speakerIds: opts.groupSpeakerIds,
        },
      );
  k.enqueueTurn(agentId, () =>
    k.executeTurn(agentId, userId, promptText, undefined, {
      hiddenPrompt: promptText,
      role: opts.role,
      isOnboarding: opts.isOnboarding,
      pendingWorkKey: queuedWorkKey,
      resumeAttempts: opts.resumeAttempts,
      groupSpeakerIds: opts.groupSpeakerIds,
    }),
  );
}

export function getPromptAcceptanceStatus(k: AgentKernel, clientNonce: string): { accepted: boolean } | null {
  const row = k.db.db
    .prepare('SELECT response_json FROM send_nonces WHERE client_nonce = ?')
    .get(clientNonce) as { response_json: string } | undefined;
  return row ? (JSON.parse(row.response_json) as { accepted: boolean }) : null;
}

export function syncActiveProgress(k: AgentKernel, agentId: string, opts: { publish?: boolean } = {}): AgentRecord | null {
  if (!k.db.db.open) return null;
  const current = k.db.getAgentRecord(agentId);
  if (!current) return null;
  const hasLiveWorkers = (k.db.getLiveWorkersForAgent?.(agentId).length ?? 0) > 0;
  const hasLiveJobs = (k.db.getLiveBackgroundJobsForAgent?.(agentId).filter((j) => j.status === 'running').length ?? 0) > 0;
  const plan = k.planMode.get(agentId);
  const hasPlan = plan.status === 'awaiting_approval' || plan.status === 'planning';
  const goal = k.db.getAgentGoal(agentId);
  const hasGoal = Boolean(goal && (goal.status === 'active' || goal.status === 'blocked'));
  if (
    current.activeProgress !== null ||
    hasLiveWorkers ||
    hasLiveJobs ||
    hasPlan ||
    hasGoal ||
    k.db.listAgentTasks(agentId).length > 0
  ) {
    k.db.recomputeActiveProgress(agentId);
  }
  const latest = k.db.getAgentRecord(agentId);
  if (opts.publish && latest) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: k.db.toAgentSummary(latest, false) },
      { ownerUserId: latest.ownerUserId, agentId },
    );
  }
  return latest;
}

export function interruptAgentRun(k: AgentKernel, agentId: string): { accepted: true } {
  k.agentEpochs.set(agentId, (k.agentEpochs.get(agentId) ?? 0) + 1);
  k.onboardingInFlight.delete(agentId);
  k.cancelScheduledGoalRound(agentId);
  const ac = k.activeAborts.get(agentId);
  if (ac) {
    ac.abort();
    k.activeAborts.delete(agentId);
  }
  k.subagents.abortAllForConversation(agentId, 'Parent run interrupted');
  k.summarizer.abortForAgent(agentId);
  void drainPendingWrites(k.checkpointWrites);
  const updated = k.db.updateAgentFields(agentId, {
    isRunning: false,
    isComposingMessage: false,
  });
  const synced = k.syncActiveProgress(agentId) ?? updated;
  if (synced) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: k.db.toAgentSummary(synced, false) },
      { ownerUserId: synced.ownerUserId, agentId },
    );
  }
  return { accepted: true };
}

export function enqueueTurn(k: AgentKernel, agentId: string, fn: () => Promise<void>): void {
  const enqueuedEpoch = k.agentEpochs.get(agentId) ?? 0;
  const prev = k.queues.get(agentId) ?? Promise.resolve();
  k.waitingTurns.set(agentId, (k.waitingTurns.get(agentId) ?? 0) + 1);
  const runIfCurrent = async () => {
    const waiting = (k.waitingTurns.get(agentId) ?? 1) - 1;
    if (waiting > 0) k.waitingTurns.set(agentId, waiting);
    else k.waitingTurns.delete(agentId);
    if ((k.agentEpochs.get(agentId) ?? 0) !== enqueuedEpoch) return;
    await fn();
  };
  const next = prev
    .then(runIfCurrent, runIfCurrent)
    .finally(() => {
      if (k.queues.get(agentId) === next) {
        k.queues.delete(agentId);
      }
    })
    .catch((err) => {
      console.error(
        `[rokbot-host] queued turn failed for agent ${agentId}:`,
        err instanceof Error ? err.message : err,
      );
    });
  k.queues.set(agentId, next);
}

export function isAgentAlive(k: AgentKernel, agentId: string): boolean {
  return k.db.db.open && Boolean(k.db.getAgentRecord(agentId));
}

export function isAgentBusy(k: AgentKernel, agentId: string): boolean {
  const agent = k.db.getAgentRecord(agentId);
  return k.queues.has(agentId) || k.activeAborts.has(agentId) || Boolean(agent?.isRunning);
}

export async function drainAgent(k: AgentKernel, agentId: string): Promise<void> {
  const q = k.queues.get(agentId);
  if (q) await q;
  if (k.pendingSidecars.size > 0) {
    await Promise.allSettled([...k.pendingSidecars]);
  }
}
