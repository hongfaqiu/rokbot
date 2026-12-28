import type { AgentSummary } from '@rokbot/protocol';
import React from 'react';
import { AlertTriangle, ArrowLeftRight, ChevronDown, Eye, EyeOff, Mic, MicOff, PhoneOff, RefreshCw, Send, Settings, Square, Volume2, VolumeX } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { describeMicFault, type MicFaultKind } from '@/lib/voice-diagnostics';
import { type VoiceVadPacing } from '@/lib/voice-audio';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import type { Lang } from '@/lib/i18n';
import { formatCallDuration, type VoiceCallActivity, type VoiceTranscriptLine } from './helpers';
import { ThinActivityTrack, DottedWaveform } from './VoiceCallVisuals';

export interface MicPermissionBannerProps {
  lang: Lang;
  micStatus: "denied" | "active" | "idle" | "unavailable";
  setMicFault: React.Dispatch<React.SetStateAction<MicFaultKind | null>>;
  setMicStatus: React.Dispatch<React.SetStateAction<"denied" | "active" | "idle" | "unavailable">>;
  startMicRef: React.RefObject<(() => Promise<void>) | null>;
}

export const MicPermissionBanner: React.FC<MicPermissionBannerProps> = ({
  lang,
  micStatus,
  setMicFault,
  setMicStatus,
  startMicRef,
}) => (
    micStatus === 'denied' ? (
      <div
        data-testid="voice-mic-permission-banner"
        className="mx-4 mb-2 px-3 py-2 rounded-[14px] bg-amber-500/12 border border-amber-500/35 flex items-center justify-between gap-2 text-[12px]"
      >
        <div className="flex items-center gap-2 min-w-0 text-amber-700 dark:text-amber-300">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {bi('麦克风权限被拒绝，请允许访问后重试', 'Microphone permission denied. Allow access and retry.', lang)}
          </span>
        </div>
        <button
          type="button"
          data-testid="voice-mic-retry-btn"
          onClick={() => {
            setMicStatus('idle');
            setMicFault(null);
            void startMicRef.current?.();
          }}
          className="h-6 px-2.5 rounded-full bg-amber-500 text-white text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer hover:opacity-90"
        >
          <RefreshCw className="w-3 h-3" />
          <span>{bi('重试', 'Retry', lang)}</span>
        </button>
      </div>
    ) : null
);

export interface VoiceCallReplyFormProps {
  handleSendVoiceText: (e: React.FormEvent) => void;
  lang: Lang;
  liveInput: string;
  setLiveInput: React.Dispatch<React.SetStateAction<string>>;
}

export const VoiceCallReplyForm: React.FC<VoiceCallReplyFormProps> = ({
  handleSendVoiceText,
  lang,
  liveInput,
  setLiveInput,
}) => {
  return (
    <form onSubmit={handleSendVoiceText} className="flex items-center gap-1.5">
      <input
        type="text"
        data-testid="voice-call-send-input"
        value={liveInput}
        onChange={(e) => setLiveInput(e.target.value)}
        placeholder={bi('输入并发送至当前语音通话…', 'Type to speak in live call…', lang)}
        className="flex-1 h-8 px-3 rounded-full bg-[var(--rok-bg-surface-2)] text-[12.5px] outline-none focus:ring-1 focus:ring-[var(--rok-blue-accent)]"
      />
      <button
        type="submit"
        data-testid="voice-call-send-btn"
        disabled={!liveInput.trim()}
        aria-label={bi('发送', 'Send', lang)}
        className="w-8 h-8 rounded-full bg-[var(--rok-accent)] text-[var(--rok-accent-text)] flex items-center justify-center disabled:opacity-40 cursor-pointer shrink-0 transition active:scale-95"
      >
        <Send className="w-3.5 h-3.5" />
      </button>
    </form>
  );
};

export interface VoiceCallTranscriptBodyProps {
  includeReplyForm?: boolean;
  agent: AgentSummary;
  lang: Lang;
  renderReplyForm: () => React.JSX.Element;
  streamingBotLine: string;
  transcriptLines: Array<VoiceTranscriptLine>;
  transcriptScrollRef: React.RefObject<HTMLDivElement | null>;
}

export const VoiceCallTranscriptBody: React.FC<VoiceCallTranscriptBodyProps> = ({
  includeReplyForm = true,
  agent,
  lang,
  renderReplyForm,
  streamingBotLine,
  transcriptLines,
  transcriptScrollRef,
}) => {
  return (
    <div data-testid="voice-call-transcript-panel" className="space-y-2.5">
      <div ref={transcriptScrollRef} className="max-h-36 overflow-y-auto space-y-1.5 text-[12.5px]">
        {transcriptLines.length === 0 && !streamingBotLine ? (
          <div className="text-[var(--rok-text-muted)] py-3 text-center">
            {bi('尚未转录到任何语音', 'No speech transcribed yet', lang)}
          </div>
        ) : (
          <>
            {transcriptLines.map((line) => (
              <div key={line.id} className={`flex gap-1.5 ${line.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`px-2.5 py-1.5 rounded-[12px] max-w-[88%] whitespace-pre-wrap break-words ${
                    line.role === 'user'
                      ? 'bg-[var(--rok-user-bubble)] text-[var(--rok-user-bubble-text)]'
                      : 'bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)]'
                  }`}
                >
                  <span className="font-semibold mr-1">
                    {line.role === 'user' ? bi('你', 'You', lang) : agent.name}:
                  </span>
                  {line.text}
                </div>
              </div>
            ))}
            {streamingBotLine && (
              <div className="flex gap-1.5 justify-start">
                <div className="px-2.5 py-1.5 rounded-[12px] max-w-[88%] whitespace-pre-wrap break-words bg-[var(--rok-bg-surface-2)] text-[var(--rok-text-primary)]">
                  <span className="font-semibold mr-1">{agent.name}:</span>
                  {streamingBotLine}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {includeReplyForm && renderReplyForm()}
    </div>
  );
};

export interface VoiceCallModalViewProps {
  activity: VoiceCallActivity;
  agent: AgentSummary;
  agents: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  audioLevel: number;
  cancellingTask: boolean;
  elapsedSec: number;
  endCall: () => void;
  gearOpen: boolean;
  handleCancelRunningTask: () => void;
  handleManualCommit: () => void;
  handleTransferCall: (toAgentId: string) => Promise<void>;
  hasConversation: boolean;
  isAgentRunning: boolean;
  isCompactHero: boolean;
  isOrbActive: boolean;
  lang: Lang;
  micFault: MicFaultKind | null;
  micStatus: "denied" | "active" | "idle" | "unavailable";
  muted: boolean;
  phase: "failed" | "connecting" | "live" | "reconnecting" | "ending";
  renderMicPermissionBanner: () => React.JSX.Element | null;
  renderReplyForm: () => React.JSX.Element;
  renderSettingsBody: (includeSpeakerToggle?: boolean) => React.JSX.Element;
  ringScale: number;
  screenVisionEnabled: boolean;
  setGearOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMicFault: React.Dispatch<React.SetStateAction<MicFaultKind | null>>;
  setMinimized: (next: boolean) => void;
  setPhase: React.Dispatch<React.SetStateAction<"failed" | "connecting" | "live" | "reconnecting" | "ending">>;
  setReconnectAttempt: React.Dispatch<React.SetStateAction<number>>;
  setSpeakerMuted: React.Dispatch<React.SetStateAction<boolean>>;
  setTransferOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceError: React.Dispatch<React.SetStateAction<string | null>>;
  speakerMuted: boolean;
  startMicRef: React.RefObject<(() => Promise<void>) | null>;
  statusText: string;
  streamingBotLine: string;
  toggleMicMute: () => void;
  toggleScreenVision: () => Promise<void>;
  transcriptLines: Array<VoiceTranscriptLine>;
  transcriptScrollRef: React.RefObject<HTMLDivElement | null>;
  transferOpen: boolean;
  transferring: boolean;
  vadPacing: VoiceVadPacing;
  voiceError: string | null;
}

export const VoiceCallModalView: React.FC<VoiceCallModalViewProps> = ({
  activity,
  agent,
  agents,
  audioLevel,
  cancellingTask,
  elapsedSec,
  endCall,
  gearOpen,
  handleCancelRunningTask,
  handleManualCommit,
  handleTransferCall,
  hasConversation,
  isAgentRunning,
  isCompactHero,
  isOrbActive,
  lang,
  micFault,
  micStatus,
  muted,
  phase,
  renderMicPermissionBanner,
  renderReplyForm,
  renderSettingsBody,
  ringScale,
  screenVisionEnabled,
  setGearOpen,
  setMicFault,
  setMinimized,
  setPhase,
  setReconnectAttempt,
  setSpeakerMuted,
  setTransferOpen,
  setVoiceError,
  speakerMuted,
  startMicRef,
  statusText,
  streamingBotLine,
  toggleMicMute,
  toggleScreenVision,
  transcriptLines,
  transcriptScrollRef,
  transferOpen,
  transferring,
  vadPacing,
  voiceError,
}) => {
  return (
    <div
      data-testid="voice-call-overlay"
      className="pointer-events-none absolute top-[52px] left-0 right-0 z-[60] flex justify-center px-3 sm:px-5"
    >
      <div
        data-testid="voice-call-popup-modal"
        role="dialog"
        aria-label={bi(`${agent.name} 语音通话`, `Voice call with ${agent.name}`, lang)}
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        className="rok-titlebar-no-drag pointer-events-auto rok-spring-sheet rok-pop-glass w-full max-w-[392px] max-h-[min(580px,calc(100vh-88px))] flex flex-col rounded-[30px] shadow-[0_22px_60px_rgba(0,0,0,0.22),0_4px_14px_rgba(0,0,0,0.08)] text-[var(--rok-text-primary)] overflow-hidden"
      >
        <div data-testid="voice-call-card" className="flex flex-col min-h-0 flex-1">
          {/* Phone Modal Top Bar: [⌄ 收起] ... [⇄ 转接] [● MM:SS · Status] */}
          <div className="px-4 pt-3 pb-1 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              data-testid="voice-call-minimize-btn"
              onClick={() => setMinimized(true)}
              aria-label={bi('收起为悬浮条', 'Minimize to floating island', lang)}
              style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
              className="rok-titlebar-no-drag h-8 pl-2.5 pr-3 rounded-full bg-[var(--rok-bg-surface-2)]/95 border border-[var(--rok-border-subtle)] text-[12px] font-medium text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] inline-flex items-center gap-1 transition cursor-pointer shrink-0"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>{bi('收起', 'Minimize', lang)}</span>
            </button>

            <div className="flex items-center gap-1.5">
              {agents.filter((a) => !a.isGroup && a.id !== agent.id).length > 0 && (
                <button
                  type="button"
                  data-testid="voice-transfer-expanded-btn"
                  aria-pressed={transferOpen}
                  onClick={() => {
                    setTransferOpen((v) => !v);
                    setGearOpen(false);
                  }}
                  aria-label={bi('转接通话', 'Transfer call', lang)}
                  title={bi('转接通话', 'Transfer call', lang)}
                  className={`h-7 px-2.5 rounded-full inline-flex items-center gap-1 text-[11.5px] font-medium transition cursor-pointer ${
                    transferOpen
                      ? 'bg-[var(--rok-blue-accent)] text-white'
                      : 'bg-[var(--rok-bg-surface-2)]/85 border border-[var(--rok-border-subtle)] text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
                  }`}
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>{bi('转接', 'Transfer', lang)}</span>
                </button>
              )}
              <div className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)]/85 border border-[var(--rok-border-subtle)] text-[11.5px] flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    phase === 'live'
                      ? 'bg-[var(--rok-success)] animate-pulse'
                      : phase === 'failed'
                        ? 'bg-[var(--rok-danger)]'
                        : 'bg-amber-500 animate-pulse'
                  }`}
                />
                <span data-testid="voice-call-timer" className="font-mono tabular-nums font-semibold">
                  {formatCallDuration(elapsedSec)}
                </span>
                <span className="text-[var(--rok-text-muted)]">·</span>
                <span className="text-[var(--rok-text-secondary)] truncate max-w-[96px]">{statusText}</span>
              </div>
            </div>
          </div>

          {/* Adaptive Hero: expands when idle, collapses into a slim header strip when conversation appears or settings open */}
          <div
            data-testid="voice-call-hero"
            data-compact={isCompactHero ? 'true' : 'false'}
            className={`shrink-0 transition-all duration-300 ease-out ${
              isCompactHero
                ? 'px-4 py-1.5 flex items-center gap-2.5 border-b border-[var(--rok-border-subtle)]/70'
                : 'px-5 pt-2.5 pb-2 flex flex-col items-center text-center'
            }`}
          >
            <div
              className={`relative flex items-center justify-center shrink-0 transition-all duration-300 ease-out ${
                isCompactHero ? 'w-10 h-10' : 'w-24 h-24'
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute inset-0 rounded-full border border-[var(--rok-blue-accent)]/25 transition-transform duration-300 ${
                  isOrbActive ? 'rok-acoustic-ring' : 'opacity-45'
                }`}
                style={{ transform: `scale(${ringScale})` }}
              />
              {!isCompactHero && (
                <span
                  aria-hidden="true"
                  className={`absolute inset-2 rounded-full border border-[var(--rok-blue-accent)]/35 transition-transform duration-300 ${
                    isOrbActive ? 'rok-acoustic-ring' : 'opacity-60'
                  }`}
                  style={isOrbActive ? { animationDelay: '0.7s' } : undefined}
                />
              )}
              <span
                aria-hidden="true"
                className={`absolute rounded-full bg-[var(--rok-blue-accent)]/10 blur-md pointer-events-none ${
                  isCompactHero ? 'inset-1' : 'inset-4'
                }`}
              />
              <RokBotLivingAvatar
                id={agent.id}
                name={agent.name}
                avatarStyle={(agent as { avatarStyle?: string }).avatarStyle}
                avatarShape={(agent as { avatarShape?: string }).avatarShape}
                avatarColor={(agent as { avatarColor?: string }).avatarColor}
                avatarUrl={agent.avatarUrl}
                avatarDataUrl={agent.avatarDataUrl}
                avatarVersion={(agent as { avatarVersion?: string | number | null }).avatarVersion}
                size={isCompactHero ? 34 : 64}
                thinking={phase === 'live'}
              />
            </div>

            {isCompactHero ? (
              <>
                <div className="flex-1 min-w-0 flex flex-col items-start gap-0.5">
                  <div className="text-[14px] font-semibold leading-tight tracking-tight truncate max-w-full">
                    {agent.name}
                  </div>
                  <DottedWaveform phase={phase} activity={activity} level={audioLevel} muted={muted} dotCount={12} />
                </div>
                {isAgentRunning && phase === 'live' && (
                  <button
                    type="button"
                    data-testid="voice-cancel-task-btn"
                    disabled={cancellingTask}
                    onClick={handleCancelRunningTask}
                    className="h-6 px-2.5 rounded-full bg-[var(--rok-danger)]/15 text-[var(--rok-danger)] border border-[var(--rok-danger)]/25 inline-flex items-center gap-1 text-[10.5px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    {bi('取消任务', 'Cancel task', lang)}
                  </button>
                )}
              </>
            ) : (
              <>
                <div className="mt-1 text-[16.5px] font-bold tracking-tight truncate max-w-full">
                  {agent.name}
                </div>
                <div className="mt-1 flex items-center justify-center">
                  <DottedWaveform phase={phase} activity={activity} level={audioLevel} muted={muted} dotCount={16} />
                </div>
              </>
            )}
          </div>

          {renderMicPermissionBanner()}

          {transferOpen && (
            <div
              data-testid="voice-transfer-popover"
              className="rok-pop-spring mx-3 mt-2 mb-1 p-2.5 rounded-[14px] border border-[var(--rok-border)] bg-[var(--rok-bg-card)] space-y-1.5 shrink-0"
            >
              <div className="text-[11.5px] font-semibold text-[var(--rok-text-muted)]">
                {bi('转接语音通话至另一位 Bot', 'Transfer call to another Bot', lang)}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {agents
                  .filter((a) => !a.isGroup && a.id !== agent.id)
                  .map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      data-testid={`voice-transfer-target-${target.id}`}
                      disabled={transferring}
                      onClick={() => void handleTransferCall(target.id)}
                      className="h-7 px-2.5 rounded-full bg-[var(--rok-bg-surface-2)] hover:bg-[var(--rok-border)] text-[11.5px] font-medium cursor-pointer"
                    >
                      {target.name}
                    </button>
                  ))}
              </div>
            </div>
          )}

          {micFault && micStatus !== 'denied' && (
            <div
              data-testid="voice-mic-fault-banner"
              className="mx-3.5 mt-1.5 mb-1 px-3 py-2 rounded-[12px] bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-2 text-[11.5px] shrink-0"
            >
              <div className="min-w-0">
                <div className="font-medium text-amber-600 dark:text-amber-400 truncate">
                  {describeMicFault(micFault, lang).title}
                </div>
                <div className="text-[10.5px] text-[var(--rok-text-muted)] line-clamp-2">
                  {describeMicFault(micFault, lang).hint}
                </div>
              </div>
              <button
                type="button"
                data-testid="voice-mic-retry-btn"
                onClick={() => {
                  setMicFault(null);
                  void startMicRef.current?.();
                }}
                className="h-6 px-2.5 rounded-full bg-amber-500 text-white text-[10.5px] font-medium shrink-0 cursor-pointer"
              >
                {bi('重试', 'Retry', lang)}
              </button>
            </div>
          )}

          {isAgentRunning && phase === 'live' && !isCompactHero && (
            <div className="mx-3.5 mb-1.5 px-3 py-1.5 rounded-[12px] bg-[var(--rok-bg-surface-2)]/85 border border-[var(--rok-border-subtle)] flex items-center justify-between gap-2 text-[11.5px] shrink-0">
              <span className="text-[var(--rok-text-secondary)] truncate">
                {bi('Bot 正在执行后台任务…', 'Bot has an active task…', lang)}
              </span>
              <button
                type="button"
                data-testid="voice-cancel-task-btn"
                disabled={cancellingTask}
                onClick={handleCancelRunningTask}
                className="h-6 px-2.5 rounded-full bg-[var(--rok-danger)]/15 text-[var(--rok-danger)] border border-[var(--rok-danger)]/25 inline-flex items-center gap-1 text-[10.5px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                {bi('取消任务', 'Cancel task', lang)}
              </button>
            </div>
          )}

          {(phase === 'failed' || voiceError) && (
            <div
              data-testid="voice-call-error-banner"
              className="mx-3.5 mb-1.5 px-3.5 py-2 rounded-[14px] bg-[var(--rok-danger)]/10 border border-[var(--rok-danger)]/25 flex items-center justify-between gap-2 text-[12px] shrink-0"
            >
              <span className="text-[var(--rok-danger)] font-medium line-clamp-2">
                {voiceError || bi('语音连接已断开', 'Voice call disconnected', lang)}
              </span>
              {phase === 'failed' && (
                <button
                  type="button"
                  onClick={() => {
                    setVoiceError(null);
                    setPhase('connecting');
                    setReconnectAttempt((n) => n + 1);
                  }}
                  className="h-7 px-2.5 rounded-full bg-[var(--rok-blue-accent)] text-white inline-flex items-center gap-1 text-[11.5px] font-medium cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3 h-3" />
                  {bi('重连', 'Reconnect', lang)}
                </button>
              )}
            </div>
          )}

          {/* Direct Inline Live Conversation Area (no separate transcript drawer toggle needed) */}
          {hasConversation && !gearOpen ? (
            <div
              data-testid="voice-call-transcript-panel"
              className="flex-1 min-h-0 flex flex-col"
            >
              <div
                ref={transcriptScrollRef}
                data-testid="voice-call-rolling-caption"
                className="flex-1 min-h-[168px] max-h-[280px] overflow-y-auto px-3.5 py-2 space-y-2"
              >
                {transcriptLines.map((line) => (
                  <div
                    key={line.id}
                    className={`flex ${line.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`px-3 py-1.5 text-[13px] leading-[1.45] whitespace-pre-wrap break-words ${
                        line.role === 'user'
                          ? 'max-w-[85%] rounded-[16px] rounded-br-[5px] bg-[var(--rok-user-bubble)] text-[var(--rok-user-bubble-text)]'
                          : 'max-w-[88%] rounded-[16px] rounded-bl-[5px] bg-[var(--rok-bg-surface-2)]/90 text-[var(--rok-text-primary)]'
                      }`}
                    >
                      {line.text}
                    </div>
                  </div>
                ))}
                {streamingBotLine && (
                  <div className="flex justify-start">
                    <div className="max-w-[88%] rounded-[16px] rounded-bl-[5px] bg-[var(--rok-bg-surface-2)]/90 text-[var(--rok-text-primary)] px-3 py-1.5 text-[13px] leading-[1.45] whitespace-pre-wrap break-words">
                      {streamingBotLine}
                      <span
                        aria-hidden="true"
                        className="inline-block w-1.5 h-1.5 ml-1.5 rounded-full bg-[var(--rok-blue-accent)] animate-pulse align-middle"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : !gearOpen ? (
            <div
              data-testid="voice-call-rolling-caption"
              className="px-4 py-1.5 text-[12px] text-[var(--rok-text-muted)] text-center shrink-0"
            >
              {bi('实时语音字幕将显示在这里', 'Live voice captions appear here', lang)}
            </div>
          ) : null}

          {gearOpen && (
            <div className="px-4 py-3 border-b border-[var(--rok-border-subtle)] max-h-[230px] overflow-y-auto bg-[var(--rok-bg-card)]/60 shrink-0">
              {renderSettingsBody(false)}
            </div>
          )}

          {/* Reply Input + Manual Commit */}
          <div className="px-3.5 pt-1 pb-2.5 space-y-2 shrink-0">
            {vadPacing === 'manual' && phase === 'live' && !muted && (
              <button
                type="button"
                data-testid="voice-manual-commit-btn"
                onClick={handleManualCommit}
                className="w-full h-9 rounded-full bg-[var(--rok-blue-accent)] text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-sm hover:opacity-90 transition cursor-pointer active:scale-[0.98]"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{bi('说完发送', 'Done speaking', lang)}</span>
              </button>
            )}

            {renderReplyForm()}
          </div>

          {/* Bottom 5-Control Phone Call Dock: [🎤] [🔊] [👁️] [⚙️] [🔴 📞 挂断] */}
          <div className="px-3.5 py-2.5 border-t border-[var(--rok-border-subtle)] bg-[var(--rok-bg-card)]/55 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              data-testid="voice-call-mute-btn"
              aria-pressed={muted}
              onClick={toggleMicMute}
              aria-label={muted ? bi('取消静音', 'Unmute', lang) : bi('静音', 'Mute', lang)}
              title={muted ? bi('取消静音', 'Unmute', lang) : bi('静音', 'Mute', lang)}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
                muted
                  ? 'bg-[var(--rok-danger)]/15 border border-[var(--rok-danger)]/35 text-[var(--rok-danger)]'
                  : 'bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-border)]/60'
              }`}
            >
              {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <button
              type="button"
              data-testid="voice-call-speaker-btn"
              aria-pressed={speakerMuted}
              onClick={() => setSpeakerMuted((s) => !s)}
              aria-label={speakerMuted ? bi('开启扬声器', 'Unmute speaker', lang) : bi('扬声器', 'Speaker', lang)}
              title={speakerMuted ? bi('开启扬声器', 'Unmute speaker', lang) : bi('扬声器', 'Speaker', lang)}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
                speakerMuted
                  ? 'bg-[var(--rok-danger)]/15 border border-[var(--rok-danger)]/35 text-[var(--rok-danger)]'
                  : 'bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-border)]/60'
              }`}
            >
              {speakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              data-testid="voice-call-vision-btn"
              aria-pressed={screenVisionEnabled}
              onClick={() => void toggleScreenVision()}
              aria-label={
                screenVisionEnabled
                  ? bi('关闭实时看屏幕', 'Disable live screen vision', lang)
                  : bi('实时看屏幕', 'Live screen vision', lang)
              }
              title={
                screenVisionEnabled
                  ? bi('关闭实时看屏幕（同时清空本通画面记忆）', 'Disable live screen vision (clears call screen memory)', lang)
                  : bi('开启实时看屏幕（支持持续观看与回溯）', 'Enable live screen vision (continuous watch-along & recall)', lang)
              }
              className={`w-10 h-10 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
                screenVisionEnabled
                  ? 'bg-[var(--rok-blue-accent)] text-white'
                  : 'bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-border)]/60'
              }`}
            >
              {screenVisionEnabled ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </button>

            <button
              type="button"
              data-testid="voice-call-settings-btn"
              aria-pressed={gearOpen}
              onClick={() => {
                setGearOpen((g) => !g);
                setTransferOpen(false);
              }}
              aria-label={bi('通话设置', 'Call settings', lang)}
              title={bi('通话设置', 'Call settings', lang)}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
                gearOpen
                  ? 'bg-[var(--rok-text-primary)] text-[var(--rok-bg-card)]'
                  : 'bg-[var(--rok-bg-surface-2)] border border-[var(--rok-border-subtle)] text-[var(--rok-text-primary)] hover:bg-[var(--rok-border)]/60'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              data-testid="voice-call-end-btn"
              onClick={endCall}
              aria-label={bi('挂断', 'End call', lang)}
              title={bi('挂断', 'End call', lang)}
              className="h-10 px-4 rounded-full bg-[#EF4444] text-white inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold shadow-sm hover:opacity-90 transition cursor-pointer active:scale-95"
            >
              <PhoneOff className="w-4 h-4" />
              <span>{bi('挂断', 'End', lang)}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
