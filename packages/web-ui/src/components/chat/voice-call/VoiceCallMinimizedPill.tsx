import type { AgentSummary } from '@rokbot/protocol';
import React from 'react';
import { ArrowLeftRight, Maximize2, MessageSquareText, Mic, MicOff, PhoneOff, RefreshCw, Settings } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { RokBotLivingAvatar } from '@/components/common/LivingAvatar';
import type { Lang } from '@/lib/i18n';
import { formatCallDuration, type VoiceCallActivity } from './helpers';
import { ThinActivityTrack, DottedWaveform } from './VoiceCallVisuals';

export interface VoiceCallMinimizedPillProps {
  activity: VoiceCallActivity;
  agent: AgentSummary;
  agents: Array<{ [x: string]: unknown; id: string; name: string; title: string; description: string; role: string; createdAtMs: number; updatedAtMs: number; isActive: boolean; isRunning: boolean; isComposingMessage: boolean; lastEntry: { kind: "text"; text: string; } | { kind: "attachment"; count: number; kinds: Array<{ kind: string; count: number; }>; } | null; lastMessageId: string | null; lastMessagePreview: string | null; lastMessagePreviewSource: string | null; lastMessageAuthorId: string | null; newestEntryId: string | null; hasUnread: boolean; unreadCount: number; lastViewedAt: number; lastActivityAt: number; awaitingUserResponse: unknown; notificationsEnabled: boolean; notifyOnUpdatesEnabled: boolean; isHiddenFromSidebar: boolean; origin: string; isGroup: boolean; memberIds: Array<string>; avatarDataUrl?: string | null | undefined; avatarUrl?: string | null | undefined; avatarVersion?: string | number | null | undefined; avatarShape?: string | undefined; avatarColor?: string | undefined; avatarStyle?: string | undefined; createdAt?: number | undefined; updatedAt?: number | undefined; lastMessageAt?: number | null | undefined; pushMessageContent?: { v: 1; predecessorMessageId: string; message: { kind: "send-message"; id: string; message: Record<string, unknown>; author?: { id: string; name: string; kind?: string | undefined; } | undefined; replyTo?: string | undefined; batchId?: string | undefined; timestampMs?: number | undefined; }; } | null | undefined; unreadThreadCount?: number | undefined; snapshotEpoch?: number | undefined; snapshotSeq?: number | undefined; pendingAction?: { kind: "approval" | "question"; since: number; entryId: string | null; } | null | undefined; activeProgress?: unknown; isMain?: boolean | undefined; executionMode?: "inherit" | "adaptive" | "single" | undefined; ownerUserId?: string | undefined; ownerUsername?: string | undefined; ownerDisplayName?: string | undefined; }>;
  audioLevel: number;
  captionsOpen: boolean;
  elapsedSec: number;
  endCall: () => void;
  gearOpen: boolean;
  handleTransferCall: (toAgentId: string) => Promise<void>;
  lang: Lang;
  minimized: boolean;
  muted: boolean;
  phase: "failed" | "connecting" | "live" | "reconnecting" | "ending";
  renderMicPermissionBanner: () => React.JSX.Element | null;
  renderSettingsBody: (includeSpeakerToggle?: boolean) => React.JSX.Element;
  renderTranscriptBody: (includeReplyForm?: boolean) => React.JSX.Element;
  setCaptionsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setGearOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMinimized: (next: boolean) => void;
  setPhase: React.Dispatch<React.SetStateAction<"failed" | "connecting" | "live" | "reconnecting" | "ending">>;
  setReconnectAttempt: React.Dispatch<React.SetStateAction<number>>;
  setTransferOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceError: React.Dispatch<React.SetStateAction<string | null>>;
  statusText: string;
  toggleMicMute: () => void;
  transferOpen: boolean;
  transferring: boolean;
  voiceError: string | null;
}

export const VoiceCallMinimizedPill: React.FC<VoiceCallMinimizedPillProps> = ({
  activity,
  agent,
  agents,
  audioLevel,
  captionsOpen,
  elapsedSec,
  endCall,
  gearOpen,
  handleTransferCall,
  lang,
  minimized,
  muted,
  phase,
  renderMicPermissionBanner,
  renderSettingsBody,
  renderTranscriptBody,
  setCaptionsOpen,
  setGearOpen,
  setMinimized,
  setPhase,
  setReconnectAttempt,
  setTransferOpen,
  setVoiceError,
  statusText,
  toggleMicMute,
  transferOpen,
  transferring,
  voiceError,
}) => {
  if (minimized) {
    return (
      <div
        data-testid="voice-call-overlay"
        className="pointer-events-none absolute top-[10px] left-0 right-0 z-30 flex justify-center px-3 sm:px-5"
      >
        <div
          data-testid="voice-call-island"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          className="rok-titlebar-no-drag pointer-events-auto rok-spring-sheet rok-pop-glass w-full sm:w-auto sm:min-w-[360px] max-w-[460px] rounded-[28px] shadow-[0_14px_38px_rgba(0,0,0,0.14),0_2px_8px_rgba(0,0,0,0.06)] text-[var(--rok-text-primary)] overflow-hidden"
        >
          <div data-testid="voice-call-card" className="px-3.5 py-2 flex items-center gap-3">
            <RokBotLivingAvatar
              id={agent.id}
              name={agent.name}
              avatarStyle={(agent as { avatarStyle?: string }).avatarStyle}
              avatarShape={(agent as { avatarShape?: string }).avatarShape}
              avatarColor={(agent as { avatarColor?: string }).avatarColor}
              avatarUrl={agent.avatarUrl}
              avatarDataUrl={agent.avatarDataUrl}
              avatarVersion={(agent as { avatarVersion?: string | number | null }).avatarVersion}
              size={34}
              thinking={phase === 'live'}
            />

            <div className="flex-1 min-w-0 space-y-1">
              <ThinActivityTrack phase={phase} activity={activity} level={audioLevel} muted={muted} />
              <div className="flex items-center gap-1.5 text-[11px] text-[var(--rok-text-secondary)]">
                <span data-testid="voice-call-timer" className="font-mono tabular-nums font-medium">
                  {formatCallDuration(elapsedSec)}
                </span>
                <span className="text-[var(--rok-text-muted)]">·</span>
                <span className="truncate">{statusText}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {agents.filter((a) => !a.isGroup && a.id !== agent.id).length > 0 && (
                <button
                  type="button"
                  data-testid="voice-transfer-btn"
                  aria-pressed={transferOpen}
                  onClick={() => {
                    setTransferOpen((v) => !v);
                    setGearOpen(false);
                    setCaptionsOpen(false);
                  }}
                  aria-label={bi('转接通话', 'Transfer call', lang)}
                  title={bi('转接通话 (transfer_the_call)', 'Transfer call', lang)}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                    transferOpen
                      ? 'bg-[var(--rok-text-primary)] text-[var(--rok-bg-card)]'
                      : 'bg-[var(--rok-bg-surface-2)]/90 border border-[var(--rok-border-subtle)]/70 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
                  }`}
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                data-testid="voice-call-settings-btn"
                aria-pressed={gearOpen}
                onClick={() => {
                  setGearOpen((g) => !g);
                  setCaptionsOpen(false);
                }}
                aria-label={bi('通话设置', 'Call settings', lang)}
                title={bi('通话设置', 'Call settings', lang)}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                  gearOpen
                    ? 'bg-[var(--rok-text-primary)] text-[var(--rok-bg-card)]'
                    : 'bg-[var(--rok-bg-surface-2)]/90 border border-[var(--rok-border-subtle)]/70 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                data-testid="voice-call-transcript-btn"
                aria-pressed={captionsOpen}
                onClick={() => {
                  setCaptionsOpen((c) => !c);
                  setGearOpen(false);
                }}
                aria-label={bi('实时字幕与消息', 'Live transcript & messages', lang)}
                title={bi('实时字幕与消息', 'Live transcript & messages', lang)}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                  captionsOpen
                    ? 'bg-[var(--rok-text-primary)] text-[var(--rok-bg-card)]'
                    : 'bg-[var(--rok-bg-surface-2)]/90 border border-[var(--rok-border-subtle)]/70 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                <MessageSquareText className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                data-testid="voice-call-mute-btn"
                aria-pressed={muted}
                onClick={toggleMicMute}
                aria-label={muted ? bi('取消静音', 'Unmute', lang) : bi('静音', 'Mute', lang)}
                title={muted ? bi('取消静音', 'Unmute', lang) : bi('静音', 'Mute', lang)}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer ${
                  muted
                    ? 'bg-[var(--rok-danger)]/15 border border-[var(--rok-danger)]/30 text-[var(--rok-danger)]'
                    : 'bg-[var(--rok-bg-surface-2)]/90 border border-[var(--rok-border-subtle)]/70 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)]'
                }`}
              >
                {muted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                data-testid="voice-call-expand-btn"
                onClick={() => setMinimized(false)}
                aria-label={bi('展开通话弹窗', 'Expand call modal', lang)}
                title={bi('展开通话弹窗', 'Expand call modal', lang)}
                className="w-8 h-8 rounded-full bg-[var(--rok-bg-surface-2)]/90 border border-[var(--rok-border-subtle)]/70 text-[var(--rok-text-secondary)] hover:text-[var(--rok-text-primary)] flex items-center justify-center transition cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                data-testid="voice-call-end-btn"
                onClick={endCall}
                aria-label={bi('挂断', 'End call', lang)}
                title={bi('挂断', 'End call', lang)}
                className="w-8 h-8 rounded-full bg-[#EF4444] text-white flex items-center justify-center shadow-sm hover:opacity-90 transition cursor-pointer"
              >
                <PhoneOff className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {renderMicPermissionBanner()}

          {transferOpen && (
            <div
              data-testid="voice-transfer-popover"
              className="rok-pop-spring mx-3 mb-2.5 p-2.5 rounded-[14px] border border-[var(--rok-border)] bg-[var(--rok-bg-card)] space-y-1.5"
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

          {(phase === 'failed' || voiceError) && (
            <div className="px-4 py-2 border-t border-[var(--rok-border-subtle)] flex items-center justify-between gap-2 text-[12px]">
              <span className="text-[var(--rok-danger)] font-medium truncate">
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

          {gearOpen && (
            <div className="px-4 pt-3 pb-3.5 border-t border-[var(--rok-border-subtle)]">
              {renderSettingsBody(true)}
            </div>
          )}

          {captionsOpen && (
            <div className="px-4 pt-2.5 pb-3 border-t border-[var(--rok-border-subtle)]">
              {renderTranscriptBody(true)}
            </div>
          )}
        </div>
      </div>
    );
  }
  return null;
};
