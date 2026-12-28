import path from 'node:path';
import type { ScenarioKey } from '@rokbot/protocol';
import { uuid } from '../../util/ids.js';
import { classifyAutoReviewAction, type AutoReviewAppliedRule } from '../auto-review.js';
import { computeUsageCostUsd } from '../model-pricing.js';
import { compactMessagesInPlaceForOverflow } from '../compaction.js';
import { pruneHistoricalToolResults, pruneToolMessagesForWindow } from '../context-pruning.js';
import { checkForAgentMessageLooping, createLoopReminderMessage, createMaxStepsWrapUpPrompt, createSubagentMaxStepsFallbackText, classifyWorkerToolDomain, createIsolatedWorktree, estimateChatMessagesSize, BROWSER_USE_SPECIALIST_TOOLS, COMPUTER_USE_SPECIALIST_TOOLS, executeToolBatch, filterToolsForWorkerDomain, formatSemanticToolStep, optimizeMessageImages, partitionDeferredTools, REBUILD_MAX_STALE_IMAGES, REBUILD_MIN_SAVED_TOKENS, rebuildPaysOff, StreamingToolPrefetcher, summarizeToolDetail, UNCACHED_REBUILD_MIN_SAVED_TOKENS, summarizeWorktreeDiff, TurnStateHandle, type SubagentRecord, type WorktreeInfo } from '../engine/index.js';
import { buildByteExactForkMessages, verifyForkPrefixParity } from '../engine/fork-prefix.js';
import type { PromptRole } from '../prompt-assembler.js';
import { isInputTokenLimitError } from '../providers/index.js';
import { ThinkTagSplitter } from '../providers/think-tag-filter.js';
import type { ChatMessage, ToolCall, ToolSpec } from '../providers/types.js';
import { buildActionSignature, type ToolExecutionResult } from '../tools.js';
import type { AgentKernel } from '../kernel.js';
import { stablePrefixMessageDigest, MAX_CONCURRENT_SUBAGENTS_PER_PARENT, capToolResultContent, type SentPrefixState } from './helpers.js';

export function executeSubagentLoop(k: AgentKernel, params: {
    parentAgentId: string;
    conversationAgentId: string;
    userId: string;
    prompt: string;
    subagentType: PromptRole;
    maxSteps?: number;
    background: boolean;
    wakeParent?: boolean;
    fork?: boolean;
    worktree?: boolean;
    bubbleApprovals?: boolean;
    resumeSessionId?: string;
    resumeMessages?: ChatMessage[];
    existingWorktree?: WorktreeInfo;
    pinnedModelOverride?: string;
    maxTokenBudget?: number;
    timeoutMs?: number;
    origin?: 'chat' | 'voice';
    voiceCallId?: string;
    initialImages?: Array<{ mimeType: string; base64: string }>;
  }): {
    record: SubagentRecord;
    promise: Promise<{
      ok: boolean;
      result: string;
      error?: string;
      subagentId: string;
      tokensUsed?: number;
      worktreePath?: string;
      worktreeBranch?: string;
      changedFiles?: string[];
      diffStat?: string;
    }>;
  } {
  const speaker = k.db.getAgentRecord(params.parentAgentId) ?? k.db.getAgentRecord(params.conversationAgentId);
  if (!speaker) {
    const missingId = `sub-missing-${uuid().slice(0, 8)}`;
    const fallbackRec: SubagentRecord = {
      id: missingId,
      parentAgentId: params.parentAgentId,
      conversationAgentId: params.conversationAgentId,
      subagentType: params.subagentType,
      prompt: params.prompt,
      status: 'error',
      startedAtMs: Date.now(),
      endedAtMs: Date.now(),
      stepsCompleted: 0,
      error: `unknown agent: ${params.parentAgentId}`,
      background: params.background,
    };
    return {
      record: fallbackRec,
      promise: Promise.resolve({
        ok: false,
        result: '',
        error: fallbackRec.error,
        subagentId: missingId,
      }),
    };
  }

  if (
    !params.resumeSessionId &&
    k.subagents.listRunningSubagents(params.parentAgentId).length >= MAX_CONCURRENT_SUBAGENTS_PER_PARENT
  ) {
    const limitId = `sub-limit-${uuid().slice(0, 8)}`;
    const limitErr = `Concurrent subagent limit reached (${MAX_CONCURRENT_SUBAGENTS_PER_PARENT} running for this agent). Wait for an active subagent to finish first.`;
    const limitRec: SubagentRecord = {
      id: limitId,
      parentAgentId: params.parentAgentId,
      conversationAgentId: params.conversationAgentId,
      subagentType: params.subagentType,
      prompt: params.prompt,
      status: 'error',
      startedAtMs: Date.now(),
      endedAtMs: Date.now(),
      stepsCompleted: 0,
      error: limitErr,
      background: params.background,
    };
    return {
      record: limitRec,
      promise: Promise.resolve({
        ok: false,
        result: '',
        error: limitErr,
        subagentId: limitId,
      }),
    };
  }

  const conv = k.db.getAgentRecord(params.conversationAgentId) ?? speaker;
  const isFork = params.fork === true;
  const configuredCuaRoute = k.db.getModelConfigRow().config.scenarioRoutes?.computerUse;
  const subScenario: ScenarioKey | undefined = isFork
    ? undefined
    : params.subagentType === 'computerUse' && configuredCuaRoute?.profileId
      ? 'computerUse'
      : 'subagent';
  let routeSnapshot = k.router.snapshotRoute(speaker.id, subScenario);
  let subCandidate = k.router.resolveCandidates(speaker.id, subScenario, routeSnapshot)[0];
  const cachedForkParent = isFork ? k.getSentPrefixState(`${conv.id}:${speaker.id}:chat`) : null;
  let pinnedModel =
    params.pinnedModelOverride ?? (isFork && cachedForkParent?.model ? cachedForkParent.model : subCandidate?.model);
  const computeSubFastEffortOverride = (cand: typeof subCandidate): string | undefined => {
    if (isFork) return undefined;
    if (params.subagentType !== 'computerUse' || process.env.ROKBOT_CUA_FAST_EFFORT === '0') return undefined;
    if (subScenario === 'computerUse' && configuredCuaRoute?.effort && configuredCuaRoute.effort !== 'default') {
      return undefined;
    }
    const curEffort = String(cand?.effort ?? '').toLowerCase();
    // Respect explicit user-selected effort (e.g. medium/high/xhigh/max/ultra/persistent) unless force-overridden.
    if (
      process.env.ROKBOT_CUA_FAST_EFFORT !== 'force' &&
      curEffort !== '' &&
      curEffort !== 'default' &&
      curEffort !== 'auto'
    ) {
      return undefined;
    }
    if (curEffort === 'none' || curEffort === 'minimal' || curEffort === 'low') return undefined;
    if (cand?.efforts?.includes('low')) return 'low';
    return undefined;
  };
  let subFastEffortOverride: string | undefined = computeSubFastEffortOverride(subCandidate);
  const excludedTools = new Set([
    'Task',
    'spawn_subagent',
    'await_subagent',
    'steer_subagent',
    'stop_subagent',
    'DispatchWorkerTask',
    'MessageWorker',
    'CancelWorker',
    'emit_widget',
    'emit_user_form',
    'RunRalphLoop',
  ]);
  const worktreePathArgs = new Set([
    'box_exec',
    'await_shell',
    'box_read_file',
    'box_write_file',
    'box_edit_file',
    'box_list_files',
    'box_mkdir',
    'box_glob',
    'box_grep',
  ]);

  let subToolCount = 0;
  let totalSubTokens = 0;
  let subStepsCompleted = 0;
  const subStartedAtMs = Date.now();
  let activeWorktree: WorktreeInfo | undefined = params.existingWorktree;
  let worktreeDiff: { changedFiles: string[]; diffStat: string } | undefined;

  const persistSession = (
    subId: string,
    startedAtMs: number,
    status: string,
    msgs: ChatMessage[],
    stepsCompleted: number,
    extra?: { result?: string; error?: string; endedAtMs?: number },
  ) => {
    if (!k.db.db.open) return;
    try {
      const persistedMsgs = msgs.length > 160 ? [msgs[0]!, ...msgs.slice(-159)] : msgs;
      k.db.upsertSubagentSession({
        id: subId,
        parentAgentId: params.parentAgentId,
        conversationAgentId: conv.id,
        subagentType: params.subagentType,
        prompt: params.prompt,
        status,
        ...(pinnedModel ? { model: pinnedModel } : {}),
        messagesJson: JSON.stringify(persistedMsgs),
        ...(extra?.result !== undefined ? { result: extra.result.slice(0, 64_000) } : {}),
        ...(extra?.error !== undefined ? { error: extra.error.slice(0, 4_000) } : {}),
        stepsCompleted,
        tokensUsed: totalSubTokens,
        ...(activeWorktree
          ? {
              worktreePath: activeWorktree.worktreePath,
              worktreeBranch: activeWorktree.branch,
              baseCommit: activeWorktree.baseCommit,
            }
          : {}),
        background: params.background,
        startedAtMs,
        ...(extra?.endedAtMs !== undefined ? { endedAtMs: extra.endedAtMs } : {}),
      });
      if (status !== 'running') {
        k.db.pruneOldSubagentSessions(params.parentAgentId, 50);
      }
    } catch {
      // best-effort persistence
    }
  };

  const { record, promise } = k.subagents.registerAndRun(
    {
      ...(params.resumeSessionId ? { id: params.resumeSessionId } : {}),
      parentAgentId: params.parentAgentId,
      conversationAgentId: conv.id,
      subagentType: params.subagentType,
      prompt: params.prompt,
      model: pinnedModel,
      background: params.background,
      ...(params.origin ? { origin: params.origin } : {}),
      ...(params.voiceCallId ? { voiceCallId: params.voiceCallId } : {}),
    },
    async (ctx) => {
      const shouldAdaptRoute =
        !isFork && !params.resumeSessionId && !params.pinnedModelOverride && subScenario !== 'computerUse';
      const shouldPreclassifyDomain =
        !(params.resumeMessages && params.resumeMessages.length > 0) &&
        (!isFork || (k.isDualBrainFrontdeskEnabled(params.userId, conv.id) && !conv.isGroup));
      const [adaptedSnapshotRes, preclassifiedDomain] = await Promise.all([
        shouldAdaptRoute
          ? k.router
              .resolveWorkerAdaptiveRouteSnapshot(speaker.id, params.prompt, {
                baseScenario: subScenario,
                signal: ctx.signal,
                timeoutMs: 600,
              })
              .catch(() => null)
          : Promise.resolve(null),
        shouldPreclassifyDomain
          ? (async () => {
              const domainGate =
                !k.isDemoLlmMode() &&
                k.db.getModelConfigRow().config.scenarioRoutes?.decisionGate?.profileId
                  ? await k.router.resolveDecisionProvider({ scenario: 'decisionGate' }).catch(() => null)
                  : null;
              return await classifyWorkerToolDomain({
                promptText: params.prompt,
                subagentType: params.subagentType,
                decisionProvider: domainGate?.provider ?? null,
                timeoutMs: 450,
                signal: ctx.signal,
              });
            })()
          : Promise.resolve('GENERAL' as const),
      ]);
      if (adaptedSnapshotRes?.adaptiveTier) {
        routeSnapshot = adaptedSnapshotRes;
        subCandidate = k.router.resolveCandidates(speaker.id, subScenario, routeSnapshot)[0];
        pinnedModel = subCandidate?.model ?? pinnedModel;
        subFastEffortOverride = computeSubFastEffortOverride(subCandidate);
        record.model = pinnedModel;
      }
      const boxEnv = k.resolvePromptBoxEnv(conv.id, params.userId);
      const subVisionSupported = subCandidate?.supportsVision === true;
      const timeoutMs = params.timeoutMs ?? (params.background ? 600_000 : 300_000);
      const shouldBubbleApprovals = params.bubbleApprovals === true;
      let deadlineMs = Date.now() + Math.max(5_000, timeoutMs);

      if (params.worktree === true && !activeWorktree && boxEnv.boxWorkspaceRoot) {
        try {
          activeWorktree = await createIsolatedWorktree(boxEnv.boxWorkspaceRoot, ctx.subagentId);
        } catch {
          // Non-git workspace or worktree error: fall back cleanly to normal workspace
        }
      }

      const worktreeNotice = activeWorktree
        ? `\n\n[Isolated git worktree active: path=\`${activeWorktree.worktreePath}\`, branch=\`${activeWorktree.branch}\`. Make edits inside this worktree so you do not conflict with sibling agents.]`
        : '';

      let messages: ChatMessage[];
      let tools: ToolSpec[];
      let initialForkSentState: SentPrefixState | null = null;
      let shareParentCacheKey = false;
      const allPermitted = k.tools.getToolsForAgent(speaker.id, {
        conversationAgentId: conv.id,
        userId: params.userId,
        modelSupportsVision: subVisionSupported,
      });
      const buildWorkerCandidateTools = (useDomainFilter: boolean): ToolSpec[] => {
        const base = allPermitted.filter((t) => !excludedTools.has(t.name));
        if (!useDomainFilter) return base;
        const filtered = filterToolsForWorkerDomain(base, preclassifiedDomain);
        const toolSearchSpec = base.find((t) => t.name === 'ToolSearch');
        if (toolSearchSpec && !filtered.some((t) => t.name === 'ToolSearch')) {
          return [...filtered, toolSearchSpec];
        }
        return filtered;
      };
      const getWorkerActivatedTools = (): Set<string> => {
        const activated = k.getEffectiveActivatedTools(conv.id);
        if (params.subagentType === 'computerUse') {
          for (const name of COMPUTER_USE_SPECIALIST_TOOLS) activated.add(name);
        } else if (params.subagentType === 'browserUse') {
          for (const name of BROWSER_USE_SPECIALIST_TOOLS) activated.add(name);
        }
        return activated;
      };
      if (params.resumeMessages && params.resumeMessages.length > 0) {
        messages = params.resumeMessages.map((m) => ({ ...m }));
        tools = partitionDeferredTools(
          isFork ? allPermitted : buildWorkerCandidateTools(false),
          isFork ? k.getEffectiveActivatedTools(conv.id) : getWorkerActivatedTools(),
          k.getDeferredPartitionOptions(conv.id, speaker),
        ).activeTools;
      } else if (isFork) {
        const parentDualBrain = k.isDualBrainFrontdeskEnabled(params.userId, conv.id) && !conv.isGroup;
        const cachedParent = k.getSentPrefixState(`${conv.id}:${speaker.id}:chat`);
        const parentMsgs =
          cachedParent && cachedParent.messages.length > 0
            ? cachedParent.messages.map((m) => ({ ...m }))
            : k.buildChatHistory(conv.id, speaker, {
                role: 'parent',
                userId: params.userId,
                includeUserTimestamps: true,
                pinSystemBaseline: true,
              });
        if (parentDualBrain) {
          // In Dual-Brain mode the parent prompt carries DUAL_BRAIN_FRONTDESK_DIRECTIVE and a slimmed toolset;
          // assemble a proper worker prompt with a concise recent text tail instead of inheriting mismatched schemas.
          const assembled = k.prompts.assemble({
            role: params.subagentType,
            speaker,
            conversation: conv,
            userId: params.userId,
            isGroup: false,
            scenario: subScenario,
            modelSupportsVision: subVisionSupported,
            ...boxEnv,
          });
          const recentTail = parentMsgs
            .filter(
              (m) =>
                (m.role === 'user' || m.role === 'assistant') &&
                typeof m.content === 'string' &&
                m.content.trim().length > 0 &&
                !(m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length > 0),
            )
            .slice(-8)
            .map((m) => ({ role: m.role, content: m.content } as ChatMessage));
          const initialImgs =
            subVisionSupported && Array.isArray(params.initialImages) && params.initialImages.length > 0
              ? params.initialImages.slice(-2)
              : undefined;
          messages = [
            { role: 'system', content: assembled.prompt },
            ...recentTail,
            {
              role: 'user',
              content: `[Forked worker task — complete ONLY this focused subtask directly and return a concise result. Do not spawn further subagents.]${worktreeNotice}\n\n${params.prompt}`,
              ...(initialImgs ? { images: initialImgs } : {}),
            },
          ];
          tools = filterToolsForWorkerDomain(
            allPermitted.filter((t) => !excludedTools.has(t.name)),
            preclassifiedDomain,
          );
        } else {
          const initialImgs =
            subVisionSupported && Array.isArray(params.initialImages) && params.initialImages.length > 0
              ? params.initialImages.slice(-2)
              : undefined;
          messages = buildByteExactForkMessages({
            parentMessages: parentMsgs,
            taskPrompt: params.prompt,
            worktreeNotice,
            ...(initialImgs ? { initialImages: initialImgs } : {}),
          });
          // Mask, don't remove: share the exact parent active tool list so KV prefix stays identical.
          const fallbackParentTools = partitionDeferredTools(
            allPermitted,
            k.getEffectiveActivatedTools(conv.id),
            k.getDeferredPartitionOptions(conv.id, speaker),
          ).activeTools;
          tools =
            cachedParent?.tools && cachedParent.tools.length > 0
              ? [...cachedParent.tools]
              : fallbackParentTools;
          const parity = verifyForkPrefixParity({
            parentMessages: parentMsgs,
            forkMessages: messages,
            parentTools: cachedParent?.tools && cachedParent.tools.length > 0 ? cachedParent.tools : fallbackParentTools,
            forkTools: tools,
          });
          k.lastForkParityByAgent.set(conv.id, {
            ...parity,
            atMs: Date.now(),
            subagentId: ctx.subagentId,
          });
          shareParentCacheKey = true;
          if (cachedParent && cachedParent.messages.length > 0) {
            initialForkSentState = {
              sourceHashes: cachedParent.messages.map(stablePrefixMessageDigest),
              messages: cachedParent.messages.map((m) => ({ ...m })),
              rebuiltTokens: cachedParent.rebuiltTokens,
              appends: cachedParent.appends,
              ...(cachedParent.tools ? { tools: cachedParent.tools } : {}),
              ...(cachedParent.model ? { model: cachedParent.model } : {}),
              ...(cachedParent.providerId ? { providerId: cachedParent.providerId } : {}),
            };
          }
        }
      } else {
        const workerPartitioned = partitionDeferredTools(
          buildWorkerCandidateTools(true),
          getWorkerActivatedTools(),
          k.getDeferredPartitionOptions(conv.id, speaker),
        );
        const assembled = k.prompts.assemble({
          role: params.subagentType,
          speaker,
          conversation: conv,
          userId: params.userId,
          isGroup: false,
          scenario: subScenario,
          modelSupportsVision: subVisionSupported,
          ...boxEnv,
          extraRuntimeSections: k.buildExtraRuntimeSections(conv.id, workerPartitioned.deferredCatalog, {
            speaker,
          }),
        });
        const initialImgs =
          subVisionSupported && Array.isArray(params.initialImages) && params.initialImages.length > 0
            ? params.initialImages.slice(-2)
            : undefined;
        messages = [
          { role: 'system', content: assembled.prompt },
          {
            role: 'user',
            content: `${params.prompt}${worktreeNotice}`,
            ...(initialImgs ? { images: initialImgs } : {}),
          },
        ];
        tools = workerPartitioned.activeTools;
      }

      const maxSteps = Math.max(1, Math.min(64, params.maxSteps ?? 24));
      const subWindowLimit = subCandidate?.contextWindowTokens ?? 128_000;
      const turnState = new TurnStateHandle({ maxSteps });
      let finalText = '';
      let loopBrokeEarly = false;
      let lastStepExecutedToolCalls = false;
      let lastCandidateInfo = {
        providerId: subCandidate?.providerId ?? 'prov-default',
        profileId: subCandidate?.profileId ?? 'prof-default',
        model: pinnedModel ?? 'unknown',
      };
      persistSession(ctx.subagentId, subStartedAtMs, 'running', messages, 0);

      // Pre-step semantic compaction when resuming a heavy sticky worker (> 70% window).
      if (
        params.resumeMessages &&
        params.resumeMessages.length > 0 &&
        estimateChatMessagesSize(messages).tokens >= Math.floor(subWindowLimit * 0.7)
      ) {
        const preCompacted = await compactMessagesInPlaceForOverflow({
          agentId: conv.id,
          messages,
          attempt: 1,
          summarizer: k.summarizer,
          useLlm: !k.isDemoLlmMode(),
          streamSummaryFn: k.isDemoLlmMode() ? undefined : (p) => k.streamSummaryText(p),
        });
        if (preCompacted) {
          messages.splice(0, messages.length, ...preCompacted.messages);
          k.lastObservedWorkerContext.delete(ctx.subagentId);
          persistSession(ctx.subagentId, subStartedAtMs, 'running', messages, 0);
        }
      }

      let workerOverflowRetries = 0;
      const MAX_WORKER_OVERFLOW_RETRIES = 2;
      let workerSentState: SentPrefixState | null = initialForkSentState;
      const workerSourceHashes: string[] = [];
      for (turnState.stepIndex = 0; turnState.stepIndex < turnState.maxSteps; turnState.stepIndex++) {
        lastStepExecutedToolCalls = false;
        if (ctx.signal.aborted) {
          persistSession(ctx.subagentId, subStartedAtMs, 'aborted', messages, subStepsCompleted, {
            endedAtMs: Date.now(),
          });
          return { ok: false, result: '', aborted: true };
        }
        if (Date.now() > deadlineMs) {
          const msg = `Subagent exceeded wall-clock timeout (${Math.round(timeoutMs / 1000)}s).`;
          persistSession(ctx.subagentId, subStartedAtMs, 'error', messages, subStepsCompleted, {
            error: msg,
            endedAtMs: Date.now(),
          });
          return { ok: false, result: finalText, error: msg };
        }
        if (params.maxTokenBudget && totalSubTokens >= params.maxTokenBudget) {
          const msg = `Subagent exceeded token budget (${totalSubTokens} / ${params.maxTokenBudget}).`;
          persistSession(ctx.subagentId, subStartedAtMs, 'error', messages, subStepsCompleted, {
            error: msg,
            endedAtMs: Date.now(),
          });
          return { ok: false, result: finalText, error: msg };
        }
        const steers = ctx.drainSteers();
        for (const steerText of steers) {
          messages.push({
            role: 'user',
            content: `[Steering instruction from parent]: ${steerText}`,
          });
        }

        let textAccum = '';
        let sawUsage = false;
        const stepStartMs = Date.now();
        let stepFirstTokenMs: number | null = null;
        const toolCalls: ToolCall[] = [];
        const subThinkSplitter = new ThinkTagSplitter();
        const subPrefetcher = new StreamingToolPrefetcher<ToolExecutionResult>({
          maxConcurrency: 8,
          isReadOnly: (tc) =>
            !excludedTools.has(tc.name) &&
            k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId: params.userId }),
        });
        if (workerSourceHashes.length > messages.length) {
          workerSourceHashes.length = 0;
        }
        for (let hi = workerSourceHashes.length; hi < messages.length; hi++) {
          workerSourceHashes.push(stablePrefixMessageDigest(messages[hi]!));
        }
        const subSrcHashes = workerSourceHashes.slice();
        let subCommonLen = 0;
        if (workerSentState) {
          const maxCommon = Math.min(workerSentState.sourceHashes.length, subSrcHashes.length);
          while (
            subCommonLen < maxCommon &&
            workerSentState.sourceHashes[subCommonLen] === subSrcHashes[subCommonLen]
          ) {
            subCommonLen += 1;
          }
        }
        const subApiFormat = subCandidate?.provider?.apiFormat ?? subCandidate?.providerConfig?.apiFormat ?? '';
        const subScope = `${lastCandidateInfo.providerId}\n${lastCandidateInfo.model}`;
        const subRetentionMs = k.resolvePromptCacheRetentionMs(subApiFormat, lastCandidateInfo.model);
        const computeSubFresh = (): Promise<ChatMessage[]> => {
          const prunedHistory = pruneHistoricalToolResults(messages, {
            maxContextTokens: subWindowLimit,
            phase2ActivateRatio: 0.55,
            onEvictOversized: (m) => {
              const rec = k.toolSpills.save(conv.id, m.name || 'tool', m.content);
              return k.toolSpills.formatPreview(m.content, rec, { headChars: 400, tailChars: 200 });
            },
          });
          return optimizeMessageImages(prunedHistory, { signal: ctx.signal });
        };
        let subCandidateMessages: ChatMessage[];
        let nextWorkerSentState: SentPrefixState;
        if (workerSentState && subCommonLen >= 2 && subCommonLen <= workerSentState.messages.length) {
          const reused =
            subCommonLen === workerSentState.messages.length
              ? workerSentState.messages
              : workerSentState.messages.slice(0, subCommonLen);
          const appended = await optimizeMessageImages(
            [...reused, ...messages.slice(subCommonLen)],
            { startIndex: subCommonLen, prune: false, signal: ctx.signal },
          );
          const keptSize = estimateChatMessagesSize(appended);
          const subPred =
            subRetentionMs > 0
              ? k.contextCacheTracker.predict({
                  scope: subScope,
                  prefixMessages: reused,
                  retentionMs: subRetentionMs,
                })
              : 'likely-cold';
          const subCacheCold = subPred === 'likely-cold';
          let totalSubToolChars = 0;
          for (let ti = 0; ti < appended.length; ti++) {
            const tm = appended[ti]!;
            if (tm.role === 'tool' && typeof tm.content === 'string') {
              totalSubToolChars += tm.content.length;
            }
          }
          const maxSubToolTokens = totalSubToolChars * 3;
          const minSubSavedForRebuild = subCacheCold
            ? UNCACHED_REBUILD_MIN_SAVED_TOKENS
            : REBUILD_MIN_SAVED_TOKENS;
          const mayRebuildSub =
            (keptSize.tokens > subWindowLimit && (totalSubToolChars > 0 || keptSize.images > 0)) ||
            keptSize.images >= REBUILD_MAX_STALE_IMAGES ||
            (keptSize.images > 0 && subCacheCold) ||
            maxSubToolTokens >= minSubSavedForRebuild;
          if (!mayRebuildSub) {
            subCandidateMessages = appended;
            nextWorkerSentState = {
              sourceHashes: subSrcHashes,
              messages: appended,
              rebuiltTokens: workerSentState.rebuiltTokens,
              appends: workerSentState.appends + 1,
            };
          } else {
            const fresh = await computeSubFresh();
            const freshSize = estimateChatMessagesSize(fresh);
            const overTokens = keptSize.tokens > subWindowLimit && freshSize.tokens <= subWindowLimit;
            if (!overTokens && !rebuildPaysOff(keptSize, freshSize, workerSentState.rebuiltTokens, workerSentState.appends, subCacheCold)) {
              subCandidateMessages = appended;
              nextWorkerSentState = {
                sourceHashes: subSrcHashes,
                messages: appended,
                rebuiltTokens: workerSentState.rebuiltTokens,
                appends: workerSentState.appends + 1,
              };
            } else {
              subCandidateMessages = fresh;
              nextWorkerSentState = {
                sourceHashes: subSrcHashes,
                messages: fresh,
                rebuiltTokens: freshSize.tokens,
                appends: 0,
              };
            }
          }
        } else {
          const fresh = await computeSubFresh();
          subCandidateMessages = fresh;
          nextWorkerSentState = {
            sourceHashes: subSrcHashes,
            messages: fresh,
            rebuiltTokens: estimateChatMessagesSize(fresh).tokens,
            appends: 0,
          };
        }
        let subWindowPruned = pruneToolMessagesForWindow(subCandidateMessages, {
          maxContextTokens: subWindowLimit,
        }).messages;
        if (estimateChatMessagesSize(subWindowPruned).tokens >= Math.floor(subWindowLimit * 0.78)) {
          const compacted = await compactMessagesInPlaceForOverflow({
            agentId: conv.id,
            messages: subWindowPruned,
            attempt: 1,
            summarizer: k.summarizer,
            useLlm: !k.isDemoLlmMode(),
            streamSummaryFn: k.isDemoLlmMode() ? undefined : (p) => k.streamSummaryText(p),
          });
          if (compacted) {
            messages.splice(0, messages.length, ...compacted.messages);
            subWindowPruned = compacted.messages;
            workerSentState = null;
            workerSourceHashes.length = 0;
            nextWorkerSentState = {
              sourceHashes: compacted.messages.map(stablePrefixMessageDigest),
              messages: compacted.messages,
              rebuiltTokens: estimateChatMessagesSize(compacted.messages).tokens,
              appends: 0,
            };
            k.lastObservedWorkerContext.delete(ctx.subagentId);
          }
        }
        const prevWorkerObs = k.lastObservedWorkerContext.get(ctx.subagentId);
        if (prevWorkerObs) {
          k.lastObservedWorkerContext.set(ctx.subagentId, { ...prevWorkerObs, inFlight: true });
        } else {
          k.lastObservedWorkerContext.set(ctx.subagentId, {
            inputTokens: estimateChatMessagesSize(subWindowPruned).tokens,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: 0,
            contextWindowTokens: subWindowLimit,
            model: lastCandidateInfo.model,
            providerId: lastCandidateInfo.providerId,
            observedAtMs: Date.now(),
            inFlight: true,
          });
        }
        const subOptimizedMessages = subWindowPruned;
        try {
          for await (const { event, candidate } of k.router.streamWithFallback(
            speaker.id,
            {
              messages: subOptimizedMessages,
              tools,
              ...(subFastEffortOverride ? { effort: subFastEffortOverride } : {}),
              signal: ctx.signal,
              metadata: {
                agentId: conv.id,
                botId: speaker.id,
                botName: speaker.name,
                subagentType: params.subagentType,
                subagentId: ctx.subagentId,
                ...(shareParentCacheKey ? { forkShareParentCache: true } : {}),
              },
            },
            subScenario,
            routeSnapshot,
          )) {
            lastCandidateInfo = {
              providerId: candidate.providerId,
              profileId: candidate.profileId,
              model: candidate.model,
            };
            if (event.type === 'discard-prefix-as-reasoning') {
              textAccum = '';
            } else if (event.type === 'text') {
              if (stepFirstTokenMs === null && event.delta.length > 0) stepFirstTokenMs = Date.now();
              for (const part of subThinkSplitter.push(event.delta)) {
                if (part.type === 'discard-prefix-as-reasoning') textAccum = '';
                else if (part.type === 'text') textAccum += part.delta;
              }
            } else if (event.type === 'tool-call') {
              if (stepFirstTokenMs === null) stepFirstTokenMs = Date.now();
              for (const part of subThinkSplitter.finish()) {
                if (part.type === 'discard-prefix-as-reasoning') textAccum = '';
                else if (part.type === 'text') textAccum += part.delta;
              }
              toolCalls.push(event.call);
              if (!excludedTools.has(event.call.name)) {
                const preRev = k.tools.checkAutoReview(
                  speaker.id,
                  params.userId,
                  event.call.name,
                  event.call.arguments,
                );
                const canPf = !preRev.required && !preRev.blocked && !ctx.signal.aborted;
                const pfArgs = activeWorktree && worktreePathArgs.has(event.call.name) && !event.call.arguments.cwd
                  ? { ...event.call.arguments, cwd: activeWorktree.worktreePath }
                  : event.call.arguments;
                subPrefetcher.maybePrefetch(event.call, canPf, () =>
                  k.tools.execute(speaker.id, params.userId, event.call.name, pfArgs, {
                    conversationAgentId: conv.id,
                    hostApproved: true,
                    signal: ctx.signal,
                  }),
                );
              }
            } else if (event.type === 'usage') {
              sawUsage = true;
              const u = event.usage;
              totalSubTokens +=
                u.input + u.output + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.reasoning ?? 0);
              k.lastObservedWorkerContext.set(ctx.subagentId, {
                inputTokens: u.input,
                cacheReadTokens: u.cacheRead ?? 0,
                cacheWriteTokens: u.cacheWrite ?? 0,
                outputTokens: u.output,
                contextWindowTokens: subWindowLimit,
                model: lastCandidateInfo.model,
                providerId: lastCandidateInfo.providerId,
                observedAtMs: Date.now(),
                inFlight: true,
              });
              const costUsd = computeUsageCostUsd(
                {
                  inputTokens: u.input,
                  outputTokens: u.output,
                  cachedTokens: u.cacheRead,
                  cacheWriteTokens: u.cacheWrite,
                },
                k.router.getPricingForModel(lastCandidateInfo.model, {
                  providerId: lastCandidateInfo.providerId,
                  profileId: lastCandidateInfo.profileId,
                }),
              );
              k.db.recordUsage({
                userId: params.userId,
                agentId: conv.id,
                subagentId: ctx.subagentId,
                providerId: lastCandidateInfo.providerId,
                profileId: lastCandidateInfo.profileId,
                model: lastCandidateInfo.model,
                kind: 'subagent',
                input: u.input,
                output: u.output,
                cacheRead: u.cacheRead,
                cacheWrite: u.cacheWrite,
                reasoning: u.reasoning,
                latencyMs: Math.max(1, Date.now() - stepStartMs),
                ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
                generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
                ...(costUsd !== null ? { costUsd } : {}),
              });
            }
          }
        } catch (streamErr) {
          subPrefetcher.discardAll();
          if (ctx.signal.aborted) {
            persistSession(ctx.subagentId, subStartedAtMs, 'aborted', messages, subStepsCompleted, {
              endedAtMs: Date.now(),
            });
            return { ok: false, result: '', aborted: true };
          }
          const errMsg = streamErr instanceof Error ? streamErr.message : String(streamErr);
          const errStatus =
            streamErr && typeof streamErr === 'object' && 'status' in streamErr
              ? Number((streamErr as { status?: unknown }).status)
              : undefined;
          const errCode =
            streamErr && typeof streamErr === 'object' && 'code' in streamErr
              ? String((streamErr as { code?: unknown }).code ?? '')
              : undefined;
          if (
            textAccum.trim().length === 0 &&
            toolCalls.length === 0 &&
            workerOverflowRetries < MAX_WORKER_OVERFLOW_RETRIES &&
            isInputTokenLimitError({ status: errStatus, code: errCode, message: errMsg })
          ) {
            workerOverflowRetries += 1;
            const compacted = await compactMessagesInPlaceForOverflow({
              agentId: conv.id,
              messages,
              attempt: workerOverflowRetries,
              summarizer: k.summarizer,
              useLlm: !k.isDemoLlmMode(),
              streamSummaryFn: k.isDemoLlmMode() ? undefined : (p) => k.streamSummaryText(p),
            });
            if (compacted) {
              messages.splice(0, messages.length, ...compacted.messages);
              workerSentState = null;
              workerSourceHashes.length = 0;
              k.lastObservedWorkerContext.delete(ctx.subagentId);
              persistSession(ctx.subagentId, subStartedAtMs, 'running', messages, subStepsCompleted);
              turnState.stepIndex = Math.max(-1, turnState.stepIndex - 1);
              continue;
            }
          }
          persistSession(ctx.subagentId, subStartedAtMs, 'error', messages, subStepsCompleted, {
            error: errMsg,
            endedAtMs: Date.now(),
          });
          return { ok: false, result: finalText, error: errMsg };
        }
        for (const part of subThinkSplitter.finish()) {
          if (part.type === 'discard-prefix-as-reasoning') textAccum = '';
          else if (part.type === 'text') textAccum += part.delta;
        }
        if (!sawUsage && (textAccum.length > 0 || toolCalls.length > 0)) {
          const estIn = Math.max(16, Math.ceil(estimateChatMessagesSize(subOptimizedMessages).tokens));
          const estOut = Math.max(8, Math.ceil(textAccum.length / 4));
          totalSubTokens += estIn + estOut;
          k.db.recordUsage({
            userId: params.userId,
            agentId: conv.id,
            subagentId: ctx.subagentId,
            providerId: lastCandidateInfo.providerId,
            profileId: lastCandidateInfo.profileId,
            model: lastCandidateInfo.model,
            kind: 'subagent',
            input: estIn,
            output: estOut,
            latencyMs: Math.max(1, Date.now() - stepStartMs),
            ttftMs: stepFirstTokenMs !== null ? Math.max(0, stepFirstTokenMs - stepStartMs) : undefined,
            generationMs: stepFirstTokenMs !== null ? Math.max(1, Date.now() - stepFirstTokenMs) : undefined,
          });
        }

        workerSentState = nextWorkerSentState;
        k.contextCacheTracker.record(
          { scope: `${lastCandidateInfo.providerId}\n${lastCandidateInfo.model}`, prefixMessages: subOptimizedMessages },
          k.lastObservedWorkerContext.get(ctx.subagentId)?.cacheReadTokens,
        );
        ctx.recordStep();
        subStepsCompleted += 1;
        if (textAccum.trim()) finalText = textAccum.trim();
        if (toolCalls.length === 0 || ctx.signal.aborted) {
          subPrefetcher.discardAll();
          loopBrokeEarly = true;
          break;
        }

        messages.push({ role: 'assistant', content: textAccum, toolCalls });
        const subVisionFrames: Array<{ mimeType: string; base64: string; observationNote?: string }> = [];
        const subJournalTurnId = `${ctx.subagentId}:step-${turnState.stepIndex}`;

        try {
          await executeToolBatch<{ execRes: ToolExecutionResult }>(toolCalls, {
            maxConcurrency: 8,
            isConcurrentSafe: (tc) => {
              if (excludedTools.has(tc.name)) return false;
              if (!k.tools.isReadOnlyTool(speaker.id, tc.name, tc.arguments, { userId: params.userId })) {
                return false;
              }
              const pre = k.tools.checkAutoReview(speaker.id, params.userId, tc.name, tc.arguments);
              return !pre.required && !pre.blocked;
            },
            executeOne: async (tc) => {
              if (ctx.signal.aborted) {
                return {
                  status: 'completed',
                  outcome: {
                    toolCall: tc,
                    index: 0,
                    result: {
                      execRes: {
                        output: { error: 'Subagent aborted', aborted: true, toolName: tc.name },
                        isError: true,
                      },
                    },
                    isError: true,
                    classification: 'aborted',
                  },
                };
              }
              if (excludedTools.has(tc.name)) {
                return {
                  status: 'completed',
                  outcome: {
                    toolCall: tc,
                    index: 0,
                    result: {
                      execRes: {
                        output: { error: `Tool ${tc.name} is disabled inside ${isFork ? 'forked subagents' : 'subagents'}` },
                        isError: true,
                      },
                    },
                    isError: true,
                    classification: 'permission',
                  },
                };
              }
              const effectiveArgs =
                activeWorktree && worktreePathArgs.has(tc.name) && !tc.arguments.cwd
                  ? { ...tc.arguments, cwd: activeWorktree.worktreePath }
                  : tc.arguments;
              let review = k.tools.checkAutoReview(speaker.id, params.userId, tc.name, effectiveArgs);
              let reviewMeta:
                | {
                    blockedEffect?: string;
                    actionDescription?: string;
                    proposedAllowRule?: string;
                    proposedAllowRuleReplaces?: string;
                    appliedRules?: AutoReviewAppliedRule[];
                  }
                | undefined;
              const isReadOnlyBoxGuiSub =
                tc.name === 'box_gui_action' &&
                !Array.isArray(effectiveArgs?.actions) &&
                ['screen', 'windows', 'active_window', 'ui_tree'].includes(String(effectiveArgs?.action ?? ''));
              if (
                !review.required &&
                !review.blocked &&
                (tc.name === 'box_exec' ||
                  tc.name === 'await_shell' ||
                  tc.name === 'box_write_file' ||
                  tc.name === 'box_edit_file' ||
                  tc.name === 'box_apply_patch' ||
                  (tc.name === 'box_gui_action' && !isReadOnlyBoxGuiSub))
              ) {
                const llmReview = await classifyAutoReviewAction({
                  db: k.db,
                  connectors: k.connectors,
                  router: k.router,
                  agentId: speaker.id,
                  userId: params.userId,
                  toolName: tc.name,
                  args: effectiveArgs,
                  cache: k.autoReviewCache,
                });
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
                    actionSignature: buildActionSignature(tc.name, effectiveArgs),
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
                    result: {
                      execRes: {
                        output: {
                          error: review.reason ?? 'Blocked',
                          toolName: tc.name,
                        },
                        isError: true,
                      },
                    },
                    isError: true,
                    classification: 'permission',
                  },
                };
              }
              if (review.required) {
                if (shouldBubbleApprovals) {
                  // Drop unconsumed read-only prefetches; already-running read-only calls stay tied to ctx.signal.
                  subPrefetcher.discardAll();
                  const approvalTc = effectiveArgs === tc.arguments ? tc : { ...tc, arguments: effectiveArgs };
                  const { cardId, approvalTargetId } = k.emitApprovalRequest({
                    conv,
                    speaker,
                    userId: params.userId,
                    requestId: ctx.subagentId,
                    journalTurnId: subJournalTurnId,
                    tc: approvalTc,
                    review: {
                      approvalType: review.approvalType,
                      actionSignature: review.actionSignature,
                      reason: review.reason ?? String(effectiveArgs.reason ?? ''),
                      ...(reviewMeta?.blockedEffect ? { blockedEffect: reviewMeta.blockedEffect } : {}),
                      ...(reviewMeta?.actionDescription ? { actionDescription: reviewMeta.actionDescription } : {}),
                      ...(reviewMeta?.proposedAllowRule ? { proposedAllowRule: reviewMeta.proposedAllowRule } : {}),
                      ...(reviewMeta?.proposedAllowRuleReplaces
                        ? { proposedAllowRuleReplaces: reviewMeta.proposedAllowRuleReplaces }
                        : {}),
                      ...(reviewMeta?.appliedRules && reviewMeta.appliedRules.length > 0
                        ? { appliedRules: reviewMeta.appliedRules }
                        : {}),
                    },
                    subagentApproval: {
                      subagentId: ctx.subagentId,
                      subagentType: params.subagentType,
                      background: params.background,
                    },
                    suppressVoiceNotice: params.origin === 'voice',
                  });
                  const waitStartMs = Date.now();
                  const waitDetail = summarizeToolDetail(tc.name, effectiveArgs);
                  const waitActivity = formatSemanticToolStep(tc.name, waitDetail, 'zh', effectiveArgs);
                  k.subagentLiveActivity.set(ctx.subagentId, {
                    activity: `等待审批：${waitActivity}`,
                    toolName: tc.name,
                    startedAtMs: waitStartMs,
                  });
                  k.syncActiveProgress(approvalTargetId, { publish: true });
                  if (approvalTargetId !== conv.id) {
                    k.syncActiveProgress(conv.id, { publish: true });
                  }
                  if (params.background) {
                    k.pendingWorkLedger.updateSubagentProgress(conv.id, ctx.subagentId, {
                      awaitingApproval: true,
                      lastActivity: `等待审批：${tc.name}`,
                    });
                  }
                  const waiterKey = k.subagentApprovalWaiterKey(approvalTargetId, cardId);
                  let abortListener: (() => void) | null = null;
                  type SubagentApprovalDecision = 'allow' | 'allow-once' | 'always' | 'deny' | 'expire' | 'abort';
                  let decision: SubagentApprovalDecision;
                  try {
                    decision = await new Promise<SubagentApprovalDecision>((resolveDecision) => {
                      let settled = false;
                      const resolveOnce = (d: SubagentApprovalDecision) => {
                        if (settled) return;
                        settled = true;
                        resolveDecision(d);
                      };
                      k.pendingSubagentApprovals.set(waiterKey, {
                        subagentId: ctx.subagentId,
                        approvalTargetId,
                        entryId: cardId,
                        resolve: resolveOnce,
                      });
                      abortListener = () => {
                        k.cancelPendingSubagentApproval(
                          approvalTargetId,
                          cardId,
                          'Subagent aborted while waiting for approval',
                        );
                      };
                      ctx.signal.addEventListener('abort', abortListener, { once: true });
                      if (ctx.signal.aborted) abortListener();
                    });
                  } finally {
                    if (abortListener) ctx.signal.removeEventListener('abort', abortListener);
                    k.pendingSubagentApprovals.delete(waiterKey);
                    k.subagentLiveActivity.delete(ctx.subagentId);
                    if (k.db.db.open) {
                      k.syncActiveProgress(conv.id, { publish: true });
                      if (approvalTargetId !== conv.id) {
                        k.syncActiveProgress(approvalTargetId, { publish: true });
                      }
                    }
                    deadlineMs += Math.max(0, Date.now() - waitStartMs);
                    if (params.background) {
                      k.pendingWorkLedger.updateSubagentProgress(conv.id, ctx.subagentId, {
                        awaitingApproval: false,
                        lastActivity: tc.name,
                      });
                    }
                  }
                  if (decision === 'deny') {
                    return {
                      status: 'completed',
                      outcome: {
                        toolCall: tc,
                        index: 0,
                        result: {
                          execRes: {
                            output: { error: 'User denied approval', denied: true, decision: 'deny', toolName: tc.name },
                            isError: true,
                          },
                        },
                        isError: true,
                        classification: 'permission',
                      },
                    };
                  }
                  if (decision === 'expire') {
                    return {
                      status: 'completed',
                      outcome: {
                        toolCall: tc,
                        index: 0,
                        result: {
                          execRes: {
                            output: { error: 'Approval request expired', expired: true, toolName: tc.name },
                            isError: true,
                          },
                        },
                        isError: true,
                        classification: 'permission',
                      },
                    };
                  }
                  if (decision === 'abort') {
                    return {
                      status: 'completed',
                      outcome: {
                        toolCall: tc,
                        index: 0,
                        result: {
                          execRes: {
                            output: {
                              error: 'Subagent aborted while waiting for approval',
                              aborted: true,
                              toolName: tc.name,
                            },
                            isError: true,
                          },
                        },
                        isError: true,
                        classification: 'aborted',
                      },
                    };
                  }
                  if (tc.name === 'request_approval') {
                    return {
                      status: 'completed',
                      outcome: {
                        toolCall: tc,
                        index: 0,
                        result: {
                          execRes: {
                            output: {
                              approved: true,
                              decision,
                              command: effectiveArgs.command ?? null,
                            },
                            isError: false,
                          },
                        },
                        isError: false,
                        classification: 'none',
                      },
                    };
                  }
                  // allow / allow-once / always fall through to execute the tool exactly once below.
                } else {
                  if (params.origin === 'voice') {
                    try {
                      k.onVoiceMainThreadNotice?.({
                        agentId: conv.id,
                        userId: params.userId,
                        kind: 'approval-needed',
                        summary: (review.reason || tc.name).slice(0, 140),
                        subagentId: ctx.subagentId,
                        origin: 'voice',
                      });
                    } catch {
                      // non-fatal voice approval notice
                    }
                  }
                  return {
                    status: 'completed',
                    outcome: {
                      toolCall: tc,
                      index: 0,
                      result: {
                        execRes: {
                          output: {
                            error: review.reason ?? 'Tool requires interactive approval',
                            requiresApproval: true,
                            toolName: tc.name,
                          },
                          isError: true,
                        },
                      },
                      isError: true,
                      classification: 'permission',
                    },
                  };
                }
              }
              const subDetail = summarizeToolDetail(tc.name, effectiveArgs);
              const subActivity = formatSemanticToolStep(tc.name, subDetail, 'zh', effectiveArgs);
              k.subagentLiveActivity.set(ctx.subagentId, {
                activity: subActivity,
                toolName: tc.name,
                startedAtMs: Date.now(),
              });
              k.syncActiveProgress(conv.id, { publish: true });
              const readOnly = k.tools.isReadOnlyTool(speaker.id, tc.name, effectiveArgs, {
                userId: params.userId,
              });
              let execRes: ToolExecutionResult;
              if (readOnly) {
                const prefetched = subPrefetcher.take(tc.id);
                execRes = prefetched
                  ? await prefetched
                  : await k.tools.execute(speaker.id, params.userId, tc.name, effectiveArgs, {
                      conversationAgentId: conv.id,
                      hostApproved: true,
                      signal: ctx.signal,
                    });
              } else {
                const jRes = await k.toolJournal.run<ToolExecutionResult>({
                  conversationId: conv.id,
                  turnId: subJournalTurnId,
                  toolCallId: tc.id,
                  toolName: tc.name,
                  args: effectiveArgs,
                  signal: ctx.signal,
                  execute: () =>
                    k.tools.execute(speaker.id, params.userId, tc.name, effectiveArgs, {
                      conversationAgentId: conv.id,
                      hostApproved: true,
                      signal: ctx.signal,
                    }),
                });
                execRes =
                  jRes.status === 'unknown'
                    ? { output: { error: jRes.value.message }, isError: true }
                    : jRes.value;
              }
              return {
                status: 'completed',
                outcome: {
                  toolCall: tc,
                  index: 0,
                  result: { execRes },
                  isError: Boolean(execRes.isError),
                  classification: execRes.isError ? 'unknown' : 'none',
                },
              };
            },
            onOutcome: async (outcome) => {
              const { tc, execRes } = { tc: outcome.toolCall, execRes: outcome.result.execRes };
              if (tc.name === 'ToolSearch' && !execRes.isError) {
                const out = execRes.output as { activated?: unknown } | undefined;
                const activatedNames = Array.isArray(out?.activated) ? out.activated.map(String) : [];
                if (activatedNames.length > 0) {
                  const currentNames = new Set(tools.map((t) => t.name));
                  let added = false;
                  for (const activatedName of activatedNames) {
                    if (currentNames.has(activatedName) || excludedTools.has(activatedName)) continue;
                    const spec = allPermitted.find((t) => t.name === activatedName);
                    if (spec) {
                      tools.push(spec);
                      currentNames.add(spec.name);
                      added = true;
                    }
                  }
                  if (added) {
                    tools.sort((a, b) => a.name.localeCompare(b.name));
                  }
                }
              }
              if (params.background) {
                subToolCount += 1;
                k.pendingWorkLedger.updateSubagentProgress(conv.id, ctx.subagentId, {
                  toolCallCount: subToolCount,
                  lastActivity: tc.name,
                });
              }
              k.workingState.observeToolOutcome(conv.id, tc.name, tc.arguments, Boolean(execRes.isError), execRes.output);
              if (
                !execRes.isError &&
                params.origin !== 'voice' &&
                (execRes.imageAttachment ||
                  execRes.fileAttachment ||
                  execRes.voiceAttachment ||
                  execRes.videoAttachment ||
                  execRes.handoffCard ||
                  execRes.renderedCard)
              ) {
                const subAuthor = conv.isGroup
                  ? { id: speaker.id, name: speaker.name, kind: 'agent' as const }
                  : undefined;
                await k.publishToolArtifacts(conv.id, conv.ownerUserId, ctx.subagentId, execRes, subAuthor);
                k.db.updateAgentFields(conv.id, { lastActivityAtMs: Date.now() });
              }
              const collectedVision = k.collectVisionFrames(execRes);
              if (collectedVision.length > 0) {
                subVisionFrames.push(...collectedVision);
              }
              messages.push({
                role: 'tool',
                toolCallId: tc.id,
                name: tc.name,
                content: capToolResultContent(execRes.output, {
                  spillStore: k.toolSpills,
                  agentId: conv.id,
                  toolName: tc.name,
                }),
                isError: execRes.isError,
              });
            },
          });
        } finally {
          subPrefetcher.discardAll();
        }
        if (subVisionFrames.length > 0) {
          messages.push(k.buildVisionObservationMessage(subVisionFrames));
        }

        persistSession(ctx.subagentId, subStartedAtMs, 'running', messages, subStepsCompleted);
        lastStepExecutedToolCalls = toolCalls.length > 0;
        const loopCheck = checkForAgentMessageLooping({
          currentMessages: messages,
          isToolCall: true,
          minRepetitions: 3,
          shouldOnlyCheckToolArgs: true,
        });
        if (loopCheck.loopDetected) {
          if (turnState.onMultiMessageLoopDetected() === 'nudge') {
            messages.push(
              createLoopReminderMessage({
                kind: loopCheck.loopKind,
                evidenceFingerprint: loopCheck.evidenceFingerprint,
              }),
            );
          } else {
            loopBrokeEarly = true;
            break;
          }
        }
      }

      if (ctx.signal.aborted) {
        persistSession(ctx.subagentId, subStartedAtMs, 'aborted', messages, subStepsCompleted, {
          endedAtMs: Date.now(),
        });
        return { ok: false, result: '', aborted: true };
      }
      if (!loopBrokeEarly && lastStepExecutedToolCalls) {
        messages.push({ role: 'user', content: createMaxStepsWrapUpPrompt(maxSteps) });
        let wrapUpText = '';
        const wrapThinkSplitter = new ThinkTagSplitter();
        try {
          for await (const { event } of k.router.streamWithFallback(
            speaker.id,
            {
              messages,
              tools: [],
              signal: ctx.signal,
              metadata: {
                agentId: conv.id,
                botId: speaker.id,
                botName: speaker.name,
                subagentType: params.subagentType,
              },
            },
            'subagent',
            routeSnapshot,
          )) {
            if (event.type === 'discard-prefix-as-reasoning') {
              wrapUpText = '';
            } else if (event.type === 'text') {
              for (const part of wrapThinkSplitter.push(event.delta)) {
                if (part.type === 'discard-prefix-as-reasoning') wrapUpText = '';
                else if (part.type === 'text') wrapUpText += part.delta;
              }
            } else if (event.type === 'usage') {
              const u = event.usage;
              totalSubTokens +=
                u.input + u.output + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.reasoning ?? 0);
              k.db.recordUsage({
                userId: params.userId,
                agentId: conv.id,
                subagentId: ctx.subagentId,
                providerId: lastCandidateInfo.providerId,
                profileId: lastCandidateInfo.profileId,
                model: lastCandidateInfo.model,
                kind: 'subagent',
                input: u.input,
                output: u.output,
                cacheRead: u.cacheRead,
                cacheWrite: u.cacheWrite,
                reasoning: u.reasoning,
              });
            }
          }
          for (const part of wrapThinkSplitter.finish()) {
            if (part.type === 'discard-prefix-as-reasoning') wrapUpText = '';
            else if (part.type === 'text') wrapUpText += part.delta;
          }
        } catch {
          if (ctx.signal.aborted) {
            persistSession(ctx.subagentId, subStartedAtMs, 'aborted', messages, subStepsCompleted, {
              endedAtMs: Date.now(),
            });
            return { ok: false, result: '', aborted: true };
          }
        }
        if (ctx.signal.aborted) {
          persistSession(ctx.subagentId, subStartedAtMs, 'aborted', messages, subStepsCompleted, {
            endedAtMs: Date.now(),
          });
          return { ok: false, result: '', aborted: true };
        }
        const trimmed = wrapUpText.trim();
        finalText = trimmed || createSubagentMaxStepsFallbackText(maxSteps);
      }
      if (activeWorktree) {
        worktreeDiff = await summarizeWorktreeDiff(activeWorktree.worktreePath, activeWorktree.baseCommit);
        if (worktreeDiff?.changedFiles && worktreeDiff.changedFiles.length > 0) {
          k.workerChangedFiles.set(ctx.subagentId, worktreeDiff.changedFiles.slice(0, 12));
        }
      }
      const finalResult = finalText || 'Subagent task completed.';
      persistSession(ctx.subagentId, subStartedAtMs, 'done', messages, subStepsCompleted, {
        result: finalResult,
        endedAtMs: Date.now(),
      });
      return { ok: true, result: finalResult };
    },
  );

  if (params.background) {
    if (params.wakeParent === false) {
      k.backgroundWakeSkip.add(record.id);
    }
    k.pendingWorkLedger.armSubagent(conv.id, record.id, {
      title: params.prompt.slice(0, 120),
      prompt: params.prompt,
      subagentType: params.subagentType,
      ...(conv.isGroup && params.parentAgentId !== conv.id ? { speakerIds: [params.parentAgentId] } : {}),
    });
    k.syncActiveProgress(conv.id, { publish: true });
  }

  const mapped = promise.then((outcome) => ({
    ok: outcome.status === 'done',
    result: outcome.result,
    ...(outcome.error ? { error: outcome.error } : {}),
    subagentId: record.id,
    tokensUsed: totalSubTokens,
    ...(activeWorktree
      ? {
          worktreePath: activeWorktree.worktreePath,
          worktreeBranch: activeWorktree.branch,
          ...(worktreeDiff ? { changedFiles: worktreeDiff.changedFiles, diffStat: worktreeDiff.diffStat } : {}),
        }
      : {}),
  }));
  return { record, promise: mapped };
}
