import { VoiceScreenTimeline } from '../../kernel/engine/index.js';
import { uuid } from '../../util/ids.js';
import { transcribeAudio, type VoiceTtsStreamChunk } from '../external-services.js';
import { PcmStreamCoalescer, VoiceSentenceChunker, createVoiceSynthesisPipeline } from '../voice-stream-audio.js';
import type { VoiceGateway } from '../voice.js';
import { stripMarkdownForSpeech, normalizePcm16ForStt, stripId3v2Header, estimateMp3DurationMs, estimateSpokenVoiceDurationMs, stripAssistantEchoFromTranscript, synthesizeSpeechStreamAudio, type VoiceCallTurnRecord, encodePcm16ToWav, SAMPLE_RATE, type PendingVoiceSession, type ActiveAgentCall } from './audio-helpers.js';

export async function processVoiceTurn(gw: VoiceGateway, session: PendingVoiceSession, activeCall: ActiveAgentCall, sendEvent: (type: string, payload?: Record<string, unknown>) => void, itemId: string, userText: string, userPcm: Buffer | null, callTurns: VoiceCallTurnRecord[], setActiveResponse?: (
      resp: {
        respId: string;
        outItemId: string;
        cancelled: boolean;
        completed: boolean;
        abortController: AbortController;
      } | null,
    ) => void, echoHooks?: {
      getRecentAssistantEcho: () => string | null;
      onAssistantSpoken: (text: string) => void;
      getVisionContext?: () =>
        | {
            images: Array<{ mimeType: string; base64: string }>;
            note?: string;
            capturedAtMs?: number;
            seq?: number;
            screenVisionActive?: boolean;
          }
        | undefined;
      isScreenVisionActive?: () => boolean;
      getScreenTimeline?: () => VoiceScreenTimeline | undefined;
      requestFreshVision?: (opts: {
        reason: string;
        maxAgeMs?: number;
        force?: boolean;
      }) => Promise<
        | {
            images: Array<{ mimeType: string; base64: string }>;
            note?: string;
            capturedAtMs?: number;
            seq?: number;
            screenVisionActive?: boolean;
          }
        | undefined
      >;
      onEndCallRequested?: (opts: {
        reason?: string;
        afterItemId?: string;
        waitForPlayback: boolean;
        estimatedAudioMs?: number;
      }) => void;
    }): Promise<void> {
  const now = Date.now();
  const agent = gw.db.getAgentRecord(session.agentId);
  const botName = agent?.name ?? 'RokBot';
  const ownerUserId = agent?.ownerUserId ?? session.userId;

  let resolvedUserText = userText.trim();
  let userWav: Buffer | null = null;
  let sttDroppedAsEcho = false;
  let sttErrorDetail: string | undefined;
  let prefetchedVision: Promise<unknown> | undefined;
  if (userPcm && userPcm.length > 0) {
    if (echoHooks?.isScreenVisionActive?.() && echoHooks?.requestFreshVision) {
      prefetchedVision = echoHooks
        .requestFreshVision({ reason: 'voice_turn_start', maxAgeMs: 1_500, force: true })
        .catch(() => undefined);
    }
    const sttPcm = normalizePcm16ForStt(userPcm);
    userWav = encodePcm16ToWav(sttPcm, SAMPLE_RATE, 1);
    if (!resolvedUserText) {
      const stt = await transcribeAudio(gw.db.dataDir, {
        audio: userWav,
        mimeType: 'audio/wav',
        filename: 'voice-turn.wav',
        language: activeCall.voice.language,
        fetchImpl: gw.fetchImpl,
        onError: (err) => {
          sttErrorDetail = err;
        },
      });
      if (stt?.text) {
        const recentBotText = echoHooks?.getRecentAssistantEcho() ?? null;
        if (recentBotText) {
          const cleaned = stripAssistantEchoFromTranscript(stt.text, recentBotText);
          if (!cleaned) {
            sttDroppedAsEcho = true;
          } else {
            resolvedUserText = cleaned;
          }
        } else {
          resolvedUserText = stt.text;
        }
      }
    }
  }
  if (sttDroppedAsEcho) {
    // Pure speaker self-echo transcribed from playback; ignore silently without triggering a self-reply.
    return;
  }
  if (!resolvedUserText) {
    // Fail closed when real audio PCM was submitted in non-demo mode and STT produced nothing
    if (userPcm && userPcm.length > 0 && !gw.isDemoVoiceMode(session.agentId)) {
      const sttMsg = sttErrorDetail
        ? `Speech transcription failed: ${sttErrorDetail}`
        : 'Speech transcription failed or STT provider is unconfigured';
      sendEvent('error', {
        error: {
          type: 'server_error',
          code: 'stt_unavailable',
          message: sttMsg,
        },
        code: 'stt_unavailable',
        message: sttMsg,
      });
      return;
    }
    resolvedUserText = '语音对话输入';
  }

  let userCached = false;
  if (userWav) {
    userCached = gw.cacheTurnWav(session.agentId, 'user', resolvedUserText, userWav);
  }

  const respId = `resp-${uuid().slice(0, 8)}`;
  const outItemId = `out-${respId}`;
  const respState = {
    respId,
    outItemId,
    cancelled: false,
    completed: false,
    abortController: new AbortController(),
  };
  setActiveResponse?.(respState);

  if (respState.cancelled || respState.abortController.signal.aborted) {
    setActiveResponse?.(null);
    return;
  }

  // Emit user STT completion + response header immediately so client subtitles stream live from token #1
  sendEvent('conversation.item.input_audio_transcription.completed', { item_id: itemId, transcript: resolvedUserText });
  sendEvent('response.created', { response: { id: respId, status: 'in_progress' } });
  sendEvent('response.output_item.added', { item: { id: outItemId, role: 'assistant' } });

  const isDemoMode = gw.isDemoVoiceMode(session.agentId);
  const chunker = new VoiceSentenceChunker();
  const pcmCoalescer = new PcmStreamCoalescer();
  let streamedReplySoFar = '';
  let turnRecorded = false;
  let chunkIndex = 0;
  let emittedAnyAudioChunk = false;
  let ttsErrorDetail: string | undefined;
  let ttsErrorEmitted = false;
  const mp3CacheChunks: Buffer[] = [];
  const pcmCacheChunks: Buffer[] = [];

  const emitPcmBuffers = (buffers: Buffer[]) => {
    for (const pcm of buffers) {
      if (respState.cancelled || respState.abortController.signal.aborted || pcm.length === 0) return;
      pcmCacheChunks.push(pcm);
      sendEvent('response.audio.delta', {
        response_id: respId,
        item_id: outItemId,
        delta: pcm.toString('base64'),
      });
    }
  };

  const recordInterruptedTurn = () => {
    if (turnRecorded) return;
    turnRecorded = true;
    setActiveResponse?.(null);
    callTurns.push({ speaker: 'user', text: resolvedUserText, timestampMs: now, hasCachedAudio: userCached });
    const partial = streamedReplySoFar.trim();
    if (partial) {
      echoHooks?.onAssistantSpoken(partial);
      callTurns.push({
        speaker: 'assistant',
        text: `${partial} [interrupted]`,
        timestampMs: now + 5,
        hasCachedAudio: false,
      });
    }
  };

  const emitTtsUnavailableIfNeeded = () => {
    if (
      ttsErrorEmitted ||
      emittedAnyAudioChunk ||
      isDemoMode ||
      respState.cancelled ||
      respState.abortController.signal.aborted
    ) {
      return;
    }
    ttsErrorEmitted = true;
    const ttsMsg = ttsErrorDetail
      ? `Text-to-speech failed: ${ttsErrorDetail}`
      : 'Text-to-speech synthesis failed or TTS provider is unavailable';
    sendEvent('error', {
      error: {
        type: 'server_error',
        code: 'tts_unavailable',
        message: ttsMsg,
      },
      code: 'tts_unavailable',
      message: ttsMsg,
    });
  };

  const pipeline = createVoiceSynthesisPipeline<VoiceTtsStreamChunk>({
    prefetch: 1,
    signal: respState.abortController.signal,
    synthesize: (text, sig) =>
      synthesizeSpeechStreamAudio({
        text,
        voice: activeCall.voice.voiceId,
        speed: activeCall.voice.speed,
        signal: sig,
        dataDir: gw.db.dataDir,
        fetchImpl: gw.fetchImpl,
        allowDemoFallback: isDemoMode,
        onError: (err) => {
          ttsErrorDetail = err;
        },
      }),
    onChunk: (chunk) => {
      if (respState.cancelled || respState.abortController.signal.aborted) return;
      if (chunk.kind === 'pcm') {
        if (chunk.data.length === 0) return;
        emittedAnyAudioChunk = true;
        emitPcmBuffers(pcmCoalescer.push(chunk.data));
      } else if (chunk.data.length > 0) {
        emittedAnyAudioChunk = true;
        if (chunk.contentType.includes('mpeg')) {
          mp3CacheChunks.push(chunk.data);
        }
        sendEvent('response.audio.mp3', {
          response_id: respId,
          item_id: outItemId,
          chunk_index: chunkIndex++,
          is_chunk: true,
          audio: chunk.data.toString('base64'),
          mimeType: chunk.contentType,
        });
      }
    },
  });

  const enqueueSpeakableSegment = (rawSegment: string) => {
    if (respState.cancelled || respState.abortController.signal.aborted) return;
    const speakable = stripMarkdownForSpeech(rawSegment);
    if (!speakable) return;
    pipeline.push(speakable);
  };

  const feedTextDelta = (delta: string) => {
    if (!delta || respState.cancelled || respState.abortController.signal.aborted) return;
    streamedReplySoFar += delta;
    sendEvent('response.audio_transcript.delta', { response_id: respId, item_id: outItemId, delta });
    for (const seg of chunker.push(delta)) {
      enqueueSpeakableSegment(seg);
    }
  };

  let replyText = '';
  let endVoiceCallRequested = false;
  let endVoiceCallReason: string | undefined;
  if (!isDemoMode && gw.kernel) {
    if (prefetchedVision) {
      await prefetchedVision;
    }
    const rawVision = echoHooks?.getVisionContext?.();
    const screenActive = Boolean(echoHooks?.isScreenVisionActive?.());
    const screenTimeline = echoHooks?.getScreenTimeline?.();
    const hasTimelineHistory = Boolean(screenTimeline?.hasHistory());
    const visionContext =
      rawVision || screenActive || hasTimelineHistory
        ? {
            images: rawVision?.images ?? [],
            ...(rawVision?.note ? { note: rawVision.note } : {}),
            ...(rawVision?.capturedAtMs !== undefined ? { capturedAtMs: rawVision.capturedAtMs } : {}),
            ...(rawVision?.seq !== undefined ? { seq: rawVision.seq } : {}),
            ...(screenActive ? { screenVisionActive: true } : {}),
            ...(screenTimeline ? { timeline: screenTimeline } : {}),
            ...(echoHooks?.requestFreshVision
              ? {
                  requestFreshFrame: (reason: string) =>
                    echoHooks.requestFreshVision!({ reason, maxAgeMs: 500, force: true }),
                }
              : {}),
          }
        : undefined;
    const llmRes = (await gw.kernel.streamVoiceTurn(
      session.agentId,
      ownerUserId,
      resolvedUserText,
      (delta) => feedTextDelta(delta),
      respState.abortController.signal,
      callTurns,
      visionContext,
    )) as {
      text: string;
      ok: boolean;
      error?: string;
      errorCode?: string;
      endVoiceCall?: boolean;
      endVoiceCallReason?: string;
    };

    if (respState.cancelled || respState.abortController.signal.aborted) {
      await pipeline.finish().catch(() => {});
      recordInterruptedTurn();
      return;
    }

    if (!llmRes.ok || !llmRes.text.trim()) {
      await pipeline.finish().catch(() => {});
      const errCode = llmRes.errorCode || 'voice_llm_failed';
      const errMsg = llmRes.error || 'Voice model returned an empty reply.';
      sendEvent('error', {
        error: {
          type: 'server_error',
          code: errCode,
          message: errMsg,
        },
        code: errCode,
        message: errMsg,
      });
      sendEvent('response.done', { response: { id: respId, status: 'failed' } });
      setActiveResponse?.(null);
      return;
    }
    replyText = llmRes.text;
    if (llmRes.endVoiceCall) {
      endVoiceCallRequested = true;
      endVoiceCallReason = llmRes.endVoiceCallReason;
    }
  }

  if (respState.cancelled || respState.abortController.signal.aborted) {
    await pipeline.finish().catch(() => {});
    recordInterruptedTurn();
    return;
  }

  if (!replyText) {
    replyText = gw.buildVoiceReply(botName, resolvedUserText);
    feedTextDelta(replyText);
  }

  if (!respState.cancelled && !respState.abortController.signal.aborted) {
    for (const seg of chunker.flush()) {
      enqueueSpeakableSegment(seg);
    }
  }

  await pipeline.finish().catch((err) => {
    if (!ttsErrorDetail) {
      ttsErrorDetail = err instanceof Error ? err.message : String(err);
    }
  });

  if (!respState.cancelled && !respState.abortController.signal.aborted) {
    emitPcmBuffers(pcmCoalescer.flush());
    if (ttsErrorDetail || !emittedAnyAudioChunk) {
      emitTtsUnavailableIfNeeded();
    }
  }

  if (respState.cancelled || respState.abortController.signal.aborted) {
    recordInterruptedTurn();
    return;
  }

  const botTurnRecord: VoiceCallTurnRecord = {
    speaker: 'assistant',
    text: replyText,
    timestampMs: now + 5,
    hasCachedAudio: false,
  };

  let estimatedAudioMs = 0;
  if (mp3CacheChunks.length > 0 && pcmCacheChunks.length === 0) {
    const normalizedMp3 = Buffer.concat(
      mp3CacheChunks.map((chunk, idx) => (idx === 0 ? chunk : stripId3v2Header(chunk))),
    );
    estimatedAudioMs = estimateMp3DurationMs(normalizedMp3, replyText, activeCall.voice.speed);
    botTurnRecord.hasCachedAudio = gw.cacheTurnAudio(
      session.agentId,
      'assistant',
      replyText,
      normalizedMp3,
      'audio/mpeg',
    );
  } else if (pcmCacheChunks.length > 0) {
    const combinedPcm = Buffer.concat(pcmCacheChunks);
    estimatedAudioMs = Math.max(250, Math.round((combinedPcm.length / (SAMPLE_RATE * 2)) * 1000));
    const combinedWav = encodePcm16ToWav(combinedPcm, SAMPLE_RATE, 1);
    botTurnRecord.hasCachedAudio = gw.cacheTurnWav(session.agentId, 'assistant', replyText, combinedWav);
  } else if (replyText.trim()) {
    estimatedAudioMs = estimateSpokenVoiceDurationMs(replyText, activeCall.voice.speed);
  }

  if (!turnRecorded) {
    turnRecorded = true;
    callTurns.push(
      { speaker: 'user', text: resolvedUserText, timestampMs: now, hasCachedAudio: userCached },
      botTurnRecord,
    );
  }

  const updated = gw.db.updateAgentFields(session.agentId, {
    lastActivityAtMs: now + 5,
  });

  if (updated) {
    gw.bus?.publish(
      'agent-upserted',
      { activeAgentId: session.agentId, agent: gw.db.toAgentSummary(updated, false) },
      { ownerUserId: updated.ownerUserId, agentId: session.agentId },
    );
  }

  if (respState.cancelled || respState.abortController.signal.aborted) {
    setActiveResponse?.(null);
    return;
  }

  respState.completed = true;
  echoHooks?.onAssistantSpoken(replyText);
  sendEvent('response.audio_transcript.done', { response_id: respId, item_id: outItemId, transcript: replyText });
  sendEvent('response.audio.done', { response_id: respId });
  sendEvent('response.playback.done', { response_id: respId, item_id: outItemId });
  sendEvent('response.done', { response: { id: respId, status: 'completed' } });
  setActiveResponse?.(null);
  if (endVoiceCallRequested) {
    echoHooks?.onEndCallRequested?.({
      reason: endVoiceCallReason,
      afterItemId: outItemId,
      waitForPlayback: emittedAnyAudioChunk || Boolean(replyText.trim()),
      estimatedAudioMs,
    });
  }
}

export function closeAll(gw: VoiceGateway): void {
  for (const t of gw.incomingCallTimers.values()) {
    clearTimeout(t);
  }
  gw.incomingCallTimers.clear();
  gw.incomingCallsById.clear();
  gw.pending.clear();
  for (const c of gw.activeCallsByDevice.values()) {
    c.ws.close(1001, 'server shutting down');
  }
  gw.activeCallsByDevice.clear();
  gw.activeCallsByAgent.clear();
  gw.wss.close();
}
