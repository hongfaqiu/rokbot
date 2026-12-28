import path from 'node:path';
import type { ScenarioKey, TolerantTranscriptEntry } from '@rokbot/protocol';
import type { AgentRecord, HostDatabase } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { appendDegradedToolSummary, formatDegradedHistoricalToolCall, partitionDeferredTools } from '../engine/index.js';
import { resolveEffectiveProactiveCallEnabled } from '../proactive.js';
import { formatLocalTimestamp, formatRuntimeContextDeltaReminder, type PromptRole, type RuntimeContextSection } from '../prompt-assembler.js';
import { stripThinkTagBlocks } from '../providers/think-tag-filter.js';
import type { ChatMessage, ToolCall } from '../providers/types.js';
import { formatCardAssistantPrompt, formatFormSubmissionPrompt, formatWidgetSelectionPrompt } from '../widget-selection.js';
import { DEMO_ONLY_TOOL_NAMES } from '../tools.js';
import type { AgentKernel } from '../kernel.js';
import { computeActiveTranscriptWindow, capToolResultContent, type RawAttachmentRef } from './helpers.js';

export function buildChatHistory(k: AgentKernel, conversationAgentId: string, speaker: AgentRecord, opts?: {
      role?: PromptRole;
      userId?: string;
      voiceCallMode?: boolean;
      scenario?: ScenarioKey;
      syncedAttachments?: Array<{ name: string; hostPath: string; boxPath: string }>;
      injectedUserPrompt?: string;
      includeUserTimestamps?: boolean;
      pinSystemBaseline?: boolean;
      isOnboarding?: boolean;
      externalMemorySection?: string | null;
    }): ChatMessage[] {
  const conversation = k.db.getAgentRecord(conversationAgentId) ?? speaker;
  const effectiveUserId = opts?.userId ?? speaker.ownerUserId;
  const dualBrainFrontdesk =
    k.isDualBrainFrontdeskEnabled(effectiveUserId, conversationAgentId) &&
    !conversation.isGroup &&
    !opts?.voiceCallMode &&
    !opts?.isOnboarding &&
    opts?.role !== 'automation';
  const boxEnv = k.resolvePromptBoxEnv(conversationAgentId, effectiveUserId);
  const activeVisionCandidate = k.router.resolveCandidates(speaker.id, opts?.scenario)[0];
  const allPermittedForPrompt = k.tools.getToolsForAgent(speaker.id, {
    conversationAgentId,
    userId: effectiveUserId,
    modelSupportsVision: activeVisionCandidate?.supportsVision === true,
  });
  const activatedForPrompt = k.getEffectiveActivatedTools(conversationAgentId);
  const partitionedForPrompt = partitionDeferredTools(
    allPermittedForPrompt,
    activatedForPrompt,
    k.getDeferredPartitionOptions(conversationAgentId, speaker, opts?.voiceCallMode),
  );
  const frontdeskForPrompt = dualBrainFrontdesk
    ? k.resolveDualBrainFrontdeskTools(
        allPermittedForPrompt,
        activatedForPrompt,
        partitionedForPrompt.deferredCatalog,
      )
    : null;
  // Static replay allowlist (independent of ToolSearch's per-turn deferred expansion) so the
  // historical prefix never rewrites mid-conversation and KV Cache prefixes stay stable.
  // Dual-brain frontdesk reuses the static offeredToolNames (SLIM ∪ ON_DEMAND ∩ permitted).
  const allowedHistoricalToolNames = new Set(
    dualBrainFrontdesk
      ? [...frontdeskForPrompt!.offeredToolNames]
      : [
          ...allPermittedForPrompt.map((t) => t.name),
          // Demo-only built-ins are hidden from real-provider tool specs but stay replayable in
          // single-brain/demo test flows.
          ...DEMO_ONLY_TOOL_NAMES,
        ],
  );
  const assembled = k.prompts.assemble({
    role: opts?.role ?? 'parent',
    speaker,
    conversation,
    userId: effectiveUserId,
    isGroup: conversation.isGroup,
    voiceCallMode: opts?.voiceCallMode,
    dualBrainFrontdesk,
    proactiveCallEnabled:
      !conversation.isGroup &&
      resolveEffectiveProactiveCallEnabled(k.db, speaker.id, effectiveUserId),
    scenario: opts?.scenario,
    modelSupportsVision: activeVisionCandidate?.supportsVision === true,
    ...boxEnv,
    syncedAttachments: opts?.syncedAttachments,
    extraRuntimeSections: k.buildExtraRuntimeSections(
      conversationAgentId,
      frontdeskForPrompt ? frontdeskForPrompt.onDemandCatalog : partitionedForPrompt.deferredCatalog,
      { voiceCallMode: opts?.voiceCallMode, speaker, externalMemorySection: opts?.externalMemorySection },
    ),
  });

  const latestCmp = k.db.getLatestActiveCompaction(conversationAgentId);
  const afterSeq = latestCmp ? (latestCmp.compactedThroughSeq ?? latestCmp.seq) : 0;

  const transcriptWin = computeActiveTranscriptWindow(activeVisionCandidate?.contextWindowTokens, {
    voiceCallMode: opts?.voiceCallMode,
  });
  const slice = k.db.getActiveTranscriptAfterSeq(conversationAgentId, afterSeq, transcriptWin.limit, {
    windowStride: transcriptWin.windowStride,
    excludeTurnMarkers: true,
  });
  let effectiveSystemPrompt = assembled.prompt;
  let pendingVoiceRuntimeDelta: string | null = null;
  let pendingAnchoredRuntimeDelta: { anchorEntryId?: string; content: string } | null = null;
  let activeBaseline: ReturnType<HostDatabase['getPromptBaseline']> = null;
  if (opts?.pinSystemBaseline) {
    const baselineKey = `${conversationAgentId}:${speaker.id}:${opts?.role ?? 'parent'}:${opts?.voiceCallMode ? 'voice' : 'chat'}`;
    activeBaseline = k.db.getPromptBaseline(baselineKey);
    if (!activeBaseline || activeBaseline.staticDigest !== assembled.staticDigest) {
      const serializedRuntime = JSON.stringify(assembled.runtimeContext.sections);
      k.db.upsertPromptBaseline({
        cacheKey: baselineKey,
        agentId: conversationAgentId,
        staticDigest: assembled.staticDigest,
        pinnedSystemPrompt: assembled.prompt,
        initialRuntimeDigest: assembled.runtimeContext.digest,
        lastRuntimeSectionsJson: serializedRuntime,
        lastRuntimeDigest: assembled.runtimeContext.digest,
      });
      activeBaseline = k.db.getPromptBaseline(baselineKey);
    } else {
      effectiveSystemPrompt = activeBaseline.pinnedSystemPrompt;
      if (assembled.runtimeContext.digest !== activeBaseline.lastRuntimeDigest) {
        let prevSections: RuntimeContextSection[] = [];
        try {
          const parsed = JSON.parse(activeBaseline.lastRuntimeSectionsJson);
          if (Array.isArray(parsed)) prevSections = parsed as RuntimeContextSection[];
        } catch {
          prevSections = [];
        }
        const deltaText = formatRuntimeContextDeltaReminder(
          prevSections,
          assembled.runtimeContext.sections,
        );
        if (deltaText) {
          if (opts?.voiceCallMode) {
            pendingVoiceRuntimeDelta = deltaText;
          } else {
            // Anchor the delta immediately before the latest user message (if present)
            // so the user's prompt stays final on this turn and the sequence stays
            // byte-identical on all future turns. Coalesce rapid updates for the same
            // anchorEntryId in place instead of appending stacked <system-reminder> blocks.
            let anchorEntryId: string | undefined;
            let existingDeltaIdx = -1;
            for (let k = slice.length - 1; k >= 0; k--) {
              const cand = slice[k]!;
              if (cand.kind === 'message' && (cand as { role?: string }).role === 'user' && cand.id) {
                anchorEntryId = cand.id;
                break;
              }
              if (cand.kind === 'send-message' || cand.kind === 'tool-result') break;
            }
            if (anchorEntryId) {
              for (let k = slice.length - 1; k >= 0; k--) {
                const cand = slice[k]!;
                if (cand.kind === 'send-message' || cand.kind === 'tool-result') break;
                if (
                  cand.kind === 'runtime-context' &&
                  (cand as { anchorEntryId?: string }).anchorEntryId === anchorEntryId &&
                  cand.id &&
                  !cand.id.startsWith('lane-')
                ) {
                  existingDeltaIdx = k;
                  break;
                }
              }
            }
            if (existingDeltaIdx >= 0) {
              const existingEntry = slice[existingDeltaIdx]!;
              const coalescedEntry = {
                ...existingEntry,
                digest: assembled.runtimeContext.digest,
                content: deltaText,
                timestampMs: Date.now(),
              } as unknown as TolerantTranscriptEntry;
              k.db.updateTranscriptEntry(conversationAgentId, coalescedEntry);
              slice[existingDeltaIdx] = coalescedEntry;
            } else {
              k.db.appendTranscriptEntry(conversationAgentId, {
                kind: 'runtime-context',
                id: `rctx-${uuid().slice(0, 10)}`,
                digest: assembled.runtimeContext.digest,
                content: deltaText,
                ...(anchorEntryId ? { anchorEntryId } : {}),
                timestampMs: Date.now(),
              } as unknown as TolerantTranscriptEntry);
              pendingAnchoredRuntimeDelta = { anchorEntryId, content: deltaText };
            }
            k.db.upsertPromptBaseline({
              cacheKey: baselineKey,
              agentId: conversationAgentId,
              staticDigest: activeBaseline.staticDigest,
              pinnedSystemPrompt: activeBaseline.pinnedSystemPrompt,
              initialRuntimeDigest: activeBaseline.initialRuntimeDigest,
              lastRuntimeSectionsJson: JSON.stringify(assembled.runtimeContext.sections),
              lastRuntimeDigest: assembled.runtimeContext.digest,
            });
            activeBaseline = k.db.getPromptBaseline(baselineKey);
          }
        }
      }
    }
  }

  const msgs: ChatMessage[] = [
    {
      role: 'system',
      content: effectiveSystemPrompt,
    },
  ];

  // Load latest unbranched compaction summary directly so it is never pushed out of a fixed tail window,
  // and retain active unbranched entries after `compactedThroughSeq` (never silently dropping retained turns).
  if (latestCmp?.summary) {
    msgs.push({ role: 'system', content: `Prior conversation summary:\n${latestCmp.summary}` });
  }
  const historyStartIdx = msgs.length;
  const anchoredDeltasByEntryId = new Map<string, string[]>();
  const presentEntryIds = new Set<string>();
  for (const e of slice) {
    if (e.id) presentEntryIds.add(e.id);
  }
  for (const e of slice) {
    if (e.kind === 'runtime-context') {
      const anchor = (e as { anchorEntryId?: string }).anchorEntryId;
      const content = String((e as { content?: string }).content ?? '');
      if (anchor && presentEntryIds.has(anchor) && content.trim()) {
        const list = anchoredDeltasByEntryId.get(anchor) ?? [];
        list.push(content);
        anchoredDeltasByEntryId.set(anchor, list);
      }
    }
  }
  if (pendingAnchoredRuntimeDelta?.anchorEntryId && presentEntryIds.has(pendingAnchoredRuntimeDelta.anchorEntryId)) {
    const list = anchoredDeltasByEntryId.get(pendingAnchoredRuntimeDelta.anchorEntryId) ?? [];
    list.push(pendingAnchoredRuntimeDelta.content);
    anchoredDeltasByEntryId.set(pendingAnchoredRuntimeDelta.anchorEntryId, list);
  }
  const userTz = opts?.includeUserTimestamps
    ? k.db.getHostSettings(effectiveUserId).userTimeZone || 'Asia/Shanghai'
    : '';
  const formatEntryTimestampSuffix = (tsMs: unknown): string => {
    if (!opts?.includeUserTimestamps || typeof tsMs !== 'number' || tsMs <= 0) return '';
    return `\n\n[Local time: ${formatLocalTimestamp(tsMs, userTz)} (${userTz})]`;
  };
  const toolResultById = new Map<string, { output: unknown; isError: boolean }>();
  for (const e of slice) {
    if (e.kind === 'tool-result') {
      const tr = e as { toolCallId?: string; output?: unknown; isError?: boolean };
      if (tr.toolCallId) {
        toolResultById.set(tr.toolCallId, { output: tr.output, isError: Boolean(tr.isError) });
      }
    }
  }

  const skipAgedImages = process.env.ROKBOT_IMAGE_OPTIMIZE !== '0';
  const recentUserIndices = new Set<number>();
  const recentAttUserIndices = new Set<number>();
  if (skipAgedImages) {
    for (let idx = slice.length - 1; idx >= 0; idx--) {
      const cand = slice[idx] as Record<string, unknown>;
      if (cand.branched) continue;
      if (cand.kind === 'message' && (cand.role === 'user' || cand.fromAgent)) {
        if (recentUserIndices.size < 4) recentUserIndices.add(idx);
        const hasAtt =
          (Array.isArray(cand.attachments) && cand.attachments.length > 0) ||
          (Array.isArray(cand.attachmentPaths) && cand.attachmentPaths.length > 0);
        if (hasAtt && recentAttUserIndices.size < 4) recentAttUserIndices.add(idx);
      } else if (cand.kind === 'user-attachment') {
        if (recentAttUserIndices.size < 4) recentAttUserIndices.add(idx);
      }
      if (recentUserIndices.size >= 4 && recentAttUserIndices.size >= 4) break;
    }
  }
  const shouldSkipImageAt = (idx: number): boolean =>
    skipAgedImages && !recentUserIndices.has(idx) && !recentAttUserIndices.has(idx);

  let pendingRefs: RawAttachmentRef[] = [];
  let pendingAttachmentText = '';
  let pendingBatchId: string | undefined;
  let pendingClientNonce: string | undefined;
  let pendingTimestampMs: number | undefined;
  let pendingSkipImageLoad = false;
  let pendingToolCalls: ToolCall[] = [];
  const emittedToolResultIds = new Set<string>();
  const degradedAssistantMsgs = new WeakSet<ChatMessage>();
  const assistantContentSegments = new WeakMap<
    ChatMessage,
    Array<{ kind: 'prose' | 'degraded'; text: string }>
  >();
  const getAssistantContentSegments = (
    msg: ChatMessage,
  ): Array<{ kind: 'prose' | 'degraded'; text: string }> => {
    let segments = assistantContentSegments.get(msg);
    if (!segments) {
      segments = msg.content ? [{ kind: 'prose', text: msg.content }] : [];
      assistantContentSegments.set(msg, segments);
    }
    return segments;
  };
  const composeAssistantContent = (
    msg: ChatMessage,
    segments: Array<{ kind: 'prose' | 'degraded'; text: string }>,
  ) => {
    msg.content = segments
      .filter((s) => Boolean(s.text))
      .map((s) => s.text)
      .join('\n\n');
  };
  const appendAssistantProse = (msg: ChatMessage, text: string) => {
    const segments = getAssistantContentSegments(msg);
    const last = segments[segments.length - 1];
    if (last && last.kind === 'prose') {
      last.text = last.text ? `${last.text}\n\n${text}` : text;
    } else {
      segments.push({ kind: 'prose', text });
    }
    composeAssistantContent(msg, segments);
    if (segments.some((s) => s.kind === 'prose' && s.text)) {
      degradedAssistantMsgs.delete(msg);
    }
  };
  const appendAssistantDegradedSummary = (msg: ChatMessage, degradedText: string) => {
    const segments = getAssistantContentSegments(msg);
    const last = segments[segments.length - 1];
    if (last && last.kind === 'degraded') {
      last.text = appendDegradedToolSummary(last.text, degradedText);
    } else {
      segments.push({ kind: 'degraded', text: degradedText });
    }
    composeAssistantContent(msg, segments);
    // Only pure degraded summaries count as disposable orphan tool turns; once normal prose is
    // present the message contains user-visible content and must never be dropped as a tool turn.
    if (segments.some((s) => s.kind === 'prose' && s.text)) {
      degradedAssistantMsgs.delete(msg);
    } else {
      degradedAssistantMsgs.add(msg);
    }
  };
  let lastAssistantHasDegradedToolNote = false;

  const flushPending = () => {
    if (pendingRefs.length === 0) return;
    const textWithTs = `${pendingAttachmentText}${formatEntryTimestampSuffix(pendingTimestampMs)}`;
    msgs.push(
      k.buildUserChatMessage(
        conversationAgentId,
        textWithTs,
        pendingRefs,
        pendingSkipImageLoad ? { skipImageLoad: true } : undefined,
      ),
    );
    pendingRefs = [];
    pendingAttachmentText = '';
    pendingBatchId = undefined;
    pendingClientNonce = undefined;
    pendingTimestampMs = undefined;
    pendingSkipImageLoad = false;
    lastAssistantHasDegradedToolNote = false;
  };

  const flushToolCalls = () => {
    if (pendingToolCalls.length === 0) return;
    const calls = pendingToolCalls;
    pendingToolCalls = [];
    const keptCalls: ToolCall[] = [];
    const degradedCalls: ToolCall[] = [];
    for (const tc of calls) {
      if (allowedHistoricalToolNames.has(tc.name)) keptCalls.push(tc);
      else degradedCalls.push(tc);
    }
    if (degradedCalls.length > 0) {
      let degradedText = '';
      for (const tc of degradedCalls) {
        emittedToolResultIds.add(tc.id);
        const res = toolResultById.get(tc.id);
        if (!res) continue;
        const line = formatDegradedHistoricalToolCall(tc, res);
        degradedText = appendDegradedToolSummary(degradedText, line);
      }
      if (degradedText) {
        const prev = msgs[msgs.length - 1];
        if (prev && prev.role === 'assistant' && (!prev.toolCalls || prev.toolCalls.length === 0)) {
          appendAssistantDegradedSummary(prev, degradedText);
        } else {
          const msg: ChatMessage = { role: 'assistant', content: degradedText };
          assistantContentSegments.set(msg, [{ kind: 'degraded', text: degradedText }]);
          msgs.push(msg);
          degradedAssistantMsgs.add(msg);
        }
        lastAssistantHasDegradedToolNote = true;
      }
    }
    if (keptCalls.length > 0) {
      const prev = msgs[msgs.length - 1];
      if (prev && prev.role === 'assistant' && (!prev.toolCalls || prev.toolCalls.length === 0)) {
        prev.toolCalls = keptCalls;
      } else {
        msgs.push({ role: 'assistant', content: '', toolCalls: keptCalls });
      }
      for (const tc of keptCalls) {
        const res = toolResultById.get(tc.id)!;
        emittedToolResultIds.add(tc.id);
        msgs.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: capToolResultContent(res.output),
          ...(res.isError ? { isError: true } : {}),
        });
      }
      lastAssistantHasDegradedToolNote = false;
    }
  };

  for (let i = 0; i < slice.length; i++) {
    const e = slice[i]!;
    if ((e as { branched?: boolean }).branched) continue;

    if (e.kind === 'tool-call') {
      flushPending();
      const tc = e as { toolCallId?: string; name?: string; input?: Record<string, unknown> };
      if (tc.toolCallId && tc.name && toolResultById.has(tc.toolCallId)) {
        pendingToolCalls.push({
          id: tc.toolCallId,
          name: tc.name,
          arguments: tc.input && typeof tc.input === 'object' ? tc.input : {},
        });
      }
      continue;
    }

    if (e.kind === 'tool-result') {
      const tr = e as { toolCallId?: string; output?: unknown; isError?: boolean };
      if (tr.toolCallId && emittedToolResultIds.has(tr.toolCallId)) {
        continue;
      }
      // If tool-call was accumulated just before this, flush it now
      if (pendingToolCalls.some((c) => c.id === tr.toolCallId)) {
        flushToolCalls();
        continue;
      }
      continue;
    }

    flushToolCalls();

    if (e.kind === 'user-attachment') {
      const att = e as {
        file_path?: string;
        path?: string;
        file_name?: string;
        fileName?: string;
        name?: string;
        mimeType?: string;
        mime_type?: string;
        sizeBytes?: number;
        batchId?: string;
        clientNonce?: string;
        content?: string;
        caption?: string;
      };
      const attPath = att.file_path ?? att.path ?? '';
      if (!attPath) continue;

      const sameBatch =
        pendingRefs.length === 0 ||
        ((!pendingBatchId || !att.batchId || pendingBatchId === att.batchId) &&
          (!pendingClientNonce || !att.clientNonce || pendingClientNonce === att.clientNonce));
      if (!sameBatch) {
        flushPending();
      }
      if (!pendingBatchId && att.batchId) pendingBatchId = att.batchId;
      if (!pendingClientNonce && att.clientNonce) pendingClientNonce = att.clientNonce;
      const attTs = (e as { timestampMs?: unknown }).timestampMs;
      if (pendingTimestampMs === undefined && typeof attTs === 'number' && attTs > 0) {
        pendingTimestampMs = attTs;
      }
      const attText = (typeof att.content === 'string' && att.content.trim())
        ? att.content.trim()
        : (typeof att.caption === 'string' && att.caption.trim() ? att.caption.trim() : '');
      if (attText && !pendingAttachmentText) {
        pendingAttachmentText = attText;
      }
      pendingRefs.push({
        path: attPath,
        name: att.file_name ?? att.fileName ?? att.name,
        mimeType: att.mimeType ?? att.mime_type,
        sizeBytes: att.sizeBytes,
      });
      pendingSkipImageLoad = pendingRefs.length === 1 ? shouldSkipImageAt(i) : pendingSkipImageLoad && shouldSkipImageAt(i);
      continue;
    }

    if (e.kind === 'runtime-context') {
      const anchor = (e as { anchorEntryId?: string }).anchorEntryId;
      if (anchor && presentEntryIds.has(anchor)) {
        continue;
      }
      flushToolCalls();
      flushPending();
      const content = String((e as { content?: string }).content ?? '');
      if (content.trim()) {
        msgs.push({ role: 'user', content });
        lastAssistantHasDegradedToolNote = false;
      }
      continue;
    }

    if (e.kind === 'message') {
      const m = e as {
        role: 'user' | 'assistant' | 'system';
        content: string;
        fromAgent?: { id?: string; name?: string };
        author?: { id?: string; name?: string };
        batchId?: string;
        clientNonce?: string;
      } & Record<string, unknown>;
      if (m.role === 'user' || m.fromAgent) {
        const sameBatch =
          pendingRefs.length > 0 &&
          (!pendingBatchId || !m.batchId || pendingBatchId === m.batchId) &&
          (!pendingClientNonce || !m.clientNonce || pendingClientNonce === m.clientNonce);
        let combinedRefs: RawAttachmentRef[] = [];
        let carriedAttachmentText = '';
        if (sameBatch) {
          combinedRefs = [...pendingRefs];
          carriedAttachmentText = pendingAttachmentText;
          pendingRefs = [];
          pendingAttachmentText = '';
          pendingBatchId = undefined;
          pendingClientNonce = undefined;
          pendingTimestampMs = undefined;
        } else {
          flushPending();
        }
        const anchoredDeltas = e.id ? anchoredDeltasByEntryId.get(e.id) : undefined;
        if (anchoredDeltas && anchoredDeltas.length > 0) {
          for (const dText of anchoredDeltas) {
            msgs.push({ role: 'user', content: dText });
            lastAssistantHasDegradedToolNote = false;
          }
        }
        combinedRefs.push(...k.extractInlineMessageAttachments(m));
        const rawMsgText = m.content || carriedAttachmentText;
        const baseMsgText = m.fromAgent
          ? `[Message from ${m.fromAgent.name ?? m.fromAgent.id ?? 'peer agent'}]: ${rawMsgText}`
          : rawMsgText;
        const entryTsMs = (e as { timestampMs?: unknown }).timestampMs;
        const msgText = `${baseMsgText}${formatEntryTimestampSuffix(entryTsMs)}`;
        const skipImgLoad =
          sameBatch && !recentUserIndices.has(i) && !recentAttUserIndices.has(i)
            ? pendingSkipImageLoad
            : shouldSkipImageAt(i);
        msgs.push(
          k.buildUserChatMessage(
            conversationAgentId,
            msgText,
            combinedRefs,
            skipImgLoad ? { skipImageLoad: true } : undefined,
          ),
        );
        lastAssistantHasDegradedToolNote = false;
      } else if (m.role === 'assistant') {
        flushPending();
        const cleanedContent = stripThinkTagBlocks(m.content);
        if (!cleanedContent.trim()) continue;
        const authorName = m.author?.name?.trim();
        const content = authorName && conversation.isGroup ? `[${authorName}]: ${cleanedContent}` : cleanedContent;
        const prevAssistant = msgs[msgs.length - 1];
        if (
          lastAssistantHasDegradedToolNote &&
          prevAssistant &&
          prevAssistant.role === 'assistant' &&
          (!prevAssistant.toolCalls || prevAssistant.toolCalls.length === 0)
        ) {
          appendAssistantProse(prevAssistant, content);
          lastAssistantHasDegradedToolNote = false;
        } else {
          msgs.push({ role: m.role, content });
        }
      }
      continue;
    }

    if (e.kind === 'send-message') {
      flushPending();
      if (typeof e.id === 'string' && e.id.startsWith('err-')) continue;
      const sm = e as {
        author?: { id?: string; name?: string };
        voice_memo?: boolean;
        message?: {
          type?: string;
          content?: string;
          text?: string;
          widget?: Record<string, unknown>;
          form?: Record<string, unknown>;
          attachments?: Array<{ kind?: string; transcript?: string; mimeType?: string }>;
        };
        respondedValue?: unknown;
        formResolution?: Record<string, unknown> | null;
        widgetDismissed?: boolean;
      };
      if (sm.message?.type === 'widget' || sm.message?.type === 'user-form') {
        const card =
          sm.message.type === 'widget'
            ? (sm.message.widget ?? (sm.message as Record<string, unknown>))
            : (sm.message.form ?? (sm.message as Record<string, unknown>));
        const assistantCardText = formatCardAssistantPrompt(card);
        const prevMsg = msgs[msgs.length - 1];
        if (prevMsg && prevMsg.role === 'assistant' && (!prevMsg.toolCalls || prevMsg.toolCalls.length === 0)) {
          appendAssistantProse(prevMsg, assistantCardText);
        } else {
          msgs.push({ role: 'assistant', content: assistantCardText });
        }
        if (!sm.widgetDismissed && sm.respondedValue !== null && sm.respondedValue !== undefined) {
          msgs.push({ role: 'user', content: formatWidgetSelectionPrompt(card, sm.respondedValue) });
          lastAssistantHasDegradedToolNote = false;
        } else if (sm.formResolution && sm.formResolution.status === 'submitted') {
          const rawVals = sm.formResolution.values ?? sm.formResolution;
          const vals =
            rawVals && typeof rawVals === 'object' && !Array.isArray(rawVals)
              ? (rawVals as Record<string, unknown>)
              : { value: rawVals };
          msgs.push({ role: 'user', content: formatFormSubmissionPrompt(card, vals) });
          lastAssistantHasDegradedToolNote = false;
        } else if (sm.widgetDismissed || sm.formResolution?.status === 'dismissed') {
          msgs.push({ role: 'user', content: '[User dismissed selection card]' });
          lastAssistantHasDegradedToolNote = false;
        }
        continue;
      }
      const txt = sm.message?.content ?? sm.message?.text;
      const voiceTranscripts = Array.isArray(sm.message?.attachments)
        ? sm.message.attachments
            .filter((a) => typeof a?.transcript === 'string' && a.transcript.trim().length > 0)
            .map((a) => a.transcript!.trim())
        : [];
      const resolvedTxt = txt?.trim()
        ? txt
        : voiceTranscripts.length > 0
          ? `[Voice note]: ${voiceTranscripts.join(' ')}`
          : '';
      const cleanedTxt = resolvedTxt ? stripThinkTagBlocks(resolvedTxt) : '';
      if (cleanedTxt.trim()) {
        const authorName = sm.author?.name?.trim();
        const formatted = authorName && conversation.isGroup ? `[${authorName}]: ${cleanedTxt}` : cleanedTxt;
        const prevAssistant = msgs[msgs.length - 1];
        if (
          lastAssistantHasDegradedToolNote &&
          prevAssistant &&
          prevAssistant.role === 'assistant' &&
          (!prevAssistant.toolCalls || prevAssistant.toolCalls.length === 0)
        ) {
          appendAssistantProse(prevAssistant, formatted);
          lastAssistantHasDegradedToolNote = false;
        } else {
          msgs.push({ role: 'assistant', content: formatted });
        }
      }
      continue;
    }

    if (e.kind === 'voice-call') {
      flushPending();
      const vc = e as {
        summary?: string;
        turns?: Array<{ speaker?: string; text?: string }>;
        durationMs?: number;
      };
      const turnLines = Array.isArray(vc.turns)
        ? vc.turns
            .filter((t) => typeof t?.text === 'string' && t.text.trim())
            .slice(-12)
            .map((t) => `${t.speaker === 'user' ? 'User' : speaker.name}: ${t.text!.trim()}`)
        : [];
      const summaryLine = vc.summary || `Voice call (${Math.round((vc.durationMs ?? 0) / 1000)}s)`;
      const content =
        turnLines.length > 0
          ? `[Voice call receipt: ${summaryLine}]\n${turnLines.join('\n')}`
          : `[Voice call receipt: ${summaryLine}]`;
      const prevAssistant = msgs[msgs.length - 1];
      if (
        lastAssistantHasDegradedToolNote &&
        prevAssistant &&
        prevAssistant.role === 'assistant' &&
        (!prevAssistant.toolCalls || prevAssistant.toolCalls.length === 0)
      ) {
        appendAssistantProse(prevAssistant, content);
      } else {
        msgs.push({ role: 'assistant', content });
      }
      lastAssistantHasDegradedToolNote = false;
      continue;
    }

    flushPending();
  }

  flushToolCalls();
  flushPending();
  if (pendingVoiceRuntimeDelta) {
    msgs.push({ role: 'user', content: pendingVoiceRuntimeDelta });
  } else if (pendingAnchoredRuntimeDelta && !pendingAnchoredRuntimeDelta.anchorEntryId) {
    // Keep an attachment-only or trailing user turn final by placing the runtime reminder just before it.
    const lastMsg = msgs[msgs.length - 1];
    if (lastMsg && lastMsg.role === 'user' && msgs.length > historyStartIdx) {
      msgs.splice(msgs.length - 1, 0, { role: 'user', content: pendingAnchoredRuntimeDelta.content });
    } else {
      msgs.push({ role: 'user', content: pendingAnchoredRuntimeDelta.content });
    }
  } else if (
    opts?.pinSystemBaseline &&
    activeBaseline &&
    activeBaseline.staticDigest === assembled.staticDigest &&
    activeBaseline.lastRuntimeDigest !== activeBaseline.initialRuntimeDigest
  ) {
    const hasLatestRuntimeEntry =
      pendingAnchoredRuntimeDelta !== null ||
      slice.some(
        (e) =>
          e.kind === 'runtime-context' &&
          (e as { digest?: string }).digest === assembled.runtimeContext.digest,
      );
    if (!hasLatestRuntimeEntry) {
      const snapshotReminder = formatRuntimeContextDeltaReminder(
        [],
        assembled.runtimeContext.sections,
      );
      if (snapshotReminder) {
        msgs.push({ role: 'user', content: snapshotReminder });
      }
    }
  }
  if (opts?.injectedUserPrompt && opts.injectedUserPrompt.trim()) {
    const injectedContent = opts.includeUserTimestamps
      ? `${opts.injectedUserPrompt}\n\n[Current local time: ${formatLocalTimestamp(Date.now(), userTz)} (${userTz})]`
      : opts.injectedUserPrompt;
    msgs.push({ role: 'user', content: injectedContent });
  }
  const firstUserIdx = msgs.findIndex((m, idx) => idx >= historyStartIdx && m.role === 'user');
  const prefixEnd = firstUserIdx >= 0 ? firstUserIdx : msgs.length;
  const hasLeadingOrphanToolTurn = msgs
    .slice(historyStartIdx, prefixEnd)
    .some(
      (m) =>
        m.role === 'tool' ||
        (m.role === 'assistant' &&
          ((Array.isArray(m.toolCalls) && m.toolCalls.length > 0) || degradedAssistantMsgs.has(m))),
    );
  if (hasLeadingOrphanToolTurn) {
    msgs.splice(historyStartIdx, prefixEnd - historyStartIdx);
  }
  return msgs;
}
