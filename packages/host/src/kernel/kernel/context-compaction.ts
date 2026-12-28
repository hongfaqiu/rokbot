import type { TolerantTranscriptEntry } from '@rokbot/protocol';
import { HttpError } from '../../util/http.js';
import { uuid } from '../../util/ids.js';
import { compactMessagesInPlaceForOverflow } from '../compaction.js';
import { analyzeLegacyToolBloat, buildSlimmedHistorySummary, estimateChatMessagesSize, estimateTextTokens, findSafeSlimSplitSeq, type LegacyToolBloatStats, partitionDeferredTools, type SummarizableEntry } from '../engine/index.js';
import type { ChatMessage } from '../providers/types.js';
import type { AgentKernel } from '../kernel.js';
import { type PrefixCacheStatus, type WorkerContextSnapshot, type PrefixBreakReason, computeActiveTranscriptWindow } from './helpers.js';

export function inspectContext(k: AgentKernel, agentId: string, includeItems = false, category = 'all', opts?: { workerId?: string }) {
  const candidates = k.router.resolveCandidates(agentId);
  const contextWindowTokens = candidates[0]?.contextWindowTokens ?? 128_000;
  const summaryThresholdTokens = candidates[0]?.summaryThresholdTokens ?? Math.round(contextWindowTokens * 0.75);
  const allEntries = k.db.getTranscriptTail(agentId, undefined, 500).entries;
  const agent = k.db.getAgentRecord(agentId);

  const allPermittedTools = k.tools.getToolsForAgent(agentId, {
    conversationAgentId: agentId,
    userId: agent?.ownerUserId,
  });
  const partitionedTools = partitionDeferredTools(
    allPermittedTools,
    k.getEffectiveActivatedTools(agentId),
    agent
      ? k.getDeferredPartitionOptions(agentId, agent, false)
      : { enabled: process.env.ROKBOT_DEFERRED_TOOLS !== '0', hideHeavyTools: false },
  );
  const offeredTools = partitionedTools.activeTools;
  const deferredCount = partitionedTools.deferredTools.length;

  // 1) Measure real assembled system prompt tokens + active offered tool schema tokens
  let systemPromptTokens = 0;
  if (agent) {
    const boxEnv = k.resolvePromptBoxEnv(agentId, agent.ownerUserId);
    const assembled = k.prompts.assemble({
      role: 'parent',
      speaker: agent,
      conversation: agent,
      userId: agent.ownerUserId,
      isGroup: agent.isGroup,
      ...boxEnv,
      extraRuntimeSections: k.buildExtraRuntimeSections(agentId, partitionedTools.deferredCatalog, {
        speaker: agent,
      }),
    });
    systemPromptTokens = estimateTextTokens(assembled.prompt);
  }

  const toolSchemaTokens = offeredTools.length > 0 ? estimateTextTokens(JSON.stringify(offeredTools)) : 0;

  const latestCmp = k.db.getLatestActiveCompaction(agentId);
  const lastCompactionAtMs = latestCmp?.timestampMs ?? null;
  const activeEntries = k.db.getActiveTranscriptAfterSeq(
    agentId,
    latestCmp ? (latestCmp.compactedThroughSeq ?? latestCmp.seq) : 0,
    Math.max(500, computeActiveTranscriptWindow(contextWindowTokens).limit),
  );

  let systemTokens = systemPromptTokens;
  let conversationTokens = 0;
  let toolResultTokens = 0;
  let reasoningTokens = 0;
  let visibleEntryCount = 0;
  const items: { id: string; kind: string; category: string; tokens: number; preview: string }[] = [];

  if (includeItems && (category === 'all' || category === 'system') && systemPromptTokens > 0) {
    items.push({
      id: 'system-prompt',
      kind: 'system-prompt',
      category: 'system',
      tokens: systemPromptTokens,
      preview: 'Assembled system prompt (role, policy, profile, memory, skills, environment)',
    });
  }
  if (includeItems && (category === 'all' || category === 'tools') && toolSchemaTokens > 0) {
    items.push({
      id: 'tool-schemas',
      kind: 'tool-schemas',
      category: 'tools',
      tokens: toolSchemaTokens,
      preview:
        deferredCount > 0
          ? `工具定义 (${offeredTools.length} active / ${allPermittedTools.length} total, ${deferredCount} deferred): ${offeredTools.slice(0, 12).map((t) => t.name).join(', ')}${offeredTools.length > 12 ? ', ...' : ''}`
          : `工具定义 (${offeredTools.length}): ${offeredTools.slice(0, 12).map((t) => t.name).join(', ')}${offeredTools.length > 12 ? ', ...' : ''}`,
    });
  }

  if (latestCmp) {
    const sumText = String(latestCmp.summary ?? '');
    const cmpTok = Math.max(1, estimateTextTokens(sumText));
    systemTokens += cmpTok;
    if (includeItems && (category === 'all' || category === 'system')) {
      items.push({
        id: latestCmp.id ?? '',
        kind: 'context-compaction',
        category: 'system',
        tokens: cmpTok,
        preview: sumText.slice(0, 120),
      });
    }
  }

  for (const e of activeEntries) {
    if ((e as { branched?: boolean }).branched) continue;
    if (e.kind === 'turn-started' || e.kind === 'turn-ended' || e.kind === 'runtime-context') continue;
    visibleEntryCount += 1;
    const jsonStr = JSON.stringify(e);
    let tok = Math.max(1, estimateTextTokens(jsonStr));
    let cat = 'other';
    if (e.kind === 'message') {
      const role = (e as { role?: string }).role;
      if (role === 'system') {
        systemTokens += tok;
        cat = 'system';
      } else {
        conversationTokens += tok;
        cat = 'conversation';
      }
    } else if (e.kind === 'send-message' || e.kind === 'agent-message' || e.kind === 'voice-call') {
      conversationTokens += tok;
      cat = 'conversation';
    } else if (e.kind === 'user-attachment') {
      const mime = String((e as { mimeType?: string; attachment?: { mimeType?: string } }).mimeType ?? (e as { attachment?: { mimeType?: string } }).attachment?.mimeType ?? '');
      if (mime.startsWith('image/')) tok += 1024;
      conversationTokens += tok;
      cat = 'conversation';
    } else if (e.kind === 'tool-call' || e.kind === 'tool-result') {
      toolResultTokens += tok;
      cat = 'toolResults';
    } else if (e.kind === 'reasoning') {
      reasoningTokens += tok;
      cat = 'reasoning';
    }

    if (includeItems && (category === 'all' || category === cat)) {
      items.push({
        id: e.id ?? '',
        kind: e.kind,
        category: cat,
        tokens: tok,
        preview: jsonStr.slice(0, 120),
      });
    }
  }

  const estTotal = systemTokens + toolSchemaTokens + conversationTokens + toolResultTokens + reasoningTokens;
  const obs = k.lastObservedContext.get(agentId);
  const minPlausibleLiveTokens = Math.floor((systemPromptTokens + toolSchemaTokens) * 0.5);
  const useLive =
    Boolean(obs && obs.inputTokens > 0 && obs.inputTokens >= minPlausibleLiveTokens) &&
    (lastCompactionAtMs === null || (obs?.observedAtMs ?? 0) >= lastCompactionAtMs);

  let outSystem = systemTokens;
  let outTools = toolSchemaTokens;
  let outConversation = conversationTokens;
  let outToolResults = toolResultTokens;
  let outReasoning = reasoningTokens;
  let usedTokens = estTotal;
  let source: 'live' | 'estimated' = 'estimated';
  let observedAt: number | null = null;
  let promptCache: {
    supported: boolean;
    hitRatePercent: number;
    uncachedInputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    hitRatio: number;
    status?: PrefixCacheStatus;
    breakReason?: PrefixBreakReason;
  } = {
    supported: false,
    hitRatePercent: 0,
    uncachedInputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    hitRatio: 0,
  };

  if (useLive && obs) {
    usedTokens = obs.inputTokens;
    source = 'live';
    observedAt = obs.observedAtMs;
    const hitRatio = obs.inputTokens > 0 ? Number((obs.cacheReadTokens / obs.inputTokens).toFixed(4)) : 0;
    promptCache = {
      supported: obs.cacheReadTokens > 0 || obs.cacheWriteTokens > 0 || obs.inputTokens > 0,
      hitRatePercent: Number((hitRatio * 100).toFixed(1)),
      uncachedInputTokens: Math.max(0, obs.inputTokens - obs.cacheReadTokens),
      cacheReadTokens: obs.cacheReadTokens,
      cacheWriteTokens: obs.cacheWriteTokens,
      hitRatio,
      ...(obs.cacheStatus !== undefined ? { status: obs.cacheStatus } : {}),
      ...(obs.cacheBreakReason !== undefined ? { breakReason: obs.cacheBreakReason } : {}),
    };
    const buckets: Array<{ key: 'system' | 'tools' | 'conversation' | 'toolResults' | 'reasoning'; est: number }> = [
      { key: 'system', est: systemTokens },
      { key: 'tools', est: toolSchemaTokens },
      { key: 'conversation', est: conversationTokens },
      { key: 'toolResults', est: toolResultTokens },
      { key: 'reasoning', est: reasoningTokens },
    ];
    const activeBuckets = buckets.filter((b) => b.est > 0);
    if (estTotal > 0 && activeBuckets.length > 0) {
      const allocated = activeBuckets.map((b) => {
        const exact = (b.est / estTotal) * obs.inputTokens;
        const floor = Math.floor(exact);
        return { key: b.key, val: floor, rem: exact - floor };
      });
      let leftover = obs.inputTokens - allocated.reduce((s, a) => s + a.val, 0);
      allocated.sort((a, b) => b.rem - a.rem);
      for (let i = 0; i < allocated.length && leftover > 0; i++) {
        allocated[i]!.val += 1;
        leftover -= 1;
      }
      outSystem = 0;
      outTools = 0;
      outConversation = 0;
      outToolResults = 0;
      outReasoning = 0;
      for (const a of allocated) {
        if (a.key === 'system') outSystem = a.val;
        else if (a.key === 'tools') outTools = a.val;
        else if (a.key === 'conversation') outConversation = a.val;
        else if (a.key === 'toolResults') outToolResults = a.val;
        else if (a.key === 'reasoning') outReasoning = a.val;
      }
    } else {
      outSystem = obs.inputTokens;
      outTools = 0;
      outConversation = 0;
      outToolResults = 0;
      outReasoning = 0;
    }
  }

  const effectiveWindow = useLive && obs?.contextWindowTokens ? obs.contextWindowTokens : contextWindowTokens;
  const usagePercent = effectiveWindow > 0 ? Math.min(100, Math.round((usedTokens / effectiveWindow) * 100)) : 0;
  const health: 'ok' | 'warn' | 'critical' =
    usagePercent >= 90 ? 'critical' : usagePercent >= 75 ? 'warn' : 'ok';
  const primary = candidates[0];
  const model = obs?.model || primary?.model || '';
  const providerName = obs?.providerName || primary?.providerConfig?.name || primary?.providerId || '';
  const apiFormat = obs?.apiFormat || primary?.providerConfig?.apiFormat || primary?.provider?.apiFormat || '';

  const legacyToolBloat: LegacyToolBloatStats = analyzeLegacyToolBloat(activeEntries);
  const stickyWorker = k.getRecentStickyWorker(agentId);
  const stickyWorkerId = stickyWorker?.subagentId ?? null;
  const workerMap = new Map<string, WorkerContextSnapshot>();
  const liveSubs = k.subagents
    .listSubagents(agentId)
    .concat(
      k.subagents
        .listRunningForConversation(agentId, { excludeOrigin: 'voice' })
        .filter((r) => r.parentAgentId !== agentId),
    );
  const persistedSubs = k.db.db.open
    ? k.db.listSubagentSessionsForConversation(agentId, 16)
    : [];
  const resolveWorkerWindow = (modelName: string | undefined): number => {
    if (modelName) {
      const matched = k.router
        .resolveCandidates(agentId, 'subagent')
        .find((c) => c.model === modelName);
      if (matched?.contextWindowTokens) return matched.contextWindowTokens;
    }
    return candidates[0]?.contextWindowTokens ?? 128_000;
  };

  const subUsageMap = k.db.db.open ? k.db.getSubagentUsageTotals(agentId) : new Map();
  const analyzeWorkerMessages = (
    msgs: ChatMessage[],
    wantItems: boolean,
    catFilter: string,
  ): {
    breakdown: { system: number; tools: number; conversation: number; toolResults: number };
    items: Array<{
      id: string;
      category: string;
      title: string;
      subtitle: string;
      tokens: number;
      charCount: number;
      truncated: boolean;
      preview: string;
      content: string;
    }>;
  } => {
    let wSys = 0;
    let wConv = 0;
    let wToolRes = 0;
    const wItems: Array<{
      id: string;
      category: string;
      title: string;
      subtitle: string;
      tokens: number;
      charCount: number;
      truncated: boolean;
      preview: string;
      content: string;
    }> = [];
    msgs.forEach((m, idx) => {
      const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');
      const tok = Math.max(1, estimateTextTokens(text));
      const cat =
        m.role === 'system'
          ? 'system'
          : m.role === 'tool'
            ? 'toolResults'
            : 'conversation';
      if (cat === 'system') wSys += tok;
      else if (cat === 'toolResults') wToolRes += tok;
      else wConv += tok;
      if (wantItems && (catFilter === 'all' || catFilter === cat)) {
        const preview = text.replace(/\s+/g, ' ').trim().slice(0, 180);
        wItems.push({
          id: `wmsg-${idx}`,
          category: cat,
          title:
            m.role === 'system'
              ? 'System Prompt'
              : m.role === 'tool'
                ? `Tool Result`
                : m.role === 'assistant'
                  ? 'Assistant'
                  : 'User',
          subtitle: m.role,
          tokens: tok,
          charCount: text.length,
          truncated: text.length > 4000,
          preview,
          content: text.slice(0, 4000),
        });
      }
    });
    return {
      breakdown: {
        system: wSys,
        tools: 0,
        conversation: wConv,
        toolResults: wToolRes,
      },
      items: wItems,
    };
  };

  let selectedWorkerItems:
    | Array<{
        id: string;
        category: string;
        title: string;
        subtitle: string;
        tokens: number;
        charCount: number;
        truncated: boolean;
        preview: string;
        content: string;
      }>
    | undefined;

  for (const s of persistedSubs) {
    let msgCount = 0;
    let estTokens = 0;
    let parsedMsgs: ChatMessage[] = [];
    if (s.messagesJson && s.messagesJson.length > 2) {
      try {
        const parsed = JSON.parse(s.messagesJson) as unknown;
        if (Array.isArray(parsed)) {
          parsedMsgs = parsed as ChatMessage[];
          msgCount = parsedMsgs.length;
          estTokens = estimateChatMessagesSize(parsedMsgs).tokens;
        }
      } catch {
        msgCount = 0;
        estTokens = 0;
      }
    }
    const wantItems = Boolean(includeItems && opts?.workerId && opts.workerId === s.id);
    const analyzed = analyzeWorkerMessages(parsedMsgs, wantItems, category);
    if (wantItems) {
      selectedWorkerItems = analyzed.items;
    }
    const usageTotals = subUsageMap.get(s.id);
    const wObs = k.lastObservedWorkerContext.get(s.id);
    const win = wObs?.contextWindowTokens || resolveWorkerWindow(s.model);
    const used = wObs?.inputTokens && wObs.inputTokens > 0 ? wObs.inputTokens : estTokens;
    const pct = win > 0 ? Math.min(100, Math.round((used / win) * 100)) : 0;
    const cacheRead = wObs?.cacheReadTokens ?? 0;
    const cacheWrite = wObs?.cacheWriteTokens ?? 0;
    workerMap.set(s.id, {
      subagentId: s.id,
      subagentType: s.subagentType,
      status: s.status,
      isSticky: stickyWorkerId === s.id,
      model: wObs?.model || s.model || '',
      usedTokens: used,
      contextWindowTokens: win,
      remainingTokens: Math.max(0, win - used),
      usagePercent: pct,
      health: pct >= 90 ? 'critical' : pct >= 75 ? 'warn' : 'ok',
      source: wObs && wObs.inputTokens > 0 ? 'live' : 'estimated',
      inFlight: Boolean(wObs?.inFlight || s.status === 'running'),
      stepsCompleted: s.stepsCompleted,
      messageCount: msgCount,
      promptPreview: s.prompt.replace(/\s+/g, ' ').trim().slice(0, 100),
      promptCache: {
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        hitRatio: used > 0 && cacheRead > 0 ? Number((cacheRead / used).toFixed(4)) : 0,
      },
      breakdown: analyzed.breakdown,
      ...(usageTotals ? { usageTotals } : {}),
      ...(s.worktreeBranch ? { worktreeBranch: s.worktreeBranch } : {}),
      startedAtMs: s.startedAtMs,
      ...(s.endedAtMs ? { endedAtMs: s.endedAtMs } : {}),
      updatedAtMs: s.updatedAtMs,
    });
  }

  for (const r of liveSubs) {
    const existing = workerMap.get(r.id);
    const wObs = k.lastObservedWorkerContext.get(r.id);
    const win = wObs?.contextWindowTokens || existing?.contextWindowTokens || resolveWorkerWindow(r.model);
    const used = wObs?.inputTokens && wObs.inputTokens > 0 ? wObs.inputTokens : existing?.usedTokens ?? 0;
    const pct = win > 0 ? Math.min(100, Math.round((used / win) * 100)) : 0;
    const cacheRead = wObs?.cacheReadTokens ?? existing?.promptCache.cacheReadTokens ?? 0;
    const cacheWrite = wObs?.cacheWriteTokens ?? existing?.promptCache.cacheWriteTokens ?? 0;
    workerMap.set(r.id, {
      subagentId: r.id,
      subagentType: r.subagentType,
      status: r.status,
      isSticky: stickyWorkerId === r.id,
      model: wObs?.model || r.model || existing?.model || '',
      usedTokens: used,
      contextWindowTokens: win,
      remainingTokens: Math.max(0, win - used),
      usagePercent: pct,
      health: pct >= 90 ? 'critical' : pct >= 75 ? 'warn' : 'ok',
      source: wObs && wObs.inputTokens > 0 ? 'live' : existing?.source ?? 'estimated',
      inFlight: Boolean(r.status === 'running' || wObs?.inFlight),
      stepsCompleted: Math.max(r.stepsCompleted, existing?.stepsCompleted ?? 0),
      messageCount: existing?.messageCount ?? 0,
      promptPreview: r.prompt.replace(/\s+/g, ' ').trim().slice(0, 100),
      promptCache: {
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        hitRatio: used > 0 && cacheRead > 0 ? Number((cacheRead / used).toFixed(4)) : 0,
      },
      ...(existing?.breakdown ? { breakdown: existing.breakdown } : {}),
      ...(existing?.usageTotals ? { usageTotals: existing.usageTotals } : {}),
      ...(existing?.worktreeBranch ? { worktreeBranch: existing.worktreeBranch } : {}),
      startedAtMs: r.startedAtMs,
      ...(r.endedAtMs ? { endedAtMs: r.endedAtMs } : {}),
      updatedAtMs: Math.max(existing?.updatedAtMs ?? 0, r.endedAtMs ?? r.startedAtMs),
    });
  }

  const workers = [...workerMap.values()]
    .sort((a, b) => {
      if (a.status === 'running' && b.status !== 'running') return -1;
      if (b.status === 'running' && a.status !== 'running') return 1;
      if (a.isSticky && !b.isSticky) return -1;
      if (b.isSticky && !a.isSticky) return 1;
      return b.updatedAtMs - a.updatedAtMs;
    })
    .slice(0, 12);

  const maxWorker = workers.reduce<WorkerContextSnapshot | null>(
    (best, w) => (!best || w.usagePercent > best.usagePercent ? w : best),
    null,
  );
  const maxWorkerUsagePercent = maxWorker?.usagePercent ?? 0;
  const maxUsagePercent = Math.max(usagePercent, maxWorkerUsagePercent);
  const aggregate = {
    mainUsagePercent: usagePercent,
    mainHealth: health,
    workerCount: workers.length,
    activeWorkerCount: workers.filter((w) => w.status === 'running').length,
    stickyWorkerCount: workers.filter((w) => w.isSticky).length,
    maxWorkerUsagePercent,
    maxUsagePercent,
    totalUsedTokens: usedTokens + workers.reduce((s, w) => s + w.usedTokens, 0),
    overallHealth: (maxUsagePercent >= 90 ? 'critical' : maxUsagePercent >= 75 ? 'warn' : 'ok') as
      | 'ok'
      | 'warn'
      | 'critical',
    highestWorkerId: maxWorker?.subagentId ?? null,
  };

  return {
    agentId,
    usedTokens,
    contextWindowTokens: effectiveWindow,
    remainingTokens: Math.max(0, effectiveWindow - usedTokens),
    usagePercent,
    health,
    source,
    observedAt,
    inFlight: Boolean(obs?.inFlight),
    model,
    providerName,
    apiFormat,
    promptCache,
    breakdown: {
      system: outSystem,
      tools: outTools,
      conversation: outConversation,
      toolResults: outToolResults,
      ...(outReasoning > 0 ? { reasoning: outReasoning } : {}),
    },
    compaction: {
      lastCompactedAtMs: lastCompactionAtMs,
      entryCount: visibleEntryCount,
      thresholdTokens: summaryThresholdTokens,
      workerPolicy: {
        resumeThresholdPercent: 70,
        stepThresholdPercent: 78,
        idleCompactionEnabled: true,
        overflowRetryEnabled: true,
      },
    },
    aggregate,
    legacyToolBloat,
    stickyWorkerId,
    workers,
    executionMode: agent ? k.resolveAgentExecutionMode(agent.ownerUserId, agentId) : 'adaptive',
    lastForkParity: k.lastForkParityByAgent.get(agentId) ?? null,
    microCompaction: k.lastMicroCompactionByAgent.get(agentId) ?? null,
    ...(opts?.workerId ? { selectedWorkerId: opts.workerId } : {}),
    ...(selectedWorkerItems ? { workerItems: selectedWorkerItems } : {}),
    ...(includeItems ? { items } : {}),
  };
}

export async function slimLegacyContext(k: AgentKernel, agentId: string, opts?: { keepRecentMessages?: number; archiveToSubagentHistory?: boolean }) {
  const now = Date.now();
  const recent = (k.compactTimestamps.get(agentId) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 6) {
    throw new HttpError(429, 'context compaction rate limit exceeded (max 6 per 10 min)');
  }

  const agent = k.db.getAgentRecord(agentId);
  if (!agent) throw new HttpError(404, `unknown agent: ${agentId}`);

  const before = k.inspectContext(agentId, false);
  const latestCmp = k.db.getLatestActiveCompaction(agentId);
  const boundary = latestCmp ? (latestCmp.compactedThroughSeq ?? latestCmp.seq) : 0;
  const activeEntries = k.db.getActiveTranscriptAfterSeq(agentId, boundary, 2000);
  const keepRecentMessages = opts?.keepRecentMessages ?? 12;
  const splitSeq = findSafeSlimSplitSeq(activeEntries, keepRecentMessages);

  if (splitSeq <= 0) {
    return {
      ok: true,
      slimmed: false,
      reason: 'already-slim',
      archivedEntriesCount: 0,
      archivedToolEntries: 0,
      tokensBefore: before.usedTokens,
      tokensAfter: before.usedTokens,
      savedTokens: 0,
      snapshot: before,
    };
  }

  recent.push(now);
  k.compactTimestamps.set(agentId, recent);

  const archived = activeEntries.filter((e) => typeof e.seq === 'number' && e.seq <= splitSeq);
  const det = buildSlimmedHistorySummary(archived, { priorSummary: latestCmp?.summary });
  let summary = det.summary;
  if (!k.isDemoLlmMode() && archived.length >= 8) {
    try {
      const res = await k.summarizer.summarizeNow({
        agentId,
        entries: archived as unknown as SummarizableEntry[],
        tokensBefore: before.usedTokens,
        useLlm: true,
        warmPrefix: k.buildWarmCompactionPrefix(agentId),
        streamSummaryFn: (p) => k.streamSummaryText(p),
        fallbackSummary: det.summary,
      });
      if (res.summary?.trim()) summary = res.summary.trim();
    } catch {
      summary = det.summary;
    }
  }

  if (opts?.archiveToSubagentHistory !== false && det.archivedToolEntries > 0 && k.db.db.open) {
    k.db.upsertSubagentSession({
      id: `sub-archived-${uuid().slice(0, 8)}`,
      parentAgentId: agentId,
      conversationAgentId: agentId,
      subagentType: 'generalPurpose',
      prompt: '[Archived main-thread tool history]',
      status: 'archived',
      messagesJson: '[]',
      result: summary.slice(0, 16_000),
      stepsCompleted: det.archivedToolEntries,
      tokensUsed: before.breakdown.toolResults,
      background: true,
      startedAtMs: now,
      endedAtMs: now,
    });
  }

  const tokensAfterEstimate = Math.max(200, Math.ceil(summary.length / 4) + 180);
  const entry = k.db.appendTranscriptEntry(agentId, {
    kind: 'context-compaction',
    id: `slim-${uuid().slice(0, 12)}`,
    summary,
    isSummary: true,
    compactedThroughSeq: splitSeq,
    slimmedTools: true,
    archivedToolEntries: det.archivedToolEntries,
    compactedEntriesCount: archived.length,
    tokensBefore: before.usedTokens,
    tokensAfter: tokensAfterEstimate,
    forced: true,
    timestampMs: now,
  } as unknown as TolerantTranscriptEntry);

  k.lastObservedContext.delete(agentId);
  k.invalidateSentPrefixState(agentId);
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId, entry },
    { ownerUserId: agent.ownerUserId, agentId },
  );

  const after = k.inspectContext(agentId, false);
  return {
    ok: true,
    slimmed: true,
    splitSeq,
    archivedEntriesCount: archived.length,
    archivedToolEntries: det.archivedToolEntries,
    tokensBefore: before.usedTokens,
    tokensAfter: after.usedTokens,
    savedTokens: Math.max(0, before.usedTokens - after.usedTokens),
    snapshot: after,
    message: summary,
  };
}

export async function compactWorkerContext(k: AgentKernel, agentId: string, subagentId: string, opts?: { useLlm?: boolean }) {
  const live = k.subagents.getSubagent(subagentId);
  if (live && live.status === 'running') {
    throw new HttpError(409, `worker ${subagentId} is currently running; stop it before compacting`);
  }
  const session = k.db.getSubagentSession(subagentId);
  if (!session) throw new HttpError(404, `worker session not found: ${subagentId}`);
  if (session.conversationAgentId !== agentId && session.parentAgentId !== agentId) {
    throw new HttpError(403, 'forbidden');
  }
  if (session.status === 'running') {
    throw new HttpError(409, `worker ${subagentId} is currently running; stop it before compacting`);
  }

  let msgs: ChatMessage[] = [];
  try {
    const parsed = JSON.parse(session.messagesJson) as unknown;
    if (Array.isArray(parsed)) msgs = parsed as ChatMessage[];
  } catch {
    msgs = [];
  }
  const tokensBefore = estimateChatMessagesSize(msgs).tokens;
  if (msgs.length <= 5) {
    return {
      ok: true,
      subagentId,
      compacted: false,
      reason: 'too-short',
      tokensBefore,
      tokensAfter: tokensBefore,
      messageCountBefore: msgs.length,
      messageCountAfter: msgs.length,
      snapshot: k.inspectContext(agentId, false),
    };
  }

  const useLlm = opts?.useLlm ?? !k.isDemoLlmMode();
  const compacted = await compactMessagesInPlaceForOverflow({
    agentId,
    messages: msgs,
    attempt: 1,
    summarizer: k.summarizer,
    useLlm,
    streamSummaryFn: useLlm ? (p) => k.streamSummaryText(p) : undefined,
  });

  if (!compacted) {
    return {
      ok: true,
      subagentId,
      compacted: false,
      reason: 'no-op',
      tokensBefore,
      tokensAfter: tokensBefore,
      messageCountBefore: msgs.length,
      messageCountAfter: msgs.length,
      snapshot: k.inspectContext(agentId, false),
    };
  }

  const tokensAfter = estimateChatMessagesSize(compacted.messages).tokens;
  k.db.upsertSubagentSession({
    id: session.id,
    parentAgentId: session.parentAgentId,
    conversationAgentId: session.conversationAgentId,
    subagentType: session.subagentType,
    prompt: session.prompt,
    status: session.status,
    ...(session.model ? { model: session.model } : {}),
    messagesJson: JSON.stringify(compacted.messages),
    ...(session.result !== undefined ? { result: session.result } : {}),
    ...(session.error !== undefined ? { error: session.error } : {}),
    stepsCompleted: session.stepsCompleted,
    tokensUsed: tokensAfter,
    ...(session.worktreePath ? { worktreePath: session.worktreePath } : {}),
    ...(session.worktreeBranch ? { worktreeBranch: session.worktreeBranch } : {}),
    ...(session.baseCommit ? { baseCommit: session.baseCommit } : {}),
    background: session.background,
    startedAtMs: session.startedAtMs,
    ...(session.endedAtMs !== undefined ? { endedAtMs: session.endedAtMs } : {}),
  });
  k.lastObservedWorkerContext.delete(subagentId);

  return {
    ok: true,
    subagentId,
    compacted: true,
    tokensBefore,
    tokensAfter,
    messageCountBefore: msgs.length,
    messageCountAfter: compacted.messages.length,
    snapshot: k.inspectContext(agentId, false),
  };
}

export async function compactIdleWorkersForAgent(k: AgentKernel, agentId: string, thresholdPercent = 65): Promise<number> {
  if (!k.db.db.open) return 0;
  const persisted = k.db.listSubagentSessionsForConversation(agentId, 20);
  let compactedCount = 0;
  for (const s of persisted) {
    if (s.status === 'running') continue;
    const live = k.subagents.getSubagent(s.id);
    if (live && live.status === 'running') continue;
    let msgs: ChatMessage[] = [];
    try {
      const parsed = JSON.parse(s.messagesJson) as unknown;
      if (Array.isArray(parsed)) msgs = parsed as ChatMessage[];
    } catch {
      continue;
    }
    if (msgs.length <= 5) continue;
    const win =
      k.router.resolveCandidates(agentId, 'subagent').find((c) => c.model === s.model)?.contextWindowTokens ??
      k.router.resolveCandidates(agentId)[0]?.contextWindowTokens ??
      128_000;
    const est = estimateChatMessagesSize(msgs).tokens;
    const pct = win > 0 ? (est / win) * 100 : 0;
    if (pct < thresholdPercent) continue;
    try {
      const res = await k.compactWorkerContext(agentId, s.id, { useLlm: !k.isDemoLlmMode() });
      if (res.compacted) compactedCount += 1;
    } catch {
      // non-fatal
    }
  }
  return compactedCount;
}

export async function compactAllWorkers(k: AgentKernel, agentId: string, opts?: { useLlm?: boolean }) {
  const persisted = k.db.db.open ? k.db.listSubagentSessionsForConversation(agentId, 24) : [];
  let compactedCount = 0;
  let skippedCount = 0;
  const results: Array<{ subagentId: string; compacted: boolean; reason?: string }> = [];
  for (const s of persisted) {
    const live = k.subagents.getSubagent(s.id);
    if (s.status === 'running' || live?.status === 'running') {
      skippedCount += 1;
      results.push({ subagentId: s.id, compacted: false, reason: 'running' });
      continue;
    }
    try {
      const res = await k.compactWorkerContext(agentId, s.id, opts);
      if (res.compacted) compactedCount += 1;
      else skippedCount += 1;
      results.push({
        subagentId: s.id,
        compacted: res.compacted,
        ...(res.reason ? { reason: res.reason } : {}),
      });
    } catch {
      skippedCount += 1;
      results.push({ subagentId: s.id, compacted: false, reason: 'error' });
    }
  }
  return {
    ok: true,
    compactedCount,
    skippedCount,
    results,
    snapshot: k.inspectContext(agentId, false),
  };
}

export async function compactScopedContext(k: AgentKernel, agentId: string, scope: 'main' | 'workers' | 'all' = 'main', opts?: { force?: boolean; resetIdleWorkers?: boolean }) {
  if (scope === 'workers') {
    return await k.compactAllWorkers(agentId);
  }
  const mainRes = await k.compactContext(agentId, opts?.force !== false);
  if (scope === 'all') {
    let resetWorkersCount = 0;
    if (opts?.resetIdleWorkers !== false && k.db.db.open) {
      const persisted = k.db.listSubagentSessionsForConversation(agentId, 40);
      for (const s of persisted) {
        const live = k.subagents.getSubagent(s.id);
        if (s.status === 'running' || live?.status === 'running') continue;
        k.workerResourceLock.release(s.id);
        k.lastObservedWorkerContext.delete(s.id);
        k.db.deleteSubagentSession(s.id);
        resetWorkersCount += 1;
      }
      k.lastStickyWorkerByConv.delete(agentId);
    }
    return {
      ...mainRes,
      scope: 'all' as const,
      resetWorkersCount,
      snapshot: k.inspectContext(agentId, false),
    };
  }
  return {
    ...mainRes,
    scope: 'main' as const,
  };
}

export function resetWorkerContext(k: AgentKernel, agentId: string, subagentId?: string) {
  if (subagentId) {
    const live = k.subagents.getSubagent(subagentId);
    if (live && live.conversationAgentId !== agentId && live.parentAgentId !== agentId) {
      throw new HttpError(403, 'forbidden');
    }
    const session = k.db.getSubagentSession(subagentId);
    if (session && session.conversationAgentId !== agentId && session.parentAgentId !== agentId) {
      throw new HttpError(403, 'forbidden');
    }
    if (live && live.status === 'running') {
      k.subagents.abortSubagent(subagentId, 'worker context reset', agentId);
    }
    k.workerResourceLock.release(subagentId);
    k.lastObservedWorkerContext.delete(subagentId);
    k.db.deleteSubagentSession(subagentId);
    const sticky = k.lastStickyWorkerByConv.get(agentId);
    if (sticky?.subagentId === subagentId) {
      k.lastStickyWorkerByConv.delete(agentId);
    }
  } else {
    k.lastStickyWorkerByConv.delete(agentId);
  }

  return {
    ok: true,
    resetSubagentId: subagentId ?? null,
    snapshot: k.inspectContext(agentId, false),
  };
}

export async function compactContext(k: AgentKernel, agentId: string, force = true) {
  const now = Date.now();
  const recent = (k.compactTimestamps.get(agentId) ?? []).filter((t) => now - t < 10 * 60_000);
  if (recent.length >= 6) {
    throw new HttpError(429, 'context compaction rate limit exceeded (max 6 per 10 min)');
  }
  recent.push(now);
  k.compactTimestamps.set(agentId, recent);

  const agent = k.db.getAgentRecord(agentId);
  if (!agent) throw new HttpError(404, `unknown agent: ${agentId}`);

  let interruptedActiveRun = false;
  if (agent.isRunning) {
    k.interruptAgentRun(agentId);
    interruptedActiveRun = true;
  }

  const before = k.inspectContext(agentId, false);
  await k.memoryExtractor.flushBeforeCompaction(agentId);
  const entries = k.db.getTranscriptTail(agentId, undefined, 500).entries;
  const { summary } = await k.summarizer.summarizeNow({
    agentId,
    entries: entries as unknown as SummarizableEntry[],
    tokensBefore: before.usedTokens,
    useLlm: !k.isDemoLlmMode(),
    warmPrefix: k.isDemoLlmMode() ? undefined : k.buildWarmCompactionPrefix(agentId),
    streamSummaryFn: (p) => k.streamSummaryText(p),
    fallbackSummary: `Compacted ${entries.length} entries (${before.usedTokens} tokens).`,
  });

  const tokensAfter = Math.max(200, Math.ceil(summary.length / 4) + 180);

  const entry = k.db.appendTranscriptEntry(agentId, {
    kind: 'context-compaction',
    id: `cmp-${uuid().slice(0, 12)}`,
    summary,
    isSummary: true,
    compactedEntriesCount: entries.length,
    tokensBefore: before.usedTokens,
    tokensAfter,
    forced: force,
    timestampMs: now,
  });
  k.lastObservedContext.delete(agentId);
  k.invalidateSentPrefixState(agentId);
  k.bus.publish(
    'transcript',
    { type: 'appended', agentId, entry },
    { ownerUserId: agent.ownerUserId, agentId },
  );

  const snapshot = k.inspectContext(agentId, false);
  return {
    ok: true,
    compacted: true,
    interruptedActiveRun,
    snapshot,
    message: summary,
  };
}
