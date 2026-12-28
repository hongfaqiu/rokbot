import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { EventBus } from '../events/bus.js';
import type { PushDispatcher } from '../notifications/push.js';
import { VoiceScreenTimeline } from '../kernel/engine/index.js';
import type { AgentKernel } from '../kernel/kernel.js';
import type { FetchLike } from '../kernel/providers/types.js';
import type { HostDatabase } from '../storage/db.js';
import type { NormalizedVoicePreference, VoiceCallTurnRecord, VoiceCallRecord, IncomingVoiceCall, PendingVoiceSession, ActiveAgentCall } from './voice/audio-helpers.js';
export { DEFAULT_VAD_SPEECH_THRESHOLD, DEFAULT_VAD_SILENCE_THRESHOLD, DEFAULT_VAD_ONSET_MS, DEFAULT_VAD_SILENCE_MS, VAD_FRAME_MS, VAD_FRAME_BYTES, stripMarkdownForSpeech, extractSpeakableSegments, type VoiceVadConfig, computePcm16Rms, normalizePcm16ForStt, resolveVadConfigUpdate, type NormalizedVoicePreference, stripId3v2Header, isValidMp3Buffer, parseMp3DurationMs, estimateMp3DurationMs, estimateSpokenVoiceDurationMs, stripAssistantEchoFromTranscript, synthesizeSpeechAudio, synthesizeSpeechStreamAudio, fetchTtsVoices, type VoiceCallTurnRecord, type VoiceCallRecord, type IncomingVoiceCall, normalizeVoicePreference, encodePcm16ToWav, isValidWavBuffer, estimateWavDurationMs, synthesizeDemoWav } from './voice/audio-helpers.js';
import * as gatewaySession from './voice/gateway-session.js';
import * as gatewayConnection from './voice/gateway-connection.js';
import * as gatewayTurn from './voice/gateway-turn.js';

export class VoiceGateway {
  readonly wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  readonly pending = new Map<string, PendingVoiceSession>();
  readonly activeCallsByDevice = new Map<string, { callId: string; agentId: string; startedAt: number; ws: WebSocket }>();
  readonly activeCallsByAgent = new Map<string, ActiveAgentCall>();
  readonly incomingCallsById = new Map<string, IncomingVoiceCall>();
  readonly incomingCallTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    readonly db: HostDatabase,
    readonly bus?: EventBus,
    readonly kernel?: AgentKernel,
    readonly fetchImpl?: FetchLike,
    readonly push?: PushDispatcher,
  ) {}

  clearIncomingCallTimer(callId: string): void { gatewaySession.clearIncomingCallTimer(this, callId); }
  pruneExpiredIncomingCalls(now = Date.now()): void { gatewaySession.pruneExpiredIncomingCalls(this, now); }
  hasActiveCallForUser(userId: string): boolean { return gatewaySession.hasActiveCallForUser(this, userId); }
  getActiveIncomingCallForUser(userId: string): IncomingVoiceCall | null { return gatewaySession.getActiveIncomingCallForUser(this, userId); }
  publishIncomingCallEvent(call: IncomingVoiceCall): void { gatewaySession.publishIncomingCallEvent(this, call); }
  initiateIncomingCall(params: {
    agentId: string;
    userId: string;
    reason?: string;
    openingLine?: string;
    urgent?: boolean;
    ringTimeoutMs?: number;
  }): { ok: true; call: IncomingVoiceCall } | { ok: false; status: number; error: string } { return gatewaySession.initiateIncomingCall(this, params); }
  respondToIncomingCall(params: {
    callId: string;
    userId: string;
    action: 'accept' | 'decline';
    deviceId?: string | null;
  }): { ok: true; call: IncomingVoiceCall; alreadyResolved: boolean } | { ok: false; status: number; error: string } { return gatewaySession.respondToIncomingCall(this, params); }
  cancelIncomingCall(callId: string, userId?: string): boolean { return gatewaySession.cancelIncomingCall(this, callId, userId); }
  createSession(params: {
    agentId: string;
    userId: string;
    deviceId: string | null;
    audioProcessing?: string;
    voice?: unknown;
    origin: string;
    incomingCallId?: string;
  }) { return gatewaySession.createSession(this, params); }
  transferActiveCall(params: {
    callId: string;
    userId: string;
    fromAgentId: string;
    toAgentId: string;
    toAgentName?: string;
    reason?: string;
    turns?: (VoiceCallTurnRecord | Record<string, unknown>)[];
  }) { return gatewaySession.transferActiveCall(this, params); }
  getStatus() { return gatewaySession.getStatus(this); }
  updateActiveSessionVoice(agentId: string, voice: NormalizedVoicePreference): boolean { return gatewaySession.updateActiveSessionVoice(this, agentId, voice); }
  getLatestCallRecord(agentId: string): VoiceCallRecord | null { return gatewaySession.getLatestCallRecord(this, agentId); }
  getCallForAgent(agentId: string) { return gatewaySession.getCallForAgent(this, agentId); }
  turnCachePath(agentId: string, speaker: 'user' | 'assistant', text: string, ext: 'mp3' | 'wav' = 'wav'): string { return gatewaySession.turnCachePath(this, agentId, speaker, text, ext); }
  cacheTurnAudio(agentId: string, speaker: 'user' | 'assistant', text: string, buf: Buffer, mimeType = 'audio/mpeg'): boolean { return gatewaySession.cacheTurnAudio(this, agentId, speaker, text, buf, mimeType); }
  cacheTurnWav(agentId: string, speaker: 'user' | 'assistant', text: string, wav: Buffer): boolean { return gatewaySession.cacheTurnWav(this, agentId, speaker, text, wav); }
  readCachedTurnAudio(agentId: string, speaker: 'user' | 'assistant', text: string): { buffer: Buffer; mimeType: 'audio/mpeg' | 'audio/wav' } | null { return gatewaySession.readCachedTurnAudio(this, agentId, speaker, text); }
  readCachedTurnWav(agentId: string, speaker: 'user' | 'assistant', text: string): Buffer | null { return gatewaySession.readCachedTurnWav(this, agentId, speaker, text); }
  pruneCacheIfNeeded(): void { gatewaySession.pruneCacheIfNeeded(this); }
  replayTurn(params: {
    agentId: string;
    speaker: 'user' | 'assistant';
    text: string;
    voice?: unknown;
    callId?: string;
  }): {
    ok: true;
    audioBase64: string;
    audio: string;
    mimeType: 'audio/mpeg' | 'audio/wav';
    source: 'cache' | 'tts';
    durationMs: number;
  } { return gatewaySession.replayTurn(this, params); }
  async replayTurnAsync(params: {
    agentId: string;
    speaker: 'user' | 'assistant';
    text: string;
    voice?: unknown;
    callId?: string;
  }): Promise<{
    ok: true;
    audioBase64: string;
    audio: string;
    mimeType: 'audio/mpeg' | 'audio/wav';
    source: 'cache' | 'tts';
    durationMs: number;
  }> { return gatewaySession.replayTurnAsync(this, params); }
  recordVoiceCall(params: {
    agentId: string;
    userId: string;
    callId?: string;
    startedAtMs?: number;
    endedAtMs?: number;
    durationMs?: number;
    turns?: VoiceCallTurnRecord[];
    summary?: string;
    ending?: string;
    audioBase64?: string;
    dedupeWindowMs?: number;
  }): { ok: true; callId: string; entryId: string; deduplicated: boolean } { return gatewaySession.recordVoiceCall(this, params); }
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void { gatewaySession.handleUpgrade(this, req, socket, head); }
  notifyMainThreadEvent(notice: {
    agentId: string;
    userId: string;
    kind: 'approval-needed' | 'task-completed' | 'task-failed';
    summary: string;
    subagentId?: string;
    origin?: 'voice' | 'main';
  }): void { gatewaySession.notifyMainThreadEvent(this, notice); }
  isDemoVoiceMode(agentId: string): boolean { return gatewaySession.isDemoVoiceMode(this, agentId); }
  async speakSystemNotice(session: PendingVoiceSession, activeCall: ActiveAgentCall, sendEvent: (type: string, payload?: Record<string, unknown>) => void, spokenText: string, callTurns: VoiceCallTurnRecord[], setActiveResponse?: (
      resp: {
        respId: string;
        outItemId: string;
        cancelled: boolean;
        completed: boolean;
        abortController: AbortController;
      } | null,
    ) => void, onAssistantSpoken?: (text: string) => void): Promise<{ outItemId: string; emittedAudio: boolean; estimatedAudioMs: number } | null> { return gatewayConnection.speakSystemNotice(this, session, activeCall, sendEvent, spokenText, callTurns, setActiveResponse, onAssistantSpoken); }
  onConnected(ws: WebSocket, session: PendingVoiceSession, deviceKey: string, _proto: string): void { gatewayConnection.onConnected(this, ws, session, deviceKey, _proto); }
  transferCallForAgent(params: {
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
  } { return gatewayConnection.transferCallForAgent(this, params); }
  endCallForAgent(params: {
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
  } { return gatewayConnection.endCallForAgent(this, params); }
  extractVoiceText(msg: Record<string, unknown>): string { return gatewayConnection.extractVoiceText(this, msg); }
  buildVoiceReply(botName: string, userText: string): string { return gatewayConnection.buildVoiceReply(this, botName, userText); }
  async processVoiceTurn(session: PendingVoiceSession, activeCall: ActiveAgentCall, sendEvent: (type: string, payload?: Record<string, unknown>) => void, itemId: string, userText: string, userPcm: Buffer | null, callTurns: VoiceCallTurnRecord[], setActiveResponse?: (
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
    }): Promise<void> { return gatewayTurn.processVoiceTurn(this, session, activeCall, sendEvent, itemId, userText, userPcm, callTurns, setActiveResponse, echoHooks); }
  closeAll(): void { gatewayTurn.closeAll(this); }
}
