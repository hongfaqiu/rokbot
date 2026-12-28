import type { WebSocket } from 'ws';
import { VoiceScreenTimeline } from '../../kernel/engine/index.js';
import { uuid } from '../../util/ids.js';
import type { VoiceGateway } from '../voice.js';
import { DEFAULT_VAD_SPEECH_THRESHOLD, DEFAULT_VAD_SILENCE_THRESHOLD, DEFAULT_VAD_ONSET_MS, DEFAULT_VAD_SILENCE_MS, VAD_FRAME_BYTES, stripMarkdownForSpeech, type VoiceVadConfig, computePcm16Rms, resolveVadConfigUpdate, estimateMp3DurationMs, estimateSpokenVoiceDurationMs, synthesizeSpeechAudio, type VoiceCallTurnRecord, normalizeVoicePreference, isValidWavBuffer, synthesizeDemoWav, SAMPLE_RATE, trimTrailingSilenceFrames, type PendingVoiceSession, type ActiveAgentCall } from './audio-helpers.js';

export async function speakSystemNotice(gw: VoiceGateway, session: PendingVoiceSession, activeCall: ActiveAgentCall, sendEvent: (type: string, payload?: Record<string, unknown>) => void, spokenText: string, callTurns: VoiceCallTurnRecord[], setActiveResponse?: (
      resp: {
        respId: string;
        outItemId: string;
        cancelled: boolean;
        completed: boolean;
        abortController: AbortController;
      } | null,
    ) => void, onAssistantSpoken?: (text: string) => void): Promise<{ outItemId: string; emittedAudio: boolean; estimatedAudioMs: number } | null> {
  const text = spokenText.trim();
  if (!text) return null;
  const respId = `resp-notice-${uuid().slice(0, 8)}`;
  const outItemId = `out-${respId}`;
  const respState = {
    respId,
    outItemId,
    cancelled: false,
    completed: false,
    abortController: new AbortController(),
  };
  setActiveResponse?.(respState);
  if (respState.cancelled || respState.abortController.signal.aborted) return null;

  sendEvent('response.created', { response: { id: respId, status: 'in_progress' } });
  sendEvent('response.output_item.added', { item: { id: outItemId, role: 'assistant' } });
  sendEvent('response.audio_transcript.delta', { response_id: respId, item_id: outItemId, delta: text });

  const speakable = stripMarkdownForSpeech(text);
  let emittedAudio = false;
  let estimatedAudioMs = 0;
  if (speakable && !respState.cancelled && !respState.abortController.signal.aborted) {
    const synth = await synthesizeSpeechAudio({
      text: speakable,
      voice: activeCall.voice.voiceId,
      speed: activeCall.voice.speed,
      signal: respState.abortController.signal,
      dataDir: gw.db.dataDir,
      fetchImpl: gw.fetchImpl,
    });
    if (!respState.cancelled && !respState.abortController.signal.aborted && synth.buffer.length > 0) {
      if (!synth.isFallback && !isValidWavBuffer(synth.buffer)) {
        emittedAudio = true;
        estimatedAudioMs = estimateMp3DurationMs(synth.buffer, speakable, activeCall.voice.speed);
        sendEvent('response.audio.mp3', {
          response_id: respId,
          item_id: outItemId,
          chunk_index: 0,
          is_chunk: true,
          audio: synth.buffer.toString('base64'),
          mimeType: synth.contentType,
        });
      } else if (!synth.isFallback || gw.isDemoVoiceMode(session.agentId)) {
        const extractWavData = (buf: Buffer): Buffer => {
          if (!isValidWavBuffer(buf)) return buf;
          let offset = 12;
          while (offset + 8 <= buf.length) {
            const chunkId = buf.toString('ascii', offset, offset + 4);
            const chunkSize = buf.readUInt32LE(offset + 4);
            const dataStart = offset + 8;
            if (chunkId === 'data') {
              return buf.subarray(dataStart, Math.min(buf.length, dataStart + chunkSize));
            }
            offset = dataStart + chunkSize + (chunkSize % 2);
          }
          return buf.subarray(44);
        };
        const botPcm = isValidWavBuffer(synth.buffer)
          ? extractWavData(synth.buffer)
          : synthesizeDemoWav(speakable, activeCall.voice).pcm;
        if (botPcm.length > 0) {
          emittedAudio = true;
          estimatedAudioMs = Math.max(250, Math.round((botPcm.length / (SAMPLE_RATE * 2)) * 1000));
        }
        const chunkBytes = 4800;
        for (let off = 0; off < botPcm.length; off += chunkBytes) {
          if (respState.cancelled || respState.abortController.signal.aborted) break;
          sendEvent('response.audio.delta', {
            response_id: respId,
            item_id: outItemId,
            delta: botPcm.subarray(off, Math.min(botPcm.length, off + chunkBytes)).toString('base64'),
          });
        }
      }
    }
  }

  if (respState.cancelled || respState.abortController.signal.aborted) {
    setActiveResponse?.(null);
    return null;
  }

  if (estimatedAudioMs === 0) {
    estimatedAudioMs = estimateSpokenVoiceDurationMs(text, activeCall.voice.speed);
  }

  respState.completed = true;
  callTurns.push({ speaker: 'assistant', text, timestampMs: Date.now(), hasCachedAudio: false });
  onAssistantSpoken?.(text);
  sendEvent('response.audio_transcript.done', { response_id: respId, item_id: outItemId, transcript: text });
  sendEvent('response.audio.done', { response_id: respId });
  sendEvent('response.playback.done', { response_id: respId, item_id: outItemId });
  sendEvent('response.done', { response: { id: respId, status: 'completed' } });
  setActiveResponse?.(null);
  return { outItemId, emittedAudio, estimatedAudioMs };
}

export function onConnected(gw: VoiceGateway, ws: WebSocket, session: PendingVoiceSession, deviceKey: string, _proto: string): void {
  const callId = session.callId || `vcall-${uuid().slice(0, 12)}`;
  const startedAt = Date.now();
  const activeCall: ActiveAgentCall = {
    callId,
    agentId: session.agentId,
    userId: session.userId,
    startedAt,
    ws,
    voice: session.voice,
    onTransferred: (nextId) => {
      session.agentId = nextId;
    },
  };
  gw.activeCallsByDevice.set(deviceKey, { callId, agentId: session.agentId, startedAt, ws });
  gw.activeCallsByAgent.set(session.agentId, activeCall);

  const sendEvent = (type: string, payload: Record<string, unknown> = {}) => {
    if (ws.readyState === ws.OPEN) {
      ws.send(JSON.stringify({ event_id: uuid(), type, ...payload }));
    }
  };

  let vadConfig: VoiceVadConfig = {
    vadEnabled: true,
    speechThreshold: DEFAULT_VAD_SPEECH_THRESHOLD,
    silenceThreshold: DEFAULT_VAD_SILENCE_THRESHOLD,
    onsetMs: DEFAULT_VAD_ONSET_MS,
    silenceMs: DEFAULT_VAD_SILENCE_MS,
  };

  const formatTurnDetection = () =>
    vadConfig.vadEnabled
      ? {
          type: 'server_vad',
          threshold: vadConfig.speechThreshold,
          silence_threshold: vadConfig.silenceThreshold,
          onset_ms: vadConfig.onsetMs,
          silence_duration_ms: vadConfig.silenceMs,
        }
      : null;

  sendEvent('session.created', {
    session: {
      id: callId,
      callId,
      voice: activeCall.voice.voiceId,
      speed: activeCall.voice.speed,
      ...(activeCall.voice.language ? { language: activeCall.voice.language } : {}),
      audio: {
        input: { format: { type: 'audio/pcm', rate: SAMPLE_RATE } },
        output: { format: { type: 'audio/pcm', rate: SAMPLE_RATE } },
      },
      turn_detection: formatTurnDetection(),
      capabilities: {
        offerTransfer: true,
        offerCancelTask: true,
        offerEndCall: true,
        liveScreenVision: true,
      },
    },
  });
  sendEvent('conversation.created', { conversation: { id: `conv-${session.agentId}` } });

  interface LiveVisionSnapshot {
    image?: { mimeType: string; base64: string };
    note?: string;
    capturedAtMs: number;
    seq: number;
  }
  const VISION_TTL_MS = 90_000;
  const TURN_PREFETCH_MAX_AGE_MS = 1_500;
  const SCREEN_QUERY_MAX_AGE_MS = 500;
  const FRAME_PULL_TIMEOUT_MS = 1_200;
  const MAX_VISION_IMAGE_BASE64_LEN = 2_000_000; // ~1.5 MB decoded

  let screenVisionActive = false;
  let clientSupportsFramePull = false;
  let latestVision: LiveVisionSnapshot | null = null;
  let visionSeq = 0;
  const screenTimeline =
    typeof (gw.kernel as { createVoiceScreenTimeline?: unknown } | undefined)?.createVoiceScreenTimeline ===
    'function'
      ? gw.kernel!.createVoiceScreenTimeline(session.agentId, session.userId, callId)
      : new VoiceScreenTimeline({ callId, archiveDir: null });
  const pendingVisionPulls = new Map<
    string,
    { resolve: (snap: LiveVisionSnapshot | null) => void; timer: ReturnType<typeof setTimeout> }
  >();

  const clearAllPendingPulls = (value: LiveVisionSnapshot | null) => {
    for (const [id, entry] of pendingVisionPulls.entries()) {
      clearTimeout(entry.timer);
      pendingVisionPulls.delete(id);
      entry.resolve(value);
    }
  };

  const resolvePendingPull = (requestId: string | undefined, snap: LiveVisionSnapshot | null) => {
    if (requestId) {
      const entry = pendingVisionPulls.get(requestId);
      if (entry) {
        clearTimeout(entry.timer);
        pendingVisionPulls.delete(requestId);
        entry.resolve(snap);
      }
      return;
    }
    if (snap?.image && pendingVisionPulls.size > 0) {
      clearAllPendingPulls(snap);
    }
  };

  const getFreshVisionContext = ():
    | {
        images: Array<{ mimeType: string; base64: string }>;
        note?: string;
        capturedAtMs?: number;
        seq?: number;
        screenVisionActive?: boolean;
      }
    | undefined => {
    const nowMs = Date.now();
    if (latestVision && nowMs - latestVision.capturedAtMs > VISION_TTL_MS) {
      latestVision = null;
    }
    if (!latestVision && !screenVisionActive) return undefined;
    const images = latestVision?.image ? [latestVision.image] : [];
    const note = latestVision?.note;
    if (images.length === 0 && !note && !screenVisionActive) return undefined;
    return {
      images,
      ...(note ? { note } : {}),
      ...(latestVision ? { capturedAtMs: latestVision.capturedAtMs, seq: latestVision.seq } : {}),
      screenVisionActive,
    };
  };

  const requestFreshVisionFrame = async (opts: {
    reason: string;
    maxAgeMs: number;
    timeoutMs?: number;
    force?: boolean;
  }) => {
    const nowMs = Date.now();
    if (latestVision?.image && nowMs - latestVision.capturedAtMs <= opts.maxAgeMs) {
      return getFreshVisionContext();
    }
    if (!screenVisionActive || !clientSupportsFramePull || ws.readyState !== ws.OPEN) {
      return getFreshVisionContext();
    }
    const requestId = `vpull-${uuid().slice(0, 10)}`;
    const timeoutMs = Math.max(200, opts.timeoutMs ?? FRAME_PULL_TIMEOUT_MS);
    await new Promise<LiveVisionSnapshot | null>((resolve) => {
      const timer = setTimeout(() => {
        pendingVisionPulls.delete(requestId);
        resolve(latestVision);
      }, timeoutMs);
      pendingVisionPulls.set(requestId, { resolve, timer });
      try {
        sendEvent('voice.request_screen_frame', {
          requestId,
          reason: opts.reason,
          force: opts.force ?? true,
        });
      } catch {
        clearTimeout(timer);
        pendingVisionPulls.delete(requestId);
        resolve(latestVision);
      }
    });
    return getFreshVisionContext();
  };

  let speechChunks = 0;
  let userPcmBuffers: Buffer[] = [];
  let userPcmBytes = 0;
  let preRollFrames: Buffer[] = [];
  const PRE_ROLL_FRAMES = 18; // 360ms pre-onset ring buffer at 20ms/frame
  const POST_PLAYBACK_ECHO_COOLDOWN_MS = 350;
  const ECHO_FILTER_WINDOW_MS = 18_000;
  const MAX_USER_PCM_BYTES = 6000 * VAD_FRAME_BYTES;
  let postPlaybackCooldownUntilMs = 0;
  let lastAssistantEchoContext: { text: string; atMs: number } | null = null;
  let bargeInCaptureActive = false;
  let bargeInCaptureStartedAtMs = 0;
  let bargeInCaptureBuffers: Buffer[] = [];
  let bargeInCaptureBytes = 0;
  const BARGE_IN_CAPTURE_MAX_MS = 4_000;
  const cancelledOutputItemIds = new Set<string>();
  let suppressPlaybackDoneUntilNextResponse = false;
  let inSpeech = false;
  let speechAccumMs = 0;
  let silenceAccumMs = 0;
  let candidateStartMs = 0;
  let totalBufferMs = 0;
  let turnCounter = 1;
  let currentTurnItemId = `item-${callId}-${turnCounter}`;
  let pendingAutoCommitDedup = false;
  let lastAutoCommittedItemId: string | null = null;
  let activeResponse: {
    respId: string;
    outItemId: string;
    cancelled: boolean;
    completed: boolean;
    abortController: AbortController;
  } | null = null;

  const recordCancelledOutputItemId = (id: string | undefined) => {
    const clean = id?.trim();
    if (!clean) return;
    cancelledOutputItemIds.add(clean);
    if (cancelledOutputItemIds.size > 32) {
      const oldest = cancelledOutputItemIds.values().next().value;
      if (oldest) cancelledOutputItemIds.delete(oldest);
    }
  };

  const beginBargeInAudioCapture = (itemId?: string) => {
    postPlaybackCooldownUntilMs = 0;
    pendingAutoCommitDedup = false;
    suppressPlaybackDoneUntilNextResponse = true;
    recordCancelledOutputItemId(itemId);
    if (activeResponse?.outItemId) {
      recordCancelledOutputItemId(activeResponse.outItemId);
    }
    if (!inSpeech && !bargeInCaptureActive) {
      bargeInCaptureActive = true;
      bargeInCaptureStartedAtMs = Date.now();
      bargeInCaptureBuffers = preRollFrames.slice();
      bargeInCaptureBytes = bargeInCaptureBuffers.reduce((acc, b) => acc + b.length, 0);
    }
  };

  const setActiveResponseState = (
    next: {
      respId: string;
      outItemId: string;
      cancelled: boolean;
      completed: boolean;
      abortController: AbortController;
    } | null,
  ) => {
    if (next) {
      suppressPlaybackDoneUntilNextResponse = false;
    }
    activeResponse = next;
  };

  const callTurns: VoiceCallTurnRecord[] = [];
  let closedHandled = false;
  let callEnding: string | undefined;
  let pendingHangup: {
    reason?: string;
    afterItemId?: string;
    timer: ReturnType<typeof setTimeout> | null;
    closing: boolean;
  } | null = null;
  const clearPendingHangupTimer = () => {
    if (pendingHangup?.timer) {
      clearTimeout(pendingHangup.timer);
      pendingHangup.timer = null;
    }
  };
  const closeCallCleanly = (closeReason = 'Ended by assistant') => {
    clearPendingHangupTimer();
    if (closedHandled) return;
    if (ws.readyState === ws.OPEN) {
      try {
        ws.close(1000, closeReason.slice(0, 120));
      } catch {
        // ignore close errors
      }
    }
  };
  const scheduleGracefulHangup = (opts: {
    reason?: string;
    afterItemId?: string;
    waitForPlayback: boolean;
    estimatedAudioMs?: number;
  }) => {
    if (closedHandled) return;
    const reason = opts.reason?.trim() ? opts.reason.trim().slice(0, 240) : undefined;
    callEnding = 'agent-ended';
    if (pendingHangup) {
      if (reason) pendingHangup.reason = reason;
      return;
    }
    const fallbackMs = opts.waitForPlayback
      ? Math.min(20_000, Math.max(800, Math.round((opts.estimatedAudioMs ?? 0) + 1_200)))
      : 150;
    const timer = setTimeout(() => {
      closeCallCleanly(reason ? `Ended by assistant: ${reason}` : 'Ended by assistant');
    }, fallbackMs);
    timer.unref?.();
    pendingHangup = {
      ...(reason ? { reason } : {}),
      ...(opts.afterItemId ? { afterItemId: opts.afterItemId } : {}),
      timer,
      closing: false,
    };
    sendEvent('voice.ended', {
      callId,
      agentId: session.agentId,
      endedBy: 'agent',
      ...(reason ? { reason } : {}),
      waitForPlayback: opts.waitForPlayback,
      ...(opts.afterItemId ? { item_id: opts.afterItemId } : {}),
    });
  };
  let turnQueue: Promise<void> = Promise.resolve();
  let openingLineTimer: ReturnType<typeof setTimeout> | null = null;
  const cancelOpeningLineTimer = () => {
    if (openingLineTimer) {
      clearTimeout(openingLineTimer);
      openingLineTimer = null;
    }
  };
  activeCall.onEndRequested = ({ reason, farewell }) => {
    if (closedHandled || pendingHangup) return;
    cancelOpeningLineTimer();
    const spokenFarewell = farewell?.trim() ? stripMarkdownForSpeech(farewell).trim().slice(0, 600) : '';
    if (spokenFarewell) {
      turnQueue = turnQueue
        .then(async () => {
          if (closedHandled || pendingHangup) return;
          const spoken = await gw.speakSystemNotice(
            session,
            activeCall,
            sendEvent,
            spokenFarewell,
            callTurns,
            (next) => {
              setActiveResponseState(next);
            },
            (spokenText) => {
              if (spokenText.trim()) {
                lastAssistantEchoContext = { text: spokenText.trim(), atMs: Date.now() };
              }
            },
          );
          scheduleGracefulHangup({
            reason,
            afterItemId: spoken?.outItemId,
            waitForPlayback: Boolean(spoken?.emittedAudio),
            estimatedAudioMs: spoken?.estimatedAudioMs,
          });
        })
        .catch(() => {
          scheduleGracefulHangup({ reason, waitForPlayback: false });
        });
      return;
    }
    turnQueue = turnQueue
      .then(() => {
        scheduleGracefulHangup({ reason, waitForPlayback: false });
      })
      .catch(() => {
        scheduleGracefulHangup({ reason, waitForPlayback: false });
      });
  };
  if (session.openingLine && session.openingLine.trim()) {
    const openingText = session.openingLine.trim();
    openingLineTimer = setTimeout(() => {
      openingLineTimer = null;
      if (closedHandled || pendingHangup || ws.readyState !== ws.OPEN || inSpeech || callTurns.length > 0) return;
      turnQueue = turnQueue
        .then(async () => {
          await gw.speakSystemNotice(
            session,
            activeCall,
            sendEvent,
            openingText,
            callTurns,
            (next) => {
              setActiveResponseState(next);
            },
            (spokenText) => {
              if (spokenText.trim()) {
                lastAssistantEchoContext = { text: spokenText.trim(), atMs: Date.now() };
              }
            },
          );
        })
        .catch(() => undefined);
    }, 450);
    openingLineTimer.unref?.();
  }

  const resetTurnAudioState = () => {
    speechChunks = 0;
    userPcmBuffers = [];
    userPcmBytes = 0;
    preRollFrames = [];
    bargeInCaptureActive = false;
    bargeInCaptureBuffers = [];
    bargeInCaptureBytes = 0;
    inSpeech = false;
    speechAccumMs = 0;
    silenceAccumMs = 0;
    candidateStartMs = 0;
    totalBufferMs = 0;
  };

  const cancelActiveResponse = () => {
    if (activeResponse && !activeResponse.cancelled && !activeResponse.completed) {
      activeResponse.cancelled = true;
      activeResponse.abortController.abort();
      recordCancelledOutputItemId(activeResponse.outItemId);
      suppressPlaybackDoneUntilNextResponse = true;
      sendEvent('response.cancelled', { response_id: activeResponse.respId });
      return true;
    }
    return false;
  };

  const enqueueTurn = (itemId: string, userText: string, userPcm: Buffer | null) => {
    turnQueue = turnQueue
      .then(() =>
        gw.processVoiceTurn(
          session,
          activeCall,
          sendEvent,
          itemId,
          userText,
          userPcm,
          callTurns,
          (next) => {
            setActiveResponseState(next);
          },
          {
            getRecentAssistantEcho: () =>
              lastAssistantEchoContext && Date.now() - lastAssistantEchoContext.atMs <= ECHO_FILTER_WINDOW_MS
                ? lastAssistantEchoContext.text
                : null,
            onAssistantSpoken: (spokenText: string) => {
              if (spokenText.trim()) {
                lastAssistantEchoContext = { text: spokenText.trim(), atMs: Date.now() };
              }
            },
            getVisionContext: () => getFreshVisionContext(),
            isScreenVisionActive: () => screenVisionActive,
            getScreenTimeline: () => screenTimeline,
            requestFreshVision: (opts) =>
              requestFreshVisionFrame({
                reason: opts.reason,
                maxAgeMs: opts.maxAgeMs ?? (opts.reason === 'voice_turn_start' ? TURN_PREFETCH_MAX_AGE_MS : SCREEN_QUERY_MAX_AGE_MS),
                force: opts.force ?? true,
              }),
            onEndCallRequested: (opts) => scheduleGracefulHangup(opts),
          },
        ),
      )
      .catch((err) => {
        sendEvent('error', {
          error: {
            type: 'server_error',
            code: 'voice_turn_failed',
            message: err instanceof Error ? err.message : String(err),
          },
        });
      });
  };

  activeCall.onMainThreadNotice = (notice) => {
    if (pendingHangup) return;
    const cleanSummary = notice.summary.replace(/\s+/g, ' ').trim().slice(0, 140);
    const eventPayload = {
      agentId: session.agentId,
      callId,
      kind: notice.kind,
      summary: cleanSummary,
      ...(notice.subagentId ? { subagentId: notice.subagentId } : {}),
      ...(notice.origin ? { origin: notice.origin } : {}),
      atMs: Date.now(),
    };
    if (notice.origin === 'voice') {
      sendEvent('voice.worker_update', eventPayload);
    }
    sendEvent('voice.main_thread_update', eventPayload);
    const isZh = (activeCall.voice.language ?? '').toLowerCase().startsWith('zh') || /[\u4e00-\u9fff]/.test(cleanSummary);
    const spoken =
      notice.kind === 'approval-needed'
        ? isZh
          ? `需要你点一下确认：${cleanSummary || '看一下屏幕上的确认弹窗。'}`
          : `Quick confirmation needed: ${cleanSummary || 'please check the confirmation prompt.'}`
        : notice.kind === 'task-failed'
          ? isZh
            ? `刚那个没弄成，${cleanSummary || '出了点问题。'}`
            : `That didn't go through — ${cleanSummary || 'something went wrong.'}`
          : isZh
            ? (cleanSummary || '已经弄好了。')
            : (cleanSummary || 'All set.');

    if (inSpeech || (activeResponse && !activeResponse.completed && !activeResponse.cancelled)) {
      callTurns.push({ speaker: 'assistant', text: spoken, timestampMs: Date.now(), hasCachedAudio: false });
      return;
    }
    turnQueue = turnQueue
      .then(async () => {
        await gw.speakSystemNotice(
          session,
          activeCall,
          sendEvent,
          spoken,
          callTurns,
          (next) => {
            setActiveResponseState(next);
          },
          (spokenText) => {
            if (spokenText.trim()) {
              lastAssistantEchoContext = { text: spokenText.trim(), atMs: Date.now() };
            }
          },
        );
      })
      .catch(() => {
        // ignore notice TTS failure
      });
  };

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      sendEvent('error', { error: { type: 'invalid_request_error', code: 'binary_not_allowed', message: 'Frames must be JSON text only' } });
      ws.close(1003, 'binary frame rejected');
      return;
    }
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
    } catch {
      sendEvent('error', { error: { type: 'invalid_request_error', code: 'invalid_json', message: 'Invalid JSON frame' } });
      return;
    }

    const type = String(msg.type ?? '');
    if (type === 'session.update') {
      const sObj = msg.session && typeof msg.session === 'object' ? (msg.session as Record<string, unknown>) : {};
      if (sObj.voice !== undefined || sObj.speed !== undefined || sObj.language !== undefined) {
        activeCall.voice = normalizeVoicePreference(
          {
            voiceId: typeof sObj.voice === 'string' ? sObj.voice : undefined,
            speed: sObj.speed,
            language: typeof sObj.language === 'string' ? sObj.language : undefined,
          },
          activeCall.voice,
        );
      }
      if (typeof sObj.screenVisionEnabled === 'boolean') {
        screenVisionActive = sObj.screenVisionEnabled;
        if (!screenVisionActive) {
          latestVision = null;
          screenTimeline.clear();
          clearAllPendingPulls(null);
        }
      }
      if (typeof sObj.screenFramePull === 'boolean') {
        clientSupportsFramePull = sObj.screenFramePull;
      }
      const previousVadConfig = vadConfig;
      vadConfig = resolveVadConfigUpdate(sObj, vadConfig);
      if (!vadConfig.vadEnabled) {
        inSpeech = false;
        speechAccumMs = 0;
        silenceAccumMs = 0;
      } else if (previousVadConfig.vadEnabled && previousVadConfig.silenceMs !== vadConfig.silenceMs) {
        silenceAccumMs = 0;
      }
      sendEvent('session.updated', {
        session: {
          ...sObj,
          id: callId,
          callId,
          voice: activeCall.voice.voiceId,
          speed: activeCall.voice.speed,
          ...(activeCall.voice.language ? { language: activeCall.voice.language } : {}),
          turn_detection: formatTurnDetection(),
        },
      });
    } else if (type === 'input_audio_buffer.append') {
      if (pendingHangup) return;
      let chunk: Buffer | null = null;
      if (typeof msg.audio === 'string' && msg.audio.length > 0) {
        try {
          chunk = Buffer.from(msg.audio, 'base64');
        } catch {
          chunk = null;
        }
      }
      if (!chunk || chunk.length < 2) {
        speechChunks += 1;
        return;
      }
      for (let offset = 0; offset + 2 <= chunk.length; offset += VAD_FRAME_BYTES) {
        const end = Math.min(chunk.length, offset + VAD_FRAME_BYTES);
        const alignedEnd = end - ((end - offset) % 2);
        const frame = chunk.subarray(offset, alignedEnd);
        const sampleCount = Math.floor(frame.length / 2);
        if (sampleCount <= 0) continue;

        const frameMs = (sampleCount / SAMPLE_RATE) * 1000;
        totalBufferMs += frameMs;
        speechChunks += 1;

        if (!vadConfig.vadEnabled) {
          if (userPcmBytes + frame.length <= MAX_USER_PCM_BYTES) {
            userPcmBuffers.push(frame);
            userPcmBytes += frame.length;
          }
          continue;
        }
        if (Date.now() < postPlaybackCooldownUntilMs) {
          // Brief room-echo tail cooldown right after client confirms speaker playback drained.
          continue;
        }
        if (session.audioProcessing === 'legacy' && activeResponse && !activeResponse.completed && !activeResponse.cancelled) {
          // Half-duplex speaker echo guard matching legacy Host: keep bounded pre-roll so barge-in cancel preserves onset audio.
          preRollFrames.push(frame);
          if (preRollFrames.length > PRE_ROLL_FRAMES) {
            preRollFrames.shift();
          }
          continue;
        }

        if (inSpeech) {
          if (userPcmBytes + frame.length <= MAX_USER_PCM_BYTES) {
            userPcmBuffers.push(frame);
            userPcmBytes += frame.length;
          }
        } else {
          preRollFrames.push(frame);
          if (preRollFrames.length > PRE_ROLL_FRAMES) {
            preRollFrames.shift();
          }
          if (bargeInCaptureActive) {
            if (Date.now() - bargeInCaptureStartedAtMs > BARGE_IN_CAPTURE_MAX_MS) {
              bargeInCaptureActive = false;
              bargeInCaptureBuffers = [];
              bargeInCaptureBytes = 0;
            } else if (bargeInCaptureBytes + frame.length <= MAX_USER_PCM_BYTES) {
              bargeInCaptureBuffers.push(frame);
              bargeInCaptureBytes += frame.length;
            }
          }
        }

        const rms = computePcm16Rms(frame);
        const effectiveSilenceThreshold = Math.min(vadConfig.silenceThreshold, vadConfig.speechThreshold);
        if (rms >= vadConfig.speechThreshold) {
          pendingAutoCommitDedup = false;
          silenceAccumMs = 0;
          if (!inSpeech) {
            if (speechAccumMs === 0) {
              candidateStartMs = totalBufferMs - frameMs;
            }
            speechAccumMs += frameMs;
            if (speechAccumMs >= vadConfig.onsetMs) {
              cancelOpeningLineTimer();
              inSpeech = true;
              const seedFrames =
                bargeInCaptureActive && bargeInCaptureBuffers.length > 0 ? bargeInCaptureBuffers : preRollFrames;
              userPcmBuffers = seedFrames.slice();
              userPcmBytes = userPcmBuffers.reduce((acc, b) => acc + b.length, 0);
              preRollFrames = [];
              bargeInCaptureActive = false;
              bargeInCaptureBuffers = [];
              bargeInCaptureBytes = 0;
              cancelActiveResponse();
              sendEvent('input_audio_buffer.speech_started', {
                item_id: currentTurnItemId,
                audio_start_ms: Math.round(candidateStartMs),
              });
            }
          }
        } else if (inSpeech && rms >= effectiveSilenceThreshold) {
          // Hysteresis band: gentle tail syllables / breaths keep the current turn alive
          silenceAccumMs = 0;
        } else {
          if (!inSpeech) {
            speechAccumMs = 0;
          } else {
            silenceAccumMs += frameMs;
            if (silenceAccumMs >= vadConfig.silenceMs) {
              const committedItemId = currentTurnItemId;
              const audioEndMs = Math.round(totalBufferMs);
              const userPcm = userPcmBuffers.length > 0 ? Buffer.concat(userPcmBuffers) : null;
              resetTurnAudioState();
              turnCounter += 1;
              currentTurnItemId = `item-${callId}-${turnCounter}`;
              pendingAutoCommitDedup = true;
              lastAutoCommittedItemId = committedItemId;
              sendEvent('input_audio_buffer.speech_stopped', {
                item_id: committedItemId,
                audio_end_ms: audioEndMs,
              });
              const userText = gw.extractVoiceText(msg);
              enqueueTurn(committedItemId, userText, userPcm);
            }
          }
        }
      }
    } else if (type === 'input_audio_buffer.commit') {
      if (pendingHangup) return;
      const reqItemId = typeof msg.item_id === 'string' && msg.item_id.trim() ? msg.item_id.trim() : '';
      const hasCapturedAudio =
        inSpeech ||
        speechAccumMs > 0 ||
        userPcmBuffers.length > 0 ||
        (bargeInCaptureActive && bargeInCaptureBuffers.length > 0);
      if (
        (reqItemId && reqItemId === lastAutoCommittedItemId) ||
        (pendingAutoCommitDedup && !hasCapturedAudio)
      ) {
        pendingAutoCommitDedup = false;
        return;
      }
      postPlaybackCooldownUntilMs = 0;
      cancelActiveResponse();
      const itemId = reqItemId || `item-${uuid().slice(0, 8)}`;
      const audioEndMs = totalBufferMs > 0 ? Math.round(totalBufferMs) : speechChunks * 20;
      sendEvent('input_audio_buffer.speech_stopped', { item_id: itemId, audio_end_ms: audioEndMs });
      const effectiveSilenceThreshold = Math.min(vadConfig.silenceThreshold, vadConfig.speechThreshold);
      const committedFrames =
        userPcmBuffers.length > 0
          ? userPcmBuffers
          : bargeInCaptureBuffers.length > 0
            ? trimTrailingSilenceFrames(bargeInCaptureBuffers, effectiveSilenceThreshold)
            : preRollFrames;
      const userPcm = committedFrames.length > 0 ? Buffer.concat(committedFrames) : null;
      resetTurnAudioState();
      pendingAutoCommitDedup = false;
      turnCounter += 1;
      currentTurnItemId = `item-${callId}-${turnCounter}`;
      const userText = gw.extractVoiceText(msg);
      enqueueTurn(itemId, userText, userPcm);
    } else if (type === 'input_audio_buffer.clear') {
      resetTurnAudioState();
      pendingAutoCommitDedup = false;
      sendEvent('input_audio_buffer.cleared', {});
    } else if (type === 'conversation.item.create') {
      if (pendingHangup) return;
      const item = msg.item && typeof msg.item === 'object' ? (msg.item as Record<string, unknown>) : null;
      const role = typeof item?.role === 'string' ? item.role : 'user';
      if (role !== 'user') return;
      const itemId = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : `item-${uuid().slice(0, 8)}`;
      const userText = gw.extractVoiceText(msg) || '语音对话输入';
      bargeInCaptureActive = false;
      bargeInCaptureBuffers = [];
      bargeInCaptureBytes = 0;
      pendingAutoCommitDedup = false;
      enqueueTurn(itemId, userText, null);
    } else if (type === 'conversation.item.truncate') {
      const itemId = typeof msg.item_id === 'string' ? msg.item_id.trim() : '';
      const contentIndex =
        typeof msg.content_index === 'number' && Number.isFinite(msg.content_index)
          ? Math.max(0, Math.trunc(msg.content_index))
          : 0;
      const audioEndMs =
        typeof msg.audio_end_ms === 'number' && Number.isFinite(msg.audio_end_ms)
          ? Math.max(0, Math.round(msg.audio_end_ms))
          : 0;
      beginBargeInAudioCapture(itemId);
      if (
        activeResponse &&
        !activeResponse.cancelled &&
        !activeResponse.completed &&
        (!itemId || activeResponse.outItemId === itemId)
      ) {
        activeResponse.cancelled = true;
        activeResponse.abortController.abort();
      }
      sendEvent('conversation.item.truncated', {
        item_id: itemId || activeResponse?.outItemId || '',
        content_index: contentIndex,
        audio_end_ms: audioEndMs,
      });
    } else if (type === 'response.playback.done') {
      const doneItemId = typeof msg.item_id === 'string' ? msg.item_id.trim() : '';
      if (
        pendingHangup &&
        !pendingHangup.closing &&
        (!pendingHangup.afterItemId || !doneItemId || doneItemId === pendingHangup.afterItemId)
      ) {
        clearPendingHangupTimer();
        pendingHangup.closing = true;
        const closeReason = pendingHangup.reason
          ? `Ended by assistant: ${pendingHangup.reason}`
          : 'Ended by assistant';
        pendingHangup.timer = setTimeout(() => {
          closeCallCleanly(closeReason);
        }, 250);
        pendingHangup.timer.unref?.();
        return;
      }
      if (
        suppressPlaybackDoneUntilNextResponse ||
        bargeInCaptureActive ||
        (doneItemId && cancelledOutputItemIds.has(doneItemId))
      ) {
        return;
      }
      // Client confirmed speaker buffer drained: drop any speaker echo captured during playback
      // and apply a brief room-echo tail cooldown before resuming VAD capture.
      resetTurnAudioState();
      postPlaybackCooldownUntilMs = Date.now() + POST_PLAYBACK_ECHO_COOLDOWN_MS;
    } else if (type === 'response.cancel') {
      beginBargeInAudioCapture();
      if (!cancelActiveResponse()) {
        sendEvent('response.cancelled', {});
      }
    } else if (type === 'input_image.clear') {
      screenVisionActive = false;
      latestVision = null;
      screenTimeline.clear();
      clearAllPendingPulls(null);
      sendEvent('input_image.cleared', { atMs: Date.now() });
    } else if (type === 'input_image.update') {
      const requestId =
        typeof msg.requestId === 'string' && msg.requestId.trim() ? msg.requestId.trim() : undefined;
      if (msg.unavailable === true) {
        resolvePendingPull(requestId, null);
        return;
      }
      const rawImage = typeof msg.image === 'string' ? msg.image.trim() : '';
      const rawNote = typeof msg.note === 'string' ? msg.note.trim().slice(0, 4000) : '';
      const atMs = Date.now();
      let acceptedImage = false;
      let parsedImage: { mimeType: string; base64: string } | undefined;
      if (rawImage) {
        const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(rawImage);
        if (!match) {
          resolvePendingPull(requestId, null);
          sendEvent('error', {
            error: { type: 'invalid_request_error', code: 'invalid_image', message: 'image must be a base64 data URL (jpeg/png/webp)' },
          });
          return;
        }
        const mimeRaw = match[1]!.toLowerCase();
        const mimeType = mimeRaw === 'image/jpg' ? 'image/jpeg' : mimeRaw;
        const base64 = match[2]!;
        if (base64.length > MAX_VISION_IMAGE_BASE64_LEN) {
          resolvePendingPull(requestId, null);
          sendEvent('error', {
            error: { type: 'invalid_request_error', code: 'image_too_large', message: 'vision frame exceeds 1.5MB limit' },
          });
          return;
        }
        parsedImage = { mimeType, base64 };
        acceptedImage = true;
      }
      if (acceptedImage && parsedImage) {
        screenVisionActive = true;
        visionSeq += 1;
        latestVision = {
          image: parsedImage,
          ...(rawNote ? { note: rawNote } : {}),
          capturedAtMs: atMs,
          seq: visionSeq,
        };
        screenTimeline.ingestFrame({
          mimeType: parsedImage.mimeType,
          base64: parsedImage.base64,
          ...(rawNote ? { note: rawNote } : {}),
          capturedAtMs: atMs,
          seq: visionSeq,
        });
        resolvePendingPull(requestId, latestVision);
      } else if (rawNote) {
        screenVisionActive = true;
        visionSeq += 1;
        const freshImage =
          latestVision?.image && atMs - latestVision.capturedAtMs <= VISION_TTL_MS
            ? latestVision.image
            : undefined;
        latestVision = {
          ...(freshImage ? { image: freshImage } : {}),
          note: rawNote,
          capturedAtMs: atMs,
          seq: visionSeq,
        };
        resolvePendingPull(requestId, latestVision);
      } else if (msg.unchanged === true && latestVision) {
        latestVision = { ...latestVision, capturedAtMs: atMs };
        resolvePendingPull(requestId, latestVision);
      } else if (requestId) {
        resolvePendingPull(requestId, latestVision);
      }
      sendEvent('input_image.accepted', {
        bufferedCount: latestVision?.image ? 1 : 0,
        hasNote: Boolean(latestVision?.note),
        acceptedImage,
        ...(requestId ? { requestId } : {}),
        seq: visionSeq,
        atMs,
      });
      if (msg.triggerTurn === true && (acceptedImage || rawNote)) {
        enqueueTurn(
          `img-${callId}-${turnCounter++}`,
          rawNote || 'A picture of what the caller just picked on their screen.',
          null,
        );
      }
    } else if (type === 'voice.cancel_task' || type === 'cancel_task') {
      const agentRecord = gw.db.getAgentRecord(session.agentId);
      const caller = gw.db.getUserById(session.userId);
      if (!agentRecord || (caller?.role !== 'admin' && agentRecord.ownerUserId !== session.userId)) {
        sendEvent('error', { error: { type: 'invalid_request_error', code: 'forbidden_agent', message: 'access denied to agent' } });
        return;
      }
      let cancelled = false;
      const cancelReason = typeof msg.reason === 'string' && msg.reason.trim() ? msg.reason.trim() : undefined;
      if (gw.kernel) {
        const maybeVoiceCancel = gw.kernel as {
          cancelVoiceTasks?: (id: string, reason?: string) => { cancelled: boolean; cancelledWorkers: number };
        };
        if (typeof maybeVoiceCancel.cancelVoiceTasks === 'function') {
          const voiceRes = maybeVoiceCancel.cancelVoiceTasks(session.agentId, cancelReason);
          cancelled = Boolean(voiceRes?.cancelled);
          if (msg.includeMainThread === true) {
            const mainRes = gw.kernel.interruptAgentRun(session.agentId);
            cancelled = cancelled || Boolean(mainRes?.accepted);
          }
        } else {
          const res = gw.kernel.interruptAgentRun(session.agentId);
          cancelled = Boolean(res?.accepted);
        }
      }
      if (msg.cancelVoiceResponse === true) {
        cancelActiveResponse();
      }
      sendEvent('voice.task_cancelled', {
        agentId: session.agentId,
        cancelled,
        ...(cancelReason ? { reason: cancelReason } : {}),
        atMs: Date.now(),
      });
    } else if (type === 'voice.transfer' || type === 'transfer_the_call') {
      const toAgentId = typeof msg.toAgentId === 'string' ? msg.toAgentId.trim() : '';
      if (!toAgentId) {
        sendEvent('error', { error: { type: 'invalid_request_error', code: 'missing_target', message: 'toAgentId required' } });
        return;
      }
      const targetAgent = gw.db.getAgentRecord(toAgentId);
      const caller = gw.db.getUserById(session.userId);
      if (!targetAgent || targetAgent.isGroup || (caller?.role !== 'admin' && targetAgent.ownerUserId !== session.userId)) {
        sendEvent('error', { error: { type: 'invalid_request_error', code: 'forbidden_target', message: 'access denied to target agent' } });
        return;
      }
      const transferred = gw.transferActiveCall({
        callId,
        userId: session.userId,
        fromAgentId: session.agentId,
        toAgentId,
        reason: typeof msg.reason === 'string' ? msg.reason : undefined,
        turns: callTurns,
      });
      session.agentId = toAgentId;
      void transferred;
    } else if (type === 'session.close') {
      ws.close(1000, 'session closed');
    }
  });

  ws.on('close', () => {
    if (closedHandled) return;
    closedHandled = true;
    cancelOpeningLineTimer();
    clearPendingHangupTimer();
    screenTimeline.dispose();
    clearAllPendingPulls(null);
    if (activeResponse && !activeResponse.completed) {
      activeResponse.cancelled = true;
      activeResponse.abortController.abort();
    }
    const cur = gw.activeCallsByDevice.get(deviceKey);
    if (cur?.callId === callId) gw.activeCallsByDevice.delete(deviceKey);
    const ag = gw.activeCallsByAgent.get(session.agentId);
    if (ag?.callId === callId) gw.activeCallsByAgent.delete(session.agentId);

    const endedAtMs = Date.now();
    const durationMs = Math.max(0, endedAtMs - startedAt);
    if (callTurns.length > 0) {
      try {
        if (gw.db.getAgentRecord(session.agentId)) {
          gw.recordVoiceCall({
            agentId: session.agentId,
            userId: session.userId,
            callId,
            startedAtMs: startedAt,
            endedAtMs,
            durationMs,
            turns: callTurns,
            ...(callEnding ? { ending: callEnding } : {}),
          });
        }
      } catch {
        // ignore if DB already closed during shutdown
      }
    }
    void gw.kernel;
  });
}

export function transferCallForAgent(gw: VoiceGateway, params: {
    fromAgentId: string;
    userId: string;
    toAgentId?: string;
    toAgentName?: string;
    reason?: string;
  }): {
    ok: boolean;
    error?: string;
    callId?: string;
    fromAgentId?: string;
    toAgentId?: string;
    toAgentName?: string;
    handoffGreeting?: string;
  } {
  const active = gw.activeCallsByAgent.get(params.fromAgentId);
  if (!active) {
    return { ok: false, error: 'No active voice call for this bot' };
  }
  const candidates = gw.db
    .listAgentRecordsForUser(params.userId, 'member')
    .filter((a) => !a.isGroup);
  const idNeedle = typeof params.toAgentId === 'string' ? params.toAgentId.trim() : '';
  const nameNeedle = typeof params.toAgentName === 'string' ? params.toAgentName.trim().toLowerCase() : '';
  const target = idNeedle
    ? candidates.find((a) => a.id === idNeedle)
    : nameNeedle
      ? candidates.find((a) => a.name.toLowerCase() === nameNeedle)
      : undefined;
  if (!target) {
    return { ok: false, error: `Target bot not found: ${idNeedle || params.toAgentName || '(empty)'}` };
  }
  if (target.id === params.fromAgentId) {
    return { ok: false, error: 'Cannot transfer a voice call to the same bot' };
  }
  const out = gw.transferActiveCall({
    callId: active.callId,
    userId: params.userId,
    fromAgentId: params.fromAgentId,
    toAgentId: target.id,
    toAgentName: target.name,
    reason: params.reason,
  });
  return {
    ok: true,
    callId: active.callId,
    fromAgentId: params.fromAgentId,
    toAgentId: target.id,
    toAgentName: target.name,
    handoffGreeting: out.handoffGreeting,
  };
}

export function endCallForAgent(gw: VoiceGateway, params: {
    agentId: string;
    userId: string;
    reason?: string;
    farewell?: string;
  }): {
    ok: boolean;
    error?: string;
    callId?: string;
    agentId?: string;
    ending?: string;
    reason?: string;
  } {
  const reason =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 240)
      : undefined;
  const farewell =
    typeof params.farewell === 'string' && params.farewell.trim()
      ? stripMarkdownForSpeech(params.farewell).trim().slice(0, 600)
      : undefined;
  const caller = gw.db.getUserById(params.userId);
  const isAdmin = caller?.role === 'admin';

  const active = gw.activeCallsByAgent.get(params.agentId);
  if (active) {
    if (!isAdmin && active.userId !== params.userId) {
      return { ok: false, error: 'Access denied to active voice call' };
    }
    if (active.onEndRequested) {
      active.onEndRequested({ reason, farewell });
    } else {
      if (active.ws.readyState === active.ws.OPEN) {
        try {
          active.ws.send(
            JSON.stringify({
              event_id: uuid(),
              type: 'voice.ended',
              callId: active.callId,
              agentId: params.agentId,
              endedBy: 'agent',
              ...(reason ? { reason } : {}),
              waitForPlayback: false,
            }),
          );
        } catch {
          // ignore closed socket
        }
        try {
          active.ws.close?.(1000, reason ? `Ended by assistant: ${reason}`.slice(0, 120) : 'Ended by assistant');
        } catch {
          // ignore close error
        }
      }
    }
    return {
      ok: true,
      callId: active.callId,
      agentId: params.agentId,
      ending: 'agent-ended',
      ...(reason ? { reason } : {}),
    };
  }

  const now = Date.now();
  gw.pruneExpiredIncomingCalls(now);
  for (const inc of gw.incomingCallsById.values()) {
    if (
      inc.agentId === params.agentId &&
      inc.status === 'ringing' &&
      inc.expiresAtMs > now &&
      (isAdmin || inc.userId === params.userId)
    ) {
      gw.cancelIncomingCall(inc.callId, inc.userId);
      return {
        ok: true,
        callId: inc.callId,
        agentId: params.agentId,
        ending: 'cancelled',
        ...(reason ? { reason } : {}),
      };
    }
  }

  return { ok: false, error: 'No active voice call for this bot' };
}

export function extractVoiceText(gw: VoiceGateway, msg: Record<string, unknown>): string {
  const item = msg.item && typeof msg.item === 'object' ? (msg.item as Record<string, unknown>) : null;
  if (item) {
    if (Array.isArray(item.content)) {
      const parts: string[] = [];
      for (const part of item.content) {
        if (typeof part === 'string' && part.trim()) {
          parts.push(part.trim());
        } else if (part && typeof part === 'object') {
          const p = part as Record<string, unknown>;
          const txt =
            typeof p.text === 'string'
              ? p.text.trim()
              : typeof p.transcript === 'string'
                ? p.transcript.trim()
                : '';
          if (txt) parts.push(txt);
        }
      }
      if (parts.length > 0) return parts.join(' ').trim();
    }
    if (typeof item.content === 'string' && item.content.trim()) return item.content.trim();
    if (typeof item.text === 'string' && item.text.trim()) return item.text.trim();
    if (typeof item.transcript === 'string' && item.transcript.trim()) return item.transcript.trim();
  }
  if (typeof msg.text === 'string' && msg.text.trim()) return msg.text.trim();
  if (typeof msg.transcript === 'string' && msg.transcript.trim()) return msg.transcript.trim();
  return '';
}

export function buildVoiceReply(gw: VoiceGateway, botName: string, userText: string): string {
  const trimmed = userText.trim();
  const isChinese = /[\u4e00-\u9fff]/.test(trimmed);
  const lower = trimmed.toLowerCase();
  if (isChinese) {
    if (/你好|嗨|在吗|哈喽/.test(trimmed)) {
      return `你好！我是 ${botName}，语音通话已接通，有什么我可以帮你的？`;
    }
    if (/总结|汇总|进度|状态/.test(trimmed)) {
      return `收到，${botName} 正在为你整理「${trimmed.slice(0, 60)}」的最新进度与要点，稍后也可以在聊天记录里查看完整内容。`;
    }
    if (/帮我|请问|怎么|为什么|\?|？/.test(trimmed)) {
      return `好的，${botName} 已经听到你的问题：「${trimmed.slice(0, 80)}」。我已记录到对话中，马上按这个方向为你处理。`;
    }
    return `${botName} 已收到你的语音消息：「${trimmed.slice(0, 80)}」，已同步保存到对话记录中，需要我继续展开吗？`;
  }
  if (/\b(hi|hello|hey)\b/.test(lower)) {
    return `Hi! This is ${botName} on live voice — I heard you clearly. How can I help?`;
  }
  if (/\b(status|summary|summarize|progress)\b/.test(lower)) {
    return `${botName} here — I've noted your request about "${trimmed.slice(0, 80)}" and synced it to our chat transcript.`;
  }
  return `${botName} heard you: "${trimmed.slice(0, 80)}". I've logged this turn in our conversation — let me know what you'd like to do next.`;
}
