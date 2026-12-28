import path from 'node:path';
import type { ScenarioKey } from '@rokbot/protocol';
import type { AgentRecord } from '../../storage/db.js';
import { uuid } from '../../util/ids.js';
import { computeUsageCostUsd } from '../model-pricing.js';
import { pruneHistoricalToolResults, pruneToolMessagesForWindow } from '../context-pruning.js';
import { createMaxStepsWrapUpPrompt, TOOL_SCREENSHOT_OBSERVATION_PREFIX } from '../engine/index.js';
import { ThinkTagSplitter } from '../providers/think-tag-filter.js';
import type { ChatMessage, ToolSpec, Usage } from '../providers/types.js';
import type { ModelRouter } from '../router.js';
import type { ToolExecutionResult } from '../tools.js';
import type { AgentKernel } from '../kernel.js';
import { MAX_PROMPT_IMAGE_BYTES, MULTIMODAL_IMAGE_MIMES } from './helpers.js';

export async function runMaxStepsWrapUp(k: AgentKernel, params: {
    speaker: AgentRecord;
    conversation: AgentRecord;
    userId: string;
    requestId: string;
    messages: ChatMessage[];
    signal: AbortSignal;
    streamingRepliesEnabled: boolean;
    scenario: Parameters<ModelRouter['streamWithFallback']>[2];
    routeSnapshot: ReturnType<ModelRouter['snapshotRoute']>;
    author?: { id: string; name: string; kind: 'agent' };
    regeneratedFromEntryId?: string;
    maxSteps: number;
  }): Promise<{ usage: Usage; text: string }> {
  const { speaker, conversation, userId, requestId, messages, signal, streamingRepliesEnabled, author } = params;
  const convId = conversation.id;
  const usage: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 };
  const activeCandidate = k.router.resolveCandidates(speaker.id, params.scenario, params.routeSnapshot)[0];
  const windowLimit = activeCandidate?.contextWindowTokens ?? 128_000;
  messages.push({ role: 'user', content: createMaxStepsWrapUpPrompt(params.maxSteps) });
  const pruned = pruneToolMessagesForWindow(pruneHistoricalToolResults(messages), {
    maxContextTokens: windowLimit,
  });
  const thinkSplitter = new ThinkTagSplitter();
  const startedMs = Date.now();
  let firstTokenMs: number | null = null;
  let textAccum = '';
  let textEntryId: string | null = null;
  let textSeq: number | null = null;
  let textTs: number | null = null;
  let markedComposing = false;
  let finalized = false;

  const markComposing = () => {
    if (markedComposing) return;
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
  };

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
  const emitWrapUpStreamingUpdate = () => {
    if (!textEntryId || textAccum.length === 0) return;
    const nowMs = Date.now();
    const entry = {
      kind: 'send-message' as const,
      id: textEntryId,
      seq: textSeq ?? undefined,
      streaming: true,
      requestId,
      ...(params.regeneratedFromEntryId ? { regeneratedFromEntryId: params.regeneratedFromEntryId } : {}),
      ...(author ? { author } : {}),
      message: { type: 'text' as const, content: textAccum },
      timestampMs: textTs ?? nowMs,
    };
    const shouldPersistDb = nowMs - lastStreamDbAtMs >= STREAM_DB_PERSIST_INTERVAL_MS;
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
  const scheduleWrapUpStreamingUpdate = () => {
    if (!textEntryId) return;
    const nowMs = Date.now();
    const elapsed = nowMs - lastStreamSseAtMs;
    if (elapsed >= STREAM_SSE_THROTTLE_MS) {
      if (streamFlushTimer) {
        clearTimeout(streamFlushTimer);
        streamFlushTimer = null;
      }
      emitWrapUpStreamingUpdate();
      return;
    }
    streamSseDirty = true;
    if (!streamFlushTimer) {
      streamFlushTimer = setTimeout(() => {
        streamFlushTimer = null;
        if (streamSseDirty && textEntryId && !signal.aborted) {
          emitWrapUpStreamingUpdate();
        }
      }, Math.max(10, STREAM_SSE_THROTTLE_MS - elapsed));
      streamFlushTimer.unref?.();
    }
  };

  const appendDelta = (delta: string) => {
    if (!delta) return;
    if (firstTokenMs === null) firstTokenMs = Date.now();
    textAccum += delta;
    if (textAccum.trim().length === 0) return;
    markComposing();
    if (textTs === null) textTs = Date.now();
    if (!streamingRepliesEnabled) return;
    if (!textEntryId) {
      textAccum = textAccum.replace(/^(?:[ \t]*\r?\n)+/, '');
      textEntryId = `reply-${uuid().slice(0, 12)}`;
      const created = k.db.appendTranscriptEntry(convId, {
        kind: 'send-message',
        id: textEntryId,
        streaming: true,
        requestId,
        ...(params.regeneratedFromEntryId ? { regeneratedFromEntryId: params.regeneratedFromEntryId } : {}),
        ...(author ? { author } : {}),
        message: { type: 'text', content: textAccum },
        timestampMs: textTs,
      });
      textSeq = created.seq ?? null;
      lastStreamSseAtMs = Date.now();
      lastStreamDbAtMs = lastStreamSseAtMs;
      k.bus.publish(
        'transcript',
        { type: 'appended', agentId: convId, entry: created },
        { ownerUserId: conversation.ownerUserId, agentId: convId },
      );
    } else {
      scheduleWrapUpStreamingUpdate();
    }
  };

  try {
    for await (const { event, candidate } of k.router.streamWithFallback(
      speaker.id,
      {
        messages: pruned.messages,
        tools: [],
        signal,
        metadata: {
          agentId: convId,
          botId: speaker.id,
          botName: speaker.name,
          isGroup: conversation.isGroup,
        },
      },
      params.scenario,
      params.routeSnapshot,
    )) {
      if (event.type === 'done') {
        for (const part of thinkSplitter.finish()) {
          if (part.type === 'discard-prefix-as-reasoning') {
            textAccum = '';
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
          } else if (part.type === 'text') {
            appendDelta(part.delta);
          }
        }
        continue;
      }
      if (event.type === 'discard-prefix-as-reasoning') {
        textAccum = '';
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
        continue;
      }
      if (event.type === 'reasoning' || event.type === 'reasoning-signature' || event.type === 'tool-call') {
        if (event.type === 'reasoning' && firstTokenMs === null) firstTokenMs = Date.now();
        continue;
      }
      if (event.type === 'text') {
        for (const part of thinkSplitter.push(event.delta)) {
          if (part.type === 'discard-prefix-as-reasoning') {
            textAccum = '';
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
          } else if (part.type === 'text') {
            appendDelta(part.delta);
          }
        }
        continue;
      }
      if (event.type === 'usage') {
        usage.input += event.usage.input;
        usage.output += event.usage.output;
        usage.cacheRead = (usage.cacheRead ?? 0) + (event.usage.cacheRead ?? 0);
        usage.cacheWrite = (usage.cacheWrite ?? 0) + (event.usage.cacheWrite ?? 0);
        usage.reasoning = (usage.reasoning ?? 0) + (event.usage.reasoning ?? 0);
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
          latencyMs: Math.max(1, Date.now() - startedMs),
          ttftMs: firstTokenMs !== null ? Math.max(0, firstTokenMs - startedMs) : undefined,
          generationMs: firstTokenMs !== null ? Math.max(1, Date.now() - firstTokenMs) : undefined,
        });
      }
    }
    for (const part of thinkSplitter.finish()) {
      if (part.type === 'text') appendDelta(part.delta);
    }

    const content = textAccum.trim();
    if (content.length > 0 && k.isAgentAlive(convId)) {
      if (textEntryId) {
        const doneMsg = k.db.updateTranscriptEntry(convId, {
          kind: 'send-message',
          id: textEntryId,
          seq: textSeq ?? undefined,
          streaming: false,
          requestId,
          ...(params.regeneratedFromEntryId ? { regeneratedFromEntryId: params.regeneratedFromEntryId } : {}),
          ...(author ? { author } : {}),
          message: { type: 'text', content },
          timestampMs: textTs ?? Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'updated', agentId: convId, entry: doneMsg },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      } else {
        const doneMsg = k.db.appendTranscriptEntry(convId, {
          kind: 'send-message',
          id: `reply-${uuid().slice(0, 12)}`,
          streaming: false,
          requestId,
          ...(params.regeneratedFromEntryId ? { regeneratedFromEntryId: params.regeneratedFromEntryId } : {}),
          ...(author ? { author } : {}),
          message: { type: 'text', content },
          timestampMs: textTs ?? Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'appended', agentId: convId, entry: doneMsg },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      }
      finalized = true;
    }
    return { usage, text: content };
  } finally {
    cancelStreamingTimer();
    if (!finalized && textEntryId && k.isAgentAlive(convId)) {
      try {
        const doneMsg = k.db.updateTranscriptEntry(convId, {
          kind: 'send-message',
          id: textEntryId,
          seq: textSeq ?? undefined,
          streaming: false,
          requestId,
          ...(author ? { author } : {}),
          message: { type: 'text', content: textAccum.trim() },
          timestampMs: textTs ?? Date.now(),
        });
        k.bus.publish(
          'transcript',
          { type: 'updated', agentId: convId, entry: doneMsg },
          { ownerUserId: conversation.ownerUserId, agentId: convId },
        );
      } catch {
        // Agent was deleted mid-wrap-up; nothing to finalize.
      }
    }
    if (markedComposing && k.isAgentAlive(convId)) {
      k.db.updateAgentFields(convId, { isComposingMessage: false });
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

export function collectVisionFrames(k: AgentKernel, execRes: ToolExecutionResult): Array<{ mimeType: string; base64: string; observationNote?: string }> {
  const out: Array<{ mimeType: string; base64: string; observationNote?: string }> = [];
  const seenPaths = new Set<string>();
  const candidates: Array<{
    path: string;
    mimeType: string;
    sizeBytes?: number;
    observationNote?: string;
  }> = [];
  if (Array.isArray(execRes.visionAttachments)) {
    for (const ref of execRes.visionAttachments) {
      candidates.push(ref);
    }
  }
  if (execRes.imageAttachment) {
    candidates.push(execRes.imageAttachment);
  }
  for (const ref of candidates) {
    if (!ref?.path || seenPaths.has(ref.path)) continue;
    seenPaths.add(ref.path);
    const frame = k.readImageForVisionFeedback(ref);
    if (frame) {
      out.push({
        ...frame,
        ...(ref.observationNote ? { observationNote: ref.observationNote } : {}),
      });
    }
  }
  return out;
}

export function buildVisionObservationMessage(k: AgentKernel, frames: Array<{ mimeType: string; base64: string; observationNote?: string }>): ChatMessage {
  const notes = [...new Set(frames.map((f) => f.observationNote?.trim()).filter((n): n is string => Boolean(n)))];
  const content =
    notes.length > 0
      ? `${TOOL_SCREENSHOT_OBSERVATION_PREFIX}\n${notes.join('\n')}`
      : TOOL_SCREENSHOT_OBSERVATION_PREFIX;
  return {
    role: 'user',
    content,
    images: frames.map(({ mimeType, base64 }) => ({ mimeType, base64 })),
  };
}

export function readImageForVisionFeedback(k: AgentKernel, imageAttachment: {
    path: string;
    mimeType: string;
    sizeBytes?: number;
  }): { mimeType: string; base64: string } | null {
  if (!k.attachments) return null;
  let mime = (imageAttachment.mimeType || '').toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!MULTIMODAL_IMAGE_MIMES.has(mime)) return null;
  if (typeof imageAttachment.sizeBytes === 'number' && imageAttachment.sizeBytes > MAX_PROMPT_IMAGE_BYTES) {
    return null;
  }
  try {
    const { dataUrl } = k.attachments.readImageDataUrl(imageAttachment.path, false);
    const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
    if (!match || !match[1] || !match[2]) return null;
    let resolvedMime = match[1].toLowerCase();
    if (resolvedMime === 'image/jpg') resolvedMime = 'image/jpeg';
    if (!MULTIMODAL_IMAGE_MIMES.has(resolvedMime)) return null;
    return { mimeType: resolvedMime, base64: match[2] };
  } catch {
    return null;
  }
}

export async function streamMemoryText(k: AgentKernel, params: {
    agentId: string;
    systemPrompt: string;
    userPrompt: string;
    signal: AbortSignal;
    fallbackToChatModel: boolean;
  }): Promise<string | null> {
  const modelCfg = k.db.getModelConfigRow().config;
  const hasMemoryRoute = Boolean(modelCfg.scenarioRoutes?.memory?.profileId);
  if (!hasMemoryRoute && !params.fallbackToChatModel) {
    return null;
  }
  const ownerUserId = k.db.getAgentRecord(params.agentId)?.ownerUserId ?? '';
  let out = '';
  const thinkSplitter = new ThinkTagSplitter();
  for await (const { event, candidate } of k.router.streamWithFallback(
    params.agentId,
    {
      messages: [
        { role: 'system', content: params.systemPrompt },
        { role: 'user', content: params.userPrompt },
      ],
      signal: params.signal,
      metadata: { agentId: params.agentId, scenario: 'memory' },
    },
    hasMemoryRoute ? 'memory' : undefined,
  )) {
    if (event.type === 'discard-prefix-as-reasoning') {
      out = '';
    } else if (event.type === 'text') {
      for (const part of thinkSplitter.push(event.delta)) {
        if (part.type === 'discard-prefix-as-reasoning') out = '';
        else if (part.type === 'text') out += part.delta;
      }
    } else if (event.type === 'usage') {
      const memCostUsd = computeUsageCostUsd(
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
      try {
        k.db.recordUsage({
          userId: ownerUserId,
          agentId: params.agentId,
          providerId: candidate.providerId,
          profileId: candidate.profileId,
          model: candidate.model,
          kind: 'memory',
          input: event.usage.input,
          output: event.usage.output,
          cacheRead: event.usage.cacheRead,
          cacheWrite: event.usage.cacheWrite,
          reasoning: event.usage.reasoning,
          ...(memCostUsd !== null ? { costUsd: memCostUsd } : {}),
        });
      } catch {
        // non-fatal usage accounting
      }
    }
  }
  for (const part of thinkSplitter.finish()) {
    if (part.type === 'discard-prefix-as-reasoning') out = '';
    else if (part.type === 'text') out += part.delta;
  }
  return out.trim() || null;
}

export async function streamSummaryText(k: AgentKernel, params: {
    agentId: string;
    systemPrompt: string;
    transcriptText: string;
    signal: AbortSignal;
    warmPrefix?: { messages: ChatMessage[]; tools?: ToolSpec[] };
  }): Promise<string> {
  const ownerUserId = k.db.getAgentRecord(params.agentId)?.ownerUserId ?? '';
  const runAttempt = async (attemptParams: {
    messages: ChatMessage[];
    tools?: ToolSpec[];
    scenario: ScenarioKey | undefined;
  }): Promise<string> => {
    let llmSummary = '';
    const thinkSplitter = new ThinkTagSplitter();
    for await (const { event, candidate } of k.router.streamWithFallback(
      params.agentId,
      {
        messages: attemptParams.messages,
        ...(attemptParams.tools ? { tools: attemptParams.tools } : {}),
        signal: params.signal,
        metadata: { agentId: params.agentId, scenario: 'compaction' },
      },
      attemptParams.scenario,
    )) {
      if (event.type === 'discard-prefix-as-reasoning') {
        llmSummary = '';
      } else if (event.type === 'text') {
        for (const part of thinkSplitter.push(event.delta)) {
          if (part.type === 'discard-prefix-as-reasoning') llmSummary = '';
          else if (part.type === 'text') llmSummary += part.delta;
        }
      } else if (event.type === 'usage') {
        const sumCostUsd = computeUsageCostUsd(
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
        try {
          k.db.recordUsage({
            userId: ownerUserId,
            agentId: params.agentId,
            providerId: candidate.providerId,
            profileId: candidate.profileId,
            model: candidate.model,
            kind: 'summary',
            input: event.usage.input,
            output: event.usage.output,
            cacheRead: event.usage.cacheRead,
            cacheWrite: event.usage.cacheWrite,
            reasoning: event.usage.reasoning,
            ...(sumCostUsd !== null ? { costUsd: sumCostUsd } : {}),
          });
        } catch {
          // non-fatal usage accounting
        }
      }
    }
    for (const part of thinkSplitter.finish()) {
      if (part.type === 'discard-prefix-as-reasoning') llmSummary = '';
      else if (part.type === 'text') llmSummary += part.delta;
    }
    return llmSummary;
  };

  if (params.warmPrefix && params.warmPrefix.messages.length >= 2) {
    try {
      const warmInstruction = `${params.systemPrompt}\n\nSummarize the conversation ABOVE into the structured 7-section handoff note. Output ONLY the summary text — do NOT call any tools.`;
      const warmText = await runAttempt({
        messages: [...params.warmPrefix.messages, { role: 'user', content: warmInstruction }],
        tools: params.warmPrefix.tools,
        scenario: undefined,
      });
      if (warmText.trim()) return warmText;
    } catch (err) {
      if (params.signal.aborted) throw err;
      // Fall back to compact text-only summarization below.
    }
  }

  return await runAttempt({
    messages: [
      { role: 'system', content: params.systemPrompt },
      { role: 'user', content: params.transcriptText },
    ],
    scenario: 'compaction',
  });
}

export async function publishToolArtifacts(k: AgentKernel, agentId: string, ownerUserId: string, requestId: string, execRes: ToolExecutionResult, author?: { id: string; name: string; kind: 'agent' }): Promise<void> {
  if (execRes.imageAttachment) {
    const imgEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'send-message',
      id: `img-${uuid().slice(0, 12)}`,
      streaming: false,
      requestId,
      ...(author ? { author } : {}),
      message: {
        type: 'image',
        content: execRes.imageAttachment.caption ?? '',
        attachments: [
          {
            kind: 'image',
            path: execRes.imageAttachment.path,
            fileName: execRes.imageAttachment.fileName,
            mimeType: execRes.imageAttachment.mimeType,
            width: execRes.imageAttachment.width,
            height: execRes.imageAttachment.height,
            sizeBytes: execRes.imageAttachment.sizeBytes,
          },
        ],
      },
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: imgEntry }, { ownerUserId, agentId });
  }

  if (execRes.fileAttachment) {
    const fileEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'send-message',
      id: `file-${uuid().slice(0, 12)}`,
      streaming: false,
      requestId,
      ...(author ? { author } : {}),
      message: {
        type: 'file',
        content: execRes.fileAttachment.caption ?? '',
        attachments: [
          {
            kind: 'file',
            path: execRes.fileAttachment.path,
            fileName: execRes.fileAttachment.fileName,
            mimeType: execRes.fileAttachment.mimeType,
            sizeBytes: execRes.fileAttachment.sizeBytes,
          },
        ],
      },
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: fileEntry }, { ownerUserId, agentId });
  }

  if (execRes.voiceAttachment) {
    const voiceEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'send-message',
      id: `voice-${uuid().slice(0, 12)}`,
      streaming: false,
      requestId,
      voice_memo: true,
      ...(author ? { author } : {}),
      message: {
        type: 'voice',
        voice_memo: true,
        content: '',
        attachments: [
          {
            kind: 'audio',
            path: execRes.voiceAttachment.path,
            fileName: execRes.voiceAttachment.fileName,
            mimeType: execRes.voiceAttachment.mimeType,
            sizeBytes: execRes.voiceAttachment.sizeBytes,
            durationMs: execRes.voiceAttachment.durationMs,
            transcript: execRes.voiceAttachment.transcript,
            audioStatus: 'ready',
          },
        ],
      },
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: voiceEntry }, { ownerUserId, agentId });
  }

  if (execRes.videoAttachment) {
    const videoEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'send-message',
      id: `vid-${uuid().slice(0, 12)}`,
      streaming: false,
      requestId,
      ...(author ? { author } : {}),
      message: {
        type: 'video',
        content: execRes.videoAttachment.caption ?? '',
        attachments: [
          {
            kind: 'video',
            path: execRes.videoAttachment.path,
            fileName: execRes.videoAttachment.fileName,
            mimeType: execRes.videoAttachment.mimeType,
            sizeBytes: execRes.videoAttachment.sizeBytes,
          },
        ],
      },
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: videoEntry }, { ownerUserId, agentId });
  }

  if (execRes.handoffCard) {
    const handoffEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'handoff',
      id: `hoff-${uuid().slice(0, 12)}`,
      boxId: execRes.handoffCard.boxId,
      target: 'user',
      vncUrl: execRes.handoffCard.vncUrl,
      reason: execRes.handoffCard.reason,
      status: 'active',
      resolved: false,
      requestId,
      ...(author ? { author } : {}),
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: handoffEntry }, { ownerUserId, agentId });
    const boxStatus = await k.boxManager.getStatus(agentId);
    k.bus.publish('forever-box', boxStatus, { ownerUserId, agentId });
  }

  if (execRes.renderedCard) {
    const cardEntry = k.db.appendTranscriptEntry(agentId, {
      kind: 'render-card',
      id: `card-${uuid().slice(0, 12)}`,
      cardType: execRes.renderedCard.cardType,
      ...(execRes.renderedCard.title ? { title: execRes.renderedCard.title } : {}),
      ...(execRes.renderedCard.subtitle ? { subtitle: execRes.renderedCard.subtitle } : {}),
      ...(execRes.renderedCard.summary ? { summary: execRes.renderedCard.summary } : {}),
      data: execRes.renderedCard.data,
      requestId,
      ...(author ? { author } : {}),
      timestampMs: Date.now(),
    });
    k.bus.publish('transcript', { type: 'appended', agentId, entry: cardEntry }, { ownerUserId, agentId });
  }
}
