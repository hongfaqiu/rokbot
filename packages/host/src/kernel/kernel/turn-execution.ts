import { MAX_REQUEST_FINGERPRINT_ENTRIES, MAX_SENT_PREFIX_CACHE_ENTRIES } from './helpers.js';
import fs from 'node:fs';
import path from 'node:path';
import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import { mimeForFilename } from '../../server/attachments.js';
import type { AgentRecord } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { estimateChatMessagesSize, formatDeferredToolCatalog, formatGoalRuntimeSection, FRONTDESK_ON_DEMAND_TOOLS, FRONTDESK_SLIM_TOOLS, partitionDeferredTools } from '../engine/index.js';
import { arbitrateUnmentionedGroupSpeakers, isSilentGroupReply, planWaveBatches, runOrderedWave } from '../group-orchestrator.js';
import { isOasisAvailable } from '../oasis-browser.js';
import { inferBotProactivePersona } from '../proactive.js';
import type { PromptRole } from '../prompt-assembler.js';
import type { ChatMessage, ToolSpec, Usage } from '../providers/types.js';
import type { AgentKernel } from '../kernel.js';
import { isAgentGoneForeignKeyError, type RequestFingerprint, type SentPrefixState, stripEphemeralReasoningForPrefixCache, type GroupRelay, type TurnOptions, type RawAttachmentRef, MAX_PROMPT_IMAGE_BYTES, MAX_PROMPT_IMAGES_PER_TURN, MAX_PROMPT_TEXT_EXCERPT_BYTES, MULTIMODAL_IMAGE_MIMES, TEXT_ATTACHMENT_EXTS } from './helpers.js';

export async function executeTurn(k: AgentKernel, agentId: string, userId: string, promptText: string, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<void> {
  if (!k.db.db.open || k.pendingWorkLedger.shuttingDown) {
    if (turnOpts?.isOnboarding) k.onboardingInFlight.delete(agentId);
    if (turnOpts?.pendingWorkKey) {
      k.pendingWorkLedger.endTurn(turnOpts.pendingWorkKey, {
        interrupted: true,
        reason: 'host-stop-queued',
      });
    }
    return;
  }
  if (turnOpts?.isOnboarding) {
    if (!k.onboardingInFlight.has(agentId)) return;
    if (k.db.getTranscriptTail(agentId, undefined, 1).entries.length > 0) {
      k.onboardingInFlight.delete(agentId);
      return;
    }
  }
  const agent = k.db.getAgentRecord(agentId);
  if (!agent) {
    if (turnOpts?.isOnboarding) k.onboardingInFlight.delete(agentId);
    if (turnOpts?.pendingWorkKey) {
      k.pendingWorkLedger.endTurn(turnOpts.pendingWorkKey, { interrupted: false });
    }
    return;
  }

  const ac = new AbortController();
  k.activeAborts.set(agentId, ac);
  const turnId = `turn-${uuid().slice(0, 12)}`;
  const requestId = `req-${uuid().slice(0, 12)}`;
  const turnStart = Date.now();
  const pendingWorkKey = turnOpts?.isOnboarding
    ? undefined
    : turnOpts?.pendingWorkKey ??
      k.pendingWorkLedger.beginTurn(agentId, turnId, promptText, turnStart, {
        userId,
        role: turnOpts?.role === 'automation' ? 'automation' : 'parent',
        resumeAttempts: turnOpts?.resumeAttempts ?? 0,
      });
  const effectiveTurnOpts = pendingWorkKey ? { ...turnOpts, pendingWorkKey } : turnOpts;

  const viewedAtTurnStart = agent.lastViewedAtMs ?? 0;
  const startedEntry = k.db.appendTranscriptEntry(agentId, {
    kind: 'turn-started',
    id: `ts-${turnId}`,
    turnId,
    requestId,
    timestampMs: turnStart,
  });
  const turnStartSeq = typeof startedEntry.seq === 'number' ? startedEntry.seq : 0;
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId, entry: startedEntry },
    { ownerUserId: agent.ownerUserId, agentId },
  );

  const runningRec = k.db.updateAgentFields(agentId, {
    isRunning: true,
    ...(turnOpts?.hiddenPrompt ? { updatedAtMs: agent.updatedAtMs } : {}),
  });
  const syncedRunning = k.syncActiveProgress(agentId) ?? runningRec;
  if (syncedRunning) {
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: k.db.toAgentSummary(syncedRunning, false) },
      { ownerUserId: agent.ownerUserId, agentId },
    );
  }

  let status: 'completed' | 'interrupted' | 'error' = 'completed';
  let errorMsg: string | undefined;
  let totalUsage: Usage = { input: 0, output: 0 };

  try {
    if (agent.isGroup) {
      totalUsage = await k.runGroupSpeakers(agent, userId, promptText, requestId, ac.signal, regeneratedFromEntryId, effectiveTurnOpts);
    } else {
      totalUsage = await k.runBotLoop(agent, agent, userId, requestId, ac.signal, false, regeneratedFromEntryId, effectiveTurnOpts);
    }
    if (ac.signal.aborted) status = 'interrupted';
  } catch (err) {
    if (ac.signal.aborted) {
      status = 'interrupted';
    } else {
      status = 'error';
      const rawErr = err instanceof Error ? err.message : String(err);
      errorMsg = rawErr.replace(/^Error:\s*/i, '').trim() || 'Request failed';
      if (turnOpts?.isOnboarding) {
        console.warn(`[rokbot-host] onboarding kickstart failed for ${agentId}: ${errorMsg}`);
      } else {
        // Turn error is rendered from the turn-ended(status: 'error') entry across all clients;
        // avoid appending a duplicate err-* send-message bubble.
        if (k.isAgentAlive(agentId)) {
          try {
            const errAct = k.db.createActivityItem({
              userId: agent.ownerUserId,
              agentId,
              kind: 'run-error',
              title: `${agent.name} encountered an error`,
              body: errorMsg.slice(0, 500),
              payload: { turnId, requestId },
            });
            k.bus.publish(
              'activity-inbox',
              { action: 'created', itemId: errAct.id, agentId },
              { ownerUserId: agent.ownerUserId, agentId },
            );
          } catch (activityErr) {
            if (!isAgentGoneForeignKeyError(activityErr) || k.isAgentAlive(agentId)) {
              console.error(
                `[rokbot-host] failed to record activity item for ${agentId}:`,
                activityErr instanceof Error ? activityErr.message : activityErr,
              );
            }
          }
        }
      }
    }
  } finally {
    if (turnOpts?.isOnboarding) {
      k.onboardingInFlight.delete(agentId);
    }
    if (pendingWorkKey) {
      k.pendingWorkLedger.endTurn(pendingWorkKey, {
        interrupted: k.pendingWorkLedger.shuttingDown,
      });
    }
    if (k.activeAborts.get(agentId) === ac) {
      k.activeAborts.delete(agentId);
    }
  }

  if (!k.isAgentAlive(agentId)) return;

  const endMs = Date.now();
  let endedEntry: TolerantTranscriptEntry;
  try {
    endedEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'turn-ended',
      id: `te-${turnId}`,
      turnId,
      requestId,
      status,
      ...(errorMsg ? { error: errorMsg } : {}),
      durationMs: endMs - turnStart,
      usage: {
        input: totalUsage.input,
        output: totalUsage.output,
        ...(totalUsage.cacheRead ? { cached: totalUsage.cacheRead } : {}),
        ...(totalUsage.reasoning ? { reasoning: totalUsage.reasoning } : {}),
        total: totalUsage.input + totalUsage.output,
      },
      timestampMs: endMs,
    });
  } catch (endErr) {
    if (isAgentGoneForeignKeyError(endErr) && !k.db.getAgentRecord(agentId)) {
      return;
    }
    throw endErr;
  }
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId, entry: endedEntry },
    { ownerUserId: agent.ownerUserId, agentId },
  );

  const latest = k.db.getAgentRecord(agentId);
  const activeForegroundView = Boolean(
    latest && latest.isActive && k.bus.hasForegroundClient(latest.ownerUserId),
  );
  const latestVisibleBotTs = k.db.getLatestVisibleBotEntryTimestampMsAfterSeq(agentId, turnStartSeq);
  const latestTurnReply = k.db.getLatestVisibleBotReplyAfterSeq(agentId, turnStartSeq);
  const hasVisibleError = status === 'error' && !turnOpts?.isOnboarding;
  const effectiveOutputTs = hasVisibleError
    ? Math.max(latestVisibleBotTs ?? 0, endMs)
    : (latestVisibleBotTs ?? 0);
  const userViewedAfterOutput = latest
    ? latest.lastViewedAtMs > effectiveOutputTs ||
      (latest.lastViewedAtMs === effectiveOutputTs && latest.lastViewedAtMs > viewedAtTurnStart)
    : true;
  const shouldUnread = Boolean(
    latest && effectiveOutputTs > 0 && !userViewedAfterOutput && !activeForegroundView,
  );
  const shouldAdvanceViewedForSilentRead = Boolean(
    latest && !shouldUnread && !latest.hasUnread && latest.unreadCount === 0,
  );
  const finalRec = k.db.updateAgentFields(agentId, {
    isRunning: false,
    isComposingMessage: false,
    ...(effectiveOutputTs > 0
      ? { lastActivityAtMs: endMs }
      : latest
        ? { updatedAtMs: latest.updatedAtMs }
        : {}),
    ...(shouldUnread ? { hasUnread: true, unreadCount: (latest?.unreadCount ?? 0) + 1 } : {}),
    ...(shouldAdvanceViewedForSilentRead ? { lastViewedAtMs: Math.max(latest!.lastViewedAtMs ?? 0, endMs) } : {}),
  });
  const syncedFinal = k.syncActiveProgress(agentId) ?? finalRec;

  if (syncedFinal) {
    const summary = k.db.toAgentSummary(syncedFinal, false);
    k.bus.publish(
      'agent-upserted',
      { activeAgentId: agentId, agent: summary },
      { ownerUserId: syncedFinal.ownerUserId, agentId },
    );

    if (status === 'completed' && (latestVisibleBotTs !== null || !turnOpts?.hiddenPrompt)) {
      k.emitWebhookEvent(agentId, 'reply.completed', {
        agentId,
        turnId,
        requestId,
        status,
        preview: latestTurnReply?.preview ?? '',
        durationMs: endMs - turnStart,
        usage: totalUsage,
        timestampMs: endMs,
      });
    }

    const hostNotifSettings = k.db.getHostSettings(syncedFinal.ownerUserId) as {
      notifications?: { isEnabled?: boolean; frequency?: string };
    };
    const globalNotifsEnabled = hostNotifSettings?.notifications?.isEnabled !== false;
    const userNotifPrefs = k.db.getJsonScope<{ frequency?: string }>(
      `notif_settings:${syncedFinal.ownerUserId}`,
      {},
    );
    const replyFreq = userNotifPrefs.frequency ?? hostNotifSettings?.notifications?.frequency ?? 'every-reply';
    const replyPreview = latestTurnReply?.preview ?? '';
    const isAutomationTurn = turnOpts?.role === 'automation';
    const allowReplyNotif =
      globalNotifsEnabled &&
      syncedFinal.notifyOnUpdatesEnabled &&
      replyFreq !== 'action-needed' &&
      (isAutomationTurn || (!activeForegroundView && !userViewedAfterOutput)) &&
      status === 'completed' &&
      latestTurnReply !== null &&
      replyPreview.length > 0;

    if (allowReplyNotif) {
      const notifId = uuid();
      const createdAt = new Date(endMs).toISOString();
      const deepLink = `rokbot-local://agent/${agentId}`;
      k.db.db
        .prepare(
          `INSERT INTO notifications (id, user_id, agent_id, type, title, body, deep_link, created_at_iso, created_at_ms)
           VALUES (?, ?, ?, 'reply', ?, ?, ?, ?, ?)`,
        )
        .run(notifId, syncedFinal.ownerUserId, agentId, syncedFinal.name, replyPreview, deepLink, createdAt, endMs);

      k.bus.publishNotification(syncedFinal.ownerUserId, {
        id: notifId,
        type: 'reply',
        kind: 'agent-done',
        messageId: `done:${agentId}:${summary.lastActivityAt ?? endMs}`,
        agentId,
        title: syncedFinal.name,
        body: replyPreview,
        createdAt,
        deepLink,
      });

      void k.push
        ?.dispatchToUserDevices(syncedFinal.ownerUserId, {
          title: syncedFinal.name,
          body: replyPreview,
          agentId,
          deepLink,
          notificationId: notifId,
          type: 'reply',
          priority: 'normal',
        })
        .catch(() => {});
    }
  }

  if (status === 'completed' && totalUsage.input > 0) {
    const cands = k.router.resolveCandidates(agentId);
    const summaryThreshold = cands[0]?.summaryThresholdTokens ?? 96_000;
    const latestInputTokens =
      k.lastObservedContext.get(agentId)?.inputTokens || k.inspectContext(agentId).usedTokens;
    if (latestInputTokens >= summaryThreshold) {
      await k.memoryExtractor.flushBeforeCompaction(agentId);
    }
    const cmpRes = await k.compactor.compactIfNeededAsync({
      agentId,
      ownerUserId: agent.ownerUserId,
      estimatedTokens: latestInputTokens,
      summaryThresholdTokens: summaryThreshold,
      useLlm: !k.isDemoLlmMode(),
      warmPrefix: k.isDemoLlmMode() ? undefined : k.buildWarmCompactionPrefix(agentId),
      streamSummaryFn: (p) => k.streamSummaryText(p),
    });
    if (cmpRes.compacted) {
      k.lastObservedContext.delete(agentId);
      k.invalidateSentPrefixState(agentId);
    }
  }
}

export function buildWarmCompactionPrefix(k: AgentKernel, agentId: string): { messages: ChatMessage[]; tools?: ToolSpec[] } | undefined {
  const cfg = k.db.getModelConfigRow().config;
  const compactionOverride = cfg.scenarioRoutes?.compaction?.profileId;
  const chatCandidate = k.router.resolveCandidates(agentId)[0];
  if (compactionOverride && chatCandidate && compactionOverride !== chatCandidate.profileId) {
    return undefined;
  }
  const agent = k.db.getAgentRecord(agentId);
  if (!agent) return undefined;
  const cached = k.getSentPrefixState(`${agentId}:${agentId}:chat`);
  const warmMessages =
    cached && cached.messages.length >= 2
      ? cached.messages
      : k.buildChatHistory(agentId, agent, {
          role: 'parent',
          userId: agent.ownerUserId,
          includeUserTimestamps: true,
          pinSystemBaseline: true,
        });
  if (warmMessages.length < 2) return undefined;
  const windowLimit = chatCandidate?.contextWindowTokens ?? 128_000;
  if (estimateChatMessagesSize(warmMessages).tokens >= Math.floor(windowLimit * 0.92)) {
    return undefined;
  }
  const allTools = k.tools.getToolsForAgent(agentId, {
    conversationAgentId: agentId,
    userId: agent.ownerUserId,
    modelSupportsVision: chatCandidate?.supportsVision === true,
  });
  const activatedSet = k.getEffectiveActivatedTools(agentId);
  const partitioned = partitionDeferredTools(
    allTools,
    activatedSet,
    k.getDeferredPartitionOptions(agentId, agent),
  );
  const dualBrainEnabled = k.isDualBrainFrontdeskEnabled(agent.ownerUserId, agentId) && !agent.isGroup;
  const tools = dualBrainEnabled
    ? k.resolveDualBrainFrontdeskTools(allTools, activatedSet, partitioned.deferredCatalog).offeredTools
    : partitioned.activeTools;
  return {
    messages: stripEphemeralReasoningForPrefixCache(warmMessages),
    tools,
  };
}

export async function resolveFirstGroupWave(k: AgentKernel, group: AgentRecord, promptText: string, signal: AbortSignal, turnOpts?: TurnOptions): Promise<{ wave: Array<{ speaker: AgentRecord; hop: number; addressedBy: string[] }>; silentSkip: boolean }> {
  const relay = turnOpts?.groupRelay;
  if (relay) {
    const postedSince = new Set(k.db.listBotPostsAfterSeq(group.id, relay.afterSeq).map((post) => post.authorId));
    const wave = relay.wave.flatMap(({ speakerId, hop, addressedBy }) =>
      postedSince.has(speakerId)
        ? []
        : k.groupOrchestrator.selectMembers(group, [speakerId]).map((speaker) => ({ speaker, hop, addressedBy })),
    );
    return { wave, silentSkip: false };
  }
  if (turnOpts?.groupSpeakerIds) {
    const speakers = k.groupOrchestrator.selectMembers(group, turnOpts.groupSpeakerIds);
    return { wave: speakers.map((speaker) => ({ speaker, hop: 1, addressedBy: [] })), silentSkip: false };
  }
  const meta = k.groupOrchestrator.selectInitialSpeakersWithMeta(group, promptText);
  let chosenSpeakers = meta.speakers;
  if (!meta.explicit && meta.members.length > 0 && !k.isDemoLlmMode()) {
    const gate = await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
    if (gate && gate.provider.kind !== 'openai-moderation') {
      const recentEntries = k.db.getTranscriptTail(group.id, undefined, 6).entries;
      const recentContext = recentEntries
        .filter((e) => e.kind === 'message' || e.kind === 'send-message')
        .map((e) => {
          const msg = e as { role?: string; content?: string; message?: { content?: string }; author?: { name?: string } };
          const who = msg.author?.name || msg.role || 'member';
          return `${who}: ${(msg.content ?? msg.message?.content ?? '').slice(0, 200)}`;
        })
        .join('\n');
      const arb = await arbitrateUnmentionedGroupSpeakers(gate.provider, {
        members: meta.members,
        promptText,
        recentContext,
        signal,
      });
      k.router.recordDecisionLog({
        agentId: group.id,
        scenario: 'groupArbitration',
        providerId: gate.providerId,
        model: gate.model,
        ok: arb.action !== 'fallback',
        label: arb.label,
        ...(arb.latencyMs !== undefined ? { latencyMs: arb.latencyMs } : {}),
      });
      if (arb.action === 'silent') {
        return { wave: [], silentSkip: true };
      }
      if (arb.action === 'speak' && arb.speakers.length > 0) {
        chosenSpeakers = arb.speakers;
      }
    }
  }
  return { wave: chosenSpeakers.map((speaker) => ({ speaker, hop: 1, addressedBy: [] })), silentSkip: false };
}

export async function runGroupSpeakers(k: AgentKernel, group: AgentRecord, userId: string, promptText: string, requestId: string, signal: AbortSignal, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<Usage> {
  const first = await k.resolveFirstGroupWave(group, promptText, signal, turnOpts);
  let currentWave = first.wave;
  const agg: Usage = { input: 0, output: 0, cacheRead: 0, reasoning: 0 };
  if (first.silentSkip) {
    return agg;
  }
  if (currentWave.length === 0) {
    if (turnOpts?.groupRelay || turnOpts?.groupSpeakerIds) return agg;
    return k.runBotLoop(group, group, userId, requestId, signal, true, regeneratedFromEntryId, turnOpts);
  }

  let totalPosts = turnOpts?.groupRelay?.posts ?? 0;
  let ranWave = false;

  while (currentWave.length > 0 && totalPosts < k.groupOrchestrator.maxPostsPerTurn) {
    if (signal.aborted) break;
    // A relay can run for hours. Between two steps a waiting turn (a user message, usually) goes first
    // and the relay continues behind it. Every turn runs a wave before it yields, so two cannot stall.
    if (ranWave && k.waitingTurns.has(group.id)) {
      k.continueGroupRelay(group.id, userId, promptText, turnOpts?.role, {
        wave: currentWave.map(({ speaker, hop, addressedBy }) => ({ speakerId: speaker.id, hop, addressedBy })),
        posts: totalPosts,
        afterSeq: k.db.nextSeq(group.id) - 1,
      });
      return agg;
    }
    ranWave = true;
    if (turnOpts?.pendingWorkKey) {
      k.pendingWorkLedger.setTurnSpeakers(
        turnOpts.pendingWorkKey,
        currentWave.map((item) => item.speaker.id),
      );
    }

    const nextWave: typeof currentWave = [];
    const notStarted = new Set(currentWave.map((item) => item.speaker.id));
    for (const batch of planWaveBatches(currentWave)) {
      if (signal.aborted || totalPosts >= k.groupOrchestrator.maxPostsPerTurn) break;
      const remainingBudget = k.groupOrchestrator.maxPostsPerTurn - totalPosts;
      const sliced = batch.slice(0, remainingBudget);
      for (const item of sliced) notStarted.delete(item.speaker.id);
      const batchStartSeq = k.db.nextSeq(group.id) - 1;

      const results = await runOrderedWave(sliced, ({ speaker, addressedBy }) =>
        k.runBotLoop(
          group,
          speaker,
          userId,
          requestId,
          signal,
          true,
          regeneratedFromEntryId,
          // The turn's own hidden prompt was for the members it started with.
          addressedBy.length > 0
            ? {
                ...turnOpts,
                hiddenPrompt: `[Group relay] ${addressedBy.join(', ')} addressed you in this group. Take your step from the latest messages above. If nothing is left for you to do, end with (no reply needed).`,
              }
            : turnOpts,
        ),
      );
      const batchPosts = k.db.listBotPostsAfterSeq(group.id, batchStartSeq);

      let firstWaveError: unknown;
      let anySucceededInWave = false;
      for (const res of results) {
        const { speaker, hop } = res.speaker;
        if (!res.ok) {
          if (firstWaveError === undefined) firstWaveError = res.error;
          continue;
        }
        anySucceededInWave = true;
        const u = res.value;
        agg.input += u.input;
        agg.output += u.output;
        agg.cacheRead = (agg.cacheRead ?? 0) + (u.cacheRead ?? 0);
        agg.reasoning = (agg.reasoning ?? 0) + (u.reasoning ?? 0);

        // Every post counts: a member may hand over first and add a remark after it.
        const texts = batchPosts
          .filter((post) => post.authorId === speaker.id && !isSilentGroupReply(post.text))
          .map((post) => post.text);
        if (texts.length === 0) continue;
        totalPosts += texts.length;

        const followUps = k.groupOrchestrator.extractFollowUpMentions(group, speaker.id, texts.join('\n'), hop);
        for (const nextSpeaker of followUps) {
          // A member whose turn in this wave is still to come reads the message there.
          if (notStarted.has(nextSpeaker.id)) continue;
          const queued = nextWave.find((n) => n.speaker.id === nextSpeaker.id);
          if (queued) queued.addressedBy.push(speaker.name);
          else nextWave.push({ speaker: nextSpeaker, hop: hop + 1, addressedBy: [speaker.name] });
        }
      }
      if (!signal.aborted && totalPosts === 0 && !anySucceededInWave && firstWaveError !== undefined && nextWave.length === 0) {
        throw firstWaveError;
      }
    }
    currentWave = nextWave;
  }
  if (currentWave.length > 0 && !signal.aborted) {
    console.warn(
      `[rokbot-host] group ${group.id}: ${currentWave.length} member(s) still addressed after ${totalPosts} posts; waiting for the user`,
    );
  }
  return agg;
}

export function continueGroupRelay(k: AgentKernel, groupId: string, userId: string, promptText: string, role: PromptRole | undefined, groupRelay: GroupRelay): void {
  const pendingWorkKey = k.pendingWorkLedger.beginTurn(
    groupId,
    `queued-${uuid().slice(0, 12)}`,
    promptText,
    Date.now(),
    {
      userId,
      role: role === 'automation' ? 'automation' : 'parent',
      speakerIds: groupRelay.wave.map((item) => item.speakerId),
    },
  );
  k.enqueueTurn(groupId, () =>
    k.executeTurn(groupId, userId, promptText, undefined, { role, pendingWorkKey, groupRelay }),
  );
}

export function extractInlineMessageAttachments(k: AgentKernel, entry: Record<string, unknown>): RawAttachmentRef[] {
  const refs: RawAttachmentRef[] = [];
  if (Array.isArray(entry.attachments)) {
    for (const item of entry.attachments) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const p =
        typeof rec.path === 'string'
          ? rec.path
          : typeof rec.file_path === 'string'
            ? rec.file_path
            : typeof rec.filePath === 'string'
              ? rec.filePath
              : '';
      if (!p) continue;
      const name =
        typeof rec.fileName === 'string'
          ? rec.fileName
          : typeof rec.file_name === 'string'
            ? rec.file_name
            : typeof rec.name === 'string'
              ? rec.name
              : undefined;
      const mimeType =
        typeof rec.mimeType === 'string'
          ? rec.mimeType
          : typeof rec.mime_type === 'string'
            ? rec.mime_type
            : typeof rec.contentType === 'string'
              ? rec.contentType
              : undefined;
      const sizeBytes =
        typeof rec.sizeBytes === 'number'
          ? rec.sizeBytes
          : typeof rec.size === 'number'
            ? rec.size
            : undefined;
      refs.push({ path: p, name, mimeType, sizeBytes });
    }
  }
  if (Array.isArray(entry.attachmentPaths)) {
    const names = Array.isArray(entry.attachmentNames) ? entry.attachmentNames : [];
    for (let idx = 0; idx < entry.attachmentPaths.length; idx++) {
      const p = entry.attachmentPaths[idx];
      if (typeof p !== 'string' || !p) continue;
      const name = typeof names[idx] === 'string' ? (names[idx] as string) : undefined;
      refs.push({ path: p, name });
    }
  }
  return refs;
}

export function resolvePromptCacheRetentionMs(k: AgentKernel, apiFormat: string, _model: string): number {
  const fmt = String(apiFormat || '').toLowerCase();
  if (fmt === 'demo' || !fmt || fmt === 'unknown') return 0;
  if (fmt === 'anthropic') {
    const ttl = String(
      process.env.ROKBOT_ANTHROPIC_CACHE_TTL ?? process.env.ROKBOT_CACHE_TTL ?? '',
    )
      .trim()
      .toLowerCase();
    return ttl === '1h' ? 55 * 60_000 : 4.5 * 60_000;
  }
  if (fmt === 'openai-responses') {
    const ret = String(process.env.ROKBOT_OPENAI_CACHE_RETENTION ?? '24h')
      .trim()
      .toLowerCase();
    return ret === 'in_memory' ? 5 * 60_000 : 23 * 60 * 60_000;
  }
  if (fmt === 'openai') {
    return 5 * 60_000;
  }
  return 0;
}

export function formatCoalescedWorkerWakePrompt(k: AgentKernel, items: Array<{
      subagentId: string;
      subagentType: string;
      prompt: string;
      verb: string;
      detail: string;
      stepsCompleted: number;
      changedFiles?: string[];
    }>): string {
  if (items.length === 1) {
    const item = items[0]!;
    const metaParts = [`${item.subagentType}`, `id: ${item.subagentId}`, `steps: ${item.stepsCompleted}`];
    const filesLine =
      item.changedFiles && item.changedFiles.length > 0
        ? `Changed files: ${item.changedFiles.join(', ')}\n`
        : '';
    return [
      `[A background task just completed] Background task "${item.prompt}" (${metaParts.join(', ')}) ${item.verb}:`,
      '',
      `${filesLine}${item.detail}`,
      '',
      'Pick the work back up: review the result and either continue working or report the outcome clearly to the user.',
      'Report the outcome to the user naturally in first person ("我" / "I"). NEVER mention "子任务", "后台任务", "子线程", "worker", "subagent", or "我让人/让别人".',
    ].join('\n');
  }
  const sections = items.map((item, idx) => {
    const metaParts = [`${item.subagentType}`, `id: ${item.subagentId}`, `steps: ${item.stepsCompleted}`];
    const filesLine =
      item.changedFiles && item.changedFiles.length > 0
        ? `Changed files: ${item.changedFiles.join(', ')}\n`
        : '';
    return `### Task ${idx + 1}: "${item.prompt}" (${metaParts.join(', ')}) — ${item.verb}\n${filesLine}${item.detail}`;
  });
  return [
    `[${items.length} background tasks just completed] Review all results below and reply once concisely:`,
    '',
    ...sections,
    '',
    'Pick the work back up: review the results and either continue working or report the combined outcome clearly to the user.',
    'Report the outcome to the user naturally in first person ("我" / "I"). NEVER mention "子任务", "后台任务", "子线程", "worker", "subagent", or "我让人/让别人".',
  ].join('\n');
}

export function flushPendingWorkerWakeups(k: AgentKernel, convId: string): void {
  const pending = k.pendingWorkerWakeups.get(convId);
  if (!pending) return;
  k.pendingWorkerWakeups.delete(convId);
  clearTimeout(pending.timer);
  if (k.pendingWorkLedger.shuttingDown || !k.db.db.open || pending.items.length === 0) return;
  const wakePrompt = k.formatCoalescedWorkerWakePrompt(pending.items);
  void k.runHiddenTurn(convId, pending.ownerId, wakePrompt, {
    role: 'parent',
    ...(pending.groupSpeakerIds ? { groupSpeakerIds: pending.groupSpeakerIds } : {}),
  });
}

export function resolveUserAttachments(k: AgentKernel, conversationAgentId: string, refs: RawAttachmentRef[], opts?: { skipImageLoad?: boolean }): {
    notes: string[];
    images: { mimeType: string; base64: string }[];
  } {
  const notes: string[] = [];
  const images: { mimeType: string; base64: string }[] = [];
  const seenPaths = new Set<string>();

  for (const ref of refs) {
    const rawPath = ref.path.trim();
    if (!rawPath || seenPaths.has(rawPath)) continue;
    seenPaths.add(rawPath);

    let resolvedAbsPath = rawPath;
    let resolvedSize = typeof ref.sizeBytes === 'number' ? ref.sizeBytes : 0;
    let resolvedName = (ref.name && ref.name.trim()) || path.basename(rawPath) || 'attachment';
    let resolvedMime = (ref.mimeType && ref.mimeType.trim().toLowerCase()) || mimeForFilename(resolvedName);
    if (resolvedMime === 'image/jpg') resolvedMime = 'image/jpeg';

    if (k.attachments) {
      try {
        const meta = k.attachments.resolveAttachmentFile(conversationAgentId, rawPath);
        resolvedAbsPath = meta.absPath;
        resolvedSize = meta.size;
        if (!ref.name) resolvedName = meta.name;
        if (!ref.mimeType || resolvedMime === 'application/octet-stream') {
          resolvedMime = meta.contentType.toLowerCase();
          if (resolvedMime === 'image/jpg') resolvedMime = 'image/jpeg';
        }
      } catch {
        // Fall back to transcript metadata if attachment file is missing or external.
      }
    }

    const promptPath = k.boxAttachmentMap.get(conversationAgentId)?.get(resolvedAbsPath) ?? resolvedAbsPath;

    const ext = path.extname(resolvedName || resolvedAbsPath).toLowerCase();
    const isSupportedImage =
      MULTIMODAL_IMAGE_MIMES.has(resolvedMime) &&
      resolvedSize <= MAX_PROMPT_IMAGE_BYTES &&
      images.length < MAX_PROMPT_IMAGES_PER_TURN;

    if (isSupportedImage && k.attachments) {
      if (opts?.skipImageLoad) {
        notes.push(
          `[Earlier image omitted from context to reduce request size: "${resolvedName}" (path: "${promptPath}"); ask or re-read the file if needed.]`,
        );
        continue;
      }
      try {
        const { dataUrl } = k.attachments.readImageDataUrl(resolvedAbsPath, false);
        const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
        if (match) {
          let mimeType = match[1]!.toLowerCase();
          if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
          if (MULTIMODAL_IMAGE_MIMES.has(mimeType)) {
            images.push({ mimeType, base64: match[2]! });
            notes.push(`[Attached image: "${resolvedName}" (${mimeType}, path: "${promptPath}")]`);
            continue;
          }
        }
      } catch {
        // Fall back to metadata manifest below.
      }
    }

    const isOfficeDoc = ext === '.docx' || ext === '.xlsx' || ext === '.pptx';
    const isTextLike =
      TEXT_ATTACHMENT_EXTS.has(ext) ||
      resolvedMime.startsWith('text/') ||
      resolvedMime === 'application/json' ||
      isOfficeDoc;

    if (isTextLike && k.attachments) {
      try {
        const { text, truncated } = k.attachments.readText(
          conversationAgentId,
          resolvedAbsPath,
          MAX_PROMPT_TEXT_EXCERPT_BYTES,
        );
        if (text.trim().length > 0 || !isOfficeDoc) {
          const displayMime = resolvedMime === 'application/octet-stream' ? 'text/plain' : resolvedMime;
          const header = `[Attached file: "${resolvedName}" (${displayMime}, ${resolvedSize} bytes, path: "${promptPath}")]`;
          const body = `\`\`\`\n${text}\n\`\`\``;
          notes.push(truncated ? `${header}\n${body}\n[truncated at 32 KiB]` : `${header}\n${body}`);
          continue;
        }
      } catch {
        // Fall back to metadata manifest below.
      }
    }

    const streamUrl = `/local/attachments/stream?agentId=${encodeURIComponent(conversationAgentId)}&path=${encodeURIComponent(resolvedAbsPath)}`;
    notes.push(
      `[Attached media/file: name="${resolvedName}", mime="${resolvedMime}", sizeBytes=${resolvedSize}, workspacePath="${promptPath}", streamUrl="${streamUrl}"]`,
    );
  }

  return { notes, images };
}

export function buildUserChatMessage(k: AgentKernel, conversationAgentId: string, text: string, refs: RawAttachmentRef[], opts?: { skipImageLoad?: boolean }): ChatMessage {
  if (refs.length === 0) {
    return { role: 'user', content: text };
  }
  const { notes, images } = k.resolveUserAttachments(conversationAgentId, refs, opts);
  const noteText = notes.join('\n\n');
  const content = text && noteText ? `${text}\n\n${noteText}` : text || noteText;
  return images.length > 0 ? { role: 'user', content, images } : { role: 'user', content };
}

export async function syncTurnAttachmentsToBox(k: AgentKernel, conversationAgentId: string, tail: TolerantTranscriptEntry[]): Promise<Array<{ name: string; hostPath: string; boxPath: string }>> {
  if (k.boxManager.isBoxDisabledForAgent(conversationAgentId)) return [];
  const client = k.boxManager.getClientForAgent(conversationAgentId);
  if (!client) return [];

  if (process.env.ROKBOT_HOST_MEMORY_MOUNTS === '1') {
    let hostDataMounted = k.boxHostDataAccessible.get(conversationAgentId);
    if (hostDataMounted === undefined) {
      try {
        const st = await client.statFile(path.join(k.db.agentsDir, conversationAgentId, 'attachments'));
        hostDataMounted = st.exists !== false;
      } catch {
        hostDataMounted = false;
      }
      k.boxHostDataAccessible.set(conversationAgentId, hostDataMounted);
    }
    if (hostDataMounted) return [];
  }

  const refs: RawAttachmentRef[] = [];
  for (let i = tail.length - 1; i >= 0; i--) {
    const e = tail[i]!;
    if (e.kind === 'user-attachment') {
      const att = e as { file_path?: string; path?: string; file_name?: string; fileName?: string; name?: string };
      const p = att.file_path ?? att.path ?? '';
      if (p) refs.push({ path: p, name: att.file_name ?? att.fileName ?? att.name });
    } else if (e.kind === 'message') {
      const m = e as { role?: string } & Record<string, unknown>;
      if (m.role === 'user') {
        refs.push(...k.extractInlineMessageAttachments(m));
      }
    }
  }
  if (refs.length === 0) return [];

  let map = k.boxAttachmentMap.get(conversationAgentId);
  if (!map) {
    map = new Map<string, string>();
    k.boxAttachmentMap.set(conversationAgentId, map);
  }
  let syncMeta = k.boxAttachmentSyncMeta.get(conversationAgentId);
  if (!syncMeta) {
    syncMeta = new Map<string, { boxPath: string; size: number; mtimeMs: number }>();
    k.boxAttachmentSyncMeta.set(conversationAgentId, syncMeta);
  }
  const boxScopeKey = `${k.boxManager.getMode()}:${k.boxManager.getDefaultEndpoint() ?? 'local'}`;

  const synced: Array<{ name: string; hostPath: string; boxPath: string }> = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const rawPath = ref.path.trim();
    if (!rawPath || seen.has(rawPath)) continue;
    seen.add(rawPath);
    try {
      const meta = k.attachments
        ? k.attachments.resolveAttachmentFile(conversationAgentId, rawPath)
        : { absPath: rawPath, size: fs.statSync(rawPath).size, name: ref.name || path.basename(rawPath) };
      const displayName = ref.name || meta.name || path.basename(meta.absPath);
      const safeBase = path.basename(displayName).replace(/[^A-Za-z0-9._-]/g, '_') || 'attachment.bin';
      const ownerSeg = (k.db.getAgentRecord(conversationAgentId)?.ownerUserId ?? 'shared').replace(/[^A-Za-z0-9._-]/g, '_');
      const agentSeg = conversationAgentId.replace(/[^A-Za-z0-9._-]/g, '_');
      const boxPath = `/workspace/u_${ownerSeg}/a_${agentSeg}/attachments/${safeBase}`;
      const totalSize = meta.size;
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(meta.absPath).mtimeMs;
      } catch {
        mtimeMs = 0;
      }
      const metaKey = `${boxScopeKey}:${meta.absPath}`;
      const cachedSync = syncMeta.get(metaKey);
      if (cachedSync && cachedSync.boxPath === boxPath && cachedSync.size === totalSize && cachedSync.mtimeMs === mtimeMs) {
        map.set(meta.absPath, cachedSync.boxPath);
        synced.push({ name: displayName, hostPath: meta.absPath, boxPath: cachedSync.boxPath });
        continue;
      }
      if (totalSize <= 0) {
        await client.writeFileChunk({
          path: boxPath,
          offset: 0,
          data: '',
          truncate: true,
          mkdirs: true,
          final: true,
        });
      } else {
        const chunkSize = 1024 * 1024;
        const chunkBuf = Buffer.allocUnsafe(chunkSize);
        const fd = fs.openSync(meta.absPath, 'r');
        try {
          let offset = 0;
          while (offset < totalSize) {
            const toRead = Math.min(chunkSize, totalSize - offset);
            const bytesRead = fs.readSync(fd, chunkBuf, 0, toRead, offset);
            if (bytesRead <= 0) break;
            const isFinal = offset + bytesRead >= totalSize;
            await client.writeFileChunk({
              path: boxPath,
              offset,
              data: chunkBuf.subarray(0, bytesRead).toString('base64'),
              truncate: offset === 0,
              mkdirs: offset === 0,
              final: isFinal,
            });
            offset += bytesRead;
          }
        } finally {
          fs.closeSync(fd);
        }
      }
      syncMeta.set(metaKey, { boxPath, size: totalSize, mtimeMs });
      map.set(meta.absPath, boxPath);
      synced.push({ name: displayName, hostPath: meta.absPath, boxPath });
    } catch {
      // non-fatal if boxd is offline or attachment missing
    }
  }
  return synced;
}

export function resolvePromptBoxEnv(k: AgentKernel, agentId: string, userId?: string) {
  const caps = k.boxManager.resolveExecutionCapabilitiesForAgent(agentId, userId);
  const callerRole: 'admin' | 'member' | undefined = userId
    ? k.db.getUserById(userId)?.role === 'admin'
      ? 'admin'
      : 'member'
    : undefined;
  return {
    boxMode: caps.boxMode,
    boxAvailable: caps.boxAvailable,
    boxWorkspaceRoot: caps.workspaceRoot,
    boxGuiAvailable: caps.hasGui,
    boxVncAvailable: caps.hasVnc,
    boxHostname: caps.hostname,
    boxPlatform: caps.platform,
    boxArch: caps.arch,
    hostFullFs: caps.hostFullFs,
    hostAllowedRoots: caps.hostAllowedRoots,
    oasisAvailable: isOasisAvailable(),
    cuaAvailable: k.cuaRelay?.isComputerControlEnabled() ?? false,
    tryCuaDriverAvailable: k.cuaRelay?.hasCapability('trycua-driver', userId, callerRole) ?? false,
  };
}

export function getSentPrefixState(k: AgentKernel, key: string): SentPrefixState | null {
  const existing = k.sentPrefixStates.get(key);
  if (!existing) return null;
  k.sentPrefixStates.delete(key);
  k.sentPrefixStates.set(key, existing);
  return existing;
}

export function setSentPrefixState(k: AgentKernel, key: string, state: SentPrefixState): void {
  const persisted: SentPrefixState = {
    sourceHashes: state.sourceHashes,
    messages: stripEphemeralReasoningForPrefixCache(state.messages),
    rebuiltTokens: state.rebuiltTokens,
    appends: state.appends,
    ...(state.tools ? { tools: state.tools } : {}),
    ...(state.model ? { model: state.model } : {}),
    ...(state.providerId ? { providerId: state.providerId } : {}),
  };
  k.sentPrefixStates.delete(key);
  k.sentPrefixStates.set(key, persisted);
  while (k.sentPrefixStates.size > MAX_SENT_PREFIX_CACHE_ENTRIES) {
    const oldest = k.sentPrefixStates.keys().next().value;
    if (oldest === undefined) break;
    k.sentPrefixStates.delete(oldest);
  }
}

export function activateDeferredTools(k: AgentKernel, convId: string, names: string[]): void {
  const set = k.activatedDeferredTools.get(convId) ?? new Set<string>();
  for (const n of names) {
    if (n) set.add(n);
  }
  k.activatedDeferredTools.set(convId, set);
}

export function cancelScheduledGoalRound(k: AgentKernel, agentId: string): void {
  const existing = k.goalContinuationTimers.get(agentId);
  if (existing) {
    clearTimeout(existing);
    k.goalContinuationTimers.delete(agentId);
  }
}

export function isCompanionOrConciseBot(k: AgentKernel, speaker: AgentRecord): boolean {
  const persona = inferBotProactivePersona({
    name: speaker.name,
    title: speaker.title,
    description: speaker.description,
    instructions: speaker.instructions,
  });
  return persona.archetype === 'companion' || persona.archetype === 'concise';
}

export function hasActiveEngineeringState(k: AgentKernel, convId: string): boolean {
  const plan = k.planMode.get(convId);
  if (plan.status !== 'inactive') return true;
  const goal = k.db.getAgentGoal(convId);
  if (goal && (goal.status === 'active' || goal.status === 'paused')) return true;
  return false;
}

export function resolveDualBrainFrontdeskTools(k: AgentKernel, allPermittedTools: ToolSpec[], activatedSet: ReadonlySet<string>, deferredCatalog: ReadonlyArray<{ name: string; summary: string }>): {
    offeredTools: ToolSpec[];
    offeredToolNames: Set<string>;
    onDemandCatalog: Array<{ name: string; summary: string }>;
  } {
  const offeredTools = allPermittedTools.filter(
    (t) =>
      FRONTDESK_SLIM_TOOLS.has(t.name) ||
      (FRONTDESK_ON_DEMAND_TOOLS.has(t.name) && activatedSet.has(t.name)),
  );
  const offeredToolNames = new Set(
    allPermittedTools
      .filter((t) => FRONTDESK_SLIM_TOOLS.has(t.name) || FRONTDESK_ON_DEMAND_TOOLS.has(t.name))
      .map((t) => t.name),
  );
  const onDemandCatalog = deferredCatalog.filter(
    (e) => FRONTDESK_ON_DEMAND_TOOLS.has(e.name) && !activatedSet.has(e.name),
  );
  return { offeredTools, offeredToolNames, onDemandCatalog };
}

export function collectRecentTurnImages(k: AgentKernel, conversationAgentId: string): Array<{ mimeType: string; base64: string }> {
  const tail = k.db.getTranscriptTail(conversationAgentId, undefined, 12).entries;
  const refs: RawAttachmentRef[] = [];
  for (let i = tail.length - 1; i >= 0; i--) {
    const e = tail[i] as Record<string, unknown>;
    if (e.kind === 'send-message') break;
    if (e.kind === 'user-attachment') {
      const p = typeof e.file_path === 'string' ? e.file_path : '';
      if (p) {
        refs.unshift({
          path: p,
          name: typeof e.file_name === 'string' ? e.file_name : undefined,
        });
      }
    } else if (e.kind === 'message' && e.role === 'user') {
      const inline = k.extractInlineMessageAttachments(e);
      if (inline.length > 0) refs.unshift(...inline);
    }
  }
  if (refs.length === 0) return [];
  const { images } = k.resolveUserAttachments(conversationAgentId, refs);
  return images.slice(-2);
}

export function getEffectiveActivatedTools(k: AgentKernel, convId: string): Set<string> {
  const base = new Set(k.activatedDeferredTools.get(convId) ?? []);
  const plan = k.planMode.get(convId);
  if (plan.status !== 'inactive') base.add('ManagePlan');
  const goal = k.db.getAgentGoal(convId);
  if (goal && (goal.status === 'active' || goal.status === 'paused')) base.add('ManageGoal');
  return base;
}

export function getDeferredPartitionOptions(k: AgentKernel, convId: string, speaker: AgentRecord, voiceCallMode?: boolean): { enabled: boolean; hideHeavyTools: boolean } {
  const boxMode = k.boxManager.getMode();
  const hideHeavyTools =
    boxMode === 'none' &&
    k.isCompanionOrConciseBot(speaker) &&
    !k.hasActiveEngineeringState(convId);
  return {
    enabled: !voiceCallMode && process.env.ROKBOT_DEFERRED_TOOLS !== '0',
    hideHeavyTools,
  };
}

export function buildExtraRuntimeSections(k: AgentKernel, convId: string, deferredCatalog: ReadonlyArray<{ name: string; summary: string }> = [], opts?: { voiceCallMode?: boolean; speaker?: AgentRecord; externalMemorySection?: string | null }): Array<{ key: string; content: string }> {
  if (opts?.voiceCallMode) return [];
  const out: Array<{ key: string; content: string }> = [];
  if (deferredCatalog.length > 0) {
    const text = formatDeferredToolCatalog(deferredCatalog);
    if (text) out.push({ key: 'deferred_tools', content: text });
  }
  const planText = k.planMode.formatRuntimeSection(convId);
  if (planText) out.push({ key: 'active_plan', content: planText });
  const goalText = formatGoalRuntimeSection(k.db.getAgentGoal(convId));
  if (goalText) out.push({ key: 'active_goal', content: goalText });
  const wsText = k.workingState.formatForPrompt(convId, {
    force: k.hasActiveEngineeringState(convId) || Boolean(k.db.getLatestActiveCompaction(convId)),
    maxAgeMs: 24 * 60 * 60_000,
  });
  if (wsText) out.push({ key: 'working_state', content: wsText });
  if (opts?.externalMemorySection && opts.externalMemorySection.trim()) {
    out.push({ key: 'external_memory', content: opts.externalMemorySection.trim() });
  }
  return out;
}

export function invalidateSentPrefixState(k: AgentKernel, agentId: string): void {
  const prefix = `${agentId}:`;
  for (const key of Array.from(k.sentPrefixStates.keys())) {
    if (key.startsWith(prefix)) {
      k.sentPrefixStates.delete(key);
    }
  }
  for (const key of Array.from(k.lastRequestFingerprints.keys())) {
    if (key.startsWith(prefix)) {
      k.lastRequestFingerprints.delete(key);
    }
  }
  k.activatedDeferredTools.delete(agentId);
  try {
    k.db.clearPromptBaselines(agentId);
  } catch {
    // non-fatal during shutdown/tests with closed DB
  }
}

export function setLastRequestFingerprint(k: AgentKernel, key: string, fp: RequestFingerprint): void {
  k.lastRequestFingerprints.delete(key);
  k.lastRequestFingerprints.set(key, fp);
  while (k.lastRequestFingerprints.size > MAX_REQUEST_FINGERPRINT_ENTRIES) {
    const oldest = k.lastRequestFingerprints.keys().next().value;
    if (oldest === undefined) break;
    k.lastRequestFingerprints.delete(oldest);
  }
}
