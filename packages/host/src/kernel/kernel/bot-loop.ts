import type { ScenarioKey, TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AgentRecord } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { classifyAutoReviewAction, type AutoReviewAppliedRule } from '../auto-review.js';
import { computeUsageCostUsd } from '../model-pricing.js';
import { compactMessagesInPlaceForOverflow } from '../compaction.js';
import { pruneHistoricalToolResults, pruneToolMessagesForWindow } from '../context-pruning.js';
import { isAnyComputerControlToolName } from '../computer-tools.js';
import { awaitToolCallTurn, buildPendingToolBatch, checkForAgentMessageLooping, createFrontdeskEmptyResponseNudgePrompt, createLoopReminderMessage, createMaxStepsFallbackNotice, createStepBudgetWarningReminder, createUnbackedPromiseNudgePrompt, createUnofferedToolCallsReminder, decideMidTurnSteerIntent, classifyTurnDispatchLane, decideSemanticLoopProgress, DeferredInteractionPauseError, EMPTY_RESPONSE_NUDGE_PROMPT, estimateChatMessagesSize, evaluateCircuitBreaker, executeToolBatch, ExplorationBudgetTracker, formatSemanticToolStep, isCancelOrRedirectToolMessage, isStatusCheckMessage, detectPhantomDispatchText, LENGTH_CONTINUATION_PROMPT, LENGTH_REASONING_TRUNCATION_PROMPT, messageDigest, optimizeMessageImages, parseGoalStatusMarker, partitionDeferredTools, promisesLaterReport, REBUILD_MAX_STALE_IMAGES, REBUILD_MIN_SAVED_TOKENS, rebuildPaysOff, recordToolCallOrder, RepeatToolReminderTracker, resolveMaxSteps, schedulesFutureWork, SingleMessageLoopDetector, StreamingToolPrefetcher, summarizeTaskIntent, summarizeToolDetail, UNCACHED_REBUILD_MIN_SAVED_TOKENS, ToolTimeoutSuspension, TurnStateHandle, TurnVerificationTracker, withToolExecutionTimeoutSuspended, type SummarizableEntry, type TurnSteerHandle } from '../engine/index.js';
import { PromptAssembler } from '../prompt-assembler.js';
import { sortToolsDeterministically } from '../providers/canonical-json.js';
import { isInputTokenLimitError, ProviderError } from '../providers/index.js';
import { stripThinkTagBlocks, ThinkTagSplitter } from '../providers/think-tag-filter.js';
import type { ChatMessage, ReasoningOrigin, ThinkingBlock, ToolCall, ToolSpec, Usage } from '../providers/types.js';
import { APPROVAL_CARD_TTL_MS, buildActionSignature, type ToolExecutionResult } from '../tools.js';
import type { AgentKernel } from '../kernel.js';
import { type PrefixBreakReason, stablePrefixMessageDigest, isAgentGoneForeignKeyError, stripVoiceEchoWrapper, stripVoiceProsodyTagsForDedupe, isLongTaskToolName, isSilentSentinelText, CUA_MIDTURN_SWITCH_MAX_WARM_TOKENS, type RequestFingerprint, classifyPrefixCacheStatus, capToolResultContent, type SentPrefixState, type TurnOptions, ESTIMATED_IMAGE_TOKENS, normalizeCardOptions, normalizeCardSteps, EXPLICIT_MESSAGE_DELIVERY_TOOLS, FRONTDESK_ASYNC_DISPATCH_TOOLS, NON_SUBSTANTIVE_BOOKKEEPING_TOOLS, normalizeDeliveredTextForDedupe } from './helpers.js';

export async function runBotLoop(k: AgentKernel, conversation: AgentRecord, speaker: AgentRecord, userId: string, requestId: string, signal: AbortSignal, isGroup: boolean, regeneratedFromEntryId?: string, turnOpts?: TurnOptions): Promise<Usage> {
  const convId = conversation.id;
  const rawTail = k.db.getTranscriptTail(convId, undefined, 20).entries;
  const syncedAttachments = await k.syncTurnAttachmentsToBox(convId, rawTail);
  const scenario = turnOpts?.role === 'automation' ? ('automation' as const) : undefined;
  let externalMemorySection: string | null = null;
  if (!turnOpts?.hiddenPrompt && turnOpts?.role !== 'automation') {
    const latestUser = [...rawTail].reverse().find((e) => e.kind === 'message' && (e as { role?: string }).role === 'user') as
      | { content?: unknown }
      | undefined;
    const prefetchQuery = typeof latestUser?.content === 'string' ? latestUser.content.trim() : '';
    if (prefetchQuery) {
      const userRole = k.db.getUserById(userId)?.role ?? 'member';
      externalMemorySection = await k.memoryManager
        .prefetchForTurn({
          agentId: speaker.id,
          userId,
          query: prefetchQuery,
          caller: { userId, role: userRole },
        })
        .catch(() => null);
    }
  }
  const messages = k.buildChatHistory(convId, speaker, {
    userId,
    role: turnOpts?.role,
    scenario,
    syncedAttachments,
    injectedUserPrompt: turnOpts?.hiddenPrompt,
    includeUserTimestamps: true,
    pinSystemBaseline: true,
    isOnboarding: turnOpts?.isOnboarding,
    externalMemorySection,
  });
  const lastMsg = messages[messages.length - 1];
  const hasNonSystem = messages.some((m) => m.role !== 'system');
  if (lastMsg && (lastMsg.role === 'assistant' || lastMsg.role === 'tool' || !hasNonSystem)) {
    messages.push({
      role: 'user',
      content: '[System: Continue the conversation based on the latest completed action and respond to the user if needed.]',
    });
  }
  const isHiddenTurn = Boolean(turnOpts?.hiddenPrompt);
  const isSilenceAllowedTurn =
    isHiddenTurn || isGroup || Boolean(turnOpts?.isOnboarding) || turnOpts?.role === 'automation';
  const author = isGroup ? { id: speaker.id, name: speaker.name, kind: 'agent' as const } : undefined;
  const agg: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  // Pin the main conversation thread's effective route at turn start (KV cache + persona stability).
  // Adaptive difficulty routing runs strictly when launching delegated/background worker sub-threads.
  let lastUserPromptText = turnOpts?.hiddenPrompt ?? '';
  for (let mi = messages.length - 1; mi >= 0; mi--) {
    const msg = messages[mi];
    if (msg && msg.role === 'user' && typeof msg.content === 'string' && msg.content.trim()) {
      lastUserPromptText = msg.content;
      break;
    }
  }
  const routeSnapshot = k.router.snapshotRoute(speaker.id, scenario);
  const dualBrainEnabled =
    k.isDualBrainFrontdeskEnabled(userId, convId) &&
    !isGroup &&
    !turnOpts?.isOnboarding &&
    turnOpts?.role !== 'automation';
  if (dualBrainEnabled && !isHiddenTurn) {
    const sticky = k.getRecentStickyWorker(convId);
    const laneGate =
      !k.isDemoLlmMode() && k.db.getModelConfigRow().config.scenarioRoutes?.decisionGate?.profileId
        ? await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null)
        : null;
    const laneCls = await classifyTurnDispatchLane({
      promptText: lastUserPromptText,
      hasRecentStickyWorker: Boolean(sticky),
      recentWorkerSummary: sticky?.summary,
      decisionProvider: laneGate?.provider ?? null,
      timeoutMs: 450,
      signal,
    });
    const laneHint =
      laneCls.lane === 'CONTINUE_WORKER' && sticky
        ? `Suggested lane: CONTINUE_WORKER (resume sticky worker \`${sticky.subagentId}\` via MessageWorker).`
        : laneCls.lane === 'WORKER_EXEC'
          ? 'Suggested lane: WORKER_EXEC (emit a brief 1-sentence reply AND call DispatchWorkerTask with background=true in this single step — skip preliminary RecallMemory/UpdateTrackedTasks; parallel DispatchWorkerTask calls are allowed).'
          : '';
    // Static Dual-Brain Frontdesk directive lives in PromptAssembler cohort sections so messages[0] stays pinned and KV-cache warm.
    // Only emit lane hints for worker lanes (DIRECT_CHAT is the default), persisted as a hidden anchored runtime-context entry
    // BEFORE the user message so Turn 2+ replays the exact byte-for-byte prefix and user message text stays unmutated.
    if (laneHint) {
      const laneReminder = `<system-reminder>${laneHint}</system-reminder>`;
      const recentEntries = k.db.getActiveTranscriptAfterSeq(convId, 0, 12, { excludeTurnMarkers: true });
      let anchorEntryId: string | undefined;
      let existingLaneEntry: TolerantTranscriptEntry | undefined;
      for (let k = recentEntries.length - 1; k >= 0; k--) {
        const cand = recentEntries[k]!;
        if (cand.kind === 'message' && (cand as { role?: string }).role === 'user' && cand.id) {
          anchorEntryId = cand.id;
          break;
        }
        if (cand.kind === 'send-message' || cand.kind === 'tool-result') break;
      }
      if (anchorEntryId) {
        for (let k = recentEntries.length - 1; k >= 0; k--) {
          const cand = recentEntries[k]!;
          if (cand.kind === 'send-message' || cand.kind === 'tool-result') break;
          if (
            cand.kind === 'runtime-context' &&
            (cand as { anchorEntryId?: string }).anchorEntryId === anchorEntryId &&
            typeof cand.id === 'string' &&
            cand.id.startsWith('lane-')
          ) {
            existingLaneEntry = cand;
            break;
          }
        }
        if (existingLaneEntry) {
          k.db.updateTranscriptEntry(convId, {
            ...existingLaneEntry,
            digest: 'lane-hint',
            content: laneReminder,
            timestampMs: Date.now(),
          } as unknown as TolerantTranscriptEntry);
        } else {
          k.db.appendTranscriptEntry(convId, {
            kind: 'runtime-context',
            id: `lane-${uuid().slice(0, 10)}`,
            digest: 'lane-hint',
            content: laneReminder,
            anchorEntryId,
            timestampMs: Date.now(),
          } as unknown as TolerantTranscriptEntry);
        }
      }
      let insertIdx = -1;
      for (let mi = messages.length - 1; mi >= 0; mi--) {
        if (messages[mi]?.role === 'user') {
          insertIdx = mi;
          break;
        }
      }
      const reminderMsg: ChatMessage = { role: 'user', content: laneReminder };
      if (insertIdx >= 0) {
        // Avoid duplicating if the anchored runtime-context entry was already replayed into messages.
        const prevMsg = messages[insertIdx - 1];
        if (!(prevMsg?.role === 'user' && prevMsg.content === laneReminder)) {
          messages.splice(insertIdx, 0, reminderMsg);
        }
      } else {
        messages.push(reminderMsg);
      }
    }
  }

  const turnStartMs = Date.now();
  let lastUserVisibleAtMs = turnStartMs;
  let stepsSinceLastUserVisible = 0;
  let periodicProgressNudges = 0;
  let sentViaToolInTurn = 0;
  let sentViaExplicitMessageToolInTurn = 0;
  let workAfterLastExplicitDelivery = false;
  const deliveredViaSendToUserTexts: string[] = [];
  const deliveredVoiceTranscripts: string[] = [];
  let endTurnAfterToolBatch = false;
  let deliveredUserVisibleInTurn = false;
  let midTurnAckNudged = false;
  const streamingRepliesEnabled = k.db.getHostSettings(conversation.ownerUserId).streamingReplies === true;
  const turnState = new TurnStateHandle({ maxSteps: resolveMaxSteps() });
  const verificationTracker = new TurnVerificationTracker();
  const explorationTracker = new ExplorationBudgetTracker();
  const repeatTracker = new RepeatToolReminderTracker();
  const timeoutSuspension = new ToolTimeoutSuspension();
  const turnToolNamesUsed: string[] = [];
  let unbackedPromiseNudged = false;
  let phantomDispatchRetries = 0;
  let inlineCompactionRetries = 0;
  const MAX_INLINE_COMPACTION_RETRIES = 2;
  let skipPerStepCounterReset = false;
  const prefixCacheKey = `${convId}:${speaker.id}:${scenario ?? 'chat'}`;
  let sentState: SentPrefixState | null = k.getSentPrefixState(prefixCacheKey);
  const cachedToolsByVision = new Map<boolean, ToolSpec[]>();
  const cachedSourceHashes: string[] = [];
  const turnTaskIntent = !isHiddenTurn ? summarizeTaskIntent(lastUserPromptText, 44) : '';
  const steerHandle: TurnSteerHandle | null = !isGroup
    ? k.turnSteer.registerTurn(convId, turnTaskIntent || undefined)
    : null;
  let loopBrokeEarly = false;
  let stepBudgetWarningInjected = false;
  let lastStepExecutedToolCalls = false;
  let lastStepWasCuaVisual = false;
  let pendingLengthText = '';
  let pendingLengthEntryId: string | null = null;
  let pendingLengthSeq: number | null = null;
  let pendingLengthTs: number | null = null;

  try {
    for (turnState.stepIndex = 0; turnState.stepIndex < turnState.maxSteps; turnState.stepIndex++) {
      lastStepExecutedToolCalls = false;
      if (signal.aborted) {
        loopBrokeEarly = true;
        break;
      }
      if (skipPerStepCounterReset) {
        skipPerStepCounterReset = false;
      } else {
        turnState.resetPerStepCounters();
      }
      if (steerHandle) {
        k.turnSteer.setStepIndex(convId, steerHandle, turnState.stepIndex + 1);
      }

      if (steerHandle) {
        const steers = k.turnSteer.drain(convId, steerHandle);
        if (steers.length > 0) {
          const steerGate = !k.isDemoLlmMode()
            ? await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null)
            : null;
          const activeTurnSummary =
            steerGate && steerGate.provider.kind !== 'openai-moderation'
              ? ([...messages].reverse().find((m) => m.role === 'user')?.content ?? '')
              : '';
          let steeredAny = false;
          for (const s of steers) {
            const urgentSteer = isCancelOrRedirectToolMessage(s.text) || isStatusCheckMessage(s.text);
            if (!urgentSteer && steerGate && steerGate.provider.kind !== 'openai-moderation' && activeTurnSummary) {
              const intent = await decideMidTurnSteerIntent(steerGate.provider, {
                activeTurnSummary,
                incomingMessage: s.text,
                signal,
              });
              k.router.recordDecisionLog({
                agentId: convId,
                scenario: 'steerIntent',
                providerId: steerGate.providerId,
                model: steerGate.model,
                ok: intent.decision !== null,
                label: intent.decision,
                ...(intent.latencyMs !== undefined ? { latencyMs: intent.latencyMs } : {}),
              });
              if (intent.decision === 'QUEUE_NEXT_TURN') {
                const queuedWorkKey = k.pendingWorkLedger.beginTurn(
                  convId,
                  `queued-${uuid().slice(0, 12)}`,
                  s.text,
                  Date.now(),
                  { userId, role: 'parent', resumeAttempts: 0 },
                );
                k.enqueueTurn(convId, () =>
                  k.executeTurn(convId, userId, s.text, undefined, { pendingWorkKey: queuedWorkKey }),
                );
                continue;
              }
            }
            messages.push({ role: 'user', content: s.text });
            steeredAny = true;
          }
          if (steeredAny) {
            unbackedPromiseNudged = false;
            explorationTracker.reset();
          }
        }
      }

    const stepStartMs = Date.now();
    let stepFirstTokenMs: number | null = null;
    let textAccum = pendingLengthText;
    let textEntryId: string | null = pendingLengthEntryId;
    let textSeq: number | null = pendingLengthSeq;
    let textTs: number | null = pendingLengthTs;
    pendingLengthText = '';
    pendingLengthEntryId = null;
    pendingLengthSeq = null;
    pendingLengthTs = null;
    let markedComposing = false;

    let reasoningAccum = '';
    let stepStopReason: string | undefined;
    let stepLoopDetected = false;

    const textLoopDetector = new SingleMessageLoopDetector({ channel: 'response' });
    const reasoningLoopDetector = new SingleMessageLoopDetector({ channel: 'reasoning' });
    const stepAbort = new AbortController();
    const onParentAbort = () => stepAbort.abort(signal.reason);
    if (signal.aborted) {
      loopBrokeEarly = true;
      break;
    }
    signal.addEventListener('abort', onParentAbort, { once: true });

    const thinkingBlocks: ThinkingBlock[] = [];
    const toolCalls: ToolCall[] = [];
    const cuaFastEffortEnabled = process.env.ROKBOT_CUA_FAST_EFFORT !== '0';
    const forceMidTurnCuaFast = process.env.ROKBOT_CUA_FAST_EFFORT === 'force';
    const estimatedWarmTokens = sentState?.rebuiltTokens ?? estimateChatMessagesSize(messages).tokens;
    const freezeWarmEnvelope =
      !forceMidTurnCuaFast && estimatedWarmTokens >= CUA_MIDTURN_SWITCH_MAX_WARM_TOKENS;
    const configuredCuaRoute = k.db.getModelConfigRow().config.scenarioRoutes?.computerUse;
    const stepScenario: ScenarioKey | undefined =
      lastStepWasCuaVisual && configuredCuaRoute?.profileId
        ? 'computerUse'
        : scenario;
    const stepRouteSnapshot =
      stepScenario === 'computerUse'
        ? k.router.snapshotRoute(speaker.id, 'computerUse')
        : routeSnapshot;
    const activeCandidate = k.router.resolveCandidates(speaker.id, stepScenario, stepRouteSnapshot)[0];
    const stepEffortOverride: string | undefined = (() => {
      if (!lastStepWasCuaVisual || !cuaFastEffortEnabled || freezeWarmEnvelope) return undefined;
      if (stepScenario === 'computerUse' && configuredCuaRoute?.effort && configuredCuaRoute.effort !== 'default') {
        return undefined;
      }
      const curEffort = String(activeCandidate?.effort ?? '').toLowerCase();
      // Respect explicit user-selected effort (e.g. medium/high/xhigh/max/ultra/persistent) unless force-overridden.
      if (!forceMidTurnCuaFast && curEffort !== '' && curEffort !== 'default' && curEffort !== 'auto') {
        return undefined;
      }
      if (curEffort === 'none' || curEffort === 'minimal' || curEffort === 'low') return undefined;
      if (activeCandidate?.efforts?.includes('low')) return 'low';
      return undefined;
    })();
    const prevObs = k.lastObservedContext.get(convId);
    if (prevObs) {
      k.lastObservedContext.set(convId, { ...prevObs, inFlight: true });
    } else if (activeCandidate) {
      k.lastObservedContext.set(convId, {
        inputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        contextWindowTokens: activeCandidate.contextWindowTokens ?? 128_000,
        model: activeCandidate.model,
        providerId: activeCandidate.providerId,
        providerName: activeCandidate.providerConfig?.name ?? activeCandidate.providerId,
        apiFormat: activeCandidate.providerConfig?.apiFormat ?? activeCandidate.provider?.apiFormat ?? 'unknown',
        observedAtMs: Date.now(),
        inFlight: true,
      });
    }
    let lastCandidateInfo = {
      providerId: 'prov-demo',
      profileId: 'prof-demo',
      model: 'rokbot-demo-1',
      contextWindowTokens: 128_000,
    };
    let lastCandidateOrigin: ReasoningOrigin | undefined;

    // Two-phase KV-cache-preserving batch pruning + historical image eviction/optional compression.
    const windowLimit = activeCandidate?.contextWindowTokens ?? 128_000;
    const visionKey = activeCandidate?.supportsVision === true;
    let allPermittedTools = cachedToolsByVision.get(visionKey);
    if (!allPermittedTools) {
      allPermittedTools = k.tools.getToolsForAgent(speaker.id, {
        conversationAgentId: convId,
        userId,
        modelSupportsVision: visionKey,
      });
      cachedToolsByVision.set(visionKey, allPermittedTools);
    }
    const activatedSet = k.getEffectiveActivatedTools(convId);
    const partitionedTools = partitionDeferredTools(
      allPermittedTools,
      activatedSet,
      k.getDeferredPartitionOptions(convId, speaker, false),
    );
    const frontdeskResolved = dualBrainEnabled
      ? k.resolveDualBrainFrontdeskTools(
          allPermittedTools,
          activatedSet,
          partitionedTools.deferredCatalog,
        )
      : null;
    const offeredTools = frontdeskResolved ? frontdeskResolved.offeredTools : partitionedTools.activeTools;
    const offeredToolNames = frontdeskResolved
      ? frontdeskResolved.offeredToolNames
      : new Set(allPermittedTools.map((t) => t.name));
    const toolPrefetcher = new StreamingToolPrefetcher<ToolExecutionResult>({
      maxConcurrency: 8,
      isReadOnly: (tc) => k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId }),
    });
    if (cachedSourceHashes.length > messages.length) {
      cachedSourceHashes.length = 0;
    }
    for (let hi = cachedSourceHashes.length; hi < messages.length; hi++) {
      cachedSourceHashes.push(stablePrefixMessageDigest(messages[hi]!));
    }
    const sourceHashes = cachedSourceHashes.slice();
    const prevSent: SentPrefixState | null = sentState;
    let commonLen = 0;
    if (prevSent) {
      const maxCommon = Math.min(prevSent.sourceHashes.length, sourceHashes.length);
      while (commonLen < maxCommon && prevSent.sourceHashes[commonLen] === sourceHashes[commonLen]) {
        commonLen += 1;
      }
    }
    const activeApiFormat = activeCandidate?.provider?.apiFormat ?? activeCandidate?.providerConfig?.apiFormat ?? '';
    const activeScope = `${activeCandidate?.providerId ?? lastCandidateInfo.providerId}\n${activeCandidate?.model ?? lastCandidateInfo.model}`;
    const cacheRetentionMs = k.resolvePromptCacheRetentionMs(
      activeApiFormat,
      activeCandidate?.model ?? lastCandidateInfo.model,
    );
    let candidateRequestMessages: ChatMessage[];
    let nextSentState: SentPrefixState;
    const computeFreshPruned = (): Promise<ChatMessage[]> =>
      optimizeMessageImages(
        pruneHistoricalToolResults(messages, {
          maxContextTokens: windowLimit,
          phase2ActivateRatio: 0.55,
          onEvictOversized: (m) => {
            const rec = k.toolSpills.save(convId, m.name || 'tool', m.content);
            return k.toolSpills.formatPreview(m.content, rec, { headChars: 400, tailChars: 200 });
          },
        }),
        { signal: stepAbort.signal },
      );
    if (prevSent && commonLen >= 2 && commonLen <= prevSent.messages.length) {
      const reusedPrefix =
        commonLen === prevSent.messages.length
          ? prevSent.messages
          : prevSent.messages.slice(0, commonLen);
      const appended = await optimizeMessageImages(
        [...reusedPrefix, ...messages.slice(commonLen)],
        { startIndex: commonLen, prune: false, signal: stepAbort.signal },
      );
      const keptSize = estimateChatMessagesSize(appended);
      const cachePrediction =
        cacheRetentionMs > 0
          ? k.contextCacheTracker.predict({
              scope: activeScope,
              prefixMessages: reusedPrefix,
              retentionMs: cacheRetentionMs,
            })
          : 'likely-cold';
      const cacheLikelyCold = cachePrediction === 'likely-cold';
      let totalToolChars = 0;
      for (let ti = 0; ti < appended.length; ti++) {
        const tm = appended[ti]!;
        if (tm.role === 'tool' && typeof tm.content === 'string') {
          totalToolChars += tm.content.length;
        }
      }
      const maxToolTokens = totalToolChars * 3;
      const minSavedForRebuild = cacheLikelyCold
        ? UNCACHED_REBUILD_MIN_SAVED_TOKENS
        : REBUILD_MIN_SAVED_TOKENS;
      const mayNeedRebuild =
        (keptSize.tokens > windowLimit && (totalToolChars > 0 || keptSize.images > 0)) ||
        keptSize.images >= REBUILD_MAX_STALE_IMAGES ||
        (keptSize.images > 0 && cacheLikelyCold) ||
        maxToolTokens >= minSavedForRebuild;
      if (!mayNeedRebuild) {
        candidateRequestMessages = appended;
        nextSentState = {
          sourceHashes,
          messages: appended,
          rebuiltTokens: prevSent.rebuiltTokens,
          appends: prevSent.appends + 1,
        };
      } else {
        const freshPruned = await computeFreshPruned();
        const freshSize = estimateChatMessagesSize(freshPruned);
        const overTokens = keptSize.tokens > windowLimit && freshSize.tokens <= windowLimit;
        if (!overTokens && !rebuildPaysOff(keptSize, freshSize, prevSent.rebuiltTokens, prevSent.appends, cacheLikelyCold)) {
          candidateRequestMessages = appended;
          nextSentState = {
            sourceHashes,
            messages: appended,
            rebuiltTokens: prevSent.rebuiltTokens,
            appends: prevSent.appends + 1,
          };
        } else {
          candidateRequestMessages = freshPruned;
          nextSentState = {
            sourceHashes,
            messages: freshPruned,
            rebuiltTokens: freshSize.tokens,
            appends: 0,
          };
        }
      }
    } else {
      const freshPruned = await computeFreshPruned();
      candidateRequestMessages = freshPruned;
      nextSentState = {
        sourceHashes,
        messages: freshPruned,
        rebuiltTokens: estimateChatMessagesSize(freshPruned).tokens,
        appends: 0,
      };
    }
    const pruned = pruneToolMessagesForWindow(candidateRequestMessages, {
      maxContextTokens: windowLimit,
    });

    const stepCompactionSeq = k.db.getLatestActiveCompaction(convId)?.seq ?? 0;
    const curFingerprint: RequestFingerprint = {
      providerId: activeCandidate?.providerId ?? lastCandidateInfo.providerId,
      model: activeCandidate?.model ?? lastCandidateInfo.model,
      effort: String(stepEffortOverride ?? activeCandidate?.effort ?? 'default'),
      toolsDigest: messageDigest(sortToolsDeterministically(offeredTools)),
      systemDigest: pruned.messages[0] ? stablePrefixMessageDigest(pruned.messages[0]) : '',
      firstHistoryDigest: pruned.messages[1] ? stablePrefixMessageDigest(pruned.messages[1]) : '',
      compactionSeq: stepCompactionSeq,
      messageCount: pruned.messages.length,
    };
    const expectedCacheStatus = classifyPrefixCacheStatus(
      k.lastRequestFingerprints.get(prefixCacheKey),
      curFingerprint,
    );
    k.setLastRequestFingerprint(prefixCacheKey, curFingerprint);

    let stepCacheReadTokens: number | undefined;
    let sawUsage = false;
    let emittedVisibleInStep = false;
    let stepPreemptedForSteer = false;
    if (steerHandle) {
      k.turnSteer.setIdleSamplePreempter(convId, steerHandle, () => {
        if (!emittedVisibleInStep && !stepAbort.signal.aborted) {
          stepPreemptedForSteer = true;
          stepAbort.abort(new DOMException('Steer preempted idle sample', 'AbortError'));
          return true;
        }
        return false;
      });
    }
    const thinkSplitter = new ThinkTagSplitter();
    const suppressLiveStreamingForPostDelivery =
      sentViaExplicitMessageToolInTurn > 0 && !workAfterLastExplicitDelivery;
    const STREAM_SSE_THROTTLE_MS = 50;
    const STREAM_DB_PERSIST_INTERVAL_MS = 500;
    let lastStreamSseAtMs = 0;
    let lastStreamDbAtMs = 0;
    let streamFlushTimer: ReturnType<typeof setTimeout> | null = null;
    let streamSseDirty = false;
    const cancelStreamingTimer = () => {
      if (streamFlushTimer) {
        clearTimeout(streamFlushTimer);
        streamFlushTimer = null;
      }
      streamSseDirty = false;
    };
    const emitStreamingUpdate = (forceDb = false) => {
      if (!textEntryId || textAccum.length === 0) return;
      const nowMs = Date.now();
      const entry = {
        kind: 'send-message' as const,
        id: textEntryId,
        seq: textSeq ?? undefined,
        streaming: true,
        requestId,
        ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
        ...(author ? { author } : {}),
        message: { type: 'text' as const, content: textAccum },
        timestampMs: textTs ?? nowMs,
      };
      const shouldPersistDb = forceDb || nowMs - lastStreamDbAtMs >= STREAM_DB_PERSIST_INTERVAL_MS;
      const outEntry = shouldPersistDb
        ? k.db.updateTranscriptEntry(convId, entry, {
            skipSearchIndex: true,
            knownSeq: textSeq ?? undefined,
            knownTimestampMs: textTs ?? nowMs,
          })
        : entry;
      if (shouldPersistDb) lastStreamDbAtMs = nowMs;
      lastStreamSseAtMs = nowMs;
      streamSseDirty = false;
      k.bus.publish(
        'transcript',
        { type: 'updated', agentId: convId, entry: outEntry },
        { ownerUserId: conversation.ownerUserId, agentId: convId },
      );
    };
    const scheduleStreamingUpdate = () => {
      if (!textEntryId) return;
      const nowMs = Date.now();
      const elapsed = nowMs - lastStreamSseAtMs;
      if (elapsed >= STREAM_SSE_THROTTLE_MS) {
        if (streamFlushTimer) {
          clearTimeout(streamFlushTimer);
          streamFlushTimer = null;
        }
        emitStreamingUpdate(false);
        return;
      }
      streamSseDirty = true;
      if (!streamFlushTimer) {
        streamFlushTimer = setTimeout(() => {
          streamFlushTimer = null;
          if (streamSseDirty && textEntryId && !stepAbort.signal.aborted) {
            emitStreamingUpdate(false);
          }
        }, Math.max(10, STREAM_SSE_THROTTLE_MS - elapsed));
        streamFlushTimer.unref?.();
      }
    };

    const handleStreamTextOrReasoning = (
      part: { type: 'reasoning' | 'text'; delta: string } | { type: 'discard-prefix-as-reasoning' },
    ) => {
      if (part.type === 'discard-prefix-as-reasoning') {
        cancelStreamingTimer();
        if (textAccum.length > 0) {
          reasoningAccum += textAccum;
          if (reasoningLoopDetector.push(textAccum)) {
            stepLoopDetected = true;
            stepAbort.abort(new DOMException('Single-message reasoning loop detected', 'AbortError'));
          }
          textAccum = '';
        }
        if (textEntryId) {
          const removedId = textEntryId;
          textEntryId = null;
          textSeq = null;
          textTs = null;
          k.db.deleteTranscriptEntries(convId, [removedId]);
          k.bus.publish(
            'transcript',
            { type: 'removed', agentId: convId, entryIds: [removedId] },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
        }
        return;
      }
      if (part.type === 'reasoning') {
        if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
        if (reasoningLoopDetector.push(part.delta)) {
          stepLoopDetected = true;
          stepAbort.abort(new DOMException('Single-message reasoning loop detected', 'AbortError'));
          return;
        }
        // Keep reasoning internal for replay (thinkingBlocks/reasoningAccum) and loop detection only;
        // do not persist or broadcast standalone reasoning cards to clients.
        reasoningAccum += part.delta;
        return;
      }

      if (textLoopDetector.push(part.delta)) {
        stepLoopDetected = true;
        if (textAccum.length === 0 && part.delta.trim().length > 0) {
          if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
          if (textTs === null) textTs = Date.now();
          textAccum = part.delta.slice(0, 512);
        }
        stepAbort.abort(new DOMException('Single-message response loop detected', 'AbortError'));
        return;
      }

      if (
        !streamingRepliesEnabled ||
        (turnOpts?.isOnboarding && sentViaToolInTurn > 0) ||
        suppressLiveStreamingForPostDelivery
      ) {
        textAccum += part.delta;
        if (textAccum.trim().length > 0) {
          if (!suppressLiveStreamingForPostDelivery) {
            if (!emittedVisibleInStep) {
              emittedVisibleInStep = true;
              if (steerHandle) k.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
            }
            if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
            if (textTs === null) textTs = Date.now();
            if (!markedComposing && !(turnOpts?.isOnboarding && sentViaToolInTurn > 0)) {
              markedComposing = true;
              k.db.updateAgentFields(convId, { isComposingMessage: true });
              const rec = k.db.getAgentRecord(convId);
              if (rec) {
                k.bus.publish(
                  'agent-upserted',
                  { agent: k.db.toAgentSummary(rec) },
                  { ownerUserId: conversation.ownerUserId, agentId: convId },
                );
              }
            }
          }
        }
      } else if (!textEntryId) {
        textAccum += part.delta;
        if (textAccum.trim().length === 0) {
          // Buffer whitespace-only chunks so models like DeepSeek never create blank bubbles.
        } else if (
          sentViaToolInTurn > 0 &&
          (textAccum.trim().length < 32 || isSilentSentinelText(textAccum, { afterSend: true }))
        ) {
          // Buffer short post-send prose so silent sentinels or bare confirmations never flash in chat.
        } else {
          if (!emittedVisibleInStep) {
            emittedVisibleInStep = true;
            if (steerHandle) k.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
          }
          if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
          if (textTs === null) textTs = Date.now();
          textAccum = textAccum.replace(/^(?:[ \t]*\r?\n)+/, '');
          textEntryId = `reply-${uuid().slice(0, 12)}`;
          const created = k.db.appendTranscriptEntry(convId, {
            kind: 'send-message',
            id: textEntryId,
            streaming: true,
            requestId,
            ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
            ...(author ? { author } : {}),
            message: { type: 'text', content: textAccum },
            timestampMs: textTs,
          });
          textSeq = created.seq ?? null;
          lastStreamSseAtMs = Date.now();
          lastStreamDbAtMs = lastStreamSseAtMs;
          k.db.updateAgentFields(convId, { isComposingMessage: true });
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: created },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
        }
      } else {
        if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
        textAccum += part.delta;
        scheduleStreamingUpdate();
      }
    };
    const stepSpan = k.tracer.startSpan('llm.step', {
      agentId: convId,
      botId: speaker.id,
      scenario: stepScenario,
      stepIndex: turnState.stepIndex,
    });
    const stepSpanStartMs = Date.now();
    try {
      for await (const { event, candidate } of k.router.streamWithFallback(
        speaker.id,
        {
          messages: pruned.messages,
          tools: offeredTools,
          ...(stepEffortOverride ? { effort: stepEffortOverride } : {}),
          signal: stepAbort.signal,
          retryBudget: isHiddenTurn ? 'background' : 'interactive',
          metadata: { agentId: convId, botId: speaker.id, botName: speaker.name, isGroup },
        },
        stepScenario,
        stepRouteSnapshot,
      )) {
        lastCandidateInfo = candidate;
        lastCandidateOrigin = candidate.provider
          ? {
              apiFormat: candidate.provider.apiFormat,
              providerId: candidate.providerId,
              model: candidate.model,
            }
          : undefined;

        if (event.type === 'done') {
          for (const part of thinkSplitter.finish()) {
            handleStreamTextOrReasoning(part);
            if (stepLoopDetected) break;
          }
          if (stepLoopDetected) break;
          stepStopReason = event.stopReason;
          continue;
        }

        if (event.type === 'reasoning-signature') {
          thinkingBlocks.push({
            thinking: event.thinking ?? reasoningAccum,
            signature: event.signature,
            ...(event.redactedData ? { redactedData: event.redactedData } : {}),
            origin: event.origin ?? lastCandidateOrigin,
          });
          continue;
        }

        if (event.type === 'discard-prefix-as-reasoning') {
          handleStreamTextOrReasoning(event);
          if (stepLoopDetected) break;
        } else if (event.type === 'reasoning') {
          handleStreamTextOrReasoning({ type: 'reasoning', delta: event.delta });
          if (stepLoopDetected) break;
        } else if (event.type === 'text') {
          for (const part of thinkSplitter.push(event.delta)) {
            handleStreamTextOrReasoning(part);
            if (stepLoopDetected) break;
          }
          if (stepLoopDetected) break;
        } else if (event.type === 'tool-call') {
          for (const part of thinkSplitter.finish()) {
            handleStreamTextOrReasoning(part);
            if (stepLoopDetected) break;
          }
          if (stepLoopDetected) break;
          if (!emittedVisibleInStep) {
            emittedVisibleInStep = true;
            if (steerHandle) k.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
          }
          if (markedComposing || Boolean(textEntryId)) {
            markedComposing = false;
            k.db.updateAgentFields(convId, { isComposingMessage: false });
            const recBeforeTool = k.db.getAgentRecord(convId);
            if (recBeforeTool) {
              k.bus.publish(
                'agent-upserted',
                { agent: k.db.toAgentSummary(recBeforeTool) },
                { ownerUserId: conversation.ownerUserId, agentId: convId },
              );
            }
          }
          toolCalls.push(event.call);
          if (
            offeredToolNames.has(event.call.name) &&
            k.tools.isReadOnlyTool(speaker.id, event.call.name, event.call.arguments, { userId })
          ) {
            const preReview = k.tools.checkAutoReview(
              speaker.id,
              userId,
              event.call.name,
              event.call.arguments,
              requestId,
            );
            const canPrefetch = !preReview.required && !preReview.blocked && !stepAbort.signal.aborted;
            toolPrefetcher.maybePrefetch(event.call, canPrefetch, () =>
              k.tools.execute(speaker.id, userId, event.call.name, event.call.arguments, {
                conversationAgentId: convId,
                requestId,
                author,
                hostApproved: true,
                frontdeskOnly: dualBrainEnabled,
                signal: stepAbort.signal,
              }),
            );
          }
        } else if (event.type === 'usage') {
          sawUsage = true;
          stepCacheReadTokens = event.usage.cacheRead;
          agg.input += event.usage.input;
          agg.output += event.usage.output;
          agg.cacheRead = (agg.cacheRead ?? 0) + (event.usage.cacheRead ?? 0);
          agg.cacheWrite = (agg.cacheWrite ?? 0) + (event.usage.cacheWrite ?? 0);
          agg.reasoning = (agg.reasoning ?? 0) + (event.usage.reasoning ?? 0);
          const hitRatio =
            event.usage.input > 0 ? (event.usage.cacheRead ?? 0) / event.usage.input : 1;
          const cacheBreakReason: PrefixBreakReason =
            expectedCacheStatus !== 'warm-append'
              ? expectedCacheStatus
              : event.usage.input >= 8_192 && hitRatio < 0.5
                ? 'provider-evicted-or-cold'
                : null;
          if (cacheBreakReason === 'provider-evicted-or-cold') {
            console.warn(
              `[rokbot-cache] unexpected miss agent=${convId} model=${candidate.model} in=${event.usage.input} cacheRead=${event.usage.cacheRead ?? 0} ratio=${(hitRatio * 100).toFixed(1)}%`,
            );
          }
          k.lastObservedContext.set(convId, {
            inputTokens: event.usage.input,
            cacheReadTokens: event.usage.cacheRead ?? 0,
            cacheWriteTokens: event.usage.cacheWrite ?? 0,
            outputTokens: event.usage.output,
            contextWindowTokens: candidate.contextWindowTokens ?? lastCandidateInfo.contextWindowTokens,
            model: candidate.model,
            providerId: candidate.providerId,
            providerName: candidate.providerConfig?.name ?? candidate.providerId,
            apiFormat: candidate.providerConfig?.apiFormat ?? candidate.provider?.apiFormat ?? 'unknown',
            observedAtMs: Date.now(),
            inFlight: true,
            cacheStatus: expectedCacheStatus,
            cacheBreakReason,
          });

          const stepCostUsd = computeUsageCostUsd(
            {
              inputTokens: event.usage.input,
              outputTokens: event.usage.output,
              cachedTokens: event.usage.cacheRead,
              cacheWriteTokens: event.usage.cacheWrite,
            },
            k.router.getPricingForModel(candidate.model, {
              providerId: candidate.providerId,
              profileId: candidate.profileId,
            }),
          );
          k.db.recordUsage({
            userId,
            agentId: convId,
            providerId: candidate.providerId,
            profileId: candidate.profileId,
            model: candidate.model,
            input: event.usage.input,
            output: event.usage.output,
            cacheRead: event.usage.cacheRead,
            cacheWrite: event.usage.cacheWrite,
            reasoning: event.usage.reasoning,
            latencyMs: Math.max(1, Date.now() - stepStartMs),
            ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
            generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
            ...(stepCostUsd !== null ? { costUsd: stepCostUsd } : {}),
          });
        }
      }
      if (!stepLoopDetected) {
        for (const part of thinkSplitter.finish()) {
          handleStreamTextOrReasoning(part);
          if (stepLoopDetected) break;
        }
      }
      k.tracer.endSpan(stepSpan, 'ok', {
        model: lastCandidateInfo?.model,
        providerId: lastCandidateInfo?.providerId,
        toolCalls: toolCalls.length,
      });
      if (k.modelObserver.isEnabled()) {
        k.modelObserver.record({
          agentId: convId,
          requestId,
          providerId: lastCandidateInfo?.providerId,
          model: lastCandidateInfo?.model,
          scenario: stepScenario,
          request: { messages: pruned.messages, tools: offeredTools.map((t) => t.name) },
          response: {
            textLength: textAccum.length,
            toolCalls: toolCalls.map((t) => t.name),
            stopReason: stepStopReason,
          },
          durationMs: Math.max(1, Date.now() - stepSpanStartMs),
        });
      }
    } catch (err) {
      toolPrefetcher.discardAll();
      if (stepPreemptedForSteer && !signal.aborted) {
        k.tracer.endSpan(stepSpan, 'ok', { preemptedForSteer: true });
        turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
        continue;
      }
      const errStatus = err instanceof ProviderError ? err.status : null;
      const errCode = err instanceof ProviderError ? err.code : undefined;
      const errMsg = err instanceof Error ? err.message : String(err);
      k.tracer.endSpan(stepSpan, 'error', { error: errMsg });
      if (k.modelObserver.isEnabled()) {
        k.modelObserver.record({
          agentId: convId,
          requestId,
          providerId: lastCandidateInfo?.providerId,
          model: lastCandidateInfo?.model,
          scenario: stepScenario,
          request: { messages: pruned.messages, tools: offeredTools.map((t) => t.name) },
          error: errMsg,
          durationMs: Math.max(1, Date.now() - stepSpanStartMs),
        });
      }
      if (
        !stepLoopDetected &&
        !signal.aborted &&
        textAccum.trim().length === 0 &&
        toolCalls.length === 0 &&
        inlineCompactionRetries < MAX_INLINE_COMPACTION_RETRIES &&
        isInputTokenLimitError({ status: errStatus, code: errCode, message: errMsg })
      ) {
        inlineCompactionRetries += 1;
        const compacted = await compactMessagesInPlaceForOverflow({
          agentId: convId,
          messages,
          attempt: inlineCompactionRetries,
          summarizer: k.summarizer,
          useLlm: !k.isDemoLlmMode(),
          streamSummaryFn: (p) => k.streamSummaryText(p),
        });
        if (compacted) {
          const retainedCount = Math.max(0, compacted.messages.filter((m) => m.role !== 'system').length - 1);
          messages.splice(0, messages.length, ...compacted.messages);
          sentState = null;
          k.invalidateSentPrefixState(convId);
          // Map the retained message count back onto transcript entries, counting from where
          // the in-flight history itself started (the previous compaction's boundary, as in
          // buildChatHistory). Archived entries are not flagged `branched`, so counting from
          // the beginning would push the new boundary past turns that are still retained.
          const previousCmp = k.db.getLatestActiveCompaction(convId);
          const activeBeforeCmp = k.db.getActiveTranscriptAfterSeq(
            convId,
            previousCmp ? (previousCmp.compactedThroughSeq ?? previousCmp.seq) : 0,
            500,
          );
          const archiveEndIdx = Math.max(0, activeBeforeCmp.length - retainedCount);
          const compactedThroughSeq = activeBeforeCmp
            .slice(0, archiveEndIdx)
            .reduce((maxSeq, item) => (typeof item.seq === 'number' && item.seq > maxSeq ? item.seq : maxSeq), 0);
          const cmpEntry = k.db.appendTranscriptEntry(convId, {
            kind: 'context-compaction',
            id: `cmp-${uuid().slice(0, 12)}`,
            summary: compacted.summary,
            isSummary: true,
            compactedEntriesCount: compacted.compactedCount,
            ...(compactedThroughSeq > 0 ? { compactedThroughSeq } : {}),
            forced: false,
            timestampMs: Date.now(),
          });
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: cmpEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
          continue;
        }
      }
      if (
        !stepLoopDetected &&
        !signal.aborted &&
        textAccum.trim().length === 0 &&
        toolCalls.length === 0 &&
        turnState.canRetryProviderDecode(err)
      ) {
        turnState.recordProviderDecodeRetry();
        skipPerStepCounterReset = true;
        turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
        continue;
      }
      if (stepLoopDetected) {
        // Handled cleanly below without aborting parent turn.
      } else if (!signal.aborted && textAccum.trim().length === 0 && toolCalls.length === 0) {
        turnState.recordAbandonedStep(errMsg);
        throw err;
      } else {
        throw err;
      }
    } finally {
      cancelStreamingTimer();
      if (stepLoopDetected || signal.aborted || stepPreemptedForSteer) {
        toolPrefetcher.discardAll();
      }
      if (steerHandle) k.turnSteer.setIdleSamplePreempter(convId, steerHandle, undefined);
      signal.removeEventListener('abort', onParentAbort);
    }

    if (stepPreemptedForSteer && !signal.aborted) {
      turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
      continue;
    }

    sentState = {
      ...nextSentState,
      tools: offeredTools,
      model: lastCandidateInfo.model,
      providerId: lastCandidateInfo.providerId,
    };
    k.setSentPrefixState(prefixCacheKey, sentState);
    k.contextCacheTracker.record(
      { scope: `${lastCandidateInfo.providerId}\n${lastCandidateInfo.model}`, prefixMessages: pruned.messages },
      stepCacheReadTokens,
    );

    if (!sawUsage && (textAccum.length > 0 || reasoningAccum.length > 0 || toolCalls.length > 0)) {
      const estInput = Math.max(
        16,
        Math.ceil(
          messages.reduce((s, m) => {
            const imgTokens = m.role === 'user' && m.images ? m.images.length * ESTIMATED_IMAGE_TOKENS : 0;
            return s + m.content.length / 4 + imgTokens;
          }, 0),
        ),
      );
      const estOutput = Math.max(8, Math.ceil((textAccum.length + reasoningAccum.length) / 4));
      agg.input += estInput;
      agg.output += estOutput;
      const estCostUsd = computeUsageCostUsd(
        { inputTokens: estInput, outputTokens: estOutput },
        k.router.getPricingForModel(lastCandidateInfo.model, {
          providerId: lastCandidateInfo.providerId,
          profileId: lastCandidateInfo.profileId,
        }),
      );
      k.db.recordUsage({
        userId,
        agentId: convId,
        providerId: lastCandidateInfo.providerId,
        profileId: lastCandidateInfo.profileId,
        model: lastCandidateInfo.model,
        input: estInput,
        output: estOutput,
        latencyMs: Math.max(1, Date.now() - stepStartMs),
        ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
        generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
        ...(estCostUsd !== null ? { costUsd: estCostUsd } : {}),
      });
    }

    const stepCallsSendToUser = toolCalls.some((tc) => tc.name === 'SendToUser');
    const postExplicitDeliveryWithoutNewWork =
      sentViaExplicitMessageToolInTurn > 0 &&
      !workAfterLastExplicitDelivery &&
      toolCalls.length === 0;
    const alreadyDeliveredViaSendToUser =
      deliveredViaSendToUserTexts.length > 0 &&
      (() => {
        const norm = normalizeDeliveredTextForDedupe(textAccum);
        return (
          Boolean(norm) &&
          deliveredViaSendToUserTexts.some((s) => s === norm || s.includes(norm))
        );
      })();
    const exactVoiceEcho =
      deliveredVoiceTranscripts.length > 0 &&
      (() => {
        const norm = normalizeDeliveredTextForDedupe(textAccum);
        if (!norm) return false;
        const unwrapped = stripVoiceEchoWrapper(norm);
        if (!unwrapped) return true;
        const stripped = stripVoiceProsodyTagsForDedupe(unwrapped);
        return deliveredVoiceTranscripts.some((s) => {
          if (s === norm || s === unwrapped) return true;
          const sUnwrapped = stripVoiceEchoWrapper(s);
          if (sUnwrapped && sUnwrapped === unwrapped) return true;
          const sStripped = stripVoiceProsodyTagsForDedupe(sUnwrapped || s);
          return Boolean(stripped && sStripped && sStripped === stripped);
        });
      })();

    const willRetryLength =
      !stepLoopDetected &&
      toolCalls.length === 0 &&
      !signal.aborted &&
      !postExplicitDeliveryWithoutNewWork &&
      !(isSilenceAllowedTurn && deliveredUserVisibleInTurn && !workAfterLastExplicitDelivery) &&
      turnState.canRetryLengthTruncation(stepStopReason, false);

    // Finalize open text entry (or hold truncated draft while retrying length continuation in the same turn)
    const rawStepTextBeforeSuppress = textAccum;
    const suppressTrailingText =
      textAccum.trim().length === 0 ||
      stepCallsSendToUser ||
      postExplicitDeliveryWithoutNewWork ||
      alreadyDeliveredViaSendToUser ||
      exactVoiceEcho ||
      (Boolean(turnOpts?.isOnboarding) && sentViaToolInTurn > 0) ||
      isSilentSentinelText(textAccum, { afterSend: sentViaToolInTurn > 0 });
    if (willRetryLength) {
      if (!suppressTrailingText) {
        pendingLengthText = textAccum;
        pendingLengthEntryId = textEntryId;
        pendingLengthSeq = textSeq;
        pendingLengthTs = textTs;
      } else if (textEntryId) {
        k.db.deleteTranscriptEntries(convId, [textEntryId]);
        k.bus.publish(
          'transcript',
          { type: 'removed', agentId: convId, entryIds: [textEntryId] },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        textAccum = '';
        textEntryId = null;
      }
    } else if (suppressTrailingText) {
      if (textEntryId) {
        k.db.deleteTranscriptEntries(convId, [textEntryId]);
        k.bus.publish(
          'transcript',
          { type: 'removed', agentId: convId, entryIds: [textEntryId] },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      }
      textAccum = '';
      textEntryId = null;
    } else if (textEntryId) {
      const doneMsg = k.db.updateTranscriptEntry(convId, {
        kind: 'send-message',
        id: textEntryId,
        seq: textSeq ?? undefined,
        streaming: false,
        requestId,
        ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
        ...(author ? { author } : {}),
        message: { type: 'text', content: textAccum },
        timestampMs: textTs ?? Date.now(),
      });
      k.bus.publish(
        'transcript',
        { type: 'updated', agentId: convId, entry: doneMsg },
        { ownerUserId: conversation.ownerUserId, agentId: convId },
      );
      if (textAccum.trim().length > 0) {
        deliveredUserVisibleInTurn = true;
        lastUserVisibleAtMs = Date.now();
        stepsSinceLastUserVisible = 0;
      }
    } else if (textAccum.trim().length > 0) {
      textAccum = textAccum.replace(/^(?:[ \t]*\r?\n)+/, '');
      textEntryId = `reply-${uuid().slice(0, 12)}`;
      const doneMsg = k.db.appendTranscriptEntry(convId, {
        kind: 'send-message',
        id: textEntryId,
        streaming: false,
        requestId,
        ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
        ...(author ? { author } : {}),
        message: { type: 'text', content: textAccum },
        timestampMs: textTs ?? Date.now(),
      });
      k.bus.publish(
        'transcript',
        { type: 'appended', agentId: convId, entry: doneMsg },
        { ownerUserId: conversation.ownerUserId, agentId: convId },
      );
      deliveredUserVisibleInTurn = true;
      lastUserVisibleAtMs = Date.now();
      stepsSinceLastUserVisible = 0;
    }

    sentState = {
      ...nextSentState,
      tools: offeredTools,
      model: lastCandidateInfo.model,
      providerId: lastCandidateInfo.providerId,
    };
    k.setSentPrefixState(prefixCacheKey, sentState);

    if (stepLoopDetected) {
      const info = textLoopDetector.check() ?? reasoningLoopDetector.check();
      const decision = turnState.onMultiMessageLoopDetected();
      if (decision === 'nudge' && !signal.aborted && toolCalls.length === 0 && textAccum.trim().length === 0) {
        messages.push(
          createLoopReminderMessage({
            kind: info?.loopKind ?? 'single_message_multi_line',
            evidenceFingerprint: info?.evidenceFingerprint,
          }),
        );
        continue;
      }
      loopBrokeEarly = true;
      break;
    }

    if (toolCalls.length === 0) {
      if (signal.aborted) {
        loopBrokeEarly = true;
        break;
      }
      if (willRetryLength) {
        if (textAccum.trim().length > 0) {
          messages.push({ role: 'assistant', content: textAccum });
          messages.push({ role: 'user', content: LENGTH_CONTINUATION_PROMPT });
        } else {
          messages.push({ role: 'user', content: LENGTH_REASONING_TRUNCATION_PROMPT });
        }
        turnState.recordLengthContinuation();
        skipPerStepCounterReset = true;
        continue;
      }
      const canRetryAfterEmpty =
        !deliveredUserVisibleInTurn ||
        (workAfterLastExplicitDelivery && deliveredVoiceTranscripts.length === 0);
      const suppressedSilentAfterSend =
        sentViaToolInTurn > 0 && isSilentSentinelText(rawStepTextBeforeSuppress, { afterSend: true });
      if (
        !isSilenceAllowedTurn &&
        !suppressedSilentAfterSend &&
        canRetryAfterEmpty &&
        !(sentViaExplicitMessageToolInTurn > 0 && !workAfterLastExplicitDelivery) &&
        !(deliveredVoiceTranscripts.length > 0 && !workAfterLastExplicitDelivery) &&
        turnState.canRetryEmptyResponse(textAccum, false, stepStopReason, signal.aborted)
      ) {
        messages.push({
          role: 'user',
          content: dualBrainEnabled
            ? createFrontdeskEmptyResponseNudgePrompt([...offeredToolNames])
            : EMPTY_RESPONSE_NUDGE_PROMPT,
        });
        turnState.recordEmptyResponseRetry();
        continue;
      }
      // No Phantom Dispatch guardrail: never let the model promise deferred work when zero tools/workers were started.
      if (
        !isSilenceAllowedTurn &&
        !k.isDemoLlmMode() &&
        phantomDispatchRetries === 0 &&
        turnToolNamesUsed.length === 0 &&
        sentViaExplicitMessageToolInTurn === 0 &&
        textAccum.trim().length > 0 &&
        detectPhantomDispatchText(textAccum) &&
        !k.listSubagents(convId).some((s) => s.status === 'running') &&
        !k.backgroundJobs.listJobs(convId).some((j) => j.status === 'running')
      ) {
        phantomDispatchRetries += 1;
        if (textEntryId) {
          k.db.deleteTranscriptEntries(convId, [textEntryId]);
          k.bus.publish(
            'transcript',
            { type: 'removed', agentId: convId, entryIds: [textEntryId] },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          textEntryId = null;
          deliveredUserVisibleInTurn = false;
        }
        messages.push({
          role: 'user',
          content:
            'Reminder: No tool call or background worker has been started yet. Do NOT reply with a promise to check later — actually invoke the needed tool(s) right now (or answer directly if no tool is needed).',
        });
        continue;
      }
      // Catch unbacked "I'll get back to you / 稍后告诉你" promises when no background work is running.
      if (
        !isSilenceAllowedTurn &&
        !k.isDemoLlmMode() &&
        !unbackedPromiseNudged &&
        textAccum.trim().length > 0 &&
        promisesLaterReport(textAccum) &&
        !schedulesFutureWork(turnToolNamesUsed) &&
        !k.listSubagents(convId).some((s) => s.status === 'running') &&
        !k.backgroundJobs.listJobs(convId).some((j) => j.status === 'running')
      ) {
        unbackedPromiseNudged = true;
        messages.push({ role: 'assistant', content: textAccum });
        messages.push({
          role: 'user',
          content: createUnbackedPromiseNudgePrompt({
            dualBrainFrontdesk: dualBrainEnabled,
            offeredToolNames: [...offeredToolNames],
          }),
        });
        continue;
      }
      // Before exiting cleanly, gently nudge verification if code/config edits were not verified.
      if (!isSilenceAllowedTurn) {
        const verifyNudge = verificationTracker.shouldNudgeVerification({
          offeredToolNames,
          remainingSteps: turnState.maxSteps - turnState.stepIndex - 1,
          isDemoLlmMode: k.isDemoLlmMode(),
          skipForVoiceOrCompanion: k.isCompanionOrConciseBot(speaker),
        });
        if (verifyNudge) {
          if (textAccum.trim().length > 0) {
            messages.push({ role: 'assistant', content: textAccum });
          }
          messages.push({ role: 'user', content: verifyNudge });
          continue;
        }
      }
      // If the user steered a follow-up message while this step was running, keep going in the same turn.
      if (steerHandle && k.turnSteer.hasPending(convId)) {
        if (textAccum.trim().length > 0) {
          messages.push({ role: 'assistant', content: textAccum });
        }
        continue;
      }
      loopBrokeEarly = true;
      break;
    }
    if (signal.aborted) {
      loopBrokeEarly = true;
      break;
    }

    if (markedComposing || Boolean(textEntryId)) {
      markedComposing = false;
      k.db.updateAgentFields(convId, { isComposingMessage: false });
      const recAfterText = k.db.getAgentRecord(convId);
      if (recAfterText) {
        k.bus.publish(
          'agent-upserted',
          { agent: k.db.toAgentSummary(recAfterText) },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      }
    }

    turnState.hadToolWork = true;
    for (const tc of toolCalls) {
      turnToolNamesUsed.push(tc.name);
    }
    messages.push({
      role: 'assistant',
      content: textAccum.trim().length > 0 ? textAccum : '',
      toolCalls,
      ...(reasoningAccum ? { reasoning: reasoningAccum } : {}),
      ...(reasoningAccum && lastCandidateOrigin ? { reasoningOrigin: lastCandidateOrigin } : {}),
      ...(thinkingBlocks.length > 0 ? { thinkingBlocks } : {}),
    });

    const visionFrames: Array<{ mimeType: string; base64: string; observationNote?: string }> = [];
    const pendingApprovalMetaById = new Map<
      string,
      {
        cardId: string;
        tc: ToolCall;
        approvalType: string;
        actionSignature: string;
        reason: string;
        expiresAtMs: number;
        now: number;
        blockedEffect?: string;
        actionDescription?: string;
        proposedAllowRule?: string;
        proposedAllowRuleReplaces?: string;
        appliedRules?: AutoReviewAppliedRule[];
      }
    >();

    type ToolOutcomePayload =
      | {
          kind: 'executed';
          tcEntry: TolerantTranscriptEntry;
          execRes: ToolExecutionResult;
        }
      | {
          kind: 'blocked';
          reason: string;
        };

    const journalTurnId = `${requestId}:step-${turnState.stepIndex}`;
    const releaseOrder = recordToolCallOrder(
      toolCalls.map((tc) => ({ toolCallId: tc.id, toolName: tc.name })),
    );
    const toolOutcomeOkById = new Map<string, boolean>();
    const toolOutcomeRawById = new Map<string, Record<string, unknown>>();
    let batchResult: Awaited<ReturnType<typeof executeToolBatch<ToolOutcomePayload>>>;
    try {
      batchResult = await executeToolBatch<ToolOutcomePayload>(toolCalls, {
      maxConcurrency: 8,
      isConcurrentSafe: (tc) => {
        if (!k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId })) return false;
        const pre = k.tools.checkAutoReview(speaker.id, userId, tc.name, tc.arguments, requestId);
        return !pre.required && !pre.blocked;
      },
      executeOne: async (tc) => {
        if (offeredToolNames.has(tc.name) && !activatedSet.has(tc.name) && !offeredTools.some((t) => t.name === tc.name)) {
          k.activateDeferredTools(convId, [tc.name]);
        }
        const doneOrder = await awaitToolCallTurn(tc.id, signal);
        try {
          if (tc.name === 'emit_user_form' || tc.name === 'emit_widget') {
            return { status: 'paused', kind: tc.name === 'emit_widget' ? 'widget' : 'user-form' };
          }

          let review = k.tools.checkAutoReview(speaker.id, userId, tc.name, tc.arguments, requestId);
          let reviewMeta:
            | {
                blockedEffect?: string;
                actionDescription?: string;
                proposedAllowRule?: string;
                proposedAllowRuleReplaces?: string;
                appliedRules?: AutoReviewAppliedRule[];
              }
            | undefined;
          const isReadOnlyBoxGui =
            tc.name === 'box_gui_action' &&
            !Array.isArray(tc.arguments?.actions) &&
            ['screen', 'windows', 'active_window', 'ui_tree'].includes(String(tc.arguments?.action ?? ''));
          if (
            !review.required &&
            !review.blocked &&
            (tc.name === 'box_exec' ||
              tc.name === 'await_shell' ||
              tc.name === 'box_write_file' ||
              tc.name === 'box_edit_file' ||
              (tc.name === 'box_gui_action' && !isReadOnlyBoxGui))
          ) {
            const llmReview = await withToolExecutionTimeoutSuspended(timeoutSuspension, () =>
              classifyAutoReviewAction({
                db: k.db,
                connectors: k.connectors,
                router: k.router,
                agentId: speaker.id,
                userId,
                toolName: tc.name,
                args: tc.arguments,
                cache: k.autoReviewCache,
              }),
            );
            if (llmReview.decision === 'block') {
              review = {
                required: false,
                blocked: true,
                approvalType: 'auto-review-approval',
                actionSignature: '',
                reason: llmReview.reason,
              };
            } else if (llmReview.source === 'heuristic' || llmReview.source === 'llm') {
              review = {
                required: llmReview.decision === 'ask',
                blocked: false,
                approvalType: 'auto-review-approval',
                actionSignature: buildActionSignature(tc.name, tc.arguments),
                reason: llmReview.reason,
              };
              reviewMeta = {
                ...(llmReview.blockedEffect ? { blockedEffect: llmReview.blockedEffect } : {}),
                ...(llmReview.actionDescription ? { actionDescription: llmReview.actionDescription } : {}),
                ...(llmReview.proposedAllowRule ? { proposedAllowRule: llmReview.proposedAllowRule } : {}),
                ...(llmReview.proposedAllowRuleReplaces
                  ? { proposedAllowRuleReplaces: llmReview.proposedAllowRuleReplaces }
                  : {}),
                ...(llmReview.appliedRules && llmReview.appliedRules.length > 0
                  ? { appliedRules: llmReview.appliedRules }
                  : {}),
              };
            }
          }

          if (review.blocked) {
            return {
              status: 'completed',
              outcome: {
                toolCall: tc,
                index: 0,
                result: { kind: 'blocked', reason: review.reason ?? 'Blocked' },
                isError: true,
                classification: 'permission',
              },
            };
          }

          if (review.required) {
            if (!k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId })) {
              await k.toolJournal
                .run({
                  conversationId: convId,
                  turnId: journalTurnId,
                  toolCallId: tc.id,
                  toolName: tc.name,
                  args: tc.arguments,
                  isDeferred: (e) => e instanceof DeferredInteractionPauseError,
                  execute: async () => {
                    throw new DeferredInteractionPauseError({
                      kind: 'approval',
                      pausedToolCallId: tc.id,
                    });
                  },
                })
                .catch(() => undefined);
            }
            const now = Date.now();
            pendingApprovalMetaById.set(tc.id, {
              cardId: `apr-${uuid().slice(0, 12)}`,
              tc,
              approvalType: review.approvalType,
              actionSignature: review.actionSignature,
              reason: review.reason ?? String(tc.arguments.reason ?? ''),
              expiresAtMs: now + APPROVAL_CARD_TTL_MS,
              now,
              ...(reviewMeta ?? {}),
            });
            return { status: 'paused', kind: 'approval' };
          }

          const tcEntry = k.db.appendTranscriptEntry(convId, {
            kind: 'tool-call',
            id: `tc-${uuid().slice(0, 12)}`,
            toolCallId: tc.id,
            name: tc.name,
            input: tc.arguments,
            status: 'running',
            requestId,
            timestampMs: Date.now(),
          });
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: tcEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );

          const toolAbort = new AbortController();
          const onStepAbort = () => {
            if (!toolAbort.signal.aborted) {
              toolAbort.abort(stepAbort.signal.reason);
            }
          };
          if (stepAbort.signal.aborted) {
            onStepAbort();
          } else {
            stepAbort.signal.addEventListener('abort', onStepAbort, { once: true });
          }
          const toolDetail = summarizeToolDetail(tc.name, tc.arguments);
          const semanticLabel = formatSemanticToolStep(tc.name, toolDetail, 'zh', tc.arguments);
          if (steerHandle) {
            k.turnSteer.setActiveTool(convId, steerHandle, {
              toolCallId: tc.id,
              toolName: tc.name,
              detail: toolDetail,
              label: semanticLabel,
              startedAtMs: Date.now(),
              stepIndex: turnState.stepIndex + 1,
              cancel: () => {
                if (toolAbort.signal.aborted) return false;
                toolAbort.abort(new Error('Interrupted by user mid-turn directive'));
                return true;
              },
            });
          }
          const curForProg = k.db.getAgentRecord(convId);
          if (curForProg?.isRunning) {
            const prevAp =
              curForProg.activeProgress && typeof curForProg.activeProgress === 'object'
                ? (curForProg.activeProgress as Record<string, unknown>)
                : {};
            const runningWorkers = (k.db.getLiveWorkersForAgent?.(convId) ?? []).length;
            const runningJobs = (k.db.getLiveBackgroundJobsForAgent?.(convId) ?? []).filter(
              (j) => j.status === 'running',
            ).length;
            const hasBg = runningWorkers + runningJobs > 0;
            const prevKind = typeof prevAp.kind === 'string' ? prevAp.kind : undefined;
            const nextKind =
              prevKind === 'needs_you' || prevKind === 'workers' || prevKind === 'goal'
                ? prevKind
                : hasBg
                  ? 'workers'
                  : 'live_step';
            const GENERIC_TITLES = new Set([
              'Working',
              '处理中',
              '执行操作',
              '执行命令',
              '运行脚本',
              '分析与处理数据',
            ]);
            const prevTitle = typeof prevAp.title === 'string' ? prevAp.title.trim() : '';
            const resolvedTitle =
              (prevAp.goalStatus === 'active' && typeof prevAp.goalObjective === 'string' && prevAp.goalObjective.trim()
                ? summarizeTaskIntent(prevAp.goalObjective, 44) || prevAp.goalObjective.trim()
                : '') ||
              ((prevAp.planStatus === 'planning' || prevAp.planStatus === 'awaiting_approval') &&
                typeof prevAp.planTitle === 'string' &&
                prevAp.planTitle.trim()
                ? prevAp.planTitle.trim()
                : '') ||
              turnTaskIntent ||
              (prevTitle && !GENERIC_TITLES.has(prevTitle) ? prevTitle : '') ||
              semanticLabel;
            const nextAp = {
              ...prevAp,
              phase: prevKind === 'needs_you' ? 'blocked' : 'working',
              kind: nextKind,
              lane: hasBg ? 'hybrid' : 'main',
              runningWorkers,
              ...(runningJobs > 0 ? { runningJobs } : {}),
              title: resolvedTitle,
              currentStep: semanticLabel,
              summary: resolvedTitle || semanticLabel,
              liveStep: {
                stepIndex: turnState.stepIndex + 1,
                toolName: tc.name,
                ...(toolDetail ? { detail: toolDetail } : {}),
                startedAtMs: Date.now(),
              },
            };
            const updatedProg = k.db.updateAgentFields(convId, { activeProgress: nextAp });
            if (updatedProg) {
              k.bus.publish(
                'agent-upserted',
                { agent: k.db.toAgentSummary(updatedProg, false) },
                { ownerUserId: conversation.ownerUserId, agentId: convId },
              );
            }
          }

          let execRes: ToolExecutionResult;
          try {
            if (!k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId })) {
              const jRes = await k.toolJournal.run<ToolExecutionResult>({
                conversationId: convId,
                turnId: journalTurnId,
                toolCallId: tc.id,
                toolName: tc.name,
                args: tc.arguments,
                signal: toolAbort.signal,
                execute: () =>
                  k.tools.execute(speaker.id, userId, tc.name, tc.arguments, {
                    conversationAgentId: convId,
                    requestId,
                    author,
                    hostApproved: true,
                    frontdeskOnly: dualBrainEnabled,
                    signal: toolAbort.signal,
                  }),
              });
              execRes =
                jRes.status === 'unknown'
                  ? toolAbort.signal.aborted && !signal.aborted && !stepAbort.signal.aborted
                    ? {
                        output: {
                          ok: false,
                          cancelledByUserSteer: true,
                          error:
                            'This tool call was interrupted immediately because the user sent a stop/redirect directive. Read the user message next and adjust your approach.',
                        },
                        isError: true,
                      }
                    : {
                        output: {
                          error: jRes.value.message,
                          executionStatus: 'unknown',
                          automaticReplayBlocked: true,
                        },
                        isError: true,
                      }
                  : jRes.value;
            } else {
              const prefetched = toolPrefetcher.take(tc.id);
              execRes = prefetched
                ? await prefetched
                : await k.tools.execute(speaker.id, userId, tc.name, tc.arguments, {
                    conversationAgentId: convId,
                    requestId,
                    author,
                    hostApproved: true,
                    frontdeskOnly: dualBrainEnabled,
                    signal: toolAbort.signal,
                  });
            }
          } catch (err) {
            if (toolAbort.signal.aborted && !signal.aborted && !stepAbort.signal.aborted) {
              execRes = {
                output: {
                  ok: false,
                  cancelledByUserSteer: true,
                  error:
                    'This tool call was interrupted immediately because the user sent a stop/redirect directive. Read the user message next and adjust your approach.',
                },
                isError: true,
              };
            } else if (
              (err instanceof Error && err.name === 'AbortError') ||
              err instanceof DeferredInteractionPauseError
            ) {
              throw err;
            } else {
              execRes = {
                output: {
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                },
                isError: true,
              };
            }
          } finally {
            stepAbort.signal.removeEventListener('abort', onStepAbort);
            if (steerHandle) {
              k.turnSteer.clearActiveTool(convId, steerHandle, tc.id);
            }
          }
          return {
            status: 'completed',
            outcome: {
              toolCall: tc,
              index: 0,
              result: { kind: 'executed', tcEntry, execRes },
              isError: Boolean(execRes.isError),
              classification: execRes.isError ? 'unknown' : 'none',
            },
          };
        } finally {
          doneOrder();
        }
      },
      onOutcome: async (outcome) => {
        const tc = outcome.toolCall;
        if (outcome.result.kind === 'blocked') {
          const tcEntry = k.db.appendTranscriptEntry(convId, {
            kind: 'tool-call',
            id: `tc-${uuid().slice(0, 12)}`,
            toolCallId: tc.id,
            name: tc.name,
            input: tc.arguments,
            status: 'error',
            requestId,
            timestampMs: Date.now(),
          });
          const trEntry = k.db.appendTranscriptEntry(convId, {
            kind: 'tool-result',
            id: `tr-${uuid().slice(0, 12)}`,
            toolCallId: tc.id,
            output: { error: outcome.result.reason },
            isError: true,
            requestId,
            timestampMs: Date.now(),
          });
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: tcEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          k.bus.publish(
            'transcript',
            { type: 'appended', agentId: convId, entry: trEntry },
            { ownerUserId: conversation.ownerUserId, agentId: convId },
          );
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            content: capToolResultContent({ error: outcome.result.reason }),
            isError: true,
          });
          return;
        }

        const { tcEntry, execRes } = outcome.result;
        toolOutcomeOkById.set(tc.id, !execRes.isError);
        if (execRes.output && typeof execRes.output === 'object' && !Array.isArray(execRes.output)) {
          toolOutcomeRawById.set(tc.id, execRes.output as Record<string, unknown>);
        }
        const tcDone = k.db.updateTranscriptEntry(convId, {
          ...tcEntry,
          status: execRes.isError ? 'error' : 'done',
        });
        k.bus.publish(
          'transcript',
          { type: 'updated', agentId: convId, entry: tcDone },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );

        const trEntry = k.db.appendTranscriptEntry(convId, {
          kind: 'tool-result',
          id: `tr-${uuid().slice(0, 12)}`,
          toolCallId: tc.id,
          output: execRes.output as Record<string, unknown>,
          isError: Boolean(execRes.isError),
          requestId,
          timestampMs: Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: trEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        if (turnOpts?.pendingWorkKey) {
          k.pendingWorkLedger.updateTurnProgress(turnOpts.pendingWorkKey, {
            lastActivity: tc.name,
            toolCallCount: turnToolNamesUsed.length,
          });
        }

        await k.publishToolArtifacts(convId, conversation.ownerUserId, requestId, execRes, author);
        if (
          !execRes.isError &&
          (tc.name === 'SendToUser' ||
            tc.name === 'SendVoiceNote' ||
            tc.name === 'send_voice_note' ||
            tc.name === 'CallUser' ||
            tc.name === 'call_user' ||
            tc.name === 'EndVoiceCall' ||
            tc.name === 'end_voice_call' ||
            tc.name === 'GenerateImage' ||
            tc.name === 'GenerateVideo' ||
            tc.name === 'render_pdf' ||
            tc.name === 'render_card' ||
            tc.name === 'send_file' ||
            tc.name === 'box_send_file' ||
            tc.name === 'ReactToMessage' ||
            tc.name === 'react_to_message' ||
            tc.name === 'add_reaction' ||
            Boolean(execRes.renderedCard) ||
            Boolean(execRes.voiceAttachment) ||
            Boolean(execRes.imageAttachment) ||
            Boolean(execRes.videoAttachment))
        ) {
          sentViaToolInTurn += 1;
          deliveredUserVisibleInTurn = true;
          if (tc.name !== 'ReactToMessage' && tc.name !== 'react_to_message' && tc.name !== 'add_reaction') {
            lastUserVisibleAtMs = Date.now();
            stepsSinceLastUserVisible = 0;
          }
        }

        const collectedVision = k.collectVisionFrames(execRes);
        if (collectedVision.length > 0) {
          visionFrames.push(...collectedVision);
        }

        const cappedLiveToolOut = capToolResultContent(execRes.output, {
          spillStore: k.toolSpills,
          agentId: convId,
          toolName: tc.name,
        });
        if (
          !execRes.isError &&
          (tc.name === 'ManagePlugin' ||
            tc.name === 'request_connector_auth' ||
            tc.name === 'CreateAgent' ||
            tc.name === 'DeleteAgent' ||
            tc.name === 'UpdateAgent' ||
            tc.name === 'UpdateProfile')
        ) {
          cachedToolsByVision.clear();
        }
        k.workingState.observeToolOutcome(convId, tc.name, tc.arguments, Boolean(execRes.isError), execRes.output);
        verificationTracker.recordToolCall(tc.name, tc.arguments, Boolean(execRes.isError));
        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: cappedLiveToolOut,
          isError: execRes.isError,
        });
      },
      });
    } finally {
      toolPrefetcher.discardAll();
      for (const tc of toolCalls) releaseOrder(tc.id);
    }

    if (batchResult.paused) {
      const tc = batchResult.pausedToolCall;
      if (batchResult.kind === 'widget' || batchResult.kind === 'user-form') {
        const isWidget = batchResult.kind === 'widget';
        const options = normalizeCardOptions(tc.arguments.options);
        const steps = normalizeCardSteps(tc.arguments.steps);
        const routeCardToMemberDm = isGroup && speaker.id !== convId && tc.arguments.privateToMember === true;
        const cardTargetId = routeCardToMemberDm ? speaker.id : convId;
        const groupMeta = isGroup ? { groupRoomId: convId, groupRoomName: conversation.name } : {};
        const cardEntry = k.db.appendTranscriptEntry(cardTargetId, {
          kind: 'send-message',
          id: `card-${uuid().slice(0, 12)}`,
          streaming: false,
          requestId,
          ...(regeneratedFromEntryId && !routeCardToMemberDm ? { regeneratedFromEntryId } : {}),
          ...(author && !routeCardToMemberDm ? { author } : {}),
          message: isWidget
            ? {
                type: 'widget',
                widget: {
                  requestId: tc.id,
                  prompt: String(tc.arguments.prompt ?? 'Select an option'),
                  ...(typeof tc.arguments.helpText === 'string' && tc.arguments.helpText ? { helpText: tc.arguments.helpText } : {}),
                  ...(typeof tc.arguments.description === 'string' && tc.arguments.description ? { description: tc.arguments.description } : {}),
                  ...(typeof tc.arguments.multiSelect === 'boolean' ? { multiSelect: tc.arguments.multiSelect } : {}),
                  ...(typeof tc.arguments.allowCustom === 'boolean' ? { allowCustom: tc.arguments.allowCustom } : {}),
                  options,
                  ...(steps ? { steps } : {}),
                  ...groupMeta,
                },
              }
            : {
                type: 'user-form',
                title: String(tc.arguments.title ?? 'Form'),
                form: {
                  requestId: tc.id,
                  title: String(tc.arguments.title ?? 'Form'),
                  description: String(tc.arguments.description ?? ''),
                  prompt: String(tc.arguments.prompt ?? 'Complete this form'),
                  ...(typeof tc.arguments.helpText === 'string' && tc.arguments.helpText ? { helpText: tc.arguments.helpText } : {}),
                  ...(typeof tc.arguments.multiSelect === 'boolean' ? { multiSelect: tc.arguments.multiSelect } : {}),
                  ...(typeof tc.arguments.allowCustom === 'boolean' ? { allowCustom: tc.arguments.allowCustom } : {}),
                  fields: Array.isArray(tc.arguments.fields) ? tc.arguments.fields : [],
                  ...(options.length > 0 ? { options } : {}),
                  ...(steps ? { steps } : {}),
                  ...groupMeta,
                },
              },
          formResolution: null,
          respondedValue: null,
          widgetDismissed: false,
          timestampMs: Date.now(),
        });
        if (batchResult.remainingToolCalls.length > 0 && cardEntry.id) {
          const parked = buildPendingToolBatch({
            requestId,
            speakerId: speaker.id,
            userId,
            pausedToolCallId: tc.id,
            remainingToolCalls: batchResult.remainingToolCalls,
            startIndex: batchResult.pausedIndex + 1,
          });
          k.pendingBatches.park(cardTargetId, cardEntry.id, parked);
        }
        // When DM-routed from a group chat, wait on the member DM without locking the shared group room.
        k.db.updateAgentFields(cardTargetId, {
          awaitingUserResponse: { kind: isWidget ? 'widget' : 'user-form', entryId: cardEntry.id },
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: cardTargetId, entry: cardEntry },
          { ownerUserId: conversation.ownerUserId, agentId: cardTargetId },
        );
      } else if (batchResult.kind === 'approval' && pendingApprovalMetaById.has(batchResult.pausedToolCall.id)) {
        const meta = pendingApprovalMetaById.get(batchResult.pausedToolCall.id)!;
        const parkedBatch =
          batchResult.remainingToolCalls.length > 0
            ? buildPendingToolBatch({
                requestId,
                speakerId: speaker.id,
                userId,
                pausedToolCallId: meta.tc.id,
                remainingToolCalls: batchResult.remainingToolCalls,
                startIndex: batchResult.pausedIndex + 1,
              })
            : null;
        k.emitApprovalRequest({
          conv: conversation,
          speaker,
          userId,
          requestId,
          journalTurnId,
          tc: meta.tc,
          review: {
            approvalType: meta.approvalType,
            actionSignature: meta.actionSignature,
            reason: meta.reason,
            ...(meta.blockedEffect ? { blockedEffect: meta.blockedEffect } : {}),
            ...(meta.actionDescription ? { actionDescription: meta.actionDescription } : {}),
            ...(meta.proposedAllowRule ? { proposedAllowRule: meta.proposedAllowRule } : {}),
            ...(meta.proposedAllowRuleReplaces
              ? { proposedAllowRuleReplaces: meta.proposedAllowRuleReplaces }
              : {}),
            ...(meta.appliedRules && meta.appliedRules.length > 0
              ? { appliedRules: meta.appliedRules }
              : {}),
          },
          cardId: meta.cardId,
          now: meta.now,
          expiresAtMs: meta.expiresAtMs,
          ...(author ? { author } : {}),
          ...(regeneratedFromEntryId ? { regeneratedFromEntryId } : {}),
          parkedBatch,
        });
      }
      loopBrokeEarly = true;
      break;
    }

    // Track explicit message delivery vs. subsequent substantive tool work in deterministic toolCalls order.
    for (const tc of toolCalls) {
      const ok = toolOutcomeOkById.get(tc.id) === true;
      if (ok && (tc.name === 'SendVoiceNote' || tc.name === 'send_voice_note')) {
        const spoken = normalizeDeliveredTextForDedupe(String(tc.arguments.text ?? ''));
        if (spoken) deliveredVoiceTranscripts.push(spoken);
      }
      if (ok && EXPLICIT_MESSAGE_DELIVERY_TOOLS.has(tc.name)) {
        sentViaExplicitMessageToolInTurn += 1;
        workAfterLastExplicitDelivery = false;
        if (tc.name === 'SendToUser') {
          const norm = normalizeDeliveredTextForDedupe(
            stripThinkTagBlocks(String(tc.arguments.content ?? tc.arguments.message ?? '')),
          );
          if (norm) deliveredViaSendToUserTexts.push(norm);
          if (tc.arguments.end_turn === true) {
            endTurnAfterToolBatch = true;
          }
        }
      } else if (!NON_SUBSTANTIVE_BOOKKEEPING_TOOLS.has(tc.name)) {
        workAfterLastExplicitDelivery = true;
        endTurnAfterToolBatch = false;
      }
    }

    if (!k.isDemoLlmMode()) {
      explorationTracker.recordToolStep(toolCalls.map((tc) => tc.name));
      const convergenceReminder = explorationTracker.maybeGetConvergenceReminder();
      if (convergenceReminder) {
        messages.push({ role: 'user', content: convergenceReminder });
      }
    }

    if (
      endTurnAfterToolBatch &&
      !workAfterLastExplicitDelivery &&
      !signal.aborted &&
      !(steerHandle && k.turnSteer.hasPending(convId))
    ) {
      loopBrokeEarly = true;
      break;
    }

    if (dualBrainEnabled && !signal.aborted && !(steerHandle && k.turnSteer.hasPending(convId))) {
      const hasAsyncDispatchInBatch = toolCalls.some((tc) => {
        if (toolOutcomeOkById.get(tc.id) !== true) return false;
        const out = toolOutcomeRawById.get(tc.id);
        if (tc.name === 'DispatchWorkerTask') return out?.status === 'running';
        if (tc.name === 'MessageWorker') {
          return out?.background === true || (out?.mode === 'steered' && out?.outcome === undefined);
        }
        return false;
      });
      const allToolsFrontdeskFinalizable = toolCalls.every(
        (tc) =>
          toolOutcomeOkById.get(tc.id) === true &&
          (FRONTDESK_ASYNC_DISPATCH_TOOLS.has(tc.name) ||
            EXPLICIT_MESSAGE_DELIVERY_TOOLS.has(tc.name) ||
            NON_SUBSTANTIVE_BOOKKEEPING_TOOLS.has(tc.name)),
      );
      const userAlreadySawVisibleReply = textAccum.trim().length > 0 || sentViaExplicitMessageToolInTurn > 0;
      if (hasAsyncDispatchInBatch && allToolsFrontdeskFinalizable && userAlreadySawVisibleReply) {
        loopBrokeEarly = true;
        break;
      }
    }

    // Append screenshot visual observation ONLY after ALL role:'tool' messages of this batch
    // so OpenAI/Anthropic strict tool_use -> tool_result adjacency is preserved.
    if (visionFrames.length > 0) {
      messages.push(k.buildVisionObservationMessage(visionFrames));
      lastStepWasCuaVisual = toolCalls.some(
        (tc) =>
          isAnyComputerControlToolName(tc.name) ||
          tc.name === 'box_screenshot' ||
          tc.name === 'box_gui_action',
      );
    } else {
      lastStepWasCuaVisual = false;
    }

    // Recover from hallucinated/unoffered tool calls ONLY after all role:'tool' results
    // (and any vision observation) so strict tool_use -> tool_result adjacency is preserved.
    const unofferedCalls: string[] = [];
    for (const outcome of batchResult.outcomes) {
      if (outcome.result.kind !== 'executed') continue;
      if (offeredToolNames.has(outcome.toolCall.name)) continue;
      const execOut = outcome.result.execRes.output;
      const errText =
        typeof execOut === 'string'
          ? execOut
          : execOut && typeof execOut === 'object' && 'error' in execOut
            ? String((execOut as { error?: unknown }).error ?? '')
            : '';
      if (outcome.result.execRes.isError && /unknown tool:/i.test(errText)) {
        unofferedCalls.push(outcome.toolCall.name);
      }
    }
    if (unofferedCalls.length > 0 && turnState.canRetryUnofferedTools()) {
      turnState.recordUnofferedToolRetry();
      messages.push(createUnofferedToolCallsReminder(unofferedCalls, [...offeredToolNames]));
    }

    // Stepped non-blocking repeat-tool advisory reminders (3, 5) with hard break at 8.
    let repeatHardBreak = false;
    for (const tc of toolCalls) {
      const rep = repeatTracker.observe(tc.name, tc.arguments);
      if (rep.reminder) {
        messages.push({ role: 'user', content: rep.reminder });
      }
      if (rep.shouldBreak) {
        repeatHardBreak = true;
        break;
      }
    }
    if (repeatHardBreak) {
      const stopEntry = k.db.appendTranscriptEntry(convId, {
        kind: 'send-message',
        id: `reply-${uuid().slice(0, 12)}`,
        streaming: false,
        requestId,
        ...(author ? { author } : {}),
        message: {
          type: 'text',
          content:
            'Stopped repeating the exact same tool call 8 times without making progress. Please let me know how you would like to proceed.',
        },
        timestampMs: Date.now(),
      });
      k.bus.publish(
        'transcript',
        { type: 'appended', agentId: convId, entry: stopEntry },
        { ownerUserId: conversation.ownerUserId, agentId: convId },
      );
      loopBrokeEarly = true;
      break;
    }

    // Multi-message tool-call loop detection (with f998b54 noProgress semantics).
    const loopCheck = checkForAgentMessageLooping({
      currentMessages: messages,
      isToolCall: true,
      minRepetitions: 3,
      shouldOnlyCheckToolArgs: true,
    });
    let semanticLoopTriggered = false;
    if (
      !loopCheck.loopDetected &&
      turnState.stepIndex >= 6 &&
      turnState.stepIndex % 3 === 0 &&
      !k.isDemoLlmMode()
    ) {
      const loopGate = await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null);
      if (loopGate && loopGate.provider.kind !== 'openai-moderation') {
        const recentSteps = messages
          .filter((m) => m.role === 'assistant' || m.role === 'tool')
          .slice(-6)
          .map((m) => {
            if (m.role === 'tool') {
              return `tool(${m.name || 'result'}): ${String(m.content ?? '').slice(0, 300)}`;
            }
            const tc = (m.toolCalls ?? []).map((c) => `${c.name}(${JSON.stringify(c.arguments ?? {}).slice(0, 120)})`).join(', ');
            return `assistant: ${String(m.content ?? '').slice(0, 180)}${tc ? ` [calls: ${tc}]` : ''}`;
          });
        const sem = await decideSemanticLoopProgress(loopGate.provider, { recentSteps, signal });
        k.router.recordDecisionLog({
          agentId: convId,
          scenario: 'semanticLoop',
          providerId: loopGate.providerId,
          model: loopGate.model,
          ok: sem.decision !== null,
          label: sem.decision,
          ...(sem.latencyMs !== undefined ? { latencyMs: sem.latencyMs } : {}),
        });
        semanticLoopTriggered = sem.decision === 'STUCK_LOOP';
      }
    }
    if (loopCheck.loopDetected || semanticLoopTriggered) {
      const action = turnState.onMultiMessageLoopDetected();
      if (action === 'nudge') {
        messages.push(
          createLoopReminderMessage({
            kind: loopCheck.loopDetected ? loopCheck.loopKind : 'multi_message',
            evidenceFingerprint: loopCheck.loopDetected ? loopCheck.evidenceFingerprint : undefined,
          }),
        );
      } else {
        const stopIsZh = /[\u4e00-\u9fff]/.test(lastUserPromptText);
        const stopEntry = k.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: `reply-${uuid().slice(0, 12)}`,
          streaming: false,
          requestId,
          ...(author ? { author } : {}),
          message: {
            type: 'text',
            content: stopIsZh
              ? '刚才这步反复重试都没有新进展，我先停下来了。你可以告诉我换个方式处理，或者直接说接下来怎么做。'
              : 'Stopped repeating the same tool calls without making progress. Please let me know how you would like to proceed.',
          },
          timestampMs: Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: stopEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
        loopBrokeEarly = true;
        break;
      }
    }

    stepsSinceLastUserVisible += 1;

    // Gentle mid-turn progress nudge for slow or long-running tool chains with nothing user-visible yet.
    if (
      !midTurnAckNudged &&
      !deliveredUserVisibleInTurn &&
      !turnOpts?.isOnboarding &&
      !turnOpts?.hiddenPrompt &&
      turnOpts?.role !== 'automation' &&
      !k.isDemoLlmMode() &&
      (Date.now() - turnStartMs >= 1500 ||
        turnState.stepIndex >= 1 ||
        toolCalls.some((tc) => isLongTaskToolName(tc.name)))
    ) {
      midTurnAckNudged = true;
      lastUserVisibleAtMs = Date.now();
      stepsSinceLastUserVisible = 0;
      messages.push({
        role: 'user',
        content:
          '<system_reminder>You started a longer task without any user-visible reply yet. If more steps remain, immediately write one crisp, natural kickoff sentence telling the user what you are doing right now while continuing; if you already have the answer, deliver it directly.</system_reminder>',
      });
    } else if (
      deliveredUserVisibleInTurn &&
      !isSilenceAllowedTurn &&
      !turnOpts?.isOnboarding &&
      !turnOpts?.hiddenPrompt &&
      turnOpts?.role !== 'automation' &&
      !k.isDemoLlmMode() &&
      periodicProgressNudges < 4 &&
      (Date.now() - lastUserVisibleAtMs >= 60_000 || stepsSinceLastUserVisible >= 10)
    ) {
      periodicProgressNudges += 1;
      lastUserVisibleAtMs = Date.now();
      stepsSinceLastUserVisible = 0;
      messages.push({
        role: 'user',
        content:
          '<system_reminder>Periodic progress update: this task has been running for a while without a fresh update to the user. In your next response, include one crisp sentence summarizing what you completed and what you are doing next while continuing the work.</system_reminder>',
      });
    }

    const remainingSteps = turnState.maxSteps - turnState.stepIndex - 1;
    if (
      !stepBudgetWarningInjected &&
      turnState.maxSteps >= 6 &&
      !turnOpts?.isOnboarding &&
      remainingSteps > 0 &&
      remainingSteps <= 5
    ) {
      stepBudgetWarningInjected = true;
      messages.push({
        role: 'user',
        content: createStepBudgetWarningReminder(remainingSteps, turnState.maxSteps),
      });
    }

    // Best-effort speculative background summarization once context crosses 85% threshold.
    if (!k.isDemoLlmMode()) {
      const thresholdTokens =
        (activeCandidate as { summaryThresholdTokens?: number } | undefined)?.summaryThresholdTokens ??
        Math.floor((activeCandidate?.contextWindowTokens ?? 128_000) * 0.75);
      if (pruned.estimatedTokens >= Math.floor(thresholdTokens * 0.85)) {
        const activeAll = k.db.getTranscriptTail(convId, undefined, 2000).entries.filter(
          (e) => !(e as { branched?: boolean }).branched,
        );
        const bgArchive = activeAll.length > 16 ? activeAll.slice(0, activeAll.length - 16) : activeAll;
        const bgEntries = bgArchive as unknown as SummarizableEntry[];
        k.summarizer.maybeStartBackgroundSummarization({
          agentId: convId,
          entries: bgEntries,
          estimatedTokens: pruned.estimatedTokens,
          summaryThresholdTokens: thresholdTokens,
          warmPrefix: k.buildWarmCompactionPrefix(convId),
          streamSummaryFn: (p) => k.streamSummaryText(p),
        });
      }
    }
    lastStepExecutedToolCalls = toolCalls.length > 0;
    void lastCandidateInfo;
  }

  const hitMaxSteps = !loopBrokeEarly && !signal.aborted && lastStepExecutedToolCalls;
  if (
    hitMaxSteps &&
    !turnOpts?.isOnboarding &&
    !signal.aborted &&
    !k.pendingWorkLedger.shuttingDown &&
    k.isAgentAlive(convId)
  ) {
    let wrapUpText = '';
    try {
      const wrapUp = await k.runMaxStepsWrapUp({
        speaker,
        conversation,
        userId,
        requestId,
        messages,
        signal,
        streamingRepliesEnabled,
        scenario,
        routeSnapshot,
        author,
        regeneratedFromEntryId,
        maxSteps: turnState.maxSteps,
      });
      agg.input += wrapUp.usage.input;
      agg.output += wrapUp.usage.output;
      agg.cacheRead = (agg.cacheRead ?? 0) + (wrapUp.usage.cacheRead ?? 0);
      agg.cacheWrite = (agg.cacheWrite ?? 0) + (wrapUp.usage.cacheWrite ?? 0);
      agg.reasoning = (agg.reasoning ?? 0) + (wrapUp.usage.reasoning ?? 0);
      wrapUpText = wrapUp.text;
    } catch (wrapErr) {
      const aborted = wrapErr instanceof Error && wrapErr.name === 'AbortError';
      if (!aborted && !signal.aborted) {
        console.error(
          `[rokbot-host] max-steps wrap-up failed for ${convId}:`,
          wrapErr instanceof Error ? wrapErr.message : wrapErr,
        );
      }
    }
    if (!wrapUpText && !signal.aborted && k.isAgentAlive(convId)) {
      try {
        const fallbackEntry = k.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: `reply-${uuid().slice(0, 12)}`,
          streaming: false,
          requestId,
          ...(author ? { author } : {}),
          message: { type: 'text', content: createMaxStepsFallbackNotice(turnState.maxSteps) },
          timestampMs: Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: fallbackEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      } catch (fallbackErr) {
        if (!isAgentGoneForeignKeyError(fallbackErr) || k.isAgentAlive(convId)) {
          console.error(
            `[rokbot-host] failed to append max-steps fallback notice for ${convId}:`,
            fallbackErr instanceof Error ? fallbackErr.message : fallbackErr,
          );
        }
      }
    }
  }
  } finally {
    const obs = k.lastObservedContext.get(convId);
    if (obs && obs.inFlight) {
      k.lastObservedContext.set(convId, { ...obs, inFlight: false });
    }
    if (k.db.db.open && k.isAgentAlive(convId)) {
      try {
        k.db.recomputeActiveProgress(convId);
      } catch {
        // non-fatal during shutdown
      }
    }
    if (steerHandle) {
      const leftover = k.turnSteer.unregisterTurn(convId, steerHandle);
      if (leftover.length > 0 && !signal.aborted && !k.pendingWorkLedger.shuttingDown && k.db.db.open) {
        const unpersisted = leftover
          .filter((s) => !s.entryId)
          .map((s) => s.text)
          .join('\n\n');
        const combined = leftover.map((s) => s.text).join('\n\n');
        k.enqueueTurn(convId, () =>
          k.executeTurn(
            convId,
            userId,
            combined,
            undefined,
            unpersisted ? { hiddenPrompt: unpersisted } : undefined,
          ),
        );
      }
    }
  }

  if (!signal.aborted && !k.pendingWorkLedger.shuttingDown && k.db.db.open && k.isAgentAlive(convId)) {
    const currentRecForPost = k.db.getAgentRecord(convId);
    // Track idle compaction activity & run memory consolidation asynchronously after reply delivery
    const estAfterTurn = estimateChatMessagesSize(messages).tokens;
    k.idleCompaction.markActivity(convId, estAfterTurn);
    if (!isHiddenTurn && lastUserPromptText.trim()) {
      const snapshotPrompt = lastUserPromptText;
      const convRec = k.db.getAgentRecord(convId);
      const isCron = Boolean(turnOpts?.role === 'automation');
      const assistantPreview = k.getLatestVisibleNonVoiceReplyPreview(convId, 2000) ?? '';
      setImmediate(() => {
        if (!k.db.db.open || k.pendingWorkLedger.shuttingDown || !k.isAgentAlive(convId)) return;
        try {
          k.memoryExtractor.noteTurnCompleted({
            agentId: convId,
            userId,
            isCronTurn: isCron,
            isGroupChat: Boolean(convRec?.isGroup),
            userText: snapshotPrompt,
          });
        } catch {
          // non-fatal
        }
        if (!isCron) {
          void k.memoryManager
            .syncTurnExternal({
              agentId: convId,
              userId,
              userText: snapshotPrompt,
              assistantText: assistantPreview,
              isGroup: Boolean(convRec?.isGroup),
            })
            .catch(() => {});
        }
      });
    }
    // Same-session Goal Loop autonomous round driver with circuit breakers
    const activeGoal = k.db.getAgentGoal(convId);
    if (
      activeGoal &&
      activeGoal.status === 'active' &&
      activeGoal.mode === 'same_session' &&
      !currentRecForPost?.awaitingUserResponse
    ) {
      const replyPreview = k.getLatestVisibleNonVoiceReplyPreview(convId, 4000) ?? '';
      const marker = parseGoalStatusMarker(replyPreview);
      const progressFp = k.workingState.computeProgressFingerprint(convId);
      const roundTokens =
        agg.input + agg.output + (agg.cacheRead ?? 0) + (agg.cacheWrite ?? 0) + (agg.reasoning ?? 0);
      const decision = evaluateCircuitBreaker(activeGoal, {
        completed: marker.completed,
        blocked: marker.blocked,
        blockReason: marker.blockReason,
        tokensDelta: roundTokens,
        progressFingerprint: progressFp,
        handoff: replyPreview.slice(0, 1200),
      });
      const nextGoal = k.db.upsertAgentGoal({
        ...activeGoal,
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
        lastProgressFingerprint: progressFp,
        lastHandoff: replyPreview.slice(0, 1200),
        blockCode: decision.blockCode ?? null,
        blockReason: decision.blockReason ?? null,
        version: activeGoal.version + 1,
        updatedAtMs: Date.now(),
      });
      if (decision.action === 'continue') {
        k.scheduleGoalRound(convId, userId, nextGoal.version);
      } else if (decision.action === 'block') {
        k.cancelScheduledGoalRound(convId);
        const blockEntry = k.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: `goal-blk-${uuid().slice(0, 10)}`,
          streaming: false,
          message: {
            type: 'text',
            content: `Goal paused (${decision.blockCode ?? 'BLOCKED'}): ${decision.blockReason ?? 'Stopped by circuit breaker.'}`,
          },
          timestampMs: Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: blockEntry },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      } else {
        k.cancelScheduledGoalRound(convId);
      }
    }
  }

  if (!signal.aborted && !loopBrokeEarly && k.isAgentAlive(convId)) {
    const dispatchEntry = k.voiceDispatchedAgents.get(convId);
    if (dispatchEntry) {
      const currentRec = k.db.getAgentRecord(convId);
      if (!currentRec?.awaitingUserResponse) {
        k.voiceDispatchedAgents.delete(convId);
        if (Date.now() - dispatchEntry.atMs <= 15 * 60_000) {
          const summary = k.getLatestVisibleNonVoiceReplyPreview(convId) || dispatchEntry.task.slice(0, 160);
          try {
            k.onVoiceMainThreadNotice?.({
              agentId: convId,
              userId,
              kind: 'task-completed',
              summary,
            });
          } catch {
            // non-fatal voice notice
          }
        }
      }
    }
  }

  return agg;
}
