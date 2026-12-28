import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Eye,
  EyeOff,
  Maximize2,
  MessageSquareText,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Send,
  Settings,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { bi } from '@/lib/i18n';
import {
  MicActivityMonitor,
  VOICE_MAX_REDIAL_ATTEMPTS,
  classifyMicError,
  computeRedialDelayMs,
  describeMicFault,
  prewarmAudioContext,
  type MicFaultKind,
} from '@/lib/voice-diagnostics';
import {
  ClientSilenceVad,
  DEFAULT_VAD_SILENCE_MS,
  SoftwareMicAgc,
  VOICE_PCM_SAMPLE_RATE,
  VOICE_VAD_PACING_OPTIONS,
  computePcmRms,
  ensureVoiceWorkletModule,
  mixInputChannelsToMono,
  resolveVoiceVadPacing,
  type VoiceVadPacing,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
  playVoiceChime,
  resampleFloat32To24kHz,
} from '@/lib/voice-audio';
import {
  acquireMicStream,
  getVadThresholdsForSensitivity,
  listAudioInputDevices,
  readMicPreferences,
  subscribeMicPreferences,
  writeMicPreferences,
  type AudioInputDeviceOption,
  type MicPreferences,
  type MicSensitivityPreset,
} from '@/lib/mic-capture';
import { generateNonce, useChatStore } from '@/stores/chat-store';
import { useRosterStore } from '@/stores/roster-store';
import { useSessionStore } from '@/stores/session-store';
import { getDesktopBridge } from '@/transport/desktop-bridge';
import { useUiStore, type VoiceCallPhase } from '@/stores/ui-store';
import { api } from '@/transport';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';

/** Provided as `true` by `WorkspacePage` so `ChatPane` avoids mounting a duplicate overlay. */
import {
  VoiceCallHostContext,
  appendVoiceTranscriptLine,
  CURATED_TTS_VOICES,
  formatCallDuration,
  turnDetectionForPacing,
  silenceMsForPacing,
  clampVoiceSpeed,
  readStoredVoicePref,
  writeStoredVoicePref,
  base64ToArrayBuffer,
  base64ToAudioUrl,
  measureAnalyserLevel,
  type VoiceCallActivity,
  type VoiceTranscriptLine,
  type VoiceOptionPill,
} from './voice-call/helpers';
import {
  HiddenCallButton,
  VoiceCallFeedbackSheet,
} from './voice-call/VoiceCallVisuals';
import { VoiceCallSettingsPanel } from './voice-call/VoiceCallSettingsPanel';
import { VoiceCallMinimizedPill } from './voice-call/VoiceCallMinimizedPill';
import {
  MicPermissionBanner,
  VoiceCallReplyForm,
  VoiceCallTranscriptBody,
  VoiceCallModalView,
} from './voice-call/VoiceCallModalView';

export {
  VoiceCallHostContext,
  appendVoiceTranscriptLine,
  formatCallDuration,
  HiddenCallButton,
  VoiceCallFeedbackSheet,
};
export type { VoiceTranscriptLine };

export const VoiceCallOverlay: React.FC<{ hiddenByNav?: boolean }> = ({ hiddenByNav = false }) => {
  const agentId = useUiStore((s) => s.voiceCallAgentId);
  const setVoiceCallAgentId = useUiStore((s) => s.setVoiceCallAgentId);
  const setVoiceCallMeta = useUiStore((s) => s.setVoiceCallMeta);
  const setVoiceCallFeedback = useUiStore((s) => s.setVoiceCallFeedback);
  const minimized = useUiStore((s) => s.voiceCallMinimized);
  const pushToast = useUiStore((s) => s.pushToast);
  const lang = useSessionStore((s) => s.lang);
  const hostId = useSessionStore((s) => s.hostId);
  const modelSummary = useSessionStore((s) => s.modelSummary);
  const switchBotVoiceModelRoute = useSessionStore((s) => s.switchBotVoiceModelRoute);
  const agents = useRosterStore((s) => s.agents);
  const selectedAgentId = useRosterStore((s) => s.selectedAgentId);
  const upsertAgent = useRosterStore((s) => s.upsertAgent);

  const [phase, setPhase] = useState<Exclude<VoiceCallPhase, 'idle'>>('connecting');
  const [activity, setActivity] = useState<VoiceCallActivity>('quiet');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0.14);
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [micStatus, setMicStatus] = useState<'idle' | 'active' | 'denied' | 'unavailable'>('idle');
  const [micFault, setMicFault] = useState<MicFaultKind | null>(null);
  const [screenVisionEnabled, setScreenVisionEnabled] = useState(false);
  const [cancellingTask, setCancellingTask] = useState(false);
  const screenVisionEnabledRef = useRef(false);
  screenVisionEnabledRef.current = screenVisionEnabled;
  const webScreenStreamRef = useRef<MediaStream | null>(null);
  const webScreenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webScreenLastCaptureMsRef = useRef(0);
  const webScreenLastFpRef = useRef<{ len: number; samples: string } | null>(null);
  const pushLiveScreenFrameRef = useRef<(force?: boolean, requestId?: string) => Promise<boolean>>(
    async () => false,
  );
  const cleanupWebScreenVision = useCallback(() => {
    webScreenLastFpRef.current = null;
    if (webScreenStreamRef.current) {
      webScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      webScreenStreamRef.current = null;
    }
    const video = webScreenVideoRef.current;
    if (video) {
      try {
        video.pause();
        video.srcObject = null;
        video.remove();
      } catch {
        // ignore DOM cleanup errors
      }
      webScreenVideoRef.current = null;
    }
  }, []);
  const micMonitorRef = useRef<MicActivityMonitor | null>(null);
  const activeAgentForRun = agentId ? agents.find((a) => a.id === agentId) : undefined;
  const isAgentRunning = Boolean(
    activeAgentForRun &&
      (activeAgentForRun.status === 'running' || (activeAgentForRun as { isRunning?: boolean }).isRunning),
  );
  const [transcriptLines, setTranscriptLines] = useState<VoiceTranscriptLine[]>([]);
  const [streamingBotLine, setStreamingBotLine] = useState('');
  const [liveInput, setLiveInput] = useState('');
  const [voices, setVoices] = useState<Array<{ id: string; name: string; language?: string }>>([]);
  const [selectedVoice, setSelectedVoice] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState('auto');
  const [speed, setSpeed] = useState(1.0);
  const [vadPacing, setVadPacing] = useState<VoiceVadPacing>('normal');
  const [micPref, setMicPref] = useState<MicPreferences>(() => readMicPreferences());
  const [micDevices, setMicDevices] = useState<AudioInputDeviceOption[]>([]);
  const [prefFeedback, setPrefFeedback] = useState<'none' | 'applied' | 'saved'>('none');
  const [gearOpen, setGearOpen] = useState(false);
  const [captionsOpen, setCaptionsOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const handleTransferCall = async (toAgentId: string) => {
    if (!agentId || !toAgentId || transferring) return;
    setTransferring(true);
    try {
      const res = await api.transferVoiceCall({
        callId: callIdRef.current || `vcall-${Date.now()}`,
        fromAgentId: agentId,
        toAgentId,
      });
      setTransferOpen(false);
      setVoiceCallAgentId(res.toAgentId || toAgentId);
      setPhase('live');
      pushToast(
        res.handoffGreeting || bi('已转接至目标 Bot', 'Call transferred', lang),
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Transfer failed', 'danger');
    } finally {
      setTransferring(false);
    }
  };

  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const speakerAnalyserRef = useRef<AnalyserNode | null>(null);
  const micWorkletRef = useRef<AudioWorkletNode | null>(null);
  const micScriptProcRef = useRef<ScriptProcessorNode | null>(null);
  const micSilentGainRef = useRef<GainNode | null>(null);
  const vadRef = useRef<ClientSilenceVad | null>(null);
  const micAgcRef = useRef<SoftwareMicAgc | null>(null);
  const micPrefRef = useRef<MicPreferences>(micPref);
  const micSetupSeqRef = useRef(0);
  const vadPacingRef = useRef<VoiceVadPacing>('normal');
  const rafRef = useRef<number | null>(null);
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const activeMediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const activePcmSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextPcmPlayTimeRef = useRef<number>(0);
  const activeOutputItemIdRef = useRef<string | null>(null);
  const activeOutputStartMsRef = useRef<number>(0);
  const receivedMp3RespRef = useRef<string | null>(null);
  const receivedAudioRespRef = useRef<string | null>(null);
  const responseDoneForRespIdRef = useRef<string | null>(null);
  const playbackDoneSentForRespRef = useRef<string | null>(null);
  const playbackGenRef = useRef(0);
  const mp3DecodeChainRef = useRef<Promise<void>>(Promise.resolve());
  const pendingMp3DecodesRef = useRef(0);
  const currentRespTextRef = useRef<string>('');
  const activeRespIdRef = useRef<string | null>(null);
  const cancelledRespIdsRef = useRef<Set<string>>(new Set());
  const cancelledItemIdsRef = useRef<Set<string>>(new Set());
  const awaitingNewResponseAfterBargeInRef = useRef(false);
  const lastCommittedRespRef = useRef<{ id: string; text: string } | null>(null);
  const userEndedRef = useRef(false);
  const mutedRef = useRef(muted);
  const speakerMutedRef = useRef(speakerMuted);
  const selectedVoiceRef = useRef(selectedVoice);
  const activityRef = useRef<VoiceCallActivity>(activity);
  const callIdRef = useRef<string>('');
  const callStartedAtMsRef = useRef<number>(0);
  const wasLiveRef = useRef<boolean>(false);
  const startMicRef = useRef<(() => Promise<void>) | null>(null);
  const transcriptScrollRef = useRef<HTMLDivElement>(null);
  const mp3QueueRef = useRef<Array<{ b64: string; mimeType: string; itemId?: string }>>([]);
  const transcriptLinesRef = useRef<VoiceTranscriptLine[]>(transcriptLines);
  transcriptLinesRef.current = transcriptLines;
  const elapsedSecRef = useRef(elapsedSec);
  elapsedSecRef.current = elapsedSec;
  const agentNameRef = useRef('');
  const remoteHangupRef = useRef<{
    ending: string;
    reason?: string;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const fallbackTtsPendingRef = useRef(false);
  const finalizeRemoteHangupRef = useRef<
    (opts: { ending?: string; reason?: string; showToast?: boolean }) => void
  >(() => {});

  const clearRemoteHangup = useCallback(() => {
    if (remoteHangupRef.current?.timer) {
      clearTimeout(remoteHangupRef.current.timer);
    }
    remoteHangupRef.current = null;
    fallbackTtsPendingRef.current = false;
  }, []);

  const setMinimized = useCallback(
    (next: boolean) => {
      setVoiceCallMeta({ voiceCallMinimized: next });
    },
    [setVoiceCallMeta],
  );

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    activityRef.current = activity;
  }, [activity]);

  useEffect(() => {
    micPrefRef.current = micPref;
  }, [micPref]);

  const refreshMicDevices = useCallback(async () => {
    const list = await listAudioInputDevices();
    setMicDevices(list);
  }, []);

  useEffect(() => {
    const unsub = subscribeMicPreferences((next) => {
      micPrefRef.current = next;
      setMicPref(next);
      const th = getVadThresholdsForSensitivity(next.sensitivity);
      micAgcRef.current?.updateConfig({
        enabled: next.autoBoost,
        manualGain: next.inputGain,
        targetRms: th.agcTargetRms,
        maxGain: th.agcMaxGain,
      });
      vadRef.current?.updateConfig({
        speechThreshold: th.clientSpeechThreshold,
        silenceThreshold: th.clientSilenceThreshold,
      });
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!agentId) return;
    if (gearOpen || phase === 'live') {
      void refreshMicDevices();
    }
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!md || typeof md.addEventListener !== 'function') return;
    const onChange = () => {
      void refreshMicDevices();
    };
    md.addEventListener('devicechange', onChange);
    return () => {
      if (typeof md.removeEventListener === 'function') {
        md.removeEventListener('devicechange', onChange);
      }
    };
  }, [agentId, gearOpen, phase, refreshMicDevices]);

  const stopActiveAudio = useCallback(() => {
    playbackGenRef.current += 1;
    pendingMp3DecodesRef.current = 0;
    mp3DecodeChainRef.current = Promise.resolve();
    mp3QueueRef.current = [];
    if (activeAudioRef.current) {
      try {
        activeAudioRef.current.onended = null;
        activeAudioRef.current.onerror = null;
        activeAudioRef.current.pause();
        activeAudioRef.current.src = '';
      } catch {
        // ignore
      }
      activeAudioRef.current = null;
    }
    if (activeMediaSourceRef.current) {
      try {
        activeMediaSourceRef.current.disconnect();
      } catch {
        // ignore
      }
      activeMediaSourceRef.current = null;
    }
    if (activePcmSourcesRef.current.size > 0) {
      for (const srcNode of activePcmSourcesRef.current) {
        try {
          srcNode.onended = null;
          srcNode.stop();
          srcNode.disconnect();
        } catch {
          // ignore
        }
      }
      activePcmSourcesRef.current.clear();
    }
    nextPcmPlayTimeRef.current = 0;
    if (activeAudioUrlRef.current) {
      try {
        URL.revokeObjectURL(activeAudioUrlRef.current);
      } catch {
        // ignore
      }
      activeAudioUrlRef.current = null;
    }
    activeOutputStartMsRef.current = 0;
    setActivity((prev) => (prev === 'agent-speaking' ? 'quiet' : prev));
  }, []);

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    if (speakerMuted) {
      stopActiveAudio();
    }
  }, [speakerMuted, stopActiveAudio]);

  useEffect(() => {
    selectedVoiceRef.current = selectedVoice;
  }, [selectedVoice]);

  useEffect(() => {
    if (agentId) {
      setVoiceCallMeta({ voiceCallPhase: phase });
    }
  }, [agentId, phase, setVoiceCallMeta]);

  useEffect(() => {
    if (agentId) {
      setVoiceCallMeta({ voiceCallElapsedSec: elapsedSec });
    }
  }, [agentId, elapsedSec, setVoiceCallMeta]);

  useEffect(() => {
    const onExpand = (ev: Event) => {
      const detail = (ev as CustomEvent<{ agentId?: string }>).detail;
      if (!detail?.agentId || detail.agentId === agentId) {
        setMinimized(false);
      }
    };
    window.addEventListener('rokbot:voice-call-expand', onExpand);
    return () => window.removeEventListener('rokbot:voice-call-expand', onExpand);
  }, [agentId, setMinimized]);

  useEffect(() => {
    const shouldScroll = (!minimized && (transcriptLines.length > 0 || Boolean(streamingBotLine))) || captionsOpen;
    if (!shouldScroll) return;
    const el = transcriptScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [minimized, captionsOpen, transcriptLines, streamingBotLine]);

  const commitPendingBotLine = useCallback((explicitId?: string, explicitText?: string): string => {
    const text = (explicitText ?? currentRespTextRef.current).trim();
    const id = explicitId || activeRespIdRef.current || `bot-${Date.now()}`;
    currentRespTextRef.current = '';
    activeRespIdRef.current = null;
    setStreamingBotLine('');
    if (text) {
      lastCommittedRespRef.current = { id, text };
      setTranscriptLines((prev) =>
        appendVoiceTranscriptLine(prev, {
          id,
          role: 'assistant',
          text,
          timestampMs: Date.now(),
        }),
      );
    }
    return text;
  }, []);

  const recordCancelledIds = useCallback((respId?: string | null, itemId?: string | null) => {
    const cleanResp = respId?.trim();
    if (cleanResp) {
      cancelledRespIdsRef.current.add(cleanResp);
      if (cancelledRespIdsRef.current.size > 32) {
        const oldest = cancelledRespIdsRef.current.values().next().value;
        if (oldest) cancelledRespIdsRef.current.delete(oldest);
      }
    }
    const cleanItem = itemId?.trim();
    if (cleanItem) {
      cancelledItemIdsRef.current.add(cleanItem);
      if (cancelledItemIdsRef.current.size > 32) {
        const oldest = cancelledItemIdsRef.current.values().next().value;
        if (oldest) cancelledItemIdsRef.current.delete(oldest);
      }
    }
  }, []);

  /**
   * Captures the currently playing assistant item ID and played `audio_end_ms` BEFORE
   * stopping playback, commits any streamed reply text so it never vanishes on barge-in,
   * then emits `response.cancel` + `conversation.item.truncate`.
   */
  const triggerBargeIn = useCallback(() => {
    const respId = activeRespIdRef.current;
    const doneRespId = responseDoneForRespIdRef.current;
    const itemId = activeOutputItemIdRef.current;
    const hasPendingText = currentRespTextRef.current.trim().length > 0;
    const hasPlayingOutput =
      Boolean(activeAudioRef.current) ||
      activePcmSourcesRef.current.size > 0 ||
      pendingMp3DecodesRef.current > 0 ||
      Boolean(itemId) ||
      activityRef.current === 'agent-speaking' ||
      (Boolean(respId) && activityRef.current === 'agent-thinking');

    if (hasPendingText) {
      commitPendingBotLine();
    }

    if (!hasPlayingOutput) return;

    recordCancelledIds(respId, itemId);
    recordCancelledIds(doneRespId, null);
    awaitingNewResponseAfterBargeInRef.current = true;
    responseDoneForRespIdRef.current = null;

    const audioEl = activeAudioRef.current;
    let playedMs = 0;
    if (audioEl && Number.isFinite(audioEl.currentTime) && audioEl.currentTime > 0) {
      playedMs = Math.round(audioEl.currentTime * 1000);
    } else if (activeOutputStartMsRef.current > 0) {
      playedMs = Math.max(0, Date.now() - activeOutputStartMsRef.current);
    }

    stopActiveAudio();
    activeOutputItemIdRef.current = null;

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'response.cancel' }));
        if (itemId) {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.truncate',
              item_id: itemId,
              content_index: 0,
              audio_end_ms: playedMs,
            }),
          );
        }
      } catch {
        // ignore send errors
      }
    }
  }, [commitPendingBotLine, recordCancelledIds, stopActiveAudio]);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      return audioCtxRef.current;
    }
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const ensureSpeakerAnalyser = useCallback(
    (ctx: AudioContext): AnalyserNode | null => {
      if (speakerAnalyserRef.current) return speakerAnalyserRef.current;
      if (typeof ctx.createAnalyser !== 'function') return null;
      try {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.connect(ctx.destination);
        speakerAnalyserRef.current = analyser;
        return analyser;
      } catch {
        return null;
      }
    },
    [],
  );

  const finalizeRemoteHangup = useCallback(
    (opts: { ending?: string; reason?: string; showToast?: boolean }) => {
      if (userEndedRef.current) return;
      userEndedRef.current = true;
      const ending = opts.ending || 'agent-ended';
      clearRemoteHangup();
      commitPendingBotLine();
      cleanupWebScreenVision();
      void getDesktopBridge()?.callBar?.hide().catch(() => undefined);
      void getDesktopBridge()?.voice?.resetVisionSession(callIdRef.current || undefined);
      setPhase('ending');
      setMinimized(false);
      stopActiveAudio();
      playVoiceChime('disconnect');

      const endedAtMs = Date.now();
      const callId = callIdRef.current || `vcall-${endedAtMs}`;
      const startedAtMs = callStartedAtMsRef.current || endedAtMs;
      const currentElapsedSec = elapsedSecRef.current;
      const currentLines = transcriptLinesRef.current;
      const durationMs = Math.max(currentElapsedSec * 1000, endedAtMs - startedAtMs);

      if (agentId && (wasLiveRef.current || currentElapsedSec > 0 || currentLines.length > 0)) {
        useChatStore.getState().upsertOptimisticVoiceReceipt(agentId, {
          callId,
          startedAtMs,
          endedAtMs,
          durationMs,
          ending,
          turns: currentLines.map((l) => ({
            id: l.id,
            speaker: l.role,
            text: l.text,
            timestampMs: l.timestampMs ?? endedAtMs,
          })),
        });
      }

      if (ending === 'agent-ended' && opts.showToast !== false) {
        const displayName =
          agentNameRef.current ||
          useRosterStore.getState().agents.find((a) => a.id === agentId)?.name ||
          'Bot';
        pushToast(
          bi(`${displayName} 已挂断通话`, `${displayName} ended the call`, lang),
          'info',
        );
      }

      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.close(1000, ending === 'agent-ended' ? 'Ended by assistant' : 'Remote closed');
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (agentId) {
        void useChatStore.getState().refreshTail(agentId);
      }
      setVoiceCallAgentId(null);
    },
    [
      agentId,
      cleanupWebScreenVision,
      clearRemoteHangup,
      commitPendingBotLine,
      lang,
      pushToast,
      setMinimized,
      setVoiceCallAgentId,
      stopActiveAudio,
    ],
  );
  finalizeRemoteHangupRef.current = finalizeRemoteHangup;

  const sendPlaybackDoneIfIdle = useCallback(() => {
    if (
      activePcmSourcesRef.current.size > 0 ||
      activeAudioRef.current ||
      pendingMp3DecodesRef.current > 0 ||
      mp3QueueRef.current.length > 0
    ) {
      return;
    }
    const doneRespId = responseDoneForRespIdRef.current;
    if (
      doneRespId &&
      playbackDoneSentForRespRef.current !== doneRespId &&
      (activeOutputItemIdRef.current || receivedAudioRespRef.current || receivedMp3RespRef.current)
    ) {
      playbackDoneSentForRespRef.current = doneRespId;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(
            JSON.stringify({
              type: 'response.playback.done',
              ...(activeOutputItemIdRef.current ? { item_id: activeOutputItemIdRef.current } : {}),
            }),
          );
        } catch {
          // ignore send errors
        }
      }
    }
    activeOutputItemIdRef.current = null;
    activeOutputStartMsRef.current = 0;
    setActivity((prev) => (prev === 'agent-speaking' ? 'quiet' : prev));
    if (remoteHangupRef.current && !fallbackTtsPendingRef.current) {
      const pending = remoteHangupRef.current;
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = setTimeout(() => {
        finalizeRemoteHangupRef.current({
          ending: pending.ending,
          reason: pending.reason,
          showToast: true,
        });
      }, 180);
    }
  }, []);

  const scheduleDecodedAudioBuffer = useCallback(
    (ctx: AudioContext, buffer: AudioBuffer, itemId?: string) => {
      if (itemId && !activeOutputItemIdRef.current) {
        activeOutputItemIdRef.current = itemId;
      }
      if (activeOutputStartMsRef.current === 0) {
        activeOutputStartMsRef.current = Date.now();
      }
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const analyser = ensureSpeakerAnalyser(ctx);
      src.connect(analyser ?? ctx.destination);
      const now = ctx.currentTime || 0;
      const startAt =
        nextPcmPlayTimeRef.current > now ? nextPcmPlayTimeRef.current : now + 0.03;
      nextPcmPlayTimeRef.current = startAt + buffer.duration;
      activePcmSourcesRef.current.add(src);
      setActivity('agent-speaking');
      src.onended = () => {
        activePcmSourcesRef.current.delete(src);
        sendPlaybackDoneIfIdle();
      };
      src.start(startAt);
    },
    [ensureSpeakerAnalyser, sendPlaybackDoneIfIdle],
  );

  const playAudioViaHtmlElement = useCallback(
    async (b64: string, mimeType: string, itemId?: string) => {
      if (!b64 || speakerMutedRef.current || userEndedRef.current) return;
      if (activeAudioRef.current) {
        mp3QueueRef.current.push({ b64, mimeType, itemId });
        return;
      }

      const startNext = async (chunk: { b64: string; mimeType: string; itemId?: string }) => {
        if (!chunk.b64 || speakerMutedRef.current || userEndedRef.current) {
          mp3QueueRef.current = [];
          return;
        }
        if (chunk.itemId) activeOutputItemIdRef.current = chunk.itemId;
        activeOutputStartMsRef.current = Date.now();
        const { url, revoke } = base64ToAudioUrl(chunk.b64, chunk.mimeType);
        const audio = new Audio(url);
        activeAudioRef.current = audio;
        activeAudioUrlRef.current = revoke ? url : null;

        const ctx = ensureAudioContext();
        if (ctx && typeof ctx.createMediaElementSource === 'function') {
          try {
            const speakerAnalyser = ensureSpeakerAnalyser(ctx);
            if (speakerAnalyser) {
              const mediaSrc = ctx.createMediaElementSource(audio);
              mediaSrc.connect(speakerAnalyser);
              activeMediaSourceRef.current = mediaSrc;
            }
          } catch {
            // Graceful fallback if createMediaElementSource is unsupported
          }
        }

        const finishChunk = () => {
          if (activeAudioRef.current !== audio) return;
          activeAudioRef.current = null;
          if (activeMediaSourceRef.current) {
            try { activeMediaSourceRef.current.disconnect(); } catch { /* ignore */ }
            activeMediaSourceRef.current = null;
          }
          if (activeAudioUrlRef.current) {
            try { URL.revokeObjectURL(activeAudioUrlRef.current); } catch { /* ignore */ }
            activeAudioUrlRef.current = null;
          }
          const next = mp3QueueRef.current.shift();
          if (next && !speakerMutedRef.current && !userEndedRef.current) {
            void startNext(next);
          } else {
            sendPlaybackDoneIfIdle();
          }
        };

        setActivity('agent-speaking');
        audio.onended = finishChunk;
        audio.onerror = finishChunk;
        try {
          await audio.play();
        } catch {
          finishChunk();
        }
      };

      await startNext({ b64, mimeType, itemId });
    },
    [ensureAudioContext, ensureSpeakerAnalyser, sendPlaybackDoneIfIdle],
  );

  const playAudioPayload = useCallback(
    async (b64: string, mimeType: string, itemId?: string) => {
      if (!b64 || speakerMutedRef.current || userEndedRef.current) return;
      const ctx = ensureAudioContext();
      const canDecodeToWebAudio = Boolean(
        ctx &&
          typeof ctx.decodeAudioData === 'function' &&
          typeof ctx.createBufferSource === 'function',
      );
      if (canDecodeToWebAudio && ctx && !activeAudioRef.current) {
        const gen = playbackGenRef.current;
        pendingMp3DecodesRef.current += 1;
        setActivity('agent-speaking');
        const nextTask = mp3DecodeChainRef.current.then(async () => {
          try {
            if (playbackGenRef.current !== gen || speakerMutedRef.current || userEndedRef.current) {
              return;
            }
            const ab = base64ToArrayBuffer(b64);
            const audioBuf = await ctx.decodeAudioData(ab.slice(0));
            if (playbackGenRef.current !== gen || speakerMutedRef.current || userEndedRef.current) {
              return;
            }
            scheduleDecodedAudioBuffer(ctx, audioBuf, itemId);
          } catch {
            if (playbackGenRef.current === gen && !speakerMutedRef.current && !userEndedRef.current) {
              await playAudioViaHtmlElement(b64, mimeType, itemId);
            }
          } finally {
            if (playbackGenRef.current === gen) {
              pendingMp3DecodesRef.current = Math.max(0, pendingMp3DecodesRef.current - 1);
              sendPlaybackDoneIfIdle();
            }
          }
        });
        mp3DecodeChainRef.current = nextTask;
        await nextTask;
        return;
      }

      await playAudioViaHtmlElement(b64, mimeType, itemId);
    },
    [ensureAudioContext, playAudioViaHtmlElement, scheduleDecodedAudioBuffer, sendPlaybackDoneIfIdle],
  );

  const playPcm16DeltaChunk = useCallback(
    (b64Delta: string, itemId?: string) => {
      if (!b64Delta || speakerMutedRef.current || userEndedRef.current) return;
      const ctx = ensureAudioContext();
      if (!ctx || typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
        return;
      }
      try {
        const samples = pcm16Base64ToFloat32(b64Delta);
        if (samples.length === 0) return;
        const buffer = ctx.createBuffer(1, samples.length, VOICE_PCM_SAMPLE_RATE);
        buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
        scheduleDecodedAudioBuffer(ctx, buffer, itemId);
      } catch {
        // ignore malformed PCM delta
      }
    },
    [ensureAudioContext, scheduleDecodedAudioBuffer],
  );

  const agent = agents.find((a) => a.id === agentId);
  agentNameRef.current = agent?.name ?? '';

  const voicePills = useMemo<VoiceOptionPill[]>(() => {
    const autoPill: VoiceOptionPill = {
      id: '',
      label: bi('自动 (按 Bot 匹配)', 'Auto (match Bot)', lang),
    };
    const byId = new Map<string, VoiceOptionPill>();
    for (const v of voices) {
      if (!v.id || byId.has(v.id)) continue;
      byId.set(v.id, { id: v.id, label: v.name || v.id, language: v.language });
    }
    for (const v of CURATED_TTS_VOICES) {
      if (!byId.has(v.id)) {
        byId.set(v.id, { id: v.id, label: v.name, language: v.language });
      }
    }
    const list = Array.from(byId.values());
    if (selectedLanguage.startsWith('zh')) {
      list.sort(
        (a, b) =>
          Number(b.language?.startsWith('zh') ?? false) - Number(a.language?.startsWith('zh') ?? false),
      );
    } else if (selectedLanguage.startsWith('en')) {
      list.sort(
        (a, b) =>
          Number(b.language?.startsWith('en') ?? false) - Number(a.language?.startsWith('en') ?? false),
      );
    }
    return [autoPill, ...list];
  }, [voices, lang, selectedLanguage]);

  // Call duration timer while live
  useEffect(() => {
    if (!agentId || phase !== 'live') return;
    const timer = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [agentId, phase]);

  // Baseline audio level when muted or not live (zero Math.random())
  useEffect(() => {
    if (!agentId || phase !== 'live') {
      setAudioLevel(0.14);
      return;
    }
    if (muted && activity !== 'agent-speaking') {
      setAudioLevel(0.04);
    }
  }, [agentId, phase, muted, activity]);

  useEffect(() => {
    if (!agentId) {
      setPhase('connecting');
      setActivity('quiet');
      setElapsedSec(0);
      setTranscriptLines([]);
      setStreamingBotLine('');
      setLiveInput('');
      setGearOpen(false);
      setCaptionsOpen(false);
      setTransferOpen(false);
      return;
    }
    let cancelled = false;
    userEndedRef.current = false;
    cancelledRespIdsRef.current.clear();
    cancelledItemIdsRef.current.clear();
    awaitingNewResponseAfterBargeInRef.current = false;
    setPhase(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    setActivity('quiet');
    if (reconnectAttempt === 0) {
      setElapsedSec(0);
      setTranscriptLines([]);
      setStreamingBotLine('');
      setLiveInput('');
      setGearOpen(false);
      setCaptionsOpen(false);
      setTransferOpen(false);
      setMicStatus('idle');
      setPrefFeedback('none');
      setVoiceError(null);
      callIdRef.current = `vcall-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      callStartedAtMsRef.current = Date.now();
      wasLiveRef.current = false;
    }

    const liveAgent = useRosterStore.getState().agents.find((a) => a.id === agentId);
    const agentVoice = (
      liveAgent as { voice?: { id?: string; voiceId?: string; speed?: number; language?: string } } | undefined
    )?.voice;
    const stored = readStoredVoicePref(hostId, agentId);
    const initialVoice = agentVoice?.voiceId ?? agentVoice?.id ?? stored?.voiceId ?? '';
    const initialSpeed = clampVoiceSpeed(agentVoice?.speed ?? stored?.speed ?? 1.0);
    const initialLang = agentVoice?.language ?? stored?.language ?? 'auto';
    const initialPacing = resolveVoiceVadPacing(stored?.vadPacing);
    setSelectedVoice(initialVoice);
    setSpeed(initialSpeed);
    setSelectedLanguage(initialLang);
    setVadPacing(initialPacing);
    vadPacingRef.current = initialPacing;

    void api
      .getVoiceOptions()
      .then((res) => {
        if (cancelled) return;
        setVoices(res.voices ?? []);
        if (agentVoice?.speed === undefined && stored === null && res.defaults?.speed !== undefined) {
          setSpeed(clampVoiceSpeed(res.defaults.speed));
        }
      })
      .catch(() => undefined);

    const sessionVoicePref = {
      ...(initialVoice ? { id: initialVoice, voiceId: initialVoice } : {}),
      speed: initialSpeed,
    };

    const cleanupMicNodes = () => {
      if (micWorkletRef.current) {
        try {
          micWorkletRef.current.port.onmessage = null;
          micWorkletRef.current.disconnect();
        } catch {
          // ignore
        }
        micWorkletRef.current = null;
      }
      if (micScriptProcRef.current) {
        try {
          micScriptProcRef.current.onaudioprocess = null;
          micScriptProcRef.current.disconnect();
        } catch {
          // ignore
        }
        micScriptProcRef.current = null;
      }
      if (micSilentGainRef.current) {
        try {
          micSilentGainRef.current.disconnect();
        } catch {
          // ignore
        }
        micSilentGainRef.current = null;
      }
      micAnalyserRef.current = null;
      vadRef.current?.reset();
      vadRef.current = null;
      micAgcRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };

    const setupMicCapture = async () => {
      if (cancelled || userEndedRef.current) return;
      const mySeq = ++micSetupSeqRef.current;
      prewarmAudioContext();
      if (!navigator.mediaDevices?.getUserMedia) {
        setMicStatus('unavailable');
        setMicFault('mic_unavailable');
        return;
      }

      cleanupMicNodes();
      const monitor = new MicActivityMonitor({
        onFault: (fault) => {
          if (!cancelled && !userEndedRef.current && mySeq === micSetupSeqRef.current) {
            setMicFault(fault);
          }
        },
      });
      monitor.setMuted(mutedRef.current);
      micMonitorRef.current = monitor;
      try {
        const activeMicPref = micPrefRef.current;
        const stream = await acquireMicStream('voice-call', activeMicPref);

        if (cancelled || userEndedRef.current || mySeq !== micSetupSeqRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        stream.getAudioTracks().forEach((t) => {
          t.enabled = !mutedRef.current;
        });
        setMicStatus('active');
        setMicFault(null);
        void listAudioInputDevices().then((list) => {
          if (!cancelled && !userEndedRef.current) setMicDevices(list);
        });

        const ctx = ensureAudioContext();
        if (!ctx) return;
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
          void ctx.resume().catch(() => undefined);
        }

        const source = ctx.createMediaStreamSource(stream);
        const micAnalyser = ctx.createAnalyser();
        micAnalyser.fftSize = 256;
        source.connect(micAnalyser);
        micAnalyserRef.current = micAnalyser;

        const thresholds = getVadThresholdsForSensitivity(activeMicPref.sensitivity);
        const agc = new SoftwareMicAgc({
          enabled: activeMicPref.autoBoost,
          manualGain: activeMicPref.inputGain,
          targetRms: thresholds.agcTargetRms,
          maxGain: thresholds.agcMaxGain,
        });
        micAgcRef.current = agc;

        const activePacing = vadPacingRef.current;
        const vad = new ClientSilenceVad({
          speechThreshold: thresholds.clientSpeechThreshold,
          silenceThreshold: thresholds.clientSilenceThreshold,
          enabled: activePacing !== 'manual',
          silenceMs: silenceMsForPacing(activePacing),
          onSpeechStart: () => {
            triggerBargeIn();
            activityRef.current = 'caller-speaking';
            setActivity('caller-speaking');
          },
          onSilenceCommit: () => {
            if (screenVisionEnabledRef.current) {
              void pushLiveScreenFrameRef.current(true);
            }
            const ws = wsRef.current;
            if (ws && ws.readyState === WebSocket.OPEN) {
              try {
                ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
              } catch {
                // ignore
              }
            }
            setActivity((prev) => (prev === 'caller-speaking' ? 'agent-thinking' : prev));
          },
        });
        vadRef.current = vad;

        // Accumulate resampled 24kHz chunks to >= 480 samples (20ms) per WS frame
        let pendingPcm = new Float32Array(0);
        const flushPcmFrame = (samples24k: Float32Array) => {
          const ws = wsRef.current;
          if (!ws || ws.readyState !== WebSocket.OPEN || mutedRef.current || cancelled) return;
          const b64 = float32ToPcm16Base64(samples24k);
          try {
            ws.send(
              JSON.stringify({
                type: 'input_audio_buffer.append',
                audio: b64,
              }),
            );
          } catch {
            // ignore
          }
        };

        const handleMicChunk = (rawChunk: Float32Array, sampleRate: number) => {
          if (
            cancelled ||
            userEndedRef.current ||
            remoteHangupRef.current ||
            mutedRef.current ||
            mySeq !== micSetupSeqRef.current
          ) {
            return;
          }
          micMonitorRef.current?.recordPcm(rawChunk);
          const resampled = resampleFloat32To24kHz(rawChunk, sampleRate, VOICE_PCM_SAMPLE_RATE);
          const processed = agc.process(resampled, {
            freezeAdaptation: activityRef.current === 'agent-speaking',
          });
          const rms = computePcmRms(processed);
          vad.processFrame(rms, Date.now());

          const merged = new Float32Array(pendingPcm.length + processed.length);
          merged.set(pendingPcm, 0);
          merged.set(processed, pendingPcm.length);
          if (merged.length >= 480) {
            flushPcmFrame(merged);
            pendingPcm = new Float32Array(0);
          } else {
            pendingPcm = merged;
          }
        };

        let workletAttached = false;
        const workletLoaded = await ensureVoiceWorkletModule(ctx);
        if (workletLoaded && !cancelled && !userEndedRef.current && mySeq === micSetupSeqRef.current) {
          try {
            const workletNode = new AudioWorkletNode(ctx, 'rokbot-pcm-processor');
            workletNode.port.onmessage = (ev: MessageEvent) => {
              if (ev.data instanceof Float32Array) {
                handleMicChunk(ev.data, ctx.sampleRate || VOICE_PCM_SAMPLE_RATE);
              }
            };
            const silentGain = ctx.createGain();
            silentGain.gain.value = 0;
            source.connect(workletNode);
            workletNode.connect(silentGain);
            silentGain.connect(ctx.destination);
            micWorkletRef.current = workletNode;
            micSilentGainRef.current = silentGain;
            workletAttached = true;
          } catch {
            workletAttached = false;
          }
        }

        if (
          !workletAttached &&
          !cancelled &&
          !userEndedRef.current &&
          mySeq === micSetupSeqRef.current &&
          typeof ctx.createScriptProcessor === 'function'
        ) {
          const proc = ctx.createScriptProcessor(2048, 2, 1);
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;
          proc.onaudioprocess = (ev: AudioProcessingEvent) => {
            const buf = ev.inputBuffer;
            const numCh =
              typeof buf.numberOfChannels === 'number' && buf.numberOfChannels > 0
                ? buf.numberOfChannels
                : 1;
            if (numCh <= 1) {
              handleMicChunk(new Float32Array(buf.getChannelData(0)), ctx.sampleRate || VOICE_PCM_SAMPLE_RATE);
              return;
            }
            const channels: Float32Array[] = [];
            for (let c = 0; c < numCh; c += 1) {
              channels.push(buf.getChannelData(c));
            }
            handleMicChunk(mixInputChannelsToMono(channels), ctx.sampleRate || VOICE_PCM_SAMPLE_RATE);
          };
          source.connect(proc);
          proc.connect(silentGain);
          silentGain.connect(ctx.destination);
          micScriptProcRef.current = proc;
          micSilentGainRef.current = silentGain;
        }
      } catch (err) {
        if (cancelled || mySeq !== micSetupSeqRef.current) return;
        const fault = classifyMicError(err);
        setMicFault(fault);
        if (fault === 'mic_denied') {
          setMicStatus('denied');
        } else {
          setMicStatus('unavailable');
        }
      }
    };

    startMicRef.current = setupMicCapture;

    // Real AnalyserNode RAF metering loop for both speaker and mic graphs
    const startMeteringLoop = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      let micBuf: Uint8Array | null = null;
      let spkBuf: Uint8Array | null = null;
      const sample = () => {
        if (cancelled || userEndedRef.current) return;
        const spk = speakerAnalyserRef.current;
        const mic = micAnalyserRef.current;
        if (activityRef.current === 'agent-speaking' && spk) {
          if (!spkBuf || spkBuf.length !== spk.frequencyBinCount) {
            spkBuf = new Uint8Array(spk.frequencyBinCount || 128);
          }
          const lvl = measureAnalyserLevel(spk, spkBuf);
          if (lvl !== null) {
            setAudioLevel((prev) => prev * 0.45 + lvl * 0.55);
          }
        } else if (!mutedRef.current && mic) {
          if (!micBuf || micBuf.length !== mic.frequencyBinCount) {
            micBuf = new Uint8Array(mic.frequencyBinCount || 128);
          }
          const lvl = measureAnalyserLevel(mic, micBuf);
          if (lvl !== null) {
            setAudioLevel((prev) => prev * 0.5 + lvl * 0.5);
          }
        }
        rafRef.current = requestAnimationFrame(sample);
      };
      rafRef.current = requestAnimationFrame(sample);
    };

    const startSession = () => {
      if (cancelled || userEndedRef.current) return;
      const pendingIncomingCallId = useUiStore.getState().pendingIncomingCallId ?? undefined;
      if (pendingIncomingCallId) {
        useUiStore.getState().setPendingIncomingCallId(null);
      }
      void (pendingIncomingCallId
        ? api.createVoiceSession(agentId, 'native-aec-v1', sessionVoicePref, pendingIncomingCallId)
        : api.createVoiceSession(agentId, 'native-aec-v1', sessionVoicePref))
        .then(async (session) => {
          if (cancelled || userEndedRef.current) return;
          if ((session as { callId?: string }).callId) {
            callIdRef.current = String((session as { callId?: string }).callId);
          }
          const protocol = `xai-client-secret.${session.clientSecret}`;
          const resolveWs = getDesktopBridge()?.host?.resolveVoiceWsUrl;
          const wsUrl =
            typeof resolveWs === 'function'
              ? await resolveWs(session.websocketUrl).catch(() => session.websocketUrl)
              : session.websocketUrl;
          if (cancelled || userEndedRef.current) return;
          const ws = new WebSocket(wsUrl, [protocol]);
          wsRef.current = ws;
          let disconnectHandled = false;
          const handleDisconnect = (reason?: string, closeCode?: number) => {
            if (cancelled || userEndedRef.current || disconnectHandled) return;
            disconnectHandled = true;
            if (closeCode === 1000) {
              const hasAudioInFlight =
                activePcmSourcesRef.current.size > 0 ||
                Boolean(activeAudioRef.current) ||
                pendingMp3DecodesRef.current > 0 ||
                mp3QueueRef.current.length > 0 ||
                fallbackTtsPendingRef.current;
              if (remoteHangupRef.current && hasAudioInFlight) {
                return;
              }
              finalizeRemoteHangupRef.current({
                ending: remoteHangupRef.current?.ending ?? 'remote-closed',
                reason: remoteHangupRef.current?.reason,
                showToast: Boolean(remoteHangupRef.current),
              });
              return;
            }
            setActivity('quiet');
            if (reason) {
              setVoiceError(reason);
            }
            if (reconnectAttempt < VOICE_MAX_REDIAL_ATTEMPTS) {
              setPhase('reconnecting');
              setReconnectAttempt((n) => n + 1);
            } else {
              setPhase('failed');
            }
          };

          ws.onopen = async () => {
            if (cancelled || userEndedRef.current) {
              ws.close();
              return;
            }
            const isFirstConnect = !wasLiveRef.current;
            wasLiveRef.current = true;
            setVoiceError(null);
            setPhase('live');
            setActivity('quiet');
            if (isFirstConnect) {
              callStartedAtMsRef.current = Date.now();
              playVoiceChime('connect');
            }
            try {
              ws.send(
                JSON.stringify({
                  type: 'session.update',
                  session: {
                    turn_detection: turnDetectionForPacing(
                      vadPacingRef.current,
                      micPrefRef.current.sensitivity,
                    ),
                    screenVisionEnabled: screenVisionEnabledRef.current,
                    screenFramePull: true,
                  },
                }),
              );
            } catch {
              // ignore
            }
            startMeteringLoop();
            await setupMicCapture();
          };

          ws.onmessage = (ev) => {
            if (typeof ev.data !== 'string') return;
            try {
              const msg = JSON.parse(ev.data) as {
                type?: string;
                delta?: string;
                audio?: string;
                mimeType?: string;
                transcript?: string;
                response_id?: string;
                item_id?: string;
                item?: { id?: string; role?: string };
                response?: { id?: string };
                session?: { callId?: string; id?: string };
              };

              const isStaleCancelledEvent = () => {
                const msgRespId = msg.response?.id ?? msg.response_id;
                const msgItemId = msg.item?.id ?? msg.item_id;
                if (msgRespId && cancelledRespIdsRef.current.has(msgRespId)) return true;
                if (msgItemId && cancelledItemIdsRef.current.has(msgItemId)) return true;
                if (awaitingNewResponseAfterBargeInRef.current && !msgRespId && !msgItemId) return true;
                return false;
              };

              if (msg.type === 'session.created' && msg.session?.callId) {
                callIdRef.current = msg.session.callId;
              } else if (msg.type === 'voice.ended') {
                const endMsg = msg as {
                  endedBy?: string;
                  reason?: string;
                  waitForPlayback?: boolean;
                };
                const ending =
                  endMsg.endedBy === 'agent'
                    ? 'agent-ended'
                    : endMsg.endedBy === 'system'
                      ? 'system-ended'
                      : 'remote-closed';
                const reason = typeof endMsg.reason === 'string' && endMsg.reason.trim() ? endMsg.reason.trim() : undefined;
                if (remoteHangupRef.current?.timer) {
                  clearTimeout(remoteHangupRef.current.timer);
                }
                const hasAudioInFlight =
                  activePcmSourcesRef.current.size > 0 ||
                  Boolean(activeAudioRef.current) ||
                  pendingMp3DecodesRef.current > 0 ||
                  mp3QueueRef.current.length > 0 ||
                  fallbackTtsPendingRef.current;
                const delayMs = endMsg.waitForPlayback !== false && hasAudioInFlight ? 15_000 : 180;
                const timer = setTimeout(() => {
                  finalizeRemoteHangupRef.current({ ending, reason, showToast: true });
                }, delayMs);
                remoteHangupRef.current = { ending, ...(reason ? { reason } : {}), timer };
              } else if (msg.type === 'voice.request_screen_frame') {
                const req = msg as { requestId?: string; force?: boolean };
                void pushLiveScreenFrameRef.current(req.force !== false, req.requestId);
              } else if (msg.type === 'voice.task_cancelled') {
                setCancellingTask(false);
                const ok = (msg as { cancelled?: boolean }).cancelled !== false;
                pushToast(
                  ok
                    ? bi('已取消当前运行任务', 'Cancelled running task', lang)
                    : bi('当前没有正在执行的任务', 'No running task to cancel', lang),
                  ok ? 'success' : 'info',
                );
              } else if (msg.type === 'input_audio_buffer.speech_started') {
                triggerBargeIn();
                activityRef.current = 'caller-speaking';
                setActivity('caller-speaking');
              } else if (msg.type === 'input_audio_buffer.speech_stopped') {
                vadRef.current?.reset();
                setActivity('agent-thinking');
              } else if (msg.type === 'response.created') {
                awaitingNewResponseAfterBargeInRef.current = false;
                commitPendingBotLine();
                receivedMp3RespRef.current = null;
                receivedAudioRespRef.current = null;
                responseDoneForRespIdRef.current = null;
                activeRespIdRef.current = msg.response?.id ?? msg.response_id ?? `bot-${Date.now()}`;
                activeOutputItemIdRef.current = null;
                setActivity('agent-thinking');
              } else if (msg.type === 'response.output_item.added' && msg.item?.id) {
                if (isStaleCancelledEvent()) return;
                activeOutputItemIdRef.current = msg.item.id;
              } else if (msg.type === 'response.audio_transcript.delta' && msg.delta) {
                if (isStaleCancelledEvent()) return;
                if (!activeRespIdRef.current) {
                  activeRespIdRef.current = msg.response_id ?? msg.response?.id ?? `bot-${Date.now()}`;
                }
                currentRespTextRef.current += msg.delta;
                setStreamingBotLine(currentRespTextRef.current);
                setActivity('agent-speaking');
              } else if (msg.type === 'response.audio_transcript.done') {
                if (isStaleCancelledEvent()) return;
                commitPendingBotLine(
                  msg.response_id ?? msg.response?.id,
                  msg.transcript || currentRespTextRef.current,
                );
              } else if (msg.type === 'response.cancelled') {
                recordCancelledIds(msg.response?.id ?? msg.response_id, msg.item_id);
                commitPendingBotLine(msg.response?.id ?? msg.response_id);
                if (
                  !activeAudioRef.current &&
                  activePcmSourcesRef.current.size === 0 &&
                  pendingMp3DecodesRef.current === 0
                ) {
                  setActivity((prev) =>
                    prev === 'agent-speaking' || prev === 'agent-thinking' ? 'quiet' : prev,
                  );
                }
              } else if (msg.type === 'response.audio.mp3' && msg.audio) {
                if (isStaleCancelledEvent()) return;
                const effRespId = msg.response_id ?? activeRespIdRef.current ?? 'mp3';
                receivedMp3RespRef.current = effRespId;
                receivedAudioRespRef.current = effRespId;
                if (msg.item_id) activeOutputItemIdRef.current = msg.item_id;
                void playAudioPayload(msg.audio, msg.mimeType || 'audio/mpeg', msg.item_id);
              } else if (msg.type === 'response.audio.delta' && msg.delta) {
                if (isStaleCancelledEvent()) return;
                if (msg.item_id && !activeOutputItemIdRef.current) {
                  activeOutputItemIdRef.current = msg.item_id;
                }
                // Host emits a silent 480-byte delta alongside response.audio.mp3; skip if MP3 already active
                if (receivedMp3RespRef.current !== msg.response_id && !activeAudioRef.current) {
                  const effRespId = msg.response_id ?? activeRespIdRef.current ?? 'pcm';
                  const samples = pcm16Base64ToFloat32(msg.delta);
                  if (samples.some((s) => s !== 0)) {
                    receivedAudioRespRef.current = effRespId;
                  }
                  playPcm16DeltaChunk(msg.delta, msg.item_id);
                }
              } else if (
                msg.type === 'conversation.item.input_audio_transcription.completed' &&
                msg.transcript
              ) {
                const tr = msg.transcript.trim();
                if (tr) {
                  commitPendingBotLine();
                  setTranscriptLines((prev) =>
                    appendVoiceTranscriptLine(prev, {
                      id: msg.item_id ?? `user-${Date.now()}`,
                      role: 'user',
                      text: tr,
                      timestampMs: Date.now(),
                    }),
                  );
                }
                setActivity('agent-thinking');
              } else if (msg.type === 'voice.main_thread_update') {
                const upd = msg as { kind?: string; summary?: string };
                const cleanSum = (upd.summary ?? '').trim();
                const noticeText =
                  upd.kind === 'approval-needed'
                    ? bi(
                        `后台任务需要审批：${cleanSum || '请查看聊天窗口'}`,
                        `Background task needs approval: ${cleanSum || 'check chat'}`,
                        lang,
                      )
                    : bi(
                        `后台任务已完成${cleanSum ? `：${cleanSum}` : ''}`,
                        `Background task completed${cleanSum ? `: ${cleanSum}` : ''}`,
                        lang,
                      );
                pushToast(noticeText, upd.kind === 'approval-needed' ? 'warning' : 'success');
              } else if (msg.type === 'error') {
                const errPayload = msg as {
                  error?: { code?: string; message?: string };
                  code?: string;
                  message?: string;
                };
                const errCode = errPayload.error?.code ?? errPayload.code;
                const rawErrMsg = errPayload.error?.message ?? errPayload.message;
                const friendlyMsg =
                  errCode === 'stt_unavailable'
                    ? bi(
                        '语音识别 (STT) 服务异常或未配置，请在管理后台检查语音识别配置',
                        'Speech-to-text (STT) is unavailable or unconfigured. Check Admin voice settings.',
                        lang,
                      )
                    : errCode === 'tts_unavailable'
                      ? bi(
                          '语音合成 (TTS) 服务异常或未配置，请在管理后台检查 TTS 配置',
                          'Text-to-speech (TTS) is unavailable or unconfigured. Check Admin voice settings.',
                          lang,
                        )
                      : errCode === 'voice_llm_failed'
                        ? bi(
                            `语音模型调用失败：${rawErrMsg || '请检查模型配置'}`,
                            `Voice model failed: ${rawErrMsg || 'check model configuration'}`,
                            lang,
                          )
                        : errCode === 'voice_empty_reply'
                          ? bi(
                              `语音模型返回空内容：${rawErrMsg || '可尝试降低推理强度或切换更快的通话模型'}`,
                              `Voice model returned an empty reply: ${rawErrMsg || 'try lowering effort or choosing a faster voice model'}`,
                              lang,
                            )
                          : rawErrMsg || bi('语音服务异常，请重试', 'Voice service error, please retry', lang);
                setActivity('quiet');
                setVoiceError(friendlyMsg);
                pushToast(friendlyMsg, 'danger');
              } else if (msg.type === 'response.done') {
                if (isStaleCancelledEvent()) return;
                const respId = msg.response?.id ?? msg.response_id ?? activeRespIdRef.current ?? 'done';
                responseDoneForRespIdRef.current = respId;
                const committed = commitPendingBotLine(respId);
                const finalText =
                  committed ||
                  (respId && lastCommittedRespRef.current?.id === respId
                    ? lastCommittedRespRef.current.text
                    : '');
                const alreadyPlayedOrPending =
                  receivedAudioRespRef.current === respId ||
                  receivedMp3RespRef.current === respId ||
                  pendingMp3DecodesRef.current > 0 ||
                  Boolean(activeAudioRef.current) ||
                  activePcmSourcesRef.current.size > 0;
                if (finalText) {
                  if (!alreadyPlayedOrPending && !speakerMutedRef.current) {
                    fallbackTtsPendingRef.current = true;
                    void api
                      .synthesizeSpeech(finalText, agentId, selectedVoiceRef.current || undefined)
                      .then((res) => {
                        if (
                          !cancelled &&
                          !userEndedRef.current &&
                          !cancelledRespIdsRef.current.has(respId) &&
                          res?.audio
                        ) {
                          receivedAudioRespRef.current = respId;
                          void playAudioPayload(
                            res.audio,
                            res.mimeType || 'audio/mpeg',
                            activeOutputItemIdRef.current ?? undefined,
                          );
                        }
                      })
                      .catch(() => {
                        setActivity('quiet');
                      })
                      .finally(() => {
                        fallbackTtsPendingRef.current = false;
                        if (
                          activePcmSourcesRef.current.size === 0 &&
                          !activeAudioRef.current &&
                          pendingMp3DecodesRef.current === 0 &&
                          mp3QueueRef.current.length === 0
                        ) {
                          sendPlaybackDoneIfIdle();
                        }
                      });
                  } else {
                    sendPlaybackDoneIfIdle();
                  }
                } else {
                  sendPlaybackDoneIfIdle();
                }
              }
            } catch {
              // ignore malformed frame
            }
          };

          ws.onerror = () => {
            handleDisconnect(
              bi(
                '语音 WebSocket 连接异常，正在尝试重连…',
                'Voice WebSocket error, reconnecting…',
                lang,
              ),
            );
          };

          ws.onclose = (ev) => {
            handleDisconnect(
              ev.reason || (ev.code !== 1000 ? `WebSocket closed (${ev.code})` : undefined),
              ev.code,
            );
          };
        })
        .catch((err) => {
          if (cancelled || userEndedRef.current) return;
          const msg =
            err instanceof Error && err.message.trim()
              ? err.message
              : bi('语音通话不可用', 'Voice call unavailable', lang);
          setVoiceError(msg);
          if (reconnectAttempt < VOICE_MAX_REDIAL_ATTEMPTS) {
            setPhase('reconnecting');
            setReconnectAttempt((n) => n + 1);
          } else {
            setPhase('failed');
            pushToast(msg, 'danger');
          }
        });
    };

    let connectTimer: ReturnType<typeof setTimeout> | null = null;
    if (reconnectAttempt > 0) {
      connectTimer = setTimeout(startSession, computeRedialDelayMs(reconnectAttempt - 1));
    } else {
      startSession();
    }

    return () => {
      cancelled = true;
      clearRemoteHangup();
      startMicRef.current = null;
      if (connectTimer !== null) clearTimeout(connectTimer);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      stopActiveAudio();
      cleanupMicNodes();
      speakerAnalyserRef.current = null;
      try {
        void audioCtxRef.current?.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
      try {
        wsRef.current?.send(JSON.stringify({ type: 'session.close' }));
      } catch {
        // ignore
      }
      wsRef.current?.close();
      cleanupWebScreenVision();
    };
  }, [
    agentId,
    hostId,
    lang,
    pushToast,
    reconnectAttempt,
    clearRemoteHangup,
    ensureAudioContext,
    ensureSpeakerAnalyser,
    playAudioPayload,
    playPcm16DeltaChunk,
    stopActiveAudio,
    triggerBargeIn,
  ]);

  // Periodic microphone stall/silence monitor while unmuted and live
  useEffect(() => {
    if (!agentId || phase !== 'live') return;
    const timer = setInterval(() => {
      micMonitorRef.current?.setMuted(mutedRef.current);
      micMonitorRef.current?.check();
    }, 1500);
    return () => clearInterval(timer);
  }, [agentId, phase]);

  // Capture & send a live screen frame over the voice WS (`input_image.update`)
  const pushLiveScreenFrame = useCallback(async (force = false, requestId?: string): Promise<boolean> => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (!screenVisionEnabledRef.current) {
      if (requestId) {
        try {
          ws.send(JSON.stringify({ type: 'input_image.update', requestId, unavailable: true }));
        } catch {
          // ignore
        }
      }
      return false;
    }
    const desktopVoice = getDesktopBridge()?.voice;
    if (desktopVoice?.captureScreenFrame) {
      try {
        const res = await desktopVoice.captureScreenFrame({
          callId: callIdRef.current || undefined,
          includeContext: true,
          force,
        });
        if (res.ok && (res.images.length > 0 || res.note)) {
          ws.send(
            JSON.stringify({
              type: 'input_image.update',
              ...(requestId ? { requestId } : {}),
              ...(res.images[0] ? { image: res.images[0] } : {}),
              ...(res.note ? { note: res.note } : {}),
              capturedAtMs: res.capturedAtMs || Date.now(),
            }),
          );
          return true;
        }
        if (requestId) {
          ws.send(
            JSON.stringify({
              type: 'input_image.update',
              requestId,
              ...(res.skippedReason === 'unchanged' ? { unchanged: true } : { unavailable: true }),
            }),
          );
        }
      } catch {
        if (requestId) {
          try {
            ws.send(JSON.stringify({ type: 'input_image.update', requestId, unavailable: true }));
          } catch {
            // ignore
          }
        }
      }
      return false;
    }
    const stream = webScreenStreamRef.current;
    const video = webScreenVideoRef.current;
    const track = stream?.getVideoTracks?.()[0];
    if (!stream || !track || track.readyState !== 'live') {
      if (requestId) {
        try {
          ws.send(JSON.stringify({ type: 'input_image.update', requestId, unavailable: true }));
        } catch {
          // ignore
        }
      }
      return false;
    }
    const now = Date.now();
    if (!force && !requestId && now - webScreenLastCaptureMsRef.current < 1000) return false;
    webScreenLastCaptureMsRef.current = now;
    let bitmap: ImageBitmap | null = null;
    try {
      const ImageCaptureCtor = (
        globalThis as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> };
        }
      ).ImageCapture;
      if (typeof ImageCaptureCtor === 'function') {
        try {
          bitmap = await new ImageCaptureCtor(track).grabFrame();
        } catch {
          bitmap = null;
        }
      }
      const srcW = bitmap ? bitmap.width : (video?.videoWidth ?? 0);
      const srcH = bitmap ? bitmap.height : (video?.videoHeight ?? 0);
      if (srcW <= 0 || srcH <= 0) {
        if (requestId) {
          ws.send(JSON.stringify({ type: 'input_image.update', requestId, unavailable: true }));
        }
        return false;
      }
      const maxEdge = 1280;
      const scale = Math.min(1, maxEdge / Math.max(srcW, srcH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(srcW * scale));
      canvas.height = Math.max(1, Math.round(srcH * scale));
      const c2d = canvas.getContext('2d');
      if (!c2d) return false;
      if (bitmap) {
        c2d.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      } else if (video) {
        c2d.drawImage(video, 0, 0, canvas.width, canvas.height);
      }
      const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
      if (dataUrl.startsWith('data:image/jpeg;base64,')) {
        const step = Math.max(1, Math.floor(dataUrl.length / 64));
        let samples = '';
        for (let i = 23; i < dataUrl.length && samples.length < 64; i += step) {
          samples += dataUrl[i];
        }
        const prevFp = webScreenLastFpRef.current;
        if (!force && !requestId && prevFp) {
          const sizeDelta = Math.abs(dataUrl.length - prevFp.len) / Math.max(1, prevFp.len);
          if (sizeDelta <= 0.015 && samples === prevFp.samples) {
            return false;
          }
        }
        webScreenLastFpRef.current = { len: dataUrl.length, samples };
        ws.send(
          JSON.stringify({
            type: 'input_image.update',
            ...(requestId ? { requestId } : {}),
            image: dataUrl,
            capturedAtMs: now,
          }),
        );
        return true;
      }
    } catch {
      if (requestId) {
        try {
          ws.send(JSON.stringify({ type: 'input_image.update', requestId, unavailable: true }));
        } catch {
          // ignore
        }
      }
    } finally {
      try {
        bitmap?.close();
      } catch {
        // ignore
      }
    }
    return false;
  }, []);
  pushLiveScreenFrameRef.current = pushLiveScreenFrame;

  // Trigger a screen-vision frame whenever user begins speaking while enabled
  useEffect(() => {
    if (!screenVisionEnabled || activity !== 'caller-speaking' || phase !== 'live') return;
    void pushLiveScreenFrame(false);
  }, [screenVisionEnabled, activity, phase, pushLiveScreenFrame]);

  // Periodically refresh screen frames while live vision is enabled (diff-deduped on desktop & web)
  useEffect(() => {
    if (!screenVisionEnabled || phase !== 'live') return;
    const timer = setInterval(() => {
      void pushLiveScreenFrame(false);
    }, 3000);
    return () => clearInterval(timer);
  }, [screenVisionEnabled, phase, pushLiveScreenFrame]);

  const sendScreenVisionSessionState = useCallback((enabled: boolean) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(
        JSON.stringify({
          type: 'session.update',
          session: { screenVisionEnabled: enabled, screenFramePull: true },
        }),
      );
      if (!enabled) {
        ws.send(JSON.stringify({ type: 'input_image.clear' }));
      }
    } catch {
      // ignore
    }
  }, []);

  const toggleScreenVision = useCallback(async () => {
    if (screenVisionEnabledRef.current) {
      screenVisionEnabledRef.current = false;
      setScreenVisionEnabled(false);
      cleanupWebScreenVision();
      sendScreenVisionSessionState(false);
      void getDesktopBridge()?.voice?.resetVisionSession(callIdRef.current || undefined);
      return;
    }
    const desktopVoice = getDesktopBridge()?.voice;
    if (desktopVoice?.captureScreenFrame) {
      screenVisionEnabledRef.current = true;
      setScreenVisionEnabled(true);
      sendScreenVisionSessionState(true);
      await desktopVoice.resetVisionSession(callIdRef.current || undefined);
      await pushLiveScreenFrame(true);
      pushToast(bi('已开启实时看屏幕', 'Live screen vision enabled', lang), 'info');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      pushToast(bi('当前浏览器不支持屏幕共享', 'Screen sharing is not supported here', lang), 'warning');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.style.position = 'fixed';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0.001';
      video.style.pointerEvents = 'none';
      video.style.left = '0';
      video.style.top = '0';
      video.style.zIndex = '-1';
      document.body.appendChild(video);
      await video.play();
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        screenVisionEnabledRef.current = false;
        setScreenVisionEnabled(false);
        cleanupWebScreenVision();
        sendScreenVisionSessionState(false);
      });
      webScreenStreamRef.current = stream;
      webScreenVideoRef.current = video;
      screenVisionEnabledRef.current = true;
      setScreenVisionEnabled(true);
      sendScreenVisionSessionState(true);
      await pushLiveScreenFrame(true);
      pushToast(bi('已开启实时看屏幕', 'Live screen vision enabled', lang), 'info');
    } catch {
      pushToast(bi('已取消屏幕共享', 'Screen sharing cancelled', lang), 'info');
    }
  }, [cleanupWebScreenVision, lang, pushLiveScreenFrame, pushToast, sendScreenVisionSessionState]);

  const handleCancelRunningTask = useCallback(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || cancellingTask) return;
    setCancellingTask(true);
    try {
      ws.send(JSON.stringify({ type: 'voice.cancel_task', reason: 'caller_requested' }));
    } catch {
      setCancellingTask(false);
    }
  }, [cancellingTask]);

  const sendVoiceTextRef = useRef<(text: string) => boolean>(() => false);

  const activeCallAgentIdRef = useRef<string | null>(agentId);
  activeCallAgentIdRef.current = agentId;
  useEffect(() => {
    return () => {
      if (activeCallAgentIdRef.current) {
        void getDesktopBridge()?.callBar?.hide().catch(() => undefined);
      }
    };
  }, []);

  // Sync live call state to Desktop floating CallBar
  useEffect(() => {
    const callBar = getDesktopBridge()?.callBar;
    if (!callBar || !agentId || !agent || phase === 'ending' || userEndedRef.current) return;
    const mappedPhase =
      phase === 'live'
        ? 'live'
        : phase === 'connecting' || phase === 'reconnecting'
          ? 'connecting'
          : phase === 'failed'
            ? 'failed'
            : 'ended';
    const captionText =
      streamingBotLine ||
      (transcriptLines.length > 0 ? transcriptLines[transcriptLines.length - 1]?.text : undefined);
    const agentMeta = agent as {
      avatarColor?: string;
      avatarShape?: string;
      avatarStyle?: string;
      avatarUrl?: string;
    };
    void callBar
      .show({
        agentId,
        agentName: agent.name,
        avatarColor: agentMeta.avatarColor,
        avatarShape: agentMeta.avatarShape,
        avatarStyle: agentMeta.avatarStyle,
        avatarUrl: agentMeta.avatarUrl,
        phase: mappedPhase,
        activity,
        caption: captionText,
        transcript: transcriptLines.slice(-30).map((l) => ({
          id: l.id,
          role: l.role,
          text: l.text,
          timestampMs: l.timestampMs,
        })),
        streamingText: streamingBotLine || undefined,
        muted,
        screenVisionEnabled,
        elapsedSec,
      })
      .catch(() => undefined);
    return () => {
      if (userEndedRef.current) {
        void callBar.hide().catch(() => undefined);
      }
    };
  }, [agentId, agent, phase, activity, muted, screenVisionEnabled, elapsedSec, streamingBotLine, transcriptLines]);

  useEffect(() => {
    const callBar = getDesktopBridge()?.callBar;
    if (!callBar || !agentId) return;
    const unsubAction = callBar.onAction((action) => {
      if (action === 'toggle-mute') {
        const next = !mutedRef.current;
        setMuted(next);
        if (next) vadRef.current?.reset();
        streamRef.current?.getAudioTracks().forEach((t) => {
          t.enabled = !next;
        });
      } else if (action === 'toggle-vision') {
        void toggleScreenVision();
      } else if (action === 'hangup') {
        clearRemoteHangup();
        userEndedRef.current = true;
        try {
          wsRef.current?.send(JSON.stringify({ type: 'session.close' }));
        } catch {
          // ignore
        }
        wsRef.current?.close(1000, 'User ended call from CallBar');
        streamRef.current?.getTracks().forEach((t) => t.stop());
        cleanupWebScreenVision();
        void callBar.hide().catch(() => undefined);
        setVoiceCallAgentId(null);
      }
    });
    const unsubText = callBar.onTextInput?.((text) => {
      sendVoiceTextRef.current(text);
    });
    const unsubVoicePick = getDesktopBridge()?.screenPick?.onVoicePicked?.((item) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !item?.screenshot?.base64) return;
      const appLabel = item.target?.appName
        ? `${item.target.appName}${item.target.label ? ` — ${item.target.label}` : ''}`
        : 'screen region';
      try {
        ws.send(
          JSON.stringify({
            type: 'input_image.update',
            image: `data:image/png;base64,${item.screenshot.base64}`,
            note: `A picture of what the caller just picked on their screen (${appLabel}).`,
          }),
        );
        void callBar
          .updateState({
            caption: `已发送屏幕选区给 ${agent?.name || 'Bot'}（${appLabel}）`,
          })
          .catch(() => undefined);
      } catch {
        // ignore transient WS send errors
      }
    });
    return () => {
      unsubAction();
      unsubText?.();
      unsubVoicePick?.();
    };
  }, [agentId, agent?.name, clearRemoteHangup, setVoiceCallAgentId, toggleScreenVision]);

  if (!agentId || !agent) return null;

  const endCall = () => {
    clearRemoteHangup();
    userEndedRef.current = true;
    cleanupWebScreenVision();
    void getDesktopBridge()?.callBar?.hide().catch(() => undefined);
    void getDesktopBridge()?.voice?.resetVisionSession(callIdRef.current || undefined);
    setPhase('ending');
    setMinimized(false);
    stopActiveAudio();
    playVoiceChime('disconnect');

    const endedAtMs = Date.now();
    const callId = callIdRef.current || `vcall-${endedAtMs}`;
    const startedAtMs = callStartedAtMsRef.current || endedAtMs;
    const durationMs = Math.max(elapsedSec * 1000, endedAtMs - startedAtMs);

    if (wasLiveRef.current || elapsedSec > 0 || transcriptLines.length > 0) {
      useChatStore.getState().upsertOptimisticVoiceReceipt(agent.id, {
        callId,
        startedAtMs,
        endedAtMs,
        durationMs,
        turns: transcriptLines.map((l) => ({
          id: l.id,
          speaker: l.role,
          text: l.text,
          timestampMs: l.timestampMs ?? endedAtMs,
        })),
      });
      // Post-call feedback sheet intentionally disabled per user preference.
    }

    try {
      wsRef.current?.send(JSON.stringify({ type: 'session.close' }));
    } catch {
      // ignore
    }
    wsRef.current?.close(1000, 'User ended call');
    streamRef.current?.getTracks().forEach((t) => t.stop());
    void useChatStore.getState().refreshTail(agent.id);
    setVoiceCallAgentId(null);
  };

  // When user navigates to another bot (or mobile list view), keep the call alive silently
  // while HiddenCallButton renders the green pulsing mm:ss duration pill.
  const isNavigatedAway =
    hiddenByNav || (selectedAgentId !== null && selectedAgentId !== agentId);
  if (isNavigatedAway) {
    return null;
  }

  const applyVadPacing = (nextPacing: VoiceVadPacing) => {
    const resolved = resolveVoiceVadPacing(nextPacing);
    setVadPacing(resolved);
    vadPacingRef.current = resolved;
    writeStoredVoicePref(hostId, agent.id, {
      voiceId: selectedVoice,
      speed,
      language: selectedLanguage,
      vadPacing: resolved,
    });
    vadRef.current?.updateConfig({
      enabled: resolved !== 'manual',
      silenceMs: silenceMsForPacing(resolved),
    });
    setPrefFeedback(phase === 'live' ? 'applied' : 'saved');
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              turn_detection: turnDetectionForPacing(resolved, micPrefRef.current.sensitivity),
            },
          }),
        );
      } catch {
        // ignore
      }
    }
  };

  const applyVoicePref = (nextVoice: string, rawSpeed: number, nextLanguage = selectedLanguage) => {
    const nextSpeed = clampVoiceSpeed(rawSpeed);
    setSelectedVoice(nextVoice);
    setSpeed(nextSpeed);
    setSelectedLanguage(nextLanguage);
    writeStoredVoicePref(hostId, agent.id, {
      voiceId: nextVoice,
      speed: nextSpeed,
      language: nextLanguage,
      vadPacing: vadPacingRef.current,
    });
    upsertAgent({
      ...agent,
      voice: {
        ...(nextVoice ? { id: nextVoice, voiceId: nextVoice } : {}),
        speed: nextSpeed,
      },
    } as typeof agent);

    const isLiveConnected = phase === 'live';
    setPrefFeedback(isLiveConnected ? 'applied' : 'saved');

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(
          JSON.stringify({
            type: 'session.update',
            session: {
              ...(nextVoice ? { voice: nextVoice } : {}),
              speed: nextSpeed,
              ...(nextLanguage !== 'auto' ? { language: nextLanguage } : {}),
              turn_detection: turnDetectionForPacing(
                vadPacingRef.current,
                micPrefRef.current.sensitivity,
              ),
            },
          }),
        );
      } catch {
        // ignore
      }
    }

    void api
      .updateVoicePreference(agent.id, {
        ...(nextVoice ? { id: nextVoice, voiceId: nextVoice } : { voiceId: '' }),
        speed: nextSpeed,
      })
      .then((res) => {
        if (res && typeof res === 'object' && 'applied' in res) {
          setPrefFeedback(res.applied ? 'applied' : 'saved');
        }
      })
      .catch(() => undefined);
  };

  const sendVoiceText = (rawText: string): boolean => {
    const text = rawText.trim();
    if (!text) return false;
    commitPendingBotLine();
    triggerBargeIn();
    setTranscriptLines((prev) =>
      appendVoiceTranscriptLine(prev, {
        id: `local-user-${Date.now()}`,
        role: 'user',
        text,
        timestampMs: Date.now(),
      }),
    );
    setActivity('agent-thinking');

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      if (screenVisionEnabledRef.current) {
        void pushLiveScreenFrameRef.current(true);
      }
      try {
        ws.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text }],
            },
          }),
        );
        ws.send(JSON.stringify({ type: 'response.create' }));
        return true;
      } catch {
        // fall back below
      }
    }

    if (agentId) {
      void api
        .sendPrompt({ agentId, prompt: text, clientNonce: generateNonce() })
        .catch(() => undefined);
      return true;
    }

    pushToast(bi('语音连接尚未就绪，请稍候重试', 'Voice connection is not ready yet', lang), 'warning');
    return false;
  };
  sendVoiceTextRef.current = sendVoiceText;

  const handleSendVoiceText = (e: React.FormEvent) => {
    e.preventDefault();
    const text = liveInput.trim();
    if (!text) return;
    setLiveInput('');
    sendVoiceText(text);
  };

  const statusText =
    phase === 'connecting'
      ? bi('正在接通…', 'Connecting…', lang)
      : phase === 'reconnecting'
        ? bi('网络重连中…', 'Reconnecting…', lang)
        : phase === 'failed'
          ? bi('连接失败', 'Connection failed', lang)
          : phase === 'ending'
            ? bi('已结束', 'Ended', lang)
            : activity === 'agent-thinking'
              ? bi('正在思考…', 'Thinking…', lang)
              : activity === 'agent-speaking'
                ? bi('正在回复…', 'Speaking…', lang)
                : activity === 'caller-speaking'
                  ? bi('正在倾听…', 'Listening…', lang)
                  : muted
                    ? bi('已静音', 'Muted', lang)
                    : bi('通话中', 'Live', lang);

  const renderMicPermissionBanner = () => (
    <MicPermissionBanner
      lang={lang}
      micStatus={micStatus}
      setMicFault={setMicFault}
      setMicStatus={setMicStatus}
      startMicRef={startMicRef}
    />
  );

  const renderSettingsBody = (includeSpeakerToggle = false) => (
    <VoiceCallSettingsPanel
      includeSpeakerToggle={includeSpeakerToggle}
      agentId={agentId}
      applyVadPacing={applyVadPacing}
      applyVoicePref={applyVoicePref}
      lang={lang}
      micAgcRef={micAgcRef}
      micDevices={micDevices}
      micPref={micPref}
      micPrefRef={micPrefRef}
      modelSummary={modelSummary}
      phase={phase}
      prefFeedback={prefFeedback}
      pushToast={pushToast}
      refreshMicDevices={refreshMicDevices}
      selectedLanguage={selectedLanguage}
      selectedVoice={selectedVoice}
      setMicPref={setMicPref}
      setSpeakerMuted={setSpeakerMuted}
      speakerMuted={speakerMuted}
      speed={speed}
      startMicRef={startMicRef}
      switchBotVoiceModelRoute={switchBotVoiceModelRoute}
      vadPacing={vadPacing}
      vadPacingRef={vadPacingRef}
      vadRef={vadRef}
      voicePills={voicePills}
      wsRef={wsRef}
    />
  );

  const handleManualCommit = () => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (screenVisionEnabledRef.current) {
      void pushLiveScreenFrameRef.current(true);
    }
    try {
      ws.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
      vadRef.current?.reset();
      setActivity('agent-thinking');
    } catch {
      // ignore
    }
  };

  const renderReplyForm = () => (
    <VoiceCallReplyForm
      handleSendVoiceText={handleSendVoiceText}
      lang={lang}
      liveInput={liveInput}
      setLiveInput={setLiveInput}
    />
  );

  const renderTranscriptBody = (includeReplyForm = true) => (
    <VoiceCallTranscriptBody
      includeReplyForm={includeReplyForm}
      agent={agent}
      lang={lang}
      renderReplyForm={renderReplyForm}
      streamingBotLine={streamingBotLine}
      transcriptLines={transcriptLines}
      transcriptScrollRef={transcriptScrollRef}
    />
  );

  const toggleMicMute = () => {
    const next = !muted;
    setMuted(next);
    if (next) {
      vadRef.current?.reset();
    }
    streamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const hasConversation = transcriptLines.length > 0 || Boolean(streamingBotLine);
  const isCompactHero = hasConversation || gearOpen;

  const isOrbActive =
    phase === 'live' &&
    (activity === 'agent-speaking' || activity === 'caller-speaking' || activity === 'agent-thinking');
  const ringScale = Math.min(1.24, Math.max(0.96, 0.96 + audioLevel * 0.28));

  if (minimized) {
    return (
      <VoiceCallMinimizedPill
        activity={activity}
        agent={agent}
        agents={agents}
        audioLevel={audioLevel}
        captionsOpen={captionsOpen}
        elapsedSec={elapsedSec}
        endCall={endCall}
        gearOpen={gearOpen}
        handleTransferCall={handleTransferCall}
        lang={lang}
        minimized={minimized}
        muted={muted}
        phase={phase}
        renderMicPermissionBanner={renderMicPermissionBanner}
        renderSettingsBody={renderSettingsBody}
        renderTranscriptBody={renderTranscriptBody}
        setCaptionsOpen={setCaptionsOpen}
        setGearOpen={setGearOpen}
        setMinimized={setMinimized}
        setPhase={setPhase}
        setReconnectAttempt={setReconnectAttempt}
        setTransferOpen={setTransferOpen}
        setVoiceError={setVoiceError}
        statusText={statusText}
        toggleMicMute={toggleMicMute}
        transferOpen={transferOpen}
        transferring={transferring}
        voiceError={voiceError}
      />
    );
  }

  return (
    <VoiceCallModalView
        activity={activity}
        agent={agent}
        agents={agents}
        audioLevel={audioLevel}
        cancellingTask={cancellingTask}
        elapsedSec={elapsedSec}
        endCall={endCall}
        gearOpen={gearOpen}
        handleCancelRunningTask={handleCancelRunningTask}
        handleManualCommit={handleManualCommit}
        handleTransferCall={handleTransferCall}
        hasConversation={hasConversation}
        isAgentRunning={isAgentRunning}
        isCompactHero={isCompactHero}
        isOrbActive={isOrbActive}
        lang={lang}
        micFault={micFault}
        micStatus={micStatus}
        muted={muted}
        phase={phase}
        renderMicPermissionBanner={renderMicPermissionBanner}
        renderReplyForm={renderReplyForm}
        renderSettingsBody={renderSettingsBody}
        ringScale={ringScale}
        screenVisionEnabled={screenVisionEnabled}
        setGearOpen={setGearOpen}
        setMicFault={setMicFault}
        setMinimized={setMinimized}
        setPhase={setPhase}
        setReconnectAttempt={setReconnectAttempt}
        setSpeakerMuted={setSpeakerMuted}
        setTransferOpen={setTransferOpen}
        setVoiceError={setVoiceError}
        speakerMuted={speakerMuted}
        startMicRef={startMicRef}
        statusText={statusText}
        streamingBotLine={streamingBotLine}
        toggleMicMute={toggleMicMute}
        toggleScreenVision={toggleScreenVision}
        transcriptLines={transcriptLines}
        transcriptScrollRef={transcriptScrollRef}
        transferOpen={transferOpen}
        transferring={transferring}
        vadPacing={vadPacing}
        voiceError={voiceError}
      />
  );
};
